import { departureRounds, isRumble, waves } from "./modes/scenarios.js";
import { leadPolicy } from "./shift-lead.js";
import { publicAgentId } from "./agent-identity.js";
import { agentName } from "./agent-name.js";
import { normalizeArena } from "./arenas.js";
import { inside } from "./board-size.js";
import { maxBoothPairs } from "./broadcast.js";
import { isProjectile, slipTiles, weapons, utilities } from "./catalog.js";
import { chassisOf } from "./drives.js";
import { headings } from "./ground.js";
import {
  actionSource,
  chatLimits,
  lineText,
  messageSource,
} from "./match-view.js";
import { recordedProfile } from "./ladder.js";
import {
  formatProblem,
  rosterFor,
  sidesOf,
  sizeFor,
  sizesFor,
} from "./roster.js";
import { validClock, declaredEffort } from "./match-effort.js";
import { fixtureTag } from "./fixture.js";
import { interfaceVersion } from "./build-info.js";
import { unratedReason } from "./ranked-participation.js";
import { turnBudget, turnMs } from "./turn-clock.js";

// Geometry is immutable. Store just the fields that changed and individual
// courier patches. No game engine, model or running timer during playback.
// A patch can't take a field away. One that not every match has stays unset
// until it is used, and goes back to 0, false, null or [] after that.
const fields =
  "phase mission activeSeat nextSeats round turnIndex score winner reason zoneIndex nextZoneIndex owners flags tiedCaptures bestCarry parcel dock workers patrol patrolReport dispatched departure aboard crates crateHP repairs boosts ammoPacks pickups fires marks doubles grease".split(
    " ",
  );
const seatFields =
  "id team bot name weapon utility control kind pos hp maxHP maxMoves movesLeft sprintLeft actionsLeft cooldowns gear maxAmmo ammo jetCharges shield shieldHP stun cover boxes flag accept parcel carry trail resetReady restarted respawned burned redeploys place knockouts out slipped guard boost packUses walked empty".split(
    " ",
  );
const eventFields =
  "seat action message from to target sprint stop respawn announcement disabled seq round turnIndex remaining revision timeout idleAtSpawn spawnZap note blasts slides slips rolls shieldHits intercepts closed returned".split(
    " ",
  );
function select(keys, value, previous) {
  const out = {};
  for (const k of keys)
    if (
      value[k] !== undefined &&
      (!previous || JSON.stringify(value[k]) !== JSON.stringify(previous[k]))
    )
      out[k] = value[k];
  return out;
}
export function frameDelta(before, after) {
  const patch = select(fields, after, before);
  const seats = {};
  for (const [i, seat] of after.seats.entries()) {
    const delta = select(seatFields, seat, before?.seats[i]);
    if (Object.keys(delta).length) seats[i] = delta;
  }
  if (Object.keys(seats).length) patch.seats = seats;
  return patch;
}
export function applyFrame(previous, delta, event) {
  const { seats, ...rest } = delta;
  const next = { ...previous, ...rest, lastEvent: event, seq: event?.seq ?? 0 };
  if (seats)
    next.seats = previous.seats.map((s, i) =>
      seats[i] ? { ...s, ...seats[i] } : s,
    );
  return next;
}
// A declaration is frozen on the first frame of a matchmade game. Rooms
// created privately do not inherit these fields from their lobby metadata.
function publicModel(seat) {
  if (!seat.model) return {};
  check(seat.control === "Agent");
  const result = { model: recordedProfile(seat.model) };
  if (seat.effort !== undefined)
    result.effort =
      seat.effort === "unknown" ? "unknown" : declaredEffort(seat.effort);
  if (seat.agentId != null) {
    check(publicAgentId(seat.agentId));
    result.agentId = seat.agentId;
  }
  if (seat.rating != null) {
    check(num(seat.rating, 4000));
    result.rating = seat.rating;
  }
  return result;
}
export function matchTape(room, entries) {
  const { state: s, runId: id, created, brief, opener } = room;
  const deltas = entries.map((f) => f.delta);
  const events = entries.slice(1).map((f) => f.event);
  if (room.publicMatch === true) {
    const seats = Object.fromEntries(
      Object.entries(deltas[0].seats).map(([key, seat]) => {
        const current = s.seats.find((a) => a.id === seat.id);
        return [key, { ...seat, ...publicModel(current) }];
      }),
    );
    deltas[0] = { ...deltas[0], seats };
  }
  return {
    version: 4,
    id,
    created,
    initial: {
      board: s.board,
      ...(room.publicMatch &&
        room.unratedSeats?.length && {
          unratedSeats: room.unratedSeats,
          unratedReason: unratedReason(room),
        }),
      ...(room.shiftLeads && { shiftLeads: room.shiftLeads }),
      ...(room.publicMatch && s.fixture && { fixture: s.fixture }),
      brief,
      opener,
      clock: turnMs,
      sharedClock: true,
      ...(room.untimed && { untimed: true }),
      ...(room.agentGraceMs ? { agentGraceMs: room.agentGraceMs } : {}),
      ...(room.interface && { interface: room.interface }),
      rules: 1,
      ...(room.broadcast ? { broadcast: true } : {}),
    },
    deltas,
    events,
    ...(room.booth && { booth: boothTrack(room.booth, events) }),
    public: room.comms.filter(
      (c) =>
        c.channel === "All" ||
        c.channel === "Picket" ||
        (room.broadcast && c.channel === "Team"),
    ),
  };
}
export function* matchFrames(tape) {
  const { board, brief, opener } = tape.initial;
  const booth = tape.booth ?? [];
  const size = Object.keys(tape.deltas[0].seats).length;
  let frame = {
    board,
    brief,
    ...(tape.initial.unratedSeats && {
      unratedSeats: tape.initial.unratedSeats,
      ...(tape.initial.unratedReason && {
        unratedReason: tape.initial.unratedReason,
      }),
    }),
    ...(tape.initial.shiftLeads && { shiftLeads: tape.initial.shiftLeads }),
    ...(tape.initial.fixture && { fixture: tape.initial.fixture }),
    broadcast: tape.initial.broadcast === true,
    agentGraceMs: tape.initial.agentGraceMs ?? 0,
    sharedClock: tape.initial.sharedClock === true,
    ...(tape.initial.untimed && { untimed: true }),
    mode: board.mode,
    opener,
    roundCap: board.roundCap,
    runId: tape.id,
    seats: Array.from({ length: size }, () => ({})),
    selfSeat: null,
    canHost: false,
    options: { routes: [], targets: {} },
    comms: [],
    ...(tape.booth && { booth: [] }),
  };
  let msg = 0,
    call = 0;
  for (const [i, delta] of tape.deltas.entries()) {
    frame = applyFrame(frame, delta, tape.events[i - 1] ?? null);
    while (msg < tape.public.length && tape.public[msg].seq <= i)
      frame.comms = frame.comms.concat(tape.public[msg++]);
    while (call < booth.length && booth[call].seq <= i)
      frame.booth = frame.booth.concat(booth[call++]);
    yield frame;
  }
}
function check(ok) {
  if (!ok) throw Error("Invalid multiplayer capture.");
}
const num = (n, max = 4096) => Number.isInteger(n) && n >= 0 && n <= max;
const array = (x, max = 128) => Array.isArray(x) && x.length <= max;
// The spectator track has its own timeline. Each exchange belongs to a
// single play (or the opening frame), even if the reply arrived later.
function boothTrack(lines, events) {
  check(array(lines, 2 * maxBoothPairs) && lines.length % 2 === 0);
  return Array.from(lines, (c, i) => {
    const anchor = i % 2 === 0;
    check(
      c?.channel === "Booth" &&
        c.seat === "Booth" &&
        c.host === (anchor ? "anchor" : "color") &&
        (c.source === "Local" ||
          c.source === (anchor ? "Inkling" : "DeepSeek")) &&
        num(c.seq, events.length) &&
        c.round > 0 &&
        c.round === (c.seq ? events[c.seq - 1].round : 1) &&
        (!i ||
          (anchor ? c.seq > lines[i - 1].seq : c.seq === lines[i - 1].seq)),
    );
    const text = lineText(c.text, 160);
    check(text);
    const { channel, seat, host, source, round, seq } = c;
    return { channel, seat, host, source, round, seq, text };
  });
}
const nested = new Set(
  "A B charge gateOpen cleared cases read flight gate candidates at queue memory expires fresh burned trample jump carrier dropRound returnRound handoffRound id team leader pos kind name hp maxHP order parked group boarded aboard tier splash hits damage chaser pursuit stun turn owner remaining trail index path by gear from to moves steps route dir slipped age heat source duration target active cooldowns special leap"
    .split(" ")
    // Gear names can hold a space. They are the keys of cooldowns.
    .concat(utilities, weapons),
);
function bounded(x, tiles, depth = 0) {
  check(depth <= 6);
  if (
    x == null ||
    typeof x === "boolean" ||
    (typeof x === "number" && Number.isSafeInteger(x))
  )
    return x;
  if (typeof x === "string") {
    check(x.length <= 500);
    return x;
  }
  if (array(x, tiles)) return x.map((y) => bounded(y, tiles, depth + 1));
  check(typeof x === "object" && !Array.isArray(x));
  return Object.fromEntries(
    Object.entries(x)
      .filter(([k]) => nested.has(k))
      .map(([k, y]) => [k, bounded(y, tiles, depth + 1)]),
  );
}
function clean(keys, x, tiles) {
  check(x && typeof x === "object" && !Array.isArray(x));
  return Object.fromEntries(
    Object.entries(select(keys, x)).map(([k, v]) => [k, bounded(v, tiles)]),
  );
}
export function normalizeMatchTape(raw) {
  check(
    raw?.version === 4 &&
      typeof raw.id === "string" &&
      /^[0-9a-f]{32}$/.test(raw.id) &&
      array(raw.events, 4096) &&
      array(raw.deltas, 4097) &&
      raw.deltas.length === raw.events.length + 1,
  );
  check(
    raw.initial?.clock === turnMs &&
      (raw.initial.agentGraceMs === undefined ||
        (typeof raw.initial.agentGraceMs === "number" &&
          validClock((turnMs + raw.initial.agentGraceMs) / 1000))) &&
      raw.initial.rules === 1 &&
      (raw.initial.interface === undefined ||
        (num(raw.initial.interface, interfaceVersion) &&
          raw.initial.interface > 0)),
  );
  const board = normalizeArena(raw.initial.board);
  const point = (p) => inside(board, p);
  // No layer can list more tiles than both floors hold.
  const tiles = board.width * board.height * board.floors;
  // A recording carries no format field. Its first frame lists every seat.
  const count = Object.keys(raw.deltas[0]?.seats ?? {}).length;
  const teamSize = sizeFor(board.mode, count);
  const teams = sidesOf(board.mode, count);
  const ids = rosterFor(board.mode, teamSize);
  check(
    sizesFor(board.mode).includes(teamSize) &&
      ids.length === count &&
      teams.includes(raw.initial.opener) &&
      !formatProblem(board, teamSize),
  );
  const shiftLeads = leadPolicy(raw.initial.shiftLeads, ids);
  if (shiftLeads) check(!Object.values(shiftLeads).includes("random"));
  const idle = raw.initial.unratedSeats;
  if (idle !== undefined)
    check(
      array(idle, ids.length) &&
        idle.length > 0 &&
        new Set(idle).size === idle.length &&
        idle.every((id) => ids.includes(id)),
    );
  // Bound per-seat and total public lines while preserving legacy recordings
  // and full Team strategy text for replay analysis.
  const broadcast = raw.initial.broadcast === true;
  const maxTeam = broadcast
    ? Math.max(chatLimits.Team.match, board.roundCap)
    : 0;
  const maxAll = Math.max(chatLimits.All.match, board.roundCap);
  const maxPing = broadcast
    ? Math.max(chatLimits.ping.match, board.roundCap)
    : 0;
  const maxPicket = board.mode === "escort" ? board.roundCap : 0;
  const lines = ids.length * (maxTeam + maxAll + maxPing) + maxPicket;
  check(array(raw.public, Math.max(broadcast ? 360 : 180, lines)));
  const counts = new Map();
  let picketCount = 0;
  const bump = (key, max) => {
    const n = (counts.get(key) ?? 0) + 1;
    check(n <= max);
    counts.set(key, n);
  };
  const tape = {
    version: 4,
    id: raw.id,
    created: new Date(raw.created).toISOString(),
    initial: {
      board,
      brief: lineText(raw.initial.brief ?? "", 400),
      opener: raw.initial.opener,
      ...(shiftLeads && { shiftLeads }),
      clock: turnMs,
      ...(raw.initial.sharedClock === true && { sharedClock: true }),
      ...(raw.initial.untimed === true && { untimed: true }),
      ...(raw.initial.agentGraceMs
        ? { agentGraceMs: raw.initial.agentGraceMs }
        : {}),
      ...(raw.initial.interface && { interface: raw.initial.interface }),
      ...(idle && { unratedSeats: idle }),
      ...(idle &&
        typeof raw.initial.unratedReason === "string" && {
          unratedReason: lineText(raw.initial.unratedReason, 400),
        }),
      ...(raw.initial.fixture
        ? { fixture: fixtureTag(raw.initial.fixture, board.mode) }
        : {}),
      rules: 1,
      ...(raw.initial.broadcast === true ? { broadcast: true } : {}),
    },
    public: raw.public.map((c, i) => {
      const npc = c.channel === "Picket";
      if (npc)
        check(
          board.mode === "escort" &&
            board.spawns.some((_, index) => c.seat === "P" + index) &&
            ["Local", "Clef"].includes(c.source) &&
            ["patrol", "carrier", "convoy", "bus", "dock", "parcel"].includes(
              c.order,
            ) &&
            c.seq > 0 &&
            c.round > 0 &&
            point(c.at),
        );
      check(
        (npc ||
          (ids.includes(c.seat) &&
            (c.channel === "All" ||
              (raw.initial.broadcast === true && c.channel === "Team")))) &&
          num(c.seq, raw.events.length) &&
          (!i || c.seq >= raw.public[i - 1].seq) &&
          num(c.round, board.roundCap) &&
          (!c.at || point(c.at)),
      );
      if (c.ping != null)
        check(
          c.channel === "Team" &&
            ["GO", "HOLD", "PASS", "HELP"].includes(c.ping) &&
            point(c.at) &&
            c.text == null,
        );
      else check(typeof c.text === "string" && c.text.trim());
      if (npc) check(++picketCount <= maxPicket);
      else if (c.ping != null) bump(c.seat + ":ping", maxPing);
      else if (c.channel === "Team") bump(c.seat + ":Team", maxTeam);
      else bump(c.seat + ":All", maxAll);
      return {
        seat: c.seat,
        channel: c.channel,
        ...(npc && { source: c.source, order: c.order }),
        round: c.round,
        seq: c.seq,
        at: c.at ?? null,
        ...(c.ping
          ? { ping: c.ping }
          : {
              text: lineText(
                c.text,
                c.channel === "Team"
                  ? chatLimits.Team.chars
                  : chatLimits.All.chars,
              ),
            }),
        ...(!npc &&
          !c.ping &&
          c.messageSource !== undefined && {
            messageSource: messageSource(c.messageSource),
          }),
      };
    }),
    events: raw.events.map((e, i) => {
      const event = clean(eventFields, e, tiles);
      check(
        ids.includes(event.seat) &&
          event.seq === i + 1 &&
          num(event.round, board.roundCap) &&
          num(event.turnIndex, board.roundCap * ids.length) &&
          typeof event.action === "string" &&
          typeof event.message === "string",
      );
      for (const k of ["from", "to", "target"])
        check(event[k] == null || point(event[k]));
      if (event.blasts != null)
        check(
          array(event.blasts) &&
            event.blasts.every(
              (b) =>
                point(b?.at) &&
                (b.splash === undefined || num(b.splash, 9)) &&
                array(b.hits, 9) &&
                b.hits.every(
                  (h) =>
                    typeof h?.id === "string" &&
                    point(h.at) &&
                    num(h.damage, 9),
                ),
            ),
        );
      if (event.slides != null)
        check(
          array(event.slides) &&
            event.slides.every(
              (g) =>
                ids.includes(g?.id) &&
                array(g.path, 9) &&
                g.path.length > 1 &&
                g.path.every(point),
            ),
        );
      // Any unit can slip. One that is held in place has an empty path.
      if (event.slips != null)
        check(
          array(event.slips, tiles) &&
            event.slips.length > 0 &&
            event.slips.every(
              (g) =>
                typeof g?.id === "string" &&
                point(g.at) &&
                headings.includes(g.dir) &&
                array(g.path, slipTiles) &&
                g.path.every(point),
            ),
        );
      if (event.rolls != null)
        check(
          array(event.rolls, tiles) &&
            event.rolls.length > 0 &&
            event.rolls.every(
              (h) =>
                typeof h?.id === "string" &&
                point(h.at) &&
                num(h.damage, 9) &&
                h.damage > 0,
            ),
        );
      if (event.intercepts != null)
        check(
          array(event.intercepts, tiles) &&
            event.intercepts.length > 0 &&
            event.intercepts.every(
              (h) =>
                ids.includes(h?.id) &&
                ids.includes(h.by) &&
                h.by[0] === h.id[0] &&
                point(h.at) &&
                isProjectile(h.gear),
            ),
        );
      if (event.shieldHits != null)
        check(
          array(event.shieldHits) &&
            event.shieldHits.every(
              (h) => ids.includes(h?.id) && num(h.remaining, 9),
            ),
        );
      if (event.closed != null)
        check(
          isRumble(board.mode) &&
            array(event.closed, ids.length) &&
            event.closed.length > 0 &&
            event.closed.every((id) => ids.includes(id)),
        );
      if (event.returned != null)
        check(
          array(event.returned) &&
            event.returned.length > 0 &&
            event.returned.every((id) => ids.includes(id)) &&
            ids.includes(event.respawn),
        );
      if (event.idleAtSpawn != null)
        check(
          event.action === "wait" &&
            num(event.idleAtSpawn, event.round) &&
            event.idleAtSpawn > 0,
        );
      if (event.spawnZap != null)
        check(event.spawnZap === 1 && event.idleAtSpawn >= 3);
      // Older captures have no command boundaries. Do not turn each step
      // of a historical route into a separately submitted action.
      if (!event.timeout && e.actionSource !== undefined)
        event.actionSource = actionSource(e.actionSource);
      if (event.note != null) {
        event.note = lineText(event.note, 180);
        if (e.messageSource !== undefined)
          event.messageSource = messageSource(e.messageSource);
      }
      check(
        typeof event.sprint === "boolean" &&
          (event.timeout == null || event.timeout === true),
      );
      check(
        event.announcement == null || typeof event.announcement === "string",
      );
      return event;
    }),
    deltas: raw.deltas.map((d, i) => {
      const delta = clean(fields, d, tiles);
      if (d.score !== undefined) delta.score = clean(teams, d.score, tiles);
      if (d.seats)
        delta.seats = Object.fromEntries(
          Object.entries(d.seats).map(([k, v]) => {
            check(/^(\d|1[01])$/.test(k) && Number(k) < ids.length);
            const seat = clean(seatFields, v, tiles);
            if (!i) Object.assign(seat, publicModel(v));
            return [k, seat];
          }),
        );
      return delta;
    }),
  };
  // Missing means a pre-broadcast tape. An empty track is intentional.
  if (raw.booth !== undefined) tape.booth = boothTrack(raw.booth, tape.events);
  let last;
  for (const s of matchFrames(tape)) {
    if (last) check(num(s.lastEvent.remaining, turnBudget(last)));
    check(
      last?.phase !== "ended" &&
        num(s.round, board.roundCap) &&
        s.round > 0 &&
        num(s.turnIndex, board.roundCap * ids.length) &&
        s.turnIndex > 0,
    );
    check(
      s.phase === "ended"
        ? s.activeSeat === null
        : s.phase === "playing" && ids.includes(s.activeSeat),
    );
    check(
      [null, ...teams, "loss", "draw"].includes(s.winner) &&
        (s.reason === null || typeof s.reason === "string"),
    );
    check(
      (s.dispatched === null || num(s.dispatched, board.roundCap)) &&
        num(s.departure, board.roundCap) &&
        num(s.aboard, 4),
    );
    check(
      array(s.owners, board.zones.length) &&
        s.owners.every((t) => [null, ...teams].includes(t)),
    );
    check((s.parcel == null || point(s.parcel)) && point(s.dock));
    check(
      teams.every((t) => num(s.score?.[t])) &&
        array(s.nextSeats, Math.max(3, ids.length - 1)) &&
        s.nextSeats.every((id) => ids.includes(id)),
    );
    check(new Set(s.seats.map((a) => a.id)).size === ids.length);
    for (const a of s.seats) {
      check(
        ids.includes(a.id) &&
          a.team === a.id[0] &&
          a.name === agentName(a.name) &&
          !!chassisOf(a.bot) &&
          weapons.includes(a.weapon) &&
          utilities.includes(a.utility) &&
          [a.weapon, a.utility].includes(a.gear),
      );
      check(
        ["Human", "Agent"].includes(a.control) &&
          num(a.maxHP, 10) &&
          [null, "A", "B"].includes(a.flag),
      );
      check(
        a.carry === null ||
          (["worker", "picketer"].includes(a.carry?.kind) &&
            typeof a.carry.name === "string" &&
            num(a.carry.hp, 10)),
      );
      check(
        (point(a.pos) || (!a.pos && a.hp === 0)) &&
          num(a.hp, 10) &&
          num(a.movesLeft, 20) &&
          num(a.actionsLeft, 1) &&
          num(a.sprintLeft, 1) &&
          (a.shieldHP == null || num(a.shieldHP, 9)),
      );
      check(
        ["redeploys", "guard", "boost", "packUses"].every(
          (k) => a[k] == null || num(a[k], 9),
        ) &&
          (a.knockouts == null ||
            num(a.knockouts, board.roundCap * ids.length)) &&
          (a.place == null || (num(a.place, ids.length) && a.place > 0)) &&
          (a.out == null || typeof a.out === "boolean") &&
          (a.empty == null ||
            (a.empty === true && !a.hp && raw.initial.untimed === true)) &&
          ["slipped", "walked"].every(
            (k) => a[k] == null || num(a[k], board.roundCap),
          ),
      );
    }
    for (const k of ["workers", "patrol", "doubles", "marks", "fires"])
      check(
        // Flamer can keep nine tiles per seat burning.
        array(s[k], Math.max(48, ids.length * 9)) &&
          s[k].every(
            (u) =>
              u &&
              (u.pos == null || point(u.pos)) &&
              (u.at == null || point(u.at)),
          ),
      );
    for (const k of ["crates", "repairs", "boosts", "ammoPacks", "pickups"])
      check(array(s[k], tiles) && s[k].every(point));
    check(
      s.grease == null ||
        (array(s.grease, tiles) &&
          s.grease.every((g) => point(g?.at) && num(g.remaining, 9))),
    );
    check(
      (s.patrolReport == null || typeof s.patrolReport === "string") &&
        s.patrol.every(
          (u, i) =>
            u.id === "P" + i &&
            typeof u.name === "string" &&
            num(u.tier, 3) &&
            u.tier > 0 &&
            num(u.hp, 5) &&
            (u.chaser == null || typeof u.chaser === "boolean") &&
            (u.pursuit == null ||
              (typeof u.pursuit === "string" &&
                /^(D?A[1-6]|W[1-4])$/.test(u.pursuit))) &&
            (u.path == null || (array(u.path, 2) && u.path.every(point))),
        ) &&
        s.workers.every((u) => typeof u.name === "string" && num(u.hp, 5)),
    );
    const m = s.mission;
    if (s.mode === "drill") {
      check(num(m?.charge, 3) && typeof m.gateOpen === "boolean");
      if (m.yardAlarm != null)
        check(
          !!board.yardSpawns &&
            num(m.yardAlarm, board.roundCap) &&
            m.yardAlarm >= 4 &&
            m.yardAlarm <= s.round + 3,
        );
      check(
        s.seats.filter((a) => a.parcel).length + Number(!!s.parcel) ===
          Number(m.charge === 3),
      );
    } else if (s.mode === "overtime") check(num(m?.cleared, waves));
    else if (s.mode === "flights") {
      check(
        num(m?.flight, 2) &&
          departureRounds[m.flight] === s.departure &&
          array(m.read, 2) &&
          m.read.every((t) => teams.includes(t)),
      );
      check(
        array(m.candidates, 2) &&
          m.candidates.every((i) => num(i, board.gates.length - 1)) &&
          (m.gate === null || m.candidates.includes(m.gate)),
      );
      for (const team of teams)
        check(
          m.cases &&
            (m.cases[team] === null || point(m.cases[team])) &&
            s.seats.filter((a) => a.team === team && a.parcel).length +
              Number(!!m.cases[team]) ===
              1,
        );
    } else check(m == null);
    if (isRumble(s.mode))
      check(s.zoneIndex === null && s.nextZoneIndex === null);
    if (s.mode === "hill")
      check(
        num(s.zoneIndex, 2) &&
          (s.nextZoneIndex == null || num(s.nextZoneIndex, 2)),
      );
    if (s.mode === "ctf")
      for (const t of ["A", "B"])
        check(
          s.flags[t] &&
            (s.flags[t].dropRound == null ||
              num(s.flags[t].dropRound, s.round)) &&
            (s.flags[t].returnRound == null ||
              (s.flags[t].dropRound != null &&
                num(s.flags[t].returnRound) &&
                s.flags[t].returnRound > s.flags[t].dropRound)) &&
            ((point(s.flags[t].at) && s.flags[t].carrier == null) ||
              (s.flags[t].at == null &&
                (ids.includes(s.flags[t].carrier) ||
                  (s.flags[t].carrier == null &&
                    s.score[t === "A" ? "B" : "A"] > s.tiedCaptures)))),
        );
    // Old recordings have no record. Once there is one it stays.
    if (s.bestCarry !== undefined)
      check(
        s.mode === "ctf" &&
          ["A", "B"].every(
            (t) =>
              s.bestCarry?.[t] === null || num(s.bestCarry?.[t], 2 * tiles),
          ),
      );
    last = s;
  }
  check(last?.phase === "ended");
  return tape;
}
