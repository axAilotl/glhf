import { HEIGHT, WIDTH, MAX_SPAWNS, inBounds, maps, same } from "./board.js";
import { actions, setup, dirs } from "./game.js";
import { normalizeMap } from "./shared-map.js";
import { lines } from "./patrol.js";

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
const keys = [...fields, "message", "bark", "units"];

function picture(s) {
  const frame = Object.fromEntries(fields.map((k) => [k, s[k] ?? null]));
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
const list = (v, test, max = WIDTH * HEIGHT) =>
  Array.isArray(v) && v.length <= max && v.every((item) => test(item));
const modeNames = [
  "patrol",
  "pursue",
  "intercept",
  "guard",
  "search",
  "harass",
  "stunned",
];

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
    check(
      inBounds(target) &&
        number(remaining, 2) &&
        typeof visible === "boolean" &&
        (direction === null || number(direction, 3)),
    );
    u.memory = { target, remaining, visible, direction };
  }
  return u;
}

function cleanEvent(raw, seq, round) {
  check(
    raw?.seq === seq &&
      raw.round === round &&
      ["Human", "Agent"].includes(raw.actor),
  );
  const { actor, action, target, note, director } = raw;
  const e = { seq, round, actor, action };
  if (action === "say") {
    check(text(raw.text, 160) && raw.text.trim());
    e.text = raw.text;
  } else {
    check(actions.includes(action));
    if (target != null) {
      check(
        ["ask", "use", "break", "help"].includes(action) && inBounds(target),
      );
      e.target = target;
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
  if (s.impact !== null) {
    const { id, from, source, dropped } = s.impact;
    check(
      unitId(id) &&
        inBounds(from) &&
        inBounds(source) &&
        typeof dropped === "boolean",
    );
    s.impact = { id, from, source, dropped };
  }
  if (s.jump !== null) {
    const { from, to } = s.jump;
    check(inBounds(from) && inBounds(to));
    s.jump = { from, to };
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
    const e = seq ? cleanEvent(tape.events[seq - 1], seq, last.turn) : null;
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
    };
    yield last;
  }
}
