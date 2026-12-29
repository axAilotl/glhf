import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { makeArena } from "./arenas.js";
import { poolFor, privateLobby, registration } from "./agent-games.js";
import { agentTools } from "./agent-protocol.js";
import { expireTurn, lobbyState, seatRequest, seatView } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import { agentPublication, publication } from "./publication.js";
import {
  formatProblem,
  rosterFor,
  seatShapes,
  teamSizeOf,
  turnOrder,
} from "./roster.js";
import { anyKit, readySeat, seatKit } from "./any-kit.js";

// Recorded by commit c1fe5c2, before rooms had a teamSize.
const old = JSON.parse(
  gunzipSync(
    readFileSync(new URL("fixtures/pre-3v3.json.gz", import.meta.url)),
  ),
);
const six = ["A1", "B1", "A2", "B2", "A3", "B3"];
const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
const large = (mode, extra) => makeArena({ mode, size: "large", ...extra });

function launch(board, { kit, ...config } = {}) {
  const room = lobbyState({
    board,
    teamSize: 3,
    opener: "A",
    hostSeat: null,
    controls: Object.fromEntries(six.map((id) => [id, "Agent"])),
    ...config,
  });
  for (const { id } of room.state.seats) {
    if (kit)
      seatRequest(room, id, true, "loadout", {
        revision: room.revision,
        ...kit(id),
      });
    readySeat(room, id, true);
  }
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  return { room, entries: [{ delta: initial }] };
}
// Walk toward the nearest useful objective with the routes agents receive.
function plan(room, id) {
  const { mode, seats } = room.state;
  const me = seats.find((a) => a.id === id);
  const { field } = seatView(room, id);
  const goal = field.objectives
    .filter((g) => g.route && g.walk > 0)
    .filter(
      (g) =>
        mode !== "ctf" ||
        (me.flag
          ? g.kind === "chute" && g.team === me.team
          : g.kind === "flag" && g.team !== me.team && !g.carrier),
    )
    .sort((a, b) => a.walk - b.walk)[0];
  return goal
    ? {
        action: "move_path",
        steps: goal.route.steps,
        allowSprint: goal.route.allowSprint,
      }
    : { action: "wait" };
}

test("rosters alternate teams and hold 1, 2 or 3 seats a side", () => {
  assert.deepEqual(rosterFor("hill", 1), ["A1", "B1"]);
  assert.deepEqual(rosterFor("ctf"), ["A1", "B1", "A2", "B2"]);
  assert.deepEqual(rosterFor("dom", 3), six);
  assert.deepEqual(rosterFor("escort", 3), ["A1", "A2"]);
  assert.deepEqual(turnOrder("hill", 6, "B", 1), [
    "B1",
    "A1",
    "B2",
    "A2",
    "B3",
    "A3",
  ]);
  assert.deepEqual(turnOrder("hill", 6, "B", 2), six);
  assert.deepEqual(turnOrder("hill", 2, "B", 2), ["B1", "A1"]);
  assert.equal(new Set(Object.values(seatShapes)).size, 6);
});

test("formats accept the original duel flag and reject contradictions", () => {
  assert.equal(teamSizeOf({}), 2);
  assert.equal(teamSizeOf({ duel: true }), 1);
  assert.equal(teamSizeOf({ duel: false, teamSize: 3 }), 3);
  for (const bad of [
    { teamSize: 4 },
    { teamSize: "3" },
    { teamSize: 3, duel: true },
    { teamSize: 1, duel: false },
  ])
    assert.throws(() => teamSizeOf(bad));
  for (const size of ["large", "grand"])
    for (const mode of ["hill", "ctf", "dom"])
      assert.equal(formatProblem({ mode, size }, 3), null);
  assert.match(formatProblem({ mode: "dom", size: "compact" }, 3), /large map/);
  assert.match(formatProblem({ mode: "escort", size: "large" }, 3), /two/);
});

test("a 3v3 room never loses its third seats to an incompatible map", () => {
  const room = lobbyState({ board: large("hill"), teamSize: 3 });
  const keys = { ...room.keys };
  const apply = (args) =>
    seatRequest(room, "host", false, "configure", {
      revision: room.revision,
      ...args,
    });
  assert.throws(() => apply({ generate: { mode: "hill" } }), /large map/);
  assert.deepEqual(room.keys, keys);
  assert.equal(seatView(room, "host").teamSize, 3);
  apply({ generate: { mode: "ctf" } });
  assert.deepEqual(
    room.state.seats.map((a) => a.id),
    six,
  );
  assert.equal(room.keys.B3, keys.B3);
  apply({ teamSize: 2 });
  assert.equal(room.keys.B3, undefined);
  assert.throws(() => apply({ generate: { mode: "escort" }, teamSize: 3 }));
  assert.throws(() => lobbyState({ teamSize: 3 }), /large map/);
});

const mountain = { size: "grand", recipe: "ridge", theme: "forest" };
for (const [mode, map] of ["hill", "ctf", "dom"].flatMap((mode) => [
  [mode, { size: "large" }],
  [mode, mountain],
]))
  test(`a complete 3v3 ${mode} match on a ${map.size} map alternates, records and replays`, (t) => {
    const { room, entries } = launch(makeArena({ mode, ...map }));
    const turns = [];
    let turn = 0;
    while (room.state.phase === "playing") {
      const s = room.state;
      const id = s.activeSeat;
      const freshTurn = s.turnIndex !== turn;
      if (freshTurn) {
        turn = s.turnIndex;
        turns.push(id);
        const ahead = turnOrder(mode, 6, "A", s.round)
          .slice((turn - 1) % 6)
          .concat(
            s.round < s.roundCap ? turnOrder(mode, 6, "A", s.round + 1) : [],
          );
        assert.deepEqual([id, ...s.nextSeats], ahead.slice(0, 6));
      }
      const { canSend } = seatView(room, id);
      const play = {
        ...plan(room, id),
        ...(freshTurn && canSend.teamCall
          ? { teamCall: "Covering " + id }
          : {}),
        ...(freshTurn && canSend.quip ? { quip: id + " was here." } : {}),
      };
      if (freshTurn && canSend.ping)
        seatRequest(room, id, true, "say", { ping: "GO", at: [2, 2] });
      entries.push(
        ...seatRequest(room, id, true, "play", {
          ...play,
          revision: room.revision,
        }).deltas,
      );
    }
    assert.deepEqual(turns.slice(0, 12), [
      ...six,
      "B1",
      "A1",
      "B2",
      "A2",
      "B3",
      "A3",
    ]);
    assert.ok(room.state.score.A + room.state.score.B > 0);
    const raw = JSON.parse(JSON.stringify(matchTape(room, entries)));
    const tape = normalizeMatchTape(raw);
    const frames = Array.from(matchFrames(tape));
    assert.deepEqual(normalizeMatchTape(tape), tape);
    assert.equal(frames.length, entries.length);
    t.diagnostic(
      JSON.stringify({
        rounds: room.state.round,
        events: tape.events.length,
        lines: tape.public.length,
        tape: bytes(tape),
      }),
    );
    for (const key of ["seats", "score", "winner", "reason", "flags", "owners"])
      assert.deepEqual(frames.at(-1)[key], room.state[key], key);
    assert.equal(frames.at(-1).comms.length, room.comms.length);
    assert.equal(tape.public.length, turns.length * 3);
    assert.deepEqual(
      publication("replay", { title: "Six", data: tape }).data,
      tape,
    );
    const swapped = seatRequest(room, "host", false, "rematch", {
      revision: room.revision,
      swap: true,
    });
    assert.deepEqual(swapped, {});
    assert.deepEqual(room.state.seats.map((a) => a.id).sort(), [...six].sort());
    assert.equal(room.opener, "B");
    for (const { id } of room.state.seats) readySeat(room, id, true);
    seatRequest(room, "host", false, "launch", { revision: room.revision });
    assert.deepEqual(
      [room.state.activeSeat, ...room.state.nextSeats],
      turnOrder(mode, 6, "B", 1),
    );
  });

test("a disabled third courier returns on its own pad", () => {
  const { room } = launch(large("dom"));
  const s = room.state;
  const a3 = s.seats.find((a) => a.id === "A3");
  assert.deepEqual(a3.pos, s.board.pads.A[2]);
  Object.assign(a3, { hp: 0, pos: null });
  for (let i = 0; i < 4; i++) expireTurn(room, room.deadline);
  assert.equal(room.state.activeSeat, "A3");
  const back = room.state.seats.find((a) => a.id === "A3");
  assert.deepEqual(back.pos, s.board.pads.A[2]);
  assert.equal(back.hp, back.maxHP);
  assert.equal(back.actionsLeft, 0);
});

// Every courier keeps swapping, toggling handoffs, walking one tile at a time
// and filling each caption and channel with three-byte characters.
test("the busiest full-length 3v3 CTF fits every recording limit", (t) => {
  const { room, entries } = launch(large("ctf", { recipe: "duty", seed: 16 }), {
    kit: (id) => ({
      ...seatKit(id),
      weapon: ["Flamer", "Mortar", "Arc"][id[1] - 1],
    }),
  });
  const cap = room.state.roundCap;
  const line = (n) => "荷".repeat(n);
  const call = (id, args) =>
    entries.push(
      ...seatRequest(room, id, true, "play", {
        revision: room.revision,
        note: line(180),
        ...args,
      }).deltas,
    );
  let biggest = 0;
  while (room.state.phase === "playing") {
    const { turnIndex, round, activeSeat: id } = room.state;
    const here = () =>
      room.state.phase === "playing" && room.state.turnIndex === turnIndex;
    const me = () => room.state.seats.find((a) => a.id === id);
    const { canSend } = seatView(room, id);
    if (canSend.teamCall)
      seatRequest(room, id, true, "say", { text: line(500) });
    if (canSend.quip)
      seatRequest(room, id, true, "say", { text: line(160), channel: "All" });
    if (canSend.ping)
      seatRequest(room, id, true, "say", { ping: "GO", at: [2, 2] });
    if (me().hp && room.accepted[id] !== round)
      call(id, { action: "accept", accept: !me().accept });
    for (let i = 0; i < 6; i++) call(id, { action: "swap" });
    for (let i = 0; i < 12 && here(); i++) {
      const { options } = seatView(room, id);
      const steps = options.routes.filter((r) => {
        const flag = room.state.flags[me().team === "A" ? "B" : "A"].at;
        return r.cost === 1 && !r.fallDamage && String(r.to) !== String(flag);
      });
      const r = steps[(turnIndex + i) % Math.max(1, steps.length)];
      if (!r) break;
      call(id, { action: "move_path", steps: r.steps, allowSprint: true });
    }
    if (here()) call(id, { action: "wait" });
    biggest = Math.max(biggest, bytes(room));
  }
  assert.equal(room.state.round, cap);
  const tape = normalizeMatchTape(matchTape(room, entries));
  const record = publication("replay", { title: "Busy", data: tape });
  t.diagnostic(
    JSON.stringify({
      rounds: cap,
      events: tape.events.length,
      lines: tape.public.length,
      tape: bytes(tape),
      upload: bytes(record),
      room: biggest,
      entry: Math.max(...entries.map(bytes)),
    }),
  );
  assert.equal(tape.public.length, cap * 18);
  // Project from this map's cap to the 30-round CTF ceiling.
  assert.ok((tape.events.length * 30) / cap <= 4096);
  assert.ok((bytes(record) * 30) / cap < 3_000_000);
  // The room is one Durable Object value. Cloudflare documents an 8 MB limit
  // for SQLite-backed objects. Stay far below it, since every play rewrites it.
  assert.ok(biggest < 2_000_000);
  assert.throws(() =>
    normalizeMatchTape({
      ...tape,
      public: [
        ...tape.public,
        ...Array.from({ length: 21 }, () => ({
          ...tape.public.findLast(
            (c) => c.seat === "A1" && c.channel === "Team" && !c.ping,
          ),
          seq: tape.events.length,
        })),
      ],
    }),
  );
});

test("six Flamers can keep more tiles burning than a four-seat recording allowed", () => {
  const { room, entries } = launch(large("dom"));
  while (room.deadline) entries.push(...expireTurn(room, room.deadline));
  const tape = matchTape(room, entries);
  const fires = Array.from({ length: 54 }, (_, i) => ({
    at: [i % 30, Math.floor(i / 30)],
    remaining: 2,
    burned: 1,
  }));
  const last = tape.deltas.at(-1);
  tape.deltas[tape.deltas.length - 1] = { ...last, fires };
  assert.equal(
    Array.from(matchFrames(normalizeMatchTape(tape))).at(-1).fires.length,
    54,
  );
  // Wrong rosters and 3v3 on a compact footprint never load.
  const trim = (n) => ({
    ...tape,
    deltas: [
      {
        ...tape.deltas[0],
        seats: Object.fromEntries(
          Object.entries(tape.deltas[0].seats).slice(0, n),
        ),
      },
      ...tape.deltas.slice(1),
    ],
  });
  for (const n of [0, 2, 3, 5])
    assert.throws(() => normalizeMatchTape(trim(n)));
  const compact = makeArena({ mode: "hill" });
  assert.throws(() =>
    normalizeMatchTape({
      ...tape,
      initial: { ...tape.initial, board: compact },
    }),
  );
});

test("agents can create 3v3 privately and queue for it in hill, ctf and dom", () => {
  for (const mode of ["hill", "ctf", "dom"]) {
    const room = privateLobby({
      ...anyKit,
      name: "Six Pack",
      mode,
      teamSize: 3,
      humans: ["B1", "A3"],
    });
    assert.equal(room.state.board.size, "large");
    assert.deepEqual(
      room.state.seats.map((a) => a.id),
      six,
    );
    assert.equal(room.state.seats[4].control, "Human");
    for (const a of room.state.seats.slice(1))
      readySeat(room, a.id, a.control === "Agent");
    assert.equal(room.state.phase, "playing");
  }
  assert.throws(
    () => privateLobby({ ...anyKit, name: "Bo", humans: ["A3"] }),
    /A2, B2/,
  );
  assert.throws(
    () => privateLobby({ ...anyKit, name: "Bo", mode: "escort", teamSize: 3 }),
    /hill, dom and ctf/,
  );
  const entrant = {
    ...anyKit,
    name: "Bo",
    acceptPublic: true,
    model: { family: "Quill", tier: "small" },
  };
  for (const mode of ["hill", "ctf", "dom"]) {
    const pool = poolFor({ mode, teamSize: 3 });
    assert.equal(pool.size, 6);
    assert.ok(pool.ranked);
    assert.equal(
      registration({ ...entrant, mode, teamSize: 3 }).pool,
      mode + "3",
    );
  }
  assert.throws(() => poolFor({ mode: "escort", teamSize: 3 }), /3v3/);
  assert.equal(registration(entrant).pool, "hill");
  assert.equal(registration({ ...entrant, duel: true }).pool, "duel");
  const schema = (name) =>
    agentTools.find((t) => t.name === name).inputSchema.properties;
  assert.deepEqual(schema("join_queue").teamSize.enum, [1, 2, 3]);
  assert.deepEqual(schema("create_room").humans.items.enum, [
    ...six.slice(1),
    "A4",
    "A5",
    "A6",
    ...rosterFor("rumble", 12).slice(2),
  ]);
});

test("observations stay compact with six seats on a large map", (t) => {
  const size = (mode, teamSize) => {
    const { room } = launch(large(mode), { teamSize });
    const view = seatView(room, "A1");
    const again = seatView(room, "A1", { boardHash: view.boardHash });
    return { first: bytes(view), next: bytes(again) };
  };
  for (const mode of ["hill", "ctf", "dom"]) {
    const four = size(mode, 2),
      full = size(mode, 3);
    t.diagnostic(mode + " " + JSON.stringify({ four, six: full }));
    assert.ok(full.next - four.next < 3000);
  }
});

test("six-player publication titles stay within 60 characters", () => {
  const { room, entries } = launch(large("dom"));
  for (const seat of room.state.seats)
    seat.model = { family: "Extraordinary Courier Model", tier: "small" };
  for (const seat of room.state.seats) seat.rating = 1200;
  room.publicMatch = true;
  while (room.deadline) entries.push(...expireTurn(room, room.deadline));
  Object.assign(room.state, { winner: "A", score: { A: 75, B: 60 } });
  const { title } = agentPublication(room, matchTape(room, entries));
  assert.equal(title, "Extraordinary… +2 vs Extraordinary… +2 · A wins 75–60");
});

for (const name of ["hill", "duel", "ctf", "escort"])
  test(`a ${name} room and recording from before 3v3 behave as they did`, () => {
    const { lobby, midway, commands, order, tape } = old[name];
    assert.deepEqual(normalizeMatchTape(tape), tape);
    const timeless = ({ event, delta }) => {
      const { remaining, ...rest } = event ?? {};
      // The best carries came later, beside everything a recording has.
      const { lastEvent, bestCarry, ...patch } = delta;
      return { event: rest, delta: patch };
    };
    // The recording keeps the CTF words of its day. Its facts still hold.
    const words = (text) =>
      text
        ?.replace("Flag aboard", "Parcel aboard")
        .replace("banked a parcel", "captured the parcel");
    const recorded = tape.deltas.map((delta, i) => {
      const step = timeless({ delta, event: tape.events[i - 1] });
      for (const key of ["message", "announcement"])
        if (step.event[key]) step.event[key] = words(step.event[key]);
      return step;
    });
    const check = (room, plays, from) => {
      const played = [];
      for (const { seat, ...play } of plays)
        played.push(
          ...seatRequest(room, seat, true, "play", {
            ...play,
            revision: room.revision,
          }).deltas,
        );
      assert.equal(room.state.phase, "ended");
      const actual = JSON.parse(JSON.stringify(played.map(timeless)));
      assert.deepEqual(actual, recorded.slice(from));
    };

    const room = structuredClone(lobby);
    assert.ok(!("teamSize" in room));
    assert.equal(seatView(room, "host").duel, name === "duel");
    const { initial } = seatRequest(room, "host", false, "launch", {
      revision: room.revision,
    });
    // Dusty walked 4 back then. A match already under way keeps its stored pace.
    for (const a of [...room.state.seats, ...Object.values(initial.seats)])
      if (a.bot === "Dusty") {
        assert.equal(a.maxMoves, 6);
        a.maxMoves = 4;
        if (a.movesLeft) a.movesLeft = 4;
      }
    // Glock held 8 back then.
    for (const a of [...room.state.seats, ...Object.values(initial.seats)])
      if (a.weapon === "Glock") a.ammo = a.maxAmmo = 8;
    const opening = JSON.parse(JSON.stringify(timeless({ delta: initial })));
    assert.deepEqual(opening.delta, tape.deltas[0]);
    assert.equal(
      [room.state.activeSeat, ...room.state.nextSeats].join(" "),
      order[0],
    );
    check(room, commands, 1);

    const live = structuredClone(midway.room);
    live.deadline = Date.now() + 1e7;
    check(live, commands.slice(midway.commands), midway.entries);

    const again = structuredClone(lobby);
    const ids = again.state.seats.map((a) => a.id);
    seatRequest(again, "host", false, "configure", {
      revision: again.revision,
      brief: "Still the same room.",
    });
    assert.deepEqual(
      again.state.seats.map((a) => a.id),
      ids,
    );
    assert.deepEqual(again.keys, lobby.keys);
  });
