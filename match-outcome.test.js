import test from "node:test";
import assert from "node:assert/strict";
import { deciding, matchOutcome } from "./match-outcome.js";

const seats = [
  { id: "A1", team: "A" },
  { id: "B1", team: "B" },
];
const tied = { mode: "dom", seats, score: { A: 12, B: 12 }, winner: "B" };

test("final control breaks a score tie for players and spectators", () => {
  assert.equal(matchOutcome({ ...tied, selfSeat: "A1" }).outcome, "defeat");
  assert.equal(matchOutcome({ ...tied, selfSeat: "B1" }).outcome, "victory");
  assert.deepEqual(matchOutcome(tied), {
    outcome: "spectator",
    title: "Team B wins",
  });
});

test("a draw and a void game never announce a winning team", () => {
  for (const selfSeat of ["A1", "B1", null]) {
    const s = { ...tied, selfSeat };
    assert.deepEqual(matchOutcome({ ...s, winner: "draw" }), {
      outcome: "draw",
      title: "Draw",
    });
    for (const change of [{ winner: null }, { noContest: true }])
      assert.deepEqual(matchOutcome({ ...s, ...change }), {
        outcome: "no-contest",
        title: "No contest",
      });
  }
});

test("Escort reports one shared result for both couriers and a bus verdict for viewers", () => {
  const s = { mode: "escort", seats: [seats[0], { id: "A2", team: "A" }] };
  for (const [winner, outcome, title] of [
    ["A", "victory", "Made the bus"],
    ["loss", "defeat", "Missed the bus"],
  ]) {
    for (const seat of s.seats)
      assert.deepEqual(matchOutcome({ ...s, winner, selfSeat: seat.id }), {
        outcome,
        title,
      });
    assert.deepEqual(matchOutcome({ ...s, winner }), {
      outcome: "spectator",
      title,
    });
  }
});

test("a last round decides a match only while one payout can still turn it", () => {
  const board = { zones: [1, 2, 3] };
  const s = { phase: "playing", round: 17, roundCap: 17, seats, board };
  const open = (mode, A, B, more) =>
    deciding({ ...s, mode, score: { A, B }, ...more });
  assert.ok(open("hill", 4, 5) && open("ctf", 1, 1) && open("dom", 9, 12));
  assert.ok(!open("hill", 3, 5) && !open("ctf", 2, 0) && !open("dom", 8, 12));
  assert.ok(!open("hill", 5, 5, { round: 16 }));
  assert.ok(!open("hill", 5, 5, { phase: "ended" }));
  // A single flight can bring three.
  assert.ok(open("flights", 2, 5) && !open("flights", 1, 5));
  // The bus leaves when it leaves.
  assert.ok(open("escort", 0, 0, { round: 12, departure: 12, roundCap: 30 }));
  assert.ok(!open("escort", 0, 0, { round: 17, departure: 18 }));
});
