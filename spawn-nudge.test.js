import test from "node:test";
import assert from "node:assert/strict";
import { lobbyState, seatRequest, seatView, expireTurn } from "./match-room.js";
import { matchTape, normalizeMatchTape } from "./match-tape.js";
import { has } from "./board.js";

function start(mode, seed = 1, duel = false) {
  const r = lobbyState({
    generate: { mode, seed },
    opener: "A",
    hostSeat: null,
    duel,
    controls: { A1: "Agent", B1: "Agent", A2: "Agent", B2: "Agent" },
  });
  for (const { id } of r.state.seats)
    seatRequest(r, id, true, "ready", { revision: r.revision });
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
  test(
    mode +
      " agent openings go toward real objectives and execute exactly as offered",
    () => {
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
          const { nudge } = repeat.field;
          assert.deepEqual(nudge, v.field.nudge);
          assert.equal(nudge.idleTurns, 0);
          const goal = v.field.objectives.find(
            (g) => g.name === nudge.objective,
          );
          assert.ok(goal.route);
          if (mode === "hill") assert.equal(goal.kind, "active");
          if (mode === "dom") assert.equal(goal.kind, "branch");
          if (mode === "ctf")
            assert.equal(goal.name, (id[0] === "A" ? "B" : "A") + " flag");
          if (mode === "escort")
            assert.ok(goal.interact || goal.kind === "parcel");
          assert.deepEqual(nudge.play, {
            revision: v.revision,
            action: "move_path",
            steps: goal.route.steps,
            allowSprint: goal.route.allowSprint,
          });
          assert.deepEqual(r, snapshot);
          const { moveResult } = seatRequest(
            snapshot,
            id,
            true,
            "play",
            nudge.play,
          );
          assert.equal(moveResult.executed, nudge.play.steps.length);
          assert.deepEqual(moveResult.pos, goal.route.to);
          assert.ok(!has(snapshot.state.board.pads[id[0]], moveResult.pos));
          play(r, "wait");
        }
      }
    },
  );

test("spawn reminders distinguish idle passes and timeouts, then clear on movement", () => {
  const { r, initial } = start("hill", 1, true);
  const entries = [{ delta: initial }];
  const tick = () => entries.push(...expireTurn(r, r.deadline));
  const wait = () => entries.push(...play(r, "wait").deltas);
  const view = () => seatView(r, "A1");
  const pad = view().field.you.pos;
  const deadline = r.deadline;
  assert.equal(seatView(r, "B1").field.nudge, undefined);
  assert.equal(seatView(r, "watch").field, undefined);
  assert.throws(() =>
    seatRequest(r, "A1", true, "play", {
      ...view().field.nudge.play,
      revision: 0,
    }),
  );
  assert.equal(view().field.nudge.idleTurns, 0);
  assert.equal(r.deadline, deadline);
  tick();
  assert.match(entries.at(-1).event.message, /timed out at spawn/);
  assert.deepEqual(expireTurn(r, deadline), []);
  wait();
  assert.equal(view().field.nudge.idleTurns, 1);
  assert.equal(view().field.nudge.timeouts, 1);
  assert.match(view().field.nudge.message, /last turn timed out/);
  entries.push(...play(r, "swap").deltas);
  seatRequest(r, "A1", true, "say", { text: "Is this paid parking?" });
  assert.equal(view().field.nudge.idleTurns, 1);
  wait();
  wait();
  const nudge = view().field.nudge;
  assert.equal(nudge.idleTurns, 2);
  assert.equal(nudge.timeouts, 1);
  assert.match(nudge.message, /parking permit/);
  assert.match(nudge.message, /passed at spawn/);
  assert.deepEqual(view().field.you.pos, pad);
  entries.push(...seatRequest(r, "A1", true, "play", nudge.play).deltas);
  assert.equal(r.spawnIdle.A1, undefined);
  assert.equal(view().field.nudge, undefined);
  while (r.deadline) tick();
  const tape = normalizeMatchTape(matchTape(r, entries));
  assert.match(tape.events[0].message, /timed out at spawn/);
  assert.equal(tape.events[0].idleAtSpawn, 1);
  const pass = tape.events.find(
    (e) => e.seat === "A1" && e.action === "wait" && !e.timeout,
  );
  assert.match(pass.message, /passed at spawn/);
  assert.equal(pass.idleAtSpawn, 2);
  assert.equal(JSON.stringify(tape).includes("parking permit"), false);
});

test("a blocked or stunned seat, active defense and human players get no parking reminder", () => {
  const { r } = start("hill");
  const a = r.state.seats.find((p) => p.id === "A1");
  const view = () => seatView(r, "A1");
  const spawn = a.pos;
  a.stun = 1;
  assert.equal(view().field.nudge, undefined);
  a.stun = 0;
  a.pos = r.state.board.zones[r.state.zoneIndex].tiles[0];
  assert.equal(view().field.nudge, undefined);
  a.pos = spawn;
  a.control = "Human";
  assert.equal(view().field, undefined);
  a.control = "Agent";
  const [x, y] = a.pos;
  r.state.crates.push([x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]);
  assert.equal(view().options.routes.length, 0);
  assert.equal(view().field.nudge, undefined);
});
