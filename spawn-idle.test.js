import test from "node:test";
import assert from "node:assert/strict";
import { lobbyState, seatRequest, seatView, expireTurn } from "./match-room.js";
import { matchTape, normalizeMatchTape } from "./match-tape.js";
import { has } from "./board.js";
import { anyWalk, readySeat } from "./test-kits.js";

function start(mode, seed = 1, duel = false) {
  const r = lobbyState({
    generate: { mode, seed },
    opener: "A",
    hostSeat: null,
    duel,
    controls: { A1: "Agent", B1: "Agent", A2: "Agent", B2: "Agent" },
  });
  for (const { id } of r.state.seats) readySeat(r, id, true);
  const { initial } = seatRequest(r, "host", false, "launch", {
    revision: r.revision,
  });
  return { r, initial };
}
function play(r, action) {
  return seatRequest(r, r.state.activeSeat, true, "play", {
    revision: r.revision,
    action,
  });
}

for (const mode of ["hill", "dom", "ctf", "escort"])
  test(mode + " objective routes execute exactly as offered", () => {
    for (const seed of [1, 42, 2386618736]) {
      const { r } = start(mode, seed);
      for (let i = 0; i < r.state.seats.length; i++) {
        const id = r.state.activeSeat;
        const snapshot = structuredClone(r);
        const v = seatView(r, id);
        const repeat = seatView(r, id, {
          revision: v.revision,
          boardHash: v.boardHash,
          inbox: v.inbox,
        });
        assert.equal(repeat.board, undefined);
        assert.equal(repeat.unchanged, undefined);
        assert.equal(repeat.field.yourTurn, true);
        assert.deepEqual(r, snapshot);
        // Nothing is suggested. Both prices of the same walk are stated.
        assert.equal(v.field.nudge, undefined);
        assert.equal(v.field.idleAtSpawn, undefined);
        const goals = v.field.objectives.filter((g) => g.route);
        assert.ok(goals.length);
        for (const { route, sprintRoute } of goals)
          for (const hint of [route, sprintRoute].filter(Boolean)) {
            const room = structuredClone(snapshot);
            const { moveResult } = seatRequest(room, id, true, "play", {
              revision: v.revision,
              action: "move_path",
              steps: hint.steps,
              allowSprint: hint.allowSprint,
            });
            assert.equal(moveResult.executed, hint.steps.length);
            assert.deepEqual(moveResult.pos, hint.to);
            assert.ok(!has(room.state.board.pads[id[0]], moveResult.pos));
            const me = room.state.seats.find((p) => p.id === id);
            if (me.id === room.state.activeSeat)
              assert.equal(me.actionsLeft, hint.spends === "action" ? 0 : 1);
          }
        play(r, "wait");
      }
    }
  });

test("idle turns at spawn count passes and timeouts, then clear on movement", () => {
  const { r, initial } = start("hill", 1, true);
  const entries = [{ delta: initial }];
  const tick = () => entries.push(...expireTurn(r, r.deadline));
  const wait = () => entries.push(...play(r, "wait").deltas);
  const view = () => seatView(r, "A1");
  const pad = view().field.you.pos;
  const deadline = r.deadline;
  assert.equal(seatView(r, "watch").field, undefined);
  assert.equal(view().field.idleAtSpawn, undefined);
  assert.equal(r.deadline, deadline);
  tick();
  assert.match(entries.at(-1).event.message, /timed out at spawn/);
  assert.deepEqual(expireTurn(r, deadline), []);
  wait();
  assert.deepEqual(view().field.idleAtSpawn, { turns: 1, timeouts: 1 });
  entries.push(...play(r, "swap").deltas);
  seatRequest(r, "A1", true, "say", { text: "Is this paid parking?" });
  assert.equal(view().field.idleAtSpawn.turns, 1);
  wait();
  wait();
  assert.deepEqual(view().field.idleAtSpawn, { turns: 2, timeouts: 1 });
  assert.deepEqual(view().field.you.pos, pad);
  entries.push(
    ...seatRequest(r, "A1", true, "play", {
      revision: r.revision,
      action: "move_path",
      ...anyWalk(view().field).play,
    }).deltas,
  );
  assert.equal(r.spawnIdle.A1, undefined);
  assert.equal(view().field.idleAtSpawn, undefined);
  while (r.deadline) tick();
  const tape = normalizeMatchTape(matchTape(r, entries));
  assert.match(tape.events[0].message, /timed out at spawn/);
  assert.equal(tape.events[0].idleAtSpawn, 1);
  const pass = tape.events.find(
    (e) => e.seat === "A1" && e.action === "wait" && !e.timeout,
  );
  assert.match(pass.message, /passed at spawn/);
  assert.equal(pass.idleAtSpawn, 2);
});
