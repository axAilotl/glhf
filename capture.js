import { agentName } from "./agent-name.js";
import {
  HEIGHT,
  WIDTH,
  MAX_SPAWNS,
  MAX_DRONES,
  inBounds,
  maps,
  same,
} from "./board.js";
import { actions, setup, dirs } from "./game.js";
import { normalizeMap } from "./shared-map.js";
import { lines } from "./patrol.js";
import { longestRecharge } from "./mobility.js";
import { drive } from "./ground.js";
import { cardinal } from "./units.js";
import { greaseRounds, isRolled, kitStats, slipTiles } from "./catalog.js";

// Only the presentation layer is recorded. No forecasts, connection state or
// extra copies of the briefing, commentary, speech and director's dialogue.
const counters = [
  "turn",
  "limit",
  "tick",
  "movesLeft",
  "integrity",
  "cover",
  "boxes",
  "shield",
  "cooldown",
  "alert",
  "suspicion",
  "alarms",
  "used",
  "rescued",
  "workersLost",
  "cleared",
];
const tileLists = [
  "sight",
  "visitors",
  "workers",
  "crates",
  "pickups",
  "boosts",
  "repairs",
  "ammoPacks",
  "exits",
];
const fields = [
  "throwTargets",
  "actionsLeft",
  "sprintLeft",
  "impacts",
  "fires",
  "marks",
  "arcs",
  "bolts",
  "blasts",
  "double",
  "carry",
  "drones",
  "falls",
  "targets",
  "specialCooldown",
  "jetCharges",
  "resetReady",
  "specialExits",
  "drops",
  ...counters,
  ...tileLists,
  "phase",
  "pos",
  "heading",
  "gear",
  "ammo",
  "parcel",
  "workerHP",
  "crateHP",
  "workerEvents",
  "impact",
  "jump",
  "threat",
];
// Only in runs with a Grease Gun, from its first shot on.
const slippery = ["grease", "slips"];
const keys = [...fields, ...slippery, "message", "bark", "units"];

function picture(s) {
  const frame = Object.fromEntries(fields.map((k) => [k, s[k] ?? null]));
  for (const key of slippery) if (s[key]) frame[key] = s[key];
  if (s.double)
    frame.double = { pos: s.double.pos, remaining: s.double.remaining };
  if (s.carry) {
    const {
      kind,
      unit: { id, hp, tier, memory },
    } = s.carry;
    frame.carry = {
      kind,
      unit: { id, hp, tier, ...(memory ? { memory } : {}) },
    };
  }
  frame.message = s.log[0];
  frame.bark = s.bark ? [s.bark.at, s.bark.clip ?? null] : null;
  // Patrol data usually changes together, pack each unit into a short tuple.
  frame.units = s.patrol.map((u) => {
    const { id, tier, face, hp, maxHP, stun, mode, memory: m } = u;
    const row = [id, tier, face, hp, maxHP, stun, mode];
    if (m) row.push(m.target, m.remaining, m.visible, m.direction);
    return row;
  });
  return frame;
}

const previous = new WeakMap();
export function newCapture(s) {
  const base = structuredClone(picture(s));
  const tape = {
    version: 3,
    id: s.runId,
    created: new Date().toISOString(),
    initial: structuredClone(s.initial),
    events: [],
    deltas: [base],
    phase: s.phase,
  };
  previous.set(tape, base);
  return tape;
}

export function appendCapture(tape, s) {
  check(tape.id === s.runId && s.seq === tape.events.length + 1);
  const before = previous.get(tape) ?? {};
  const current = picture(s);
  const changes = {};
  for (const [key, value] of Object.entries(current)) {
    if (
      before[key] !== value &&
      JSON.stringify(before[key]) !== JSON.stringify(value)
    )
      changes[key] = value;
  }
  previous.set(tape, { ...before, ...changes });
  tape.events.push(structuredClone(s.lastEvent));
  tape.deltas.push(structuredClone(changes));
  tape.phase = s.phase;
}

function check(ok) {
  if (!ok) throw Error("Invalid replay capture.");
}
const number = (n, max = 4096) => Number.isInteger(n) && n >= 0 && n <= max;
const unitId = (id) => number(id, MAX_SPAWNS - 1);
const text = (s, len) => typeof s === "string" && s.length <= len;
const list = (v, test, max = WIDTH * HEIGHT * 2) =>
  Array.isArray(v) && v.length <= max && v.every((item) => test(item));
const sumTo = (n) => (n * (n + 1)) / 2;
// The courier, a decoy, four workers and everybody a map can place.
const mostUnits = 2 + 4 + MAX_SPAWNS + MAX_DRONES;
const kinds = ["worker", "picketer", "robot", "bot", "double"];
const modeNames = [
  "patrol",
  "pursue",
  "intercept",
  "guard",
  "search",
  "harass",
  "stunned",
];

function readMemory({ target, remaining, visible, direction }) {
  check(
    inBounds(target) &&
      number(remaining, 2) &&
      typeof visible === "boolean" &&
      (direction === null || number(direction, 3)),
  );
  return { target, remaining, visible, direction };
}

function unpack(row) {
  check(Array.isArray(row) && (row.length === 7 || row.length === 11));
  const [
    id,
    tier,
    face,
    hp,
    maxHP,
    stun,
    mode,
    target,
    remaining,
    visible,
    direction,
  ] = row;
  check(
    unitId(id) &&
      number(tier, 3) &&
      tier > 0 &&
      number(face, 3) &&
      number(maxHP, 8) &&
      number(hp, maxHP) &&
      hp > 0 &&
      number(stun, 2) &&
      modeNames.includes(mode),
  );
  const u = { id, tier, face, hp, maxHP, stun, mode };
  if (row.length === 11) {
    u.memory = readMemory({ target, remaining, visible, direction });
  }
  return u;
}

// The rolls an event can have: the sides of the die and how many at most. A
// cone rolls once for each unit in it, as it is fired. Grease can make every
// unit slip in the round that any play ends.
function rollLimits({ gear, weapon }, action) {
  if (weapon === "Grease Gun" && action !== "swap")
    return [cardinal.length, mostUnits];
  const { damage, range } = kitStats[gear];
  if (action === "use" && isRolled(gear)) return [damage, sumTo(range)];
}
// `last` is the state the event was played on.
function cleanEvent(raw, seq, last) {
  const { turn: round } = last;
  check(
    raw?.seq === seq &&
      raw.round === round &&
      ["Human", "Agent", "Clock"].includes(raw.actor),
  );
  const { actor, action, target, note, director, rolls } = raw;
  const e = { seq, round, actor, action };
  if (action === "set_name") {
    check(actor === "Agent");
    e.agentName = agentName(raw.agentName);
  } else if (action === "say") {
    check(text(raw.text, 160) && raw.text.trim());
    e.text = raw.text;
  } else {
    check(actions.includes(action));
    if (Object.hasOwn(dirs, action) || action === "climb") {
      if (raw.sprint === true) e.sprint = true;
      if (raw.batch === true) e.batch = true;
    }
    if (target != null) {
      check(
        ["ask", "use", "break", "help", "special", "shove", "throw"].includes(
          action,
        ) && inBounds(target),
      );
      e.target = target;
    }
    if (rolls != null) {
      const limits = rollLimits(last, action);
      check(limits && rolls.length > 0);
      const [sides, most] = limits;
      check(list(rolls, (n) => n > 0 && number(n, sides), most));
      e.rolls = [...rolls];
    }
    if (raw.quip != null) {
      check(text(raw.quip, 160) && raw.quip.trim());
      e.quip = raw.quip;
    }
    if (note != null) {
      check(text(note, 180));
      e.note = note;
    }
  }
  if (director) {
    const { order, line, speaker } = director;
    check(["normal", "guard", "cutoff", "sweep"].includes(order));
    e.director = { order };
    if (line != null) {
      check(text(line, 160) && line.trim());
      e.director.line = line;
    }
    if (speaker != null) {
      check(unitId(speaker));
      e.director.speaker = speaker;
    }
    if (director.fallback === true) e.director.fallback = true;
    if (director.voiceFallback === true) e.director.voiceFallback = true;
  }
  if (raw.voiceFallback === true) e.voiceFallback = true;
  return e;
}

// Decode only allowlisted, bounded values. Playback draws captured positions
// directly and never advances a simulation or contacts a decision model.
function decode(frame, initial, event) {
  const s = Object.fromEntries(fields.map((k) => [k, frame[k]]));
  check(
    ["playing", "lost", "won"].includes(s.phase) &&
      [initial.weapon, initial.utility].includes(s.gear),
  );
  for (const k of counters) check(number(s[k]));
  check(
    (s.ammo === null || number(s.ammo)) &&
      inBounds(s.pos) &&
      (s.parcel === null || inBounds(s.parcel)),
  );
  check(
    Array.isArray(s.heading) &&
      s.heading.length === 2 &&
      Object.values(dirs).some(
        (d) => d[0] === s.heading[0] && d[1] === s.heading[1],
      ),
  );
  for (const k of tileLists) check(list(s[k], inBounds));
  for (const k of ["drops", "specialExits"]) {
    s[k] ??= [];
    check(list(s[k], inBounds, 40));
  }
  for (const key of ["fires", "marks"]) {
    s[key] ??= [];
    check(
      list(
        s[key],
        (e) =>
          inBounds(e?.at) &&
          number(e.remaining, 3) &&
          (e.splash === undefined || number(e.splash, 9)),
        12,
      ),
    );
    s[key] = s[key].map(({ at, remaining, splash }) => ({
      at,
      remaining,
      ...(splash && { splash }),
    }));
  }
  for (const key of ["targets", "throwTargets", "bolts", "blasts"]) {
    s[key] ??= [];
    check(list(s[key], inBounds, 64));
  }
  s.arcs ??= [];
  check(
    list(s.arcs, (edge) => list(edge, inBounds, 2) && edge.length === 2, 12),
  );
  s.drones ??= [];
  check(
    list(
      s.drones,
      (d) =>
        number(d?.id, MAX_DRONES - 1) && number(d.hp, 3) && inBounds(d.pos),
      MAX_DRONES,
    ),
  );
  s.drones = s.drones.map(({ id, hp, pos }) => ({ id, hp, pos }));
  s.falls ??= [];
  check(
    list(
      s.falls,
      (e) =>
        inBounds(e?.from) &&
        inBounds(e.to) &&
        kinds.includes(e.kind) &&
        (e.id == null || unitId(e.id)),
      mostUnits,
    ),
  );
  s.falls = s.falls.map(({ from, to, kind, id }) => ({ from, to, kind, id }));
  if (frame.grease !== undefined) {
    const patch = (e) => inBounds(e?.at) && number(e.remaining, greaseRounds);
    check(list(frame.grease, patch, 12));
    s.grease = frame.grease.map(({ at, remaining }) => ({ at, remaining }));
  }
  if (frame.slips !== undefined) {
    const slip = (e) =>
      kinds.includes(e?.kind) &&
      (e.id == null || unitId(e.id)) &&
      inBounds(e.at) &&
      list(e.path, inBounds, slipTiles);
    check(list(frame.slips, slip, mostUnits));
    s.slips = frame.slips.map(({ kind, id, at, path }) => ({
      kind,
      ...(id != null && { id }),
      at,
      path,
    }));
  }
  if (s.carry != null) {
    const { kind, unit } = s.carry;
    check(["worker", "picketer", "bot"].includes(kind) && number(unit?.hp, 5));
    const { id, hp, tier } = unit;
    if (kind !== "worker") check(unitId(id));
    if (kind === "picketer") check(number(tier, 3) && tier > 0);
    s.carry = {
      kind,
      unit: {
        hp,
        ...(kind !== "worker" ? { id } : {}),
        ...(kind === "picketer" ? { tier } : {}),
        ...(kind === "picketer" && unit.memory
          ? { memory: readMemory(unit.memory) }
          : {}),
      },
    };
  }
  if (s.double != null) {
    const { pos, remaining } = s.double;
    check(inBounds(pos) && number(remaining, 3));
    s.double = { pos, remaining };
  }
  s.sprintLeft ??= 0;
  check(number(s.sprintLeft, 1));
  s.jetCharges ??= 0;
  s.specialCooldown ??= 0;
  s.resetReady ??= false;
  check(
    number(s.jetCharges, 3) &&
      number(s.specialCooldown, longestRecharge) &&
      typeof s.resetReady === "boolean",
  );
  check(
    list(s.workerHP, (n) => number(n, 4), 4) &&
      s.workers.length === s.workerHP.length,
  );
  check(
    list(s.crateHP, (n) => number(n, 3)) &&
      s.crates.length === s.crateHP.length,
  );
  check(
    Array.isArray(frame.units) &&
      frame.units.length === s.visitors.length &&
      frame.units.length <= MAX_SPAWNS,
  );
  s.patrol = frame.units.map(unpack);
  check(text(frame.message, 320));
  s.log = [frame.message];
  check(
    list(
      s.workerEvents,
      (e) =>
        unitId(e?.id) &&
        inBounds(e.at) &&
        number(e.hp, 4) &&
        typeof e.lost === "boolean",
      4,
    ),
  );
  s.workerEvents = s.workerEvents.map(({ id, at, hp, lost }) => ({
    id,
    at,
    hp,
    lost,
  }));
  if (s.phase === "won") check(s.parcel === null && same(s.pos, initial.dock));
  if (s.actionsLeft != null) check(number(s.actionsLeft, initial.maxActions));
  const checkedImpact = ({ id, from, source, dropped, held, slide }) => {
    check(
      unitId(id) &&
        inBounds(from) &&
        inBounds(source) &&
        typeof dropped === "boolean" &&
        (slide === undefined ||
          (Array.isArray(slide) &&
            slide.length > 1 &&
            slide.length <= (drive(initial.bot)?.slide ?? 1) &&
            slide.every(inBounds))),
    );
    return {
      id,
      from,
      source,
      dropped,
      ...(held === true ? { held: true } : {}),
      ...(slide ? { slide } : {}),
    };
  };
  if (s.impact !== null) s.impact = checkedImpact(s.impact);
  s.impacts ??= [];
  check(Array.isArray(s.impacts) && s.impacts.length <= MAX_SPAWNS);
  s.impacts = s.impacts.map(checkedImpact);
  if (s.jump !== null) {
    const { from, to } = s.jump;
    check(inBounds(from) && inBounds(to));
    const { kind } = s.jump;
    check(
      kind === undefined ||
        [
          "Portal",
          "Grapple",
          "Jetpack",
          "trample",
          "climb",
          "drop",
          "Transpose",
        ].includes(kind),
    );
    const { path } = s.jump;
    s.jump = kind ? { from, to, kind } : { from, to };
    if (path != null) {
      check(list(path, inBounds, 3) && same(path.at(-1), to));
      s.jump.path = path;
    }
  }
  if (s.threat !== null) {
    const { id, tile, source } = s.threat;
    check(unitId(id) && inBounds(tile) && inBounds(source));
    s.threat = { id, tile, source };
  }
  if (frame.bark !== null) {
    check(Array.isArray(frame.bark) && frame.bark.length === 2);
    const [at, clip] = frame.bark;
    check(
      inBounds(at) &&
        (clip === null
          ? event?.director?.line
          : number(clip, lines.length - 1)),
    );
    s.bark = {
      at,
      tick: s.tick,
      turn: s.turn,
      ...(clip === null ? { text: event.director.line } : { clip }),
    };
  }
  if (event?.quip) s.speech = { id: event.seq, text: event.quip };
  if (event?.action === "say") s.speech = { id: event.seq, text: event.text };
  return s;
}

export function* capturedFrames(tape) {
  check(
    Array.isArray(tape.deltas) && tape.deltas.length === tape.events.length + 1,
  );
  const saved = tape.initial;
  // Use the snapshotted board even if the named preset has subsequently changed.
  const initial = setup({ ...saved, ...normalizeMap(saved) });
  check(saved.layout === "Custom" || maps.includes(saved.layout));
  initial.layout = saved.layout;
  if (!saved.throwDamage) initial.throwDamage = 0;
  for (const key of ["maxHP", "maxMoves", "maxAmmo"]) {
    check(number(saved[key]) || (key === "maxAmmo" && saved[key] === null));
    initial[key] = saved[key];
  }
  if (saved.boxSteps === 2) {
    initial.boxSteps = 2;
    initial.boxCapacity = 1;
  }
  const current = {};
  let last;
  for (const [seq, delta] of tape.deltas.entries()) {
    check(delta && typeof delta === "object" && !Array.isArray(delta));
    check(!last || last.phase === "playing");
    const e = seq ? cleanEvent(tape.events[seq - 1], seq, last) : null;
    for (const k of keys) if (Object.hasOwn(delta, k)) current[k] = delta[k];
    const frame = decode(current, initial, e);
    if (!seq)
      check(
        frame.turn === 1 &&
          frame.phase === "playing" &&
          same(frame.pos, initial.start),
      );
    else check(frame.turn === last.turn || frame.turn === last.turn + 1);
    last = {
      ...initial,
      ...frame,
      initial,
      runId: tape.id,
      seq,
      lastEvent: e,
      actor: e?.actor,
      agentName: e?.agentName ?? last?.agentName ?? initial.agentName,
    };
    yield last;
  }
}
