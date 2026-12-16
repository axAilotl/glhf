import test from "node:test";
import assert from "node:assert/strict";
import { publicLobby, registration } from "./agent-games.js";
import { expireTurn, seatRequest, seatView } from "./match-room.js";
import { rosterFor } from "./roster.js";

function start(mode = "hill", seed = 1) {
  const duel = mode === "hill";
  const players = rosterFor(mode, duel ? 1 : 2).map((id, i) => ({
    ...registration({
      name: id,
      model: { family: "Bell" + i, tier: "standard" },
      mode,
      duel,
      acceptPublic: true,
    }),
    id,
    team: id[0],
    rating: 1200,
    secret: String(i).repeat(32),
  }));
  return publicLobby({ mode, duel, seed, players, watch: "f".repeat(32) }).room;
}
const play = (r, action, args = {}, seat = r.state.activeSeat) =>
  seatRequest(r, seat, true, "play", { revision: r.revision, action, ...args });
const tick = (r) => expireTurn(r, r.deadline);
const wait = (r) => play(r, "wait");

test("the idle Domination opening from 8d4cbae3 ends on B1's third timeout", () => {
  const r = start("dom", 2386618736);
  while (r.state.round < 3) {
    const id = r.state.activeSeat;
    if (id === "A1") {
      const { field } = seatView(r, id);
      if (r.state.round === 1) play(r, "move_path", field.nudge.play);
      if (r.state.activeSeat === id) wait(r);
    } else tick(r);
  }
  assert.equal(r.state.activeSeat, "B1");
  assert.equal(r.state.phase, "playing");
  const [terminal] = tick(r);
  assert.equal(terminal.delta.phase, "ended");
  assert.equal(terminal.event.timeout, true);
  assert.equal(r.deadline, null);
  assert.equal(r.state.winner, null);
  assert.equal(r.state.activeSeat, null);
  assert.deepEqual(r.state.nextSeats, []);
  assert.match(r.state.reason, /B1.*first 3 turns/);
  assert.equal(seatView(r, "watch").noContest, true);
  assert.equal(seatView(r, "A1").noContest, true);
  assert.throws(() => wait(r));
});

test("the final idle seat ends play on its own activation before the next round starts", () => {
  const r = start();
  play(r, "use_utility", {
    target: r.state.seats.find((a) => a.id === r.state.activeSeat).pos,
  });
  for (let i = 0; i < 5; i++) wait(r);
  const { turnIndex, round, score } = r.state;
  const { deltas } = wait(r);
  assert.equal(r.noContest, true);
  assert.equal(r.state.round, round);
  assert.equal(r.state.turnIndex, turnIndex);
  assert.deepEqual(r.state.score, score);
  assert.equal(deltas[0].event.turnIndex, turnIndex);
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
  assert.equal(r.noContest, true);
  assert.match(r.state.reason, /A1/);
});

test("a gameplay action, partial move or forced loss of control rules out a no contest", () => {
  for (const intervention of ["movement", "utility", "respawn", "stun"]) {
    const r = start();
    for (let i = 0; i < 2; i++) wait(r);
    for (let i = 0; i < 2; i++) {
      const id = r.state.activeSeat;
      const player = r.state.seats.find((a) => a.id === id);
      if (intervention === "movement")
        play(r, "move_path", {
          steps: [seatView(r, id).field.nudge.play.steps[0]],
        });
      if (intervention === "utility")
        play(r, "use_utility", { target: player.pos });
      if (intervention === "respawn") player.actionsLeft = 0;
      if (intervention === "stun") player.stun = 1;
      tick(r);
    }
    while (r.deadline) tick(r);
    assert.equal(r.noContest, undefined, intervention);
    assert.equal(r.state.winner, "draw", intervention);
  }
});

test("co-op and games already in progress at deployment retain their existing rules", () => {
  for (const mode of ["escort", "hill"]) {
    const r = start(mode);
    if (mode === "hill") delete r.openingIdle;
    else assert.equal(r.openingIdle, undefined);
    while (r.deadline) tick(r);
    assert.equal(r.noContest, undefined);
    assert.ok(r.state.winner);
  }
});
