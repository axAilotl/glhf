// Royal Rumble's rules, on real boards and through real rooms.
import test from "node:test";
import assert from "node:assert/strict";
import { anyKit, readySeat } from "./any-kit.js";
import { makeArena } from "./arenas.js";
import { atFloor, has } from "./board.js";
import { localBooth } from "./broadcast.js";
import { bots, weapons } from "./catalog.js";
import { freeUtilities } from "./crew-rules.js";
import { customBots } from "./drives.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { deciding } from "./match-outcome.js";
import { lobbyState, seatRequest, seatView } from "./match-room.js";
import { studyMatch } from "./match-study.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import {
  operationBrief,
  operationGoals,
  operationStatus,
} from "./modes/brief.js";
import { operationClose } from "./modes/operations.js";
import { closing, insideArea, openZones, stillIn } from "./modes/rumble.js";
import { stillToAct } from "./objective-status.js";
import { footprintFor, rosterFor, turnOrder } from "./roster.js";
import { random } from "./seed.js";
import { sessionRounds } from "./session-rules.js";

const json = (value) => JSON.parse(JSON.stringify(value));
const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
const map = (n, seed = 4) =>
  makeArena({ mode: "rumble", size: footprintFor("rumble", n), seed });
function start(n, { opener = "A", weapon = "Glock" } = {}) {
  const seats = rosterFor("rumble", n).map((id) => ({
    ...anyKit,
    id,
    team: id[0],
    name: id,
    weapon,
    control: "Agent",
  }));
  return createMatch(map(n), seats, opener);
}
const get = (s, id) => s.seats.find((a) => a.id === id);
// The seat with the last turn of a round that everybody is still in.
const closer = (n, opener, round) => {
  const order = turnOrder("rumble", n, opener, 1);
  return order.at(n > 2 ? (round + n - 2) % n : -1);
};
// The same match with some seats changed, as the last seat of a round starts
// its turn. By default everyone stands on its return tile for the last stage.
function late(s, round, changes = {}) {
  const next = structuredClone(s);
  const n = s.seats.length;
  next.round = round;
  next.turnIndex = round * n;
  next.activeSeat = closer(n, s.opener, round);
  next.nextSeats = [];
  for (const a of next.seats) {
    a.pos = s.board.returns[a.team].at(-1)[0];
    Object.assign(a, { actionsLeft: 1, movesLeft: a.maxMoves }, changes[a.id]);
  }
  return next;
}
const wait = (s) => playMatch(s, { action: "wait" }).at(-1);
const corner = [0, 0];
const down = { hp: 0, pos: null };
const out = { ...down, redeploys: 0, knockouts: 4, out: true };
const spot = (s, i, k = 0) => s.board.zones[i].tiles[k];
const places = (s) => s.seats.map((a) => a.place);

test("every size from two to twelve starts, and nothing else does", () => {
  for (let n = 2; n <= 12; n++) {
    const s = start(n);
    assert.equal(s.seats.length, n);
    assert.deepEqual(Object.values(s.score), Array(n).fill(0));
    assert.equal(s.zoneIndex, null);
    assert.equal(s.mission, undefined);
    for (const a of s.seats) {
      assert.deepEqual([a.redeploys, a.knockouts, a.out], [3, 0, false]);
      assert.deepEqual(a.pos, s.board.pads[a.team][0]);
    }
  }
  const s = start(5);
  assert.throws(() => createMatch(s.board, s.seats.slice(0, 1)), /seat/);
  assert.throws(() => createMatch(s.board, s.seats, "F"), /opener/);
  assert.throws(() => createMatch(map(2), s.seats), /Fill every seat/);
  const hill = createMatch(makeArena({ mode: "hill", seed: 1 }), [
    ...["A1", "B1", "A2", "B2"].map((id) => ({
      ...anyKit,
      id,
      team: id[0],
      name: id,
    })),
  ]);
  for (const key of ["redeploys", "knockouts", "out"])
    assert.ok(!Object.hasOwn(hill.seats[0], key));
  assert.throws(() => operationClose({ mode: "picnic" }), /picnic/);
});

test("a robot comes back three times and is out on its fourth knock-out", () => {
  let s = start(3);
  for (let ko = 1; ko <= 4; ko++) {
    const round = 5 + ko;
    s = wait(late(s, 5, { B1: { ...get(s, "B1"), pos: corner } }));
    // Round 5 closes on the whole floor, so the corner is still safe.
    assert.equal(get(s, "B1").knockouts, ko - 1);
    s = wait(late(s, round, { B1: { ...get(s, "B1"), pos: corner } }));
    assert.deepEqual(s.lastEvent.closed, ["B1"]);
    assert.equal(s.lastEvent.disabled, undefined);
    assert.equal(get(s, "B1").knockouts, ko);
    assert.equal(get(s, "B1").out, ko === 4);
    // A redeploy is only spent as it comes back, at the start of its turn.
    if (s.activeSeat !== "B1")
      assert.equal(get(s, "B1").redeploys, ko === 4 ? 0 : 4 - ko);
    while (s.activeSeat !== "B1" && ko < 4) s = wait(s);
    if (ko === 4) break;
    const b = get(s, "B1");
    assert.equal(b.redeploys, 3 - ko);
    assert.equal(b.hp, b.maxHP);
    assert.equal(b.actionsLeft, 0);
    assert.ok(insideArea(s.board, s.round + 1, b.pos));
  }
  assert.equal(get(s, "B1").place, 3);
  assert.equal(s.phase, "playing");
  // Its turns are gone, and everybody else keeps the order.
  const seen = [];
  while (seen.length < 6) {
    assert.ok(!s.nextSeats.includes("B1"));
    assert.ok(!stillToAct(s, "B1"));
    seen.push(s.activeSeat);
    s = wait(s);
  }
  assert.ok(!seen.includes("B1"));
  for (const id of ["A1", "C1"])
    assert.equal(seen.filter((x) => x === id).length, 3);
});

test("ground that closes takes shielded and stunned robots", () => {
  const s = late(start(4), 6, {
    A1: { pos: corner, shield: 2, shieldHP: 2 },
    B1: { pos: [1, 0], stun: 2 },
    // A robot that is already down is not knocked out again.
    C1: { ...down, knockouts: 1 },
  });
  const next = wait(s);
  assert.deepEqual(next.lastEvent.closed, ["A1", "B1"]);
  assert.equal(next.lastEvent.shieldHits, undefined);
  assert.deepEqual(
    next.seats.map((a) => a.knockouts),
    [1, 1, 1, 0],
  );
  assert.equal(get(next, "A1").shield, 0);
  // Closed ground stays open to walk on until the round closes.
  const walker = late(start(4), 11, {});
  const me = get(walker, walker.activeSeat);
  const [left, , , bottom] = walker.board.schedule[1].keep;
  me.pos = [left, bottom];
  assert.ok(!insideArea(walker.board, 11, me.pos));
  assert.ok(matchOptions(walker).routes.length > 0);
});

test("each open spot pays the one robot on it", () => {
  const s = start(5);
  const at = (round, changes) => wait(late(s, round, changes));
  // Two spots pay in one round, a shared one pays nobody.
  let next = at(5, {
    A1: { pos: spot(s, 0) },
    B1: { pos: spot(s, 1) },
    C1: { pos: spot(s, 2) },
    D1: { pos: spot(s, 2, 1) },
  });
  assert.deepEqual(next.score, { A: 1, B: 1, C: 0, D: 0, E: 0 });
  // A closed spot pays nobody, and the robot on it goes down.
  const shut = [...s.board.zones.keys()].find(
    (i) => !openZones({ ...s, round: 6 }).includes(i),
  );
  next = at(6, { A1: { pos: spot(s, shut) }, B1: { pos: spot(s, 0) } });
  assert.deepEqual(next.score, { A: 0, B: 1, C: 0, D: 0, E: 0 });
  assert.deepEqual(next.lastEvent.closed, ["A1"]);
  // The goals say so ahead of the close, and until when each spot pays.
  const goals = operationGoals(late(s, 5, { B1: { pos: spot(s, shut) } }), "A");
  assert.equal(goals.length, 5);
  assert.equal(goals[shut].paysIfClosedNow, "B");
  assert.equal(goals[shut].paysThroughRound, 5);
  assert.equal(goals[0].paysThroughRound, 15);
  assert.equal(operationGoals(late(s, 11), "A").length, 1);
});

test("a stage is announced two rounds before it closes", () => {
  const s = start(4);
  assert.equal(closing(s), null);
  let next = wait(late(s, 3));
  const row = s.board.schedule[1];
  assert.equal(closing(next), next.board.schedule[1]);
  const [left, top, right, bottom] = row.keep;
  assert.ok(
    next.lastEvent.announcement.includes(
      `Closing from the end of R6 · x ${left} to ${right}, y ${top} to ${bottom} stays open`,
    ),
  );
  const { area, stillIn: left_ } = operationBrief(next, get(next, "A1"));
  assert.deepEqual(area, {
    stage: 1,
    stages: 3,
    open: s.board.schedule[0].keep,
    next: { fromRoundClose: 6, open: row.keep },
  });
  assert.equal(left_, 4);
  assert.match(operationStatus(next), /^4 in · 3 spots · closes R6$/);
  next = wait(late(s, 4));
  assert.equal(next.lastEvent.announcement, undefined);
  // The next area is a fact of the round, never of what was played.
  assert.deepEqual(next.board.schedule, map(4).schedule);
  assert.equal(closing(late(s, 12)), null);
});

test("the last robot standing wins, by a hit or as the round closes", () => {
  const s = start(3);
  // By a hit, with rounds to go and the fewest points.
  const [x, y] = get(late(s, 6), "C1").pos;
  const near = [x + 1, y];
  const hit = late(s, 6, {
    A1: out,
    B1: { pos: near, hp: 1, redeploys: 0, knockouts: 3 },
  });
  hit.seats[0].place = 3;
  hit.activeSeat = "C1";
  hit.score = { A: 5, B: 3, C: 0 };
  const end = playMatch(hit, { action: "use", target: near }).at(-1);
  assert.equal(end.phase, "ended");
  assert.deepEqual([end.winner, end.reason], ["C", "Last robot standing."]);
  assert.deepEqual(places(end), [3, 2, 1]);
  assert.equal(end.round, 6);
  assert.equal(end.activeSeat, null);

  // As the round closes, and that round still pays.
  const close = late(s, 6, {
    A1: { pos: corner, redeploys: 0, knockouts: 3 },
    B1: { pos: [1, 0], redeploys: 0, knockouts: 3 },
    C1: { pos: spot(s, 0) },
  });
  close.score = { A: 2, B: 4, C: 0 };
  const last = wait(close);
  assert.deepEqual([last.winner, last.reason], ["C", "Last robot standing."]);
  assert.equal(last.score.C, 1);
  assert.deepEqual(last.lastEvent.closed, ["A1", "B1"]);
  // Both went out together, so points place them.
  assert.deepEqual(places(last), [3, 2, 1]);

  // A robot that waits to come back is still in, so it can win too.
  const waiting = late(s, 6, {
    A1: { ...down, knockouts: 1 },
    B1: { ...out, place: 3 },
    C1: { pos: corner, redeploys: 0, knockouts: 3 },
  });
  waiting.activeSeat = "C1";
  assert.equal(wait(waiting).winner, "A");
});

test("when the last robots go out together, their points decide", () => {
  const s = start(4);
  const fall = (score, knockouts = [3, 3, 3]) => {
    const edge = (k) => ({
      pos: [k, 0],
      redeploys: 0,
      knockouts: knockouts[k],
    });
    const now = late(s, 6, {
      A1: edge(0),
      B1: edge(1),
      C1: edge(2),
      D1: { ...out, place: 4 },
    });
    // The last seat of round 6 has to be one that is still in.
    now.activeSeat = "A1";
    now.score = score;
    const end = wait(now);
    assert.equal(end.phase, "ended");
    assert.equal(stillIn(end).length, 0);
    return [end.winner, end.reason, places(end)];
  };
  const together = "The last robots went out together. ";
  assert.deepEqual(fall({ A: 1, B: 3, C: 2, D: 9 }), [
    "B",
    together + "Most points.",
    [3, 1, 2, 4],
  ]);
  assert.deepEqual(fall({ A: 2, B: 2, C: 1, D: 9 }), [
    "draw",
    together + "Equal points and times knocked out.",
    [1, 1, 3, 4],
  ]);
  // The rule for level points reads knock-outs, however they came about.
  assert.deepEqual(fall({ A: 2, B: 2, C: 1, D: 9 }, [3, 2, 3]), [
    "B",
    together + "Tied points. Knocked out fewer times.",
    [2, 1, 3, 4],
  ]);
});

test("at the round cap the points of whoever is left decide", () => {
  const s = start(5);
  const finish = (score, changes) => {
    const now = late(s, 15, { E1: { ...out, place: 5 }, ...changes });
    now.activeSeat = "D1";
    now.score = score;
    const end = wait(now);
    assert.equal(end.phase, "ended");
    assert.equal(end.round, 15);
    return [end.winner, end.reason, places(end)];
  };
  // E has the most points and is out, so it stays below everybody still in.
  assert.deepEqual(finish({ A: 1, B: 4, C: 0, D: 2, E: 9 }), [
    "B",
    "Most points among the robots still in.",
    [3, 1, 4, 2, 5],
  ]);
  assert.deepEqual(
    finish({ A: 4, B: 4, C: 0, D: 0, E: 9 }, { B1: { knockouts: 1 } }),
    ["A", "Tied points. Knocked out fewer times.", [1, 2, 3, 3, 5]],
  );
  assert.deepEqual(finish({ A: 4, B: 4, C: 4, D: 0, E: 9 }), [
    "draw",
    "Equal points and times knocked out.",
    [1, 1, 1, 4, 5],
  ]);
  // The last round pays before the match ends.
  assert.equal(
    finish({ A: 3, B: 3, C: 0, D: 0, E: 9 }, { B1: { pos: spot(s, 0) } })[0],
    "B",
  );
  const now = late(s, 15, { E1: { ...out, place: 5 } });
  now.score = { A: 3, B: 2, C: 0, D: 0, E: 9 };
  assert.ok(deciding(now));
  now.score = { A: 5, B: 2, C: 0, D: 0, E: 5 };
  assert.ok(!deciding(now));
});

test("two players keep one order and more take turns to open", () => {
  const orders = (n, opener) => {
    let s = start(n, { opener });
    const seen = [];
    while (seen.length < n * 3) {
      seen.push(s.activeSeat[0]);
      s = wait(s);
    }
    return seen.join("").match(RegExp(`.{${n}}`, "g"));
  };
  assert.deepEqual(orders(2, "B"), ["BA", "BA", "BA"]);
  assert.deepEqual(orders(3, "B"), ["BCA", "CAB", "ABC"]);
  assert.deepEqual(orders(5, "E"), ["EABCD", "ABCDE", "BCDEA"]);
  // Two players play to the end like everybody else.
  const s = start(2);
  const end = wait(
    late(s, 11, { A1: { pos: corner, redeploys: 0, knockouts: 3 } }),
  );
  assert.deepEqual([end.winner, end.reason], ["B", "Last robot standing."]);
  assert.deepEqual(places(end), [2, 1]);
});

// Whoever plays, from the seat in play to the end of a number of turns.
function turns(s, count, between = (x) => x) {
  const seen = [s.activeSeat[0]];
  while (seen.length < count) {
    const next = s.nextSeats[0];
    s = between(wait(s), seen.length);
    assert.equal(s.activeSeat, next, "nextSeats told who follows");
    seen.push(s.activeSeat[0]);
  }
  return seen.join("");
}

test("nobody plays twice in a row once seats are out", () => {
  // Everybody but these is out as round 1 begins.
  const only = (n, ...ids) => {
    const s = structuredClone(start(n));
    for (const a of s.seats)
      if (!ids.includes(a.id)) Object.assign(a, out, { place: n });
    s.nextSeats = ids.filter((id) => id !== s.activeSeat);
    return s;
  };
  for (const n of [3, 4, 7, 12])
    assert.equal(turns(only(n, "A1", "B1"), 14), "AB".repeat(7), `${n} seats`);
  // Among the ones still in, the opening moves on one robot each round.
  assert.equal(
    turns(only(4, "A1", "B1", "D1"), 12),
    "ABD" + "BDA" + "DAB" + "ABD",
  );
  assert.equal(turns(only(12, "A1", "F1", "H1"), 9), "AFH" + "FHA" + "HAF");

  // Whoever goes out, and whenever, the robots left go on taking turns.
  for (const n of [3, 4, 5])
    for (const opener of rosterFor("rumble", n))
      for (const lost of rosterFor("rumble", n))
        for (let turn = 2; turn <= 2 * n; turn++) {
          let s = start(n, { opener: opener[0] });
          const left = new Set(s.seats.map((a) => a.id));
          const go = (id) => {
            left.delete(id);
            Object.assign(get(s, id), out, { place: left.size + 1 });
          };
          let last;
          for (let i = 1; i < 30 && s.round < 5; i++) {
            const waits = s.seats.filter(
              (a) => a.id !== s.activeSeat && !a.out,
            );
            // As a robot plays, one of the others goes out for good.
            if (i >= turn && waits.length > 1)
              go(
                (waits.find((a) => a.id === lost) ?? waits[i % waits.length])
                  .id,
              );
            last = s.activeSeat;
            s = wait(s);
            assert.ok(left.has(s.activeSeat));
            assert.notEqual(
              s.activeSeat,
              last,
              `${n} ${opener} ${lost} ${turn}`,
            );
            assert.ok(stillToAct(s, s.activeSeat));
          }
        }
});

test("the last two each get one turn a round when ground closes on a third", () => {
  // A1, B1, C1 is the order of round 6 here, and round 7 would open with B1.
  const s = late(start(3), 6, {
    B1: { pos: corner, redeploys: 0, knockouts: 3 },
  });
  s.activeSeat = "C1";
  const next = wait(s);
  assert.deepEqual(next.lastEvent.closed, ["B1"]);
  assert.equal(turns(next, 6), "ACACAC");
});

test("a round tells apart who has played from who has not", () => {
  const s = structuredClone(start(4));
  Object.assign(get(s, "C1"), out, { place: 4 });
  const states = [s];
  while (states.length < 9) states.push(wait(states.at(-1)));
  for (const [i, now] of states.entries()) {
    const rest = states
      .slice(i)
      .filter((x) => x.round === now.round)
      .map((x) => x.activeSeat);
    if (now.round < 3)
      assert.deepEqual(
        now.seats.filter((a) => stillToAct(now, a.id)).map((a) => a.id),
        rest.sort(),
      );
  }
});

test("a robot with nowhere to land waits, stays in and keeps its redeploy", () => {
  const s = start(3);
  const full = late(s, 11, { A1: { ...down, knockouts: 1, redeploys: 3 } });
  full.opener = "B"; // B, C, A would open round 1. Round 12 opens with A.
  full.activeSeat = closer(3, "B", 11);
  const [left, top, right, bottom] = s.board.schedule[2].keep;
  const taken = full.seats.filter((a) => a.pos).map((a) => a.pos);
  for (let x = left; x <= right; x++)
    for (let y = top; y <= bottom; y++)
      for (const z of [0, 1])
        if (
          !has(taken, atFloor([x, y], z)) &&
          !has(full.crates, atFloor([x, y], z))
        )
          (full.crates.push(atFloor([x, y], z)), full.crateHP.push(3));
  let next = full;
  while (next.round < 13) {
    assert.notEqual(next.activeSeat, "A1");
    next = wait(next);
  }
  const a = get(next, "A1");
  assert.deepEqual([a.pos, a.hp, a.redeploys, a.out], [null, 0, 3, false]);
  assert.equal(stillIn(next).length, 3);
  // It never lands on ground that is about to close to get around that.
  assert.equal(next.lastEvent.respawn, undefined);
  // With room again it comes back at once.
  next = { ...next, crates: [], crateHP: [] };
  while (next.activeSeat !== "A1") next = wait(next);
  assert.equal(get(next, "A1").redeploys, 2);
  assert.ok(insideArea(next.board, 15, get(next, "A1").pos));
});

test("nothing that takes a robot off the board upsets the closing area", () => {
  // Only a robot that is up and on the board can be on closed ground. One that
  // is down has no tile, and one stunned until later still falls.
  const s = late(start(4), 11, {
    A1: { ...down, knockouts: 2, redeploys: 1 },
    B1: { ...out, place: 4 },
    C1: { pos: corner, stun: 1, redeploys: 0, knockouts: 3 },
  });
  s.activeSeat = "D1";
  const next = wait(s);
  assert.deepEqual(next.lastEvent.closed, ["C1"]);
  assert.equal(get(next, "C1").place, 3);
  assert.equal(next.phase, "playing");
  assert.deepEqual(
    next.seats.map((a) => a.out),
    [false, true, true, false],
  );
});

test("a session of other modes refuses a rumble in clear words", () => {
  assert.throws(() => sessionRounds([{ mode: "rumble" }], 2), /Royal Rumble/);
  assert.throws(() => makeArena({ mode: "picnic" }));
});

// Plays through a room, as players do, and returns what it would publish.
const chassis = [...bots, ...customBots];
function open(n, seed, kitFor) {
  const board = map(n, seed);
  const ids = rosterFor("rumble", n);
  const room = lobbyState({
    generate: { mode: "rumble", seed },
    teamSize: n,
    opener: "A",
    hostSeat: null,
    controls: Object.fromEntries(ids.map((id) => [id, "Agent"])),
  });
  assert.deepEqual(room.state.board, board);
  for (const [i, id] of ids.entries()) {
    seatRequest(room, id, true, "loadout", {
      revision: room.revision,
      ...kitFor(i),
    });
    readySeat(room, id, true);
  }
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  const entries = [{ delta: initial }];
  const play = (args) =>
    entries.push(
      ...seatRequest(room, room.state.activeSeat, true, "play", {
        revision: room.revision,
        ...args,
      }).deltas,
    );
  return { room, entries, play };
}
// Gear for teammates alone cannot be chosen here.
const utilities = freeUtilities("rumble");
function randomMatch(n, seed) {
  const rng = random(seed * 977 + n);
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const { room, entries, play } = open(n, seed, (i) => ({
    bot: chassis[(i * 5 + seed) % chassis.length],
    weapon: weapons[(i + seed) % weapons.length],
    utility: utilities[(i + seed) % utilities.length],
  }));
  while (room.state.phase === "playing") {
    const { options, field } = seatView(room, room.state.activeSeat);
    const acts = Object.entries(options.targets).filter(
      ([key, list]) => !["wait", "swap"].includes(key) && list.length,
    );
    const goal = field.objectives.find((g) => g.route && g.walk > 0);
    const dice = rng();
    if (acts.length && dice < 0.6) {
      const [action, targets] = pick(acts);
      play({ action, target: pick(targets) });
    } else if (goal && dice < 0.9)
      play({
        action: "move_path",
        steps: goal.route.steps,
        allowSprint: goal.route.allowSprint,
      });
    else play({ action: "wait" });
    const { seats, round, roundCap } = room.state;
    assert.ok(round <= roundCap);
    for (const a of seats) {
      assert.equal(!a.hp, !a.pos);
      if (a.out) assert.ok(!a.hp && !a.redeploys && a.knockouts === 4);
      else assert.ok(a.redeploys + a.knockouts >= 3);
    }
  }
  return { room, entries };
}

for (const n of [2, 3, 5, 8, 12])
  test(`a random match of ${n} plays to the end and records`, () => {
    const { room, entries } = randomMatch(n, 6);
    const s = room.state;
    const tape = json(matchTape(room, entries));
    const clean = normalizeMatchTape(tape);
    assert.deepEqual(clean.deltas, tape.deltas);
    assert.deepEqual(clean.events, tape.events);
    const frames = [...matchFrames(clean)];
    assert.deepEqual(frames.at(-1).seats, json(s.seats));
    // Everybody has a place, and the winner is the only one in first.
    assert.ok(places(s).every((p) => p >= 1 && p <= n));
    const first = s.seats.filter((a) => a.place === 1);
    if (s.winner === "draw") assert.ok(first.length > 1);
    else
      assert.deepEqual(
        first.map((a) => a.team),
        [s.winner],
      );
    for (const a of s.seats)
      if (a.out) for (const b of stillIn(s)) assert.ok(a.place > b.place);
    // What reads a finished match reads this one too.
    studyMatch(clean);
    localBooth(frames);
    assert.ok(tape.events.length < 4096 && bytes(tape) < 3_000_000);
  });

test("the busiest twelve-seat rumble fits every recording limit", (t) => {
  // Dusty takes the most steps of any chassis, and every step is a play with
  // the longest note. The first rounds measure what the whole match may take.
  const text = (n) => "荷".repeat(n);
  const { room, entries, play } = open(12, 6, (i) => ({
    ...anyKit,
    weapon: ["Flamer", "Mortar", "Arc"][i % 3],
  }));
  const rounds = 2;
  while (room.state.round <= rounds) {
    const { activeSeat: id, turnIndex } = room.state;
    const say = (args) => seatRequest(room, id, true, "say", args);
    say({ text: text(160), channel: "All" });
    const act = (args) => play({ note: text(180), ...args });
    for (let i = 0; i < 6; i++) act({ action: "swap" });
    for (let i = 0; room.state.turnIndex === turnIndex; i++) {
      const steps = seatView(room, id).options.routes.filter(
        (r) => r.cost === 1 && !r.fallDamage,
      );
      if (steps.length)
        act({
          action: "move_path",
          steps: steps[(turnIndex + i) % steps.length].steps,
          allowSprint: true,
        });
      else act({ action: "wait" });
    }
  }
  const { roundCap } = room.state;
  const tape = matchTape(room, entries);
  const share = roundCap / rounds;
  t.diagnostic(
    JSON.stringify({
      events: tape.events.length * share,
      tape: bytes(tape) * share,
      room: bytes(room) * share,
    }),
  );
  assert.ok(12 * roundCap <= 216);
  assert.ok(tape.events.length * share <= 4096);
  assert.ok(bytes(tape) * share < 3_000_000);
  assert.ok(bytes(room) * share < 2_000_000);
});

test("a rematch keeps the seats and lets the next side open", () => {
  const { room } = randomMatch(3, 2);
  seatRequest(room, "host", false, "rematch", { revision: room.revision });
  assert.equal(room.opener, "B");
  assert.deepEqual(
    room.state.seats.map((a) => a.id),
    ["A1", "B1", "C1"],
  );
});
