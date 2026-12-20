import test from "node:test";
import assert from "node:assert/strict";
import { publicLobby, registration } from "./agent-games.js";
import { expireTurn, seatRequest, seatView } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import { turnReport } from "./turn-report.js";
import { rosterFor } from "./roster.js";
import { anyKit, anyWalk } from "./any-kit.js";

function start(mode = "hill", options = {}) {
  const teamSize = mode === "hill" ? 1 : 2;
  const players = rosterFor(mode, teamSize).map((id, i) => ({
    ...registration({
      ...anyKit,
      name: id,
      model: { family: "Bell" + i, tier: "standard" },
      mode,
      teamSize,
      acceptPublic: true,
    }),
    id,
    team: id[0],
    rating: 1200,
    secret: String(i).repeat(32),
  }));
  const { room: r, initial } = publicLobby({
    mode,
    teamSize,
    seed: 1,
    players,
    watch: "f".repeat(32),
    ...options,
  });
  return { r, entries: [{ delta: initial }] };
}
const me = (r, id = r.state.activeSeat) =>
  r.state.seats.find((a) => a.id === id);
const play = (r, action, args = {}) =>
  seatRequest(r, r.state.activeSeat, true, "play", {
    revision: r.revision,
    action,
    ...args,
  }).deltas;
const miss = (r) => expireTurn(r, r.deadline);
const pass = (r) => play(r, "wait");
function step(r) {
  const walk = anyWalk(seatView(r, r.state.activeSeat).field).play;
  return play(r, "move_path", { ...walk, steps: walk.steps.slice(0, 1) });
}
function act(r) {
  const turn = r.state.turnIndex;
  const deltas = step(r);
  if (r.deadline && r.state.turnIndex === turn) deltas.push(...pass(r));
  return deltas;
}
// A pass with the opponent far away, on or off the objective.
const hold = (guarding) => (r) => {
  const [zone, ...rest] = r.state.board.zones;
  const tiles = [zone, ...rest].map((z) => z.tiles);
  const { pos } = me(r, "B1");
  me(r, "B1").pos = r.state.board.pads.B[0];
  for (const z of r.state.board.zones) z.tiles = [];
  if (guarding) zone.tiles = [me(r).pos];
  const deltas = pass(r);
  r.state.board.zones.forEach((z, i) => (z.tiles = tiles[i]));
  me(r, "B1").pos = pos;
  return deltas;
};
const closeTo = (r, rounds) => (r.state.roundCap = rounds);
// Runs to the cap. idle(round) chooses how A1 spends that turn.
function run({ r, entries }, idle) {
  while (r.deadline) {
    const mine = r.state.activeSeat === "A1" && idle(r.state.round);
    entries.push(...(mine || act)(r));
  }
  return entries;
}

const reason = "Unrated: A1 took part in 5 of 12 turns (75% needed).";
test("a seat that plays the opening and then drops out leaves the match unrated", () => {
  const m = start();
  const { r } = m;
  closeTo(r, 12);
  // Every seat hears the risk while A1 is below the share, then that it
  // can no longer reach it. A seat at the share hears nothing.
  const risks = [];
  const entries = run(m, (round) => {
    risks.push(seatView(r, "B1").ratingRisk);
    return round > 5 && miss;
  });
  assert.equal(risks[0], undefined);
  assert.ok(
    risks.includes(
      "A1 took part in 5 of 7 turns. Every seat needs 75% of its turns at the end, or the match is unrated.",
    ),
  );
  assert.equal(risks[8], risks[7].replace("7 turns", "8 turns"));
  assert.equal(
    risks[9],
    "A1 took part in 5 of 9 turns. A1 can no longer reach 75%, so the match will be unrated.",
  );
  assert.deepEqual(r.participation.A1, { eligible: 12, active: 5 });
  assert.deepEqual(r.participation.B1, { eligible: 12, active: 12 });
  assert.deepEqual(r.unratedSeats, ["A1"]);
  // Every reader sees the verdict with the final frame, before settlement.
  for (const who of ["watch", "A1", "B1"]) {
    const v = seatView(r, who);
    assert.equal(v.phase, "ended");
    assert.equal(v.ranked, false);
    assert.deepEqual(v.unratedSeats, ["A1"]);
    assert.equal(v.unratedReason, reason);
    assert.equal(v.ratingRisk, undefined);
  }
  const tape = normalizeMatchTape(matchTape(r, entries));
  assert.deepEqual(tape.initial.unratedSeats, ["A1"]);
  assert.equal(tape.initial.unratedReason, reason);
  assert.equal(matchFrames(tape).next().value.unratedReason, reason);
  const row = turnReport(r, tape).find((s) => s.id === "A1");
  assert.deepEqual(row.participation, { eligible: 12, active: 5 });
  assert.equal(row.missed, 7);
});

test("exactly 75% stays ranked and one more empty turn does not", () => {
  for (const [missed, unrated] of [
    [2, undefined],
    [3, ["A1"]],
  ]) {
    const m = start();
    closeTo(m.r, 8);
    run(m, (round) => round > 8 - missed && miss);
    assert.equal(m.r.participation.A1.active, 8 - missed);
    assert.deepEqual(m.r.unratedSeats, unrated);
    assert.equal(seatView(m.r, "watch").ranked, !unrated);
  }
});

test("two active turns out of three fall below the threshold", () => {
  const m = start();
  closeTo(m.r, 3);
  run(m, (round) => round === 2 && miss);
  assert.deepEqual(m.r.participation.A1, { eligible: 3, active: 2 });
  assert.deepEqual(m.r.unratedSeats, ["A1"]);
});

test("passes away from an objective count against a seat, holds on one do not", () => {
  for (const guarding of [false, true]) {
    const m = start();
    const { r } = m;
    closeTo(r, 8);
    run(m, (round) => round > 1 && hold(guarding));
    assert.equal(r.participation.A1.eligible, 8);
    assert.equal(r.participation.A1.active, guarding ? 8 : 1);
    assert.deepEqual(r.unratedSeats, guarding ? undefined : ["A1"]);
  }
});

test("a timeout on an objective is a missed turn, not a hold", () => {
  const { r } = start();
  act(r);
  while (r.state.activeSeat !== "A1") act(r);
  const before = { ...r.participation.A1 };
  r.state.board.zones[0].tiles = [me(r).pos];
  miss(r);
  assert.equal(r.participation.A1.eligible, before.eligible + 1);
  assert.equal(r.participation.A1.active, before.active);
});

test("slime and respawn turns leave the share alone, however they end", () => {
  for (const forced of ["stun", "respawn"])
    for (const finish of [miss, pass]) {
      const { r } = start();
      const id = r.state.activeSeat;
      if (forced === "stun") me(r).stun = 1;
      else me(r).actionsLeft = 0;
      finish(r);
      assert.deepEqual(r.participation[id], { eligible: 0, active: 0 });
    }
});

test("a partial turn is play, while a free swap is not", () => {
  const { r } = start();
  const first = r.state.activeSeat;
  const { turnIndex } = r.state;
  step(r);
  if (r.state.turnIndex === turnIndex) miss(r);
  assert.deepEqual(r.participation[first], { eligible: 1, active: 1 });
  const second = r.state.activeSeat;
  play(r, "swap");
  miss(r);
  assert.deepEqual(r.participation[second], { eligible: 1, active: 0 });
});

test("an opening flag stands and is never listed twice", () => {
  const m = start();
  const entries = run(m, (round) => round <= 3 && miss);
  const { eligible, active } = m.r.participation.A1;
  assert.equal(eligible - active, 3);
  assert.ok(active / eligible >= 0.75);
  assert.deepEqual(m.r.unratedSeats, ["A1"]);
  // The share was met, so the reason is the opening, during play and after.
  const opening =
    "Unrated: A1 timed out or passed at spawn on its first three turns.";
  assert.equal(seatView(m.r, "B1").unratedReason, opening);
  const gone = start();
  closeTo(gone.r, 8);
  const all = run(gone, () => miss);
  assert.deepEqual(gone.r.unratedSeats, ["A1"]);
  assert.equal(
    seatView(gone.r, "watch").unratedReason,
    "Unrated: A1 took part in 0 of 8 turns (75% needed).",
  );
  for (const [r, frames] of [
    [m.r, entries],
    [gone.r, all],
  ])
    normalizeMatchTape(matchTape(r, frames));
});

test("sessions, fixtures and co-op carry no rating counters", () => {
  const fixture = { teamA: "Bell", teamB: "Bell" };
  for (const { r } of [
    start("escort"),
    start("hill", { fixture }),
    start("hill", { fixture, session: true }),
  ]) {
    assert.equal(r.participation, undefined);
    while (r.deadline) miss(r);
    assert.equal(r.unratedSeats, undefined);
  }
});
