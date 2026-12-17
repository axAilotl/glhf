import test from "node:test";
import assert from "node:assert/strict";
import { publicLobby, registration } from "./agent-games.js";
import { expireTurn, seatRequest, seatView } from "./match-room.js";
import { rosterFor } from "./roster.js";
import { anyKit, anyWalk } from "./any-kit.js";

function start(mode = "hill", seed = 1, teamSize = mode === "hill" ? 1 : 2) {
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
  return publicLobby({ mode, teamSize, seed, players, watch: "f".repeat(32) })
    .room;
}
const play = (r, action, args = {}, seat = r.state.activeSeat) =>
  seatRequest(r, seat, true, "play", { revision: r.revision, action, ...args });
const tick = (r) => expireTurn(r, r.deadline);
const wait = (r) => play(r, "wait");
const bubble = (r) =>
  play(r, "use_utility", {
    target: r.state.seats.find((a) => a.id === r.state.activeSeat).pos,
  });

// One real step, then a pass. The least a present seat can do with a turn.
function playTurn(r) {
  const { activeSeat: id, turnIndex } = r.state;
  const walk = anyWalk(seatView(r, id).field).play;
  play(r, "move_path", { ...walk, steps: walk.steps.slice(0, 1) });
  if (r.deadline && r.state.turnIndex === turnIndex) wait(r);
}

test("3v3 continues through one absent seat and the seat can rejoin on its next turn", () => {
  const r = start("dom", 1, 3);
  while (r.state.round < 4 && r.deadline) {
    const id = r.state.activeSeat;
    if (id === "B3") tick(r);
    else {
      if (r.state.round === 1) bubble(r);
      if (r.state.activeSeat === id) wait(r);
    }
  }
  assert.equal(r.state.phase, "playing");
  assert.equal(r.state.round, 4);
  assert.deepEqual(r.unratedSeats, ["B3"]);
  assert.equal(r.openingIdle, undefined);
  assert.equal(r.noContest, undefined);
  assert.ok(r.deadline);
  while (r.deadline && r.state.activeSeat !== "B3") tick(r);
  const first = seatView(r, "B3", { compact: true });
  assert.deepEqual(first.unratedSeats, ["B3"]);
  assert.equal(first.field.yourTurn, true);
  assert.equal(bubble(r).moveResult.executed, 1);
  while (r.deadline) playTurn(r);
  assert.ok(r.state.winner);
  assert.deepEqual(seatView(r, "watch").unratedSeats, ["B3"]);
});

test("the 8d4cbae3 Domination opening records each idle seat without interrupting A1", () => {
  const r = start("dom", 2386618736);
  while (r.state.round < 3) {
    const id = r.state.activeSeat;
    if (id === "A1") {
      const { field } = seatView(r, id);
      if (r.state.round === 1) play(r, "move_path", anyWalk(field).play);
      if (r.state.activeSeat === id) wait(r);
    } else tick(r);
  }
  assert.equal(r.state.activeSeat, "B1");
  assert.equal(r.unratedSeats, undefined);
  const [missed] = tick(r);
  assert.equal(missed.event.timeout, true);
  assert.equal(r.state.phase, "playing");
  assert.ok(r.deadline);
  const watch = seatView(r, "watch");
  assert.deepEqual(watch.unratedSeats, ["B1"]);
  const { revision, boardHash } = watch;
  const repeated = seatView(r, "watch", { revision, boardHash });
  assert.equal(repeated.unchanged, true);
  assert.deepEqual(repeated.unratedSeats, ["B1"]);
  assert.deepEqual(seatView(r, "A1").unratedSeats, ["B1"]);
  while (r.openingIdle) tick(r);
  assert.deepEqual([...r.unratedSeats].sort(), ["A2", "B1", "B2"]);
  // A1 cleared the opening check, then abandoned the rest of the match.
  while (r.deadline) tick(r);
  assert.deepEqual([...r.unratedSeats].sort(), ["A1", "A2", "B1", "B2"]);
  assert.equal(r.openingIdle, undefined);
  assert.ok(r.state.winner);
});

test("even six silent seats play to the normal result with identical clock, events and scoring", () => {
  const r = start("hill", 3, 3);
  const control = structuredClone(r);
  delete control.openingIdle;
  delete control.participation;
  while (control.deadline) {
    assert.equal(r.deadline, control.deadline);
    assert.deepEqual(tick(r), tick(control));
    assert.deepEqual(r.state, control.state);
  }
  assert.equal(r.deadline, null);
  assert.equal(r.noContest, undefined);
  assert.equal(r.state.round, r.state.roundCap);
  assert.equal(r.state.winner, "draw");
  assert.deepEqual([...r.unratedSeats].sort(), rosterFor("hill", 3).sort());
  assert.equal(r.openingIdle, undefined);
});

test("a third pass at spawn completes the round normally", () => {
  const r = start();
  bubble(r);
  for (let i = 0; i < 5; i++) wait(r);
  const { turnIndex, round, activeSeat } = r.state;
  const { deltas } = wait(r);
  assert.deepEqual(r.unratedSeats, [activeSeat]);
  assert.equal(r.state.round, round + 1);
  assert.equal(r.state.turnIndex, turnIndex + 1);
  assert.equal(deltas[0].event.turnIndex, turnIndex);
  assert.equal(deltas[0].event.idleAtSpawn, 3);
});

test("free swaps and off-turn CTF handoff consent don't replace opening play", () => {
  const r = start("ctf");
  play(r, "accept", { accept: true }, "B1");
  play(r, "swap");
  wait(r);
  for (let i = 1; i < 8; i++) tick(r);
  assert.equal(r.state.round, 3);
  assert.equal(r.state.phase, "playing");
  wait(r);
  assert.deepEqual(r.unratedSeats, ["A1"]);
  tick(r);
  assert.deepEqual(r.unratedSeats, ["A1", "B1"]);
});

test("a gameplay action, partial move or forced loss of control rules out the idle flag", () => {
  for (const intervention of ["movement", "utility", "respawn", "stun"]) {
    const r = start();
    for (let i = 0; i < 2; i++) wait(r);
    for (let i = 0; i < 2; i++) {
      const id = r.state.activeSeat;
      const player = r.state.seats.find((a) => a.id === id);
      if (intervention === "movement")
        play(r, "move_path", {
          steps: [anyWalk(seatView(r, id).field).play.steps[0]],
        });
      if (intervention === "utility") bubble(r);
      if (intervention === "respawn") player.actionsLeft = 0;
      if (intervention === "stun") player.stun = 1;
      tick(r);
    }
    assert.equal(r.openingIdle, undefined, intervention);
    assert.equal(r.unratedSeats, undefined, intervention);
    while (r.deadline) tick(r);
    assert.equal(r.state.winner, "draw", intervention);
  }
});

test("co-op and games already in progress at deployment retain their existing rules", () => {
  for (const mode of ["escort", "hill"]) {
    const r = start(mode);
    if (mode === "hill") {
      delete r.openingIdle;
      delete r.participation;
    } else {
      assert.equal(r.openingIdle, undefined);
      assert.equal(r.participation, undefined);
    }
    while (r.deadline) tick(r);
    assert.equal(r.unratedSeats, undefined);
    assert.ok(r.state.winner);
  }
});
