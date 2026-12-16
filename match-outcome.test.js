import test from "node:test";
import assert from "node:assert/strict";
import { matchOutcome } from "./match-outcome.js";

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
