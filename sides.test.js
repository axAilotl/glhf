import test from "node:test";
import assert from "node:assert/strict";
import { matchModes } from "./arenas.js";
import { returnMarks } from "./match-return.js";
import { isCoop, isRumble, isScenario } from "./modes/scenarios.js";
import { scoreZones } from "./modes/zones.js";
import {
  formatName,
  formatProblem,
  matchUp,
  rosterFor,
  rumbleSizes,
  seatShapes,
  sidesOf,
  sizeFor,
  sizesFor,
  teamSizeOf,
  turnOrder,
} from "./roster.js";

test("a rumble seats one robot a side and is a scenario", () => {
  assert.ok(isRumble("rumble"));
  assert.ok(!isRumble("hill") && isScenario("rumble") && !isCoop("rumble"));
  assert.equal(matchModes.rumble, "Royal Rumble");
  assert.deepEqual(rumbleSizes, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  for (const n of rumbleSizes) {
    const ids = rosterFor("rumble", n);
    assert.equal(ids.length, n);
    assert.deepEqual(
      ids.map((id) => id[0]),
      sidesOf("rumble", n),
    );
    assert.ok(ids.every((id) => /^[A-L]1$/.test(id) && seatShapes[id]));
    assert.equal(sizeFor("rumble", n), n);
  }
  assert.deepEqual(rosterFor("rumble", 3), ["A1", "B1", "C1"]);
  for (const [mode, seats, size] of [
    ["hill", 6, 3],
    ["ctf", 2, 1],
    ["escort", 2, 2],
    ["drill", 5, 5],
  ]) {
    assert.deepEqual(sidesOf(mode, seats), ["A", "B"]);
    assert.equal(sizeFor(mode, seats), size);
  }
  assert.deepEqual(sizesFor("rumble"), rumbleSizes);
  assert.deepEqual(sizesFor("overtime"), [4, 5, 6]);
  assert.deepEqual(sizesFor("dom"), [1, 2, 3]);
});

// rumble.test.js covers the rounds after it.
test("any side can open a rumble, and the others follow", () => {
  const order = (n, opener) => turnOrder("rumble", n, opener, 1).join(" ");
  assert.equal(order(2, "B"), "B1 A1");
  assert.equal(order(3, "A"), "A1 B1 C1");
  assert.equal(order(3, "C"), "C1 A1 B1");
  assert.equal(order(12, "L"), "L1 A1 B1 C1 D1 E1 F1 G1 H1 I1 J1 K1");
});

test("rumble sizes and names", () => {
  assert.equal(teamSizeOf({ mode: "rumble" }), 4);
  assert.equal(teamSizeOf({ board: { mode: "rumble" }, teamSize: 12 }), 12);
  assert.equal(teamSizeOf({ mode: "rumble", teamSize: 2, duel: false }), 2);
  for (const bad of [{ teamSize: 1 }, { teamSize: 13 }, { duel: true }])
    assert.throws(() => teamSizeOf({ mode: "rumble", ...bad }), /2 to 12/);
  for (const [size, room] of [
    ["compact", 4],
    ["large", 8],
    ["grand", 12],
  ]) {
    const board = { mode: "rumble", size };
    assert.equal(formatProblem(board, room), null);
    assert.ok(formatProblem(board, room + 1));
    assert.match(formatProblem(board, 1), /2 to 12/);
  }
  assert.equal(formatName("rumble", 12), "12P rumble");
  const seats = rosterFor("rumble", 12).map((id, i) => ({
    team: id[0],
    name: "A rather long callsign " + i,
  }));
  assert.equal(
    matchUp({ mode: "rumble", seats: seats.slice(0, 2) }),
    "A rather long … vs A rather long …",
  );
  assert.equal(matchUp({ mode: "rumble", seats }), "A rather long… +11");
});

// Ground with one robot of each named team on it.
const site = (x, teams = "") => ({
  zone: { tiles: [...teams].map((_, i) => [x, i]) },
  seats: [...teams].map((team, i) => ({
    id: team + (i + 1),
    team,
    hp: 5,
    pos: [x, i],
  })),
});
function close(mode, score, sites, { round = 10, owners } = {}) {
  const made = sites.map((teams, x) => site(x, teams));
  const s = {
    mode,
    round,
    roundCap: 10,
    score: { ...score },
    zoneIndex: 0,
    owners: owners ?? made.map(() => null),
    seats: made.flatMap((m) => m.seats),
    board: { zones: made.map((m) => m.zone) },
  };
  return [scoreZones(s), s.score];
}

test("two sides close a round with the results and words they always had", () => {
  const cap = "Ahead at the round cap.",
    level = "Equal points and final control.";
  assert.deepEqual(close("hill", { A: 1, B: 3 }, [""])[0], ["B", cap]);
  assert.deepEqual(close("hill", { A: 3, B: 1 }, [""])[0], ["A", cap]);
  assert.deepEqual(close("hill", { A: 2, B: 2 }, ["AB"])[0], ["draw", level]);
  for (const team of ["A", "B"]) {
    const behind = { A: 2, B: 2, [team]: 1 };
    assert.deepEqual(close("hill", behind, [team])[0], [
      team,
      "Tied points. Sole control of the final meeting.",
    ]);
    assert.deepEqual(close("dom", behind, [team, "", ""])[0], [
      team,
      "Tied points. More paying branches at the buzzer.",
    ]);
    const ahead = { A: 0, B: 0, [team]: 3 };
    assert.deepEqual(close("hill", ahead, [""], { round: 8 })[0], [
      team,
      "Uncatchable lead.",
    ]);
    assert.equal(close("hill", ahead, [""], { round: 7 })[0], undefined);
    assert.equal(close("dom", ahead, [""], { round: 9 })[0], undefined);
  }
});

test("any number of sides share the same close", () => {
  const score = { A: 0, B: 4, C: 4, D: 3, L: 4 };
  // L is paid to break away, and D's point only brings it level with B and C.
  assert.deepEqual(close("dom", score, ["L", "D"]), [
    ["L", "Ahead at the round cap."],
    { A: 0, B: 4, C: 4, D: 4, L: 5 },
  ]);
  // A holds most ground at the buzzer, but only level leaders are compared.
  assert.deepEqual(
    close("dom", { A: 0, B: 4, C: 4, D: 3 }, ["A", "A", "D"])[0],
    ["D", "Tied points. More paying branches at the buzzer."],
  );
  assert.deepEqual(close("dom", { A: 0, B: 4, C: 4 }, ["A", "BC"])[0], [
    "draw",
    "Equal points and final control.",
  ]);
  // The lead that counts is the one over the runner-up.
  assert.equal(
    close("hill", { A: 0, B: 5, C: 4 }, [""], { round: 8 })[0],
    undefined,
  );
});

test("return marks cover every side a board has pads for", () => {
  const board = {
    mode: "rumble",
    pads: { A: [[1, 1]], B: [[2, 1]], L: [[3, 1]] },
    returns: { A: [[[4, 4]]], B: [[[5, 4]]], L: [[[6, 4]]] },
    schedule: [{ start: 1, end: 9 }],
  };
  assert.deepEqual(returnMarks({ board, round: 1 }), [
    { team: "A", at: [4, 4], now: true },
    { team: "B", at: [5, 4], now: true },
    { team: "L", at: [6, 4], now: true },
  ]);
});
