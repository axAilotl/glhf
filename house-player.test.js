import test from "node:test";
import assert from "node:assert/strict";
import { makeArena, newMap, normalizeArena } from "./arenas.js";
import { distance, has, offset, same } from "./board.js";
import { inside } from "./board-size.js";
import { kitProblem, tierLimit } from "./crew-rules.js";
import { seatSight } from "./field-guide.js";
import { gearFacts, isTeammateOnly } from "./gear-facts.js";
import { houseKit, housePlay, standStill } from "./house-player.js";
import { kitStats } from "./match-kit.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { lobbyState, seatRequest } from "./match-room.js";
import { objectiveHold } from "./modes/brief.js";
import { insideArea } from "./modes/rumble.js";
import { footprintFor, rosterFor } from "./roster.js";
import { random } from "./seed.js";
import { cardinal } from "./units.js";

const seatsFor = (mode, size, kits = {}) => {
  const rng = random(size);
  const seats = [];
  for (const id of rosterFor(mode, size)) {
    const mates = seats.filter((a) => a.team === id[0]);
    const kit = kits[id] ?? houseKit(mode, mates, { rng, alone: size === 1 });
    seats.push({ id, team: id[0], name: id, control: "Agent", ...kit });
  }
  return seats;
};
const boardFor = (mode, size, seed) =>
  makeArena(
    newMap({
      mode,
      seed,
      ...(size === 1
        ? { recipe: "packing", size: "compact" }
        : mode !== "escort" && { size: footprintFor(mode, size) }),
    }),
  );
// Hands the turn to one seat, fresh, wherever the match stands.
const turnOf = (s, id, change = {}) => {
  s.activeSeat = id;
  const a = s.seats.find((u) => u.id === id);
  Object.assign(a, { actionsLeft: 1, movesLeft: a.maxMoves, ...change });
  return a;
};
const steady = (sides) => Math.ceil(sides / 2);
function playTurn(s) {
  const { activeSeat, turnIndex } = s;
  const plays = [];
  while (s.phase === "playing" && s.turnIndex === turnIndex) {
    assert.equal(s.activeSeat, activeSeat);
    assert.ok(plays.length < 16, "a turn ends");
    const play = housePlay(s);
    plays.push(play);
    s = playMatch(s, play, undefined, false, steady).at(-1);
  }
  return { s, plays };
}

test("a computer robot plays every mode and size through the room", () => {
  const formats = {
    hill: [1, 2, 3],
    ctf: [2, 3],
    dom: [2],
    escort: [2],
    drill: [4],
    overtime: [5],
    flights: [2],
    rumble: [2, 12],
  };
  for (const [mode, list] of Object.entries(formats))
    for (const size of list) {
      const ids = rosterFor(mode, size);
      const room = lobbyState({
        board: boardFor(mode, size, 7),
        duel: size === 1,
        ...(mode !== "escort" && size > 1 && { teamSize: size }),
        hostSeat: null,
        controls: Object.fromEntries(ids.map((id) => [id, "Agent"])),
      });
      const send = (id, name, args) =>
        seatRequest(room, id, id !== "host", name, {
          revision: room.revision,
          ...args,
        });
      for (const { id, bot, weapon, utility } of seatsFor(mode, size)) {
        send(id, "loadout", { bot, weapon, utility });
        send(id, "ready");
      }
      send("host", "launch");
      let turn = 0,
        plays = 0;
      while (room.state.phase === "playing") {
        const { activeSeat, turnIndex } = room.state;
        plays = turn === turnIndex ? plays + 1 : 1;
        turn = turnIndex;
        assert.ok(plays < 16, `${mode} ${size}: a turn ends`);
        const play = housePlay(room.state, { salt: 3 });
        assert.notEqual(play.action, "swap");
        // The room refuses a play that is not legal.
        send(activeSeat, "play", play);
      }
      assert.ok(room.state.reason, `${mode} ${size} has a result`);
    }
});

test("its kits are legal, and nothing in them is without a use", () => {
  const rng = random(5);
  for (const [mode, size] of [
    ["hill", 1],
    ["ctf", 3],
    ["drill", 6],
    ["flights", 2],
    ["rumble", 12],
  ]) {
    const limit = tierLimit(mode, size);
    for (let i = 0; i < 40; i++) {
      const mates = [];
      for (const id of rosterFor(mode, size).filter((id) => id[0] === "A")) {
        const alone = size === 1 || mode === "rumble";
        const kit = houseKit(mode, mates, { rng, alone, limit });
        assert.equal(kitProblem(kit, mates, limit, mode), null);
        const { modes } = gearFacts[kit.utility];
        assert.ok(!modes || modes.includes(mode));
        assert.ok(!alone || !isTeammateOnly(kit.utility));
        if (kit.utility === "Nanoassembler")
          assert.ok(kitStats[kit.weapon].ammo);
        mates.push({ seat: id, ...kit });
      }
    }
  }
});

test("it never knows a hidden gate", () => {
  const start = createMatch(
    boardFor("flights", 2, 4),
    seatsFor("flights", 2),
    "A",
    { flightPlan: [0, 1, 2].map((gate) => ({ gate, other: (gate + 1) % 3 })) },
  );
  // Carrying before anything is posted is when the answer would pay most.
  turnOf(start, "A1", { parcel: true });
  start.mission.cases.A = null;
  const answers = [0, 1, 2].map((gate) => {
    const s = structuredClone(start);
    s.flightPlan[0] = { gate, other: (gate + 1) % 3 };
    return housePlay(s);
  });
  assert.deepEqual(answers[1], answers[0]);
  assert.deepEqual(answers[2], answers[0]);
  // The team that read the board does know, and only that team.
  start.mission.read = ["A"];
  assert.equal(seatSight(start, "A").mission.gate, 0);
  assert.equal(seatSight(start, "B").mission.gate, null);
  assert.equal(seatSight(start, "A").flightPlan, undefined);
  assert.equal(start.mission.gate, null);
  // It gets the same from a state that has been filtered already.
  assert.deepEqual(housePlay(seatSight(start, "A")), housePlay(start));
});

test("standing still is a legal play in any turn", () => {
  const s = createMatch(boardFor("hill", 2, 3), seatsFor("hill", 2));
  const next = playMatch(s, standStill()).at(-1);
  assert.equal(next.turnIndex, 2);
});

const drill = (kits) => {
  const s = createMatch(boardFor("drill", 4, 6), seatsFor("drill", 4, kits));
  Object.assign(s.mission, { charge: 3, gateOpen: true });
  s.parcel = null;
  return s;
};
const plainKits = {
  A1: { bot: "Overhead", weapon: "Boinger", utility: "Point Defense" },
  A2: { bot: "Dusty", weapon: "Glock", utility: "Bubble" },
  A3: { bot: "Tread", weapon: "Boomer", utility: "Bubble" },
  A4: { bot: "Otto", weapon: "Mortar", utility: "Bubble" },
};

test("Fire Drill: the carrier walks out and does not dawdle at the dock", () => {
  for (const from of [3, 7, 11]) {
    let s = drill(plainKits);
    const [x, y] = s.board.dock;
    s.seats.forEach((a, i) => (a.pos = [x, y + 2 + i]));
    Object.assign(turnOf(s, "A1"), { parcel: true, pos: [x + from, y] });
    for (let turns = 0; s.phase === "playing";) {
      if (s.activeSeat === "A1") assert.ok(++turns <= Math.ceil(from / 3) + 1);
      ({ s } = playTurn(s));
    }
    assert.equal(s.winner, "A", from + " tiles away");
  }
});

test("cargo that fell underfoot is picked up again", () => {
  const s = drill(plainKits);
  const a = turnOf(s, "A2", { pos: s.board.packageAt });
  s.parcel = a.pos;
  s.seats[0].pos = [...s.board.dock];
  s.seats[2].hp = s.seats[3].hp = 0;
  const { s: next } = playTurn(s);
  assert.equal(next.seats[1].parcel, true);
});

test("Last Bus: the parcel waits for a line that is on its way", () => {
  const s = createMatch(boardFor("escort", 2, 3), seatsFor("escort", 2));
  const [w, ...aboard] = s.workers;
  s.patrol = [];
  aboard.slice(0, 2).forEach((u) => {
    Object.assign(u, { aboard: true, pos: null });
    s.aboard++;
  });
  Object.assign(aboard[2], { hp: 0, pos: null });
  const mate = s.seats[1];
  Object.assign(w, { leader: mate.id, order: 1 });
  mate.pos = offset(
    w.pos,
    cardinal.find((d) => !has(s.board.walls, offset(w.pos, d))),
  );
  s.parcel = null;
  turnOf(s, "A1", { parcel: true, pos: s.dock });
  s.round = 10;
  assert.notEqual(housePlay(s).action, "dispatch");
  s.round = s.roundCap - 2;
  assert.equal(housePlay(s).action, "dispatch");
  s.round = 10;
  Object.assign(w, { hp: 0, pos: null, leader: null });
  assert.equal(housePlay(s).action, "dispatch");
});

test("Royal Rumble: a slow robot leaves a paying spot before it closes", () => {
  const s = createMatch(
    boardFor("rumble", 12, 4),
    seatsFor("rumble", 12, {
      A1: { bot: "Otto", weapon: "Glock", utility: "Bubble" },
    }),
  );
  const next = s.board.schedule[1];
  const [left, top, right, bottom] = next.keep;
  const out = ([x, y]) =>
    Math.max(left - x, x - right, 0) + Math.max(top - y, y - bottom, 0);
  const spots = s.board.zones.flatMap((z) => z.tiles);
  const far = spots.reduce((a, p) => (out(p) > out(a) ? p : a));
  s.round = next.start - 1;
  const { maxMoves } = turnOf(s, "A1", { pos: far });
  assert.ok(out(far) > maxMoves, "one turn is too late");
  assert.ok(insideArea(s.board, s.round, far), "it still pays");
  const { s: later } = playTurn(s);
  assert.ok(out(later.seats[0].pos) <= maxMoves);
});

test("a weapon with an area does not cost a teammate to hit two foes", () => {
  const s = createMatch(
    boardFor("hill", 2, 3),
    seatsFor("hill", 2, {
      A1: { bot: "Reboot", weapon: "Bass", utility: "Bubble" },
      A2: { bot: "Stampede", weapon: "Glock", utility: "Bubble" },
      B1: { bot: "Stampede", weapon: "Bass", utility: "Bubble" },
      B2: { bot: "Reboot", weapon: "Glock", utility: "Bubble" },
    }),
  );
  const [me, foe, mate, foe2] = s.seats;
  assert.equal(foe.team + mate.team + foe2.team, "BAB");
  const { board: b } = s;
  const clear = (p) =>
    inside(b, p) && ![b.walls, b.voids, s.crates].some((list) => has(list, p));
  const beside = (p) => cardinal.map((d) => offset(p, d)).filter(clear);
  const at = b.zones[0].tiles.find((p) => beside(p).length >= 3);
  Object.assign(turnOf(s, "A1", { movesLeft: 0 }), { pos: at });
  [mate.pos, foe.pos, foe2.pos] = beside(at);
  assert.ok(matchOptions(s).targets.use, "it could fire");
  assert.notEqual(housePlay(s).action, "use");
  mate.pos = b.pads.A[1];
  assert.equal(housePlay(s).action, "use");
});

// What the map editor saves: a generated board painted over by hand.
function painted(board, paint, n) {
  const rng = random(n);
  let b = board,
    painted = 0;
  for (let i = 0; i < 40; i++) {
    const c = structuredClone(b);
    const p = [0, 1].map((k) => Math.floor(rng() * [c.width, c.height][k]));
    if (rng() < 0.5) p.push(1);
    paint(c, p, rng);
    try {
      b = normalizeArena(c);
      painted++;
    } catch {
      // The editor refuses this one too.
    }
  }
  assert.ok(painted > 5);
  return b;
}
test("it keeps moving on boards from the map editor", () => {
  const run = (p) => [0, 1, 2].map((i) => [p[0] + i, ...p.slice(1)]);
  const paints = {
    walls: (b, p) => b.walls.push(p),
    crates: (b, p) => b.crates.push(p),
    rubble: (b, p) => (b.rubble = [...(b.rubble ?? []), ...run(p)]),
    belts: (b, p, rng) =>
      (b.belts = [
        ...(b.belts ?? []),
        ...run(p).map((at) => ({
          at,
          dir: ["north", "east", "south", "west"][Math.floor(rng() * 4)],
        })),
      ]),
  };
  for (const [i, [mode, kind]] of [
    ["hill", "belts"],
    ["dom", "rubble"],
    ["ctf", "walls"],
    ["escort", "crates"],
  ].entries()) {
    const board = painted(boardFor(mode, 2, 11 + i), paints[kind], i);
    let s = createMatch(board, seatsFor(mode, 2));
    const still = {};
    while (s.phase === "playing") {
      const a = s.seats.find((u) => u.id === s.activeSeat);
      const placed =
        a.flag ||
        a.parcel ||
        a.stun ||
        !a.actionsLeft ||
        objectiveHold(s, a) ||
        s.seats.some((u) => u !== a && u.pos && distance(u.pos, a.pos) < 3) ||
        board.zones.some((z) => has(z.tiles, a.pos));
      const turn = playTurn(s);
      s = turn.s;
      still[a.id] =
        !placed && turn.plays[0].action === "wait" ? (still[a.id] ?? 0) + 1 : 0;
      assert.ok(still[a.id] < 4, `${mode} ${kind}: ${a.id} stands still`);
    }
    assert.ok(s.reason);
  }
});

test("walls all around a goal leave it a way to go", () => {
  const s = createMatch(boardFor("hill", 2, 3), seatsFor("hill", 2));
  // No path is left at all, which no saved map allows.
  const { tiles } = s.board.zones[0];
  const ring = tiles
    .flatMap((p) => cardinal.map((d) => offset(p, d)))
    .filter((p) => !has(tiles, p));
  s.board = { ...s.board, walls: [...s.board.walls, ...ring, ...tiles] };
  s.crates = [];
  const { s: next, plays } = playTurn(s);
  assert.equal(plays[0].action, "move_path");
  assert.ok(!same(next.seats[0].pos, s.seats[0].pos));
});
