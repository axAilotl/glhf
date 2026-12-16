import { test } from "node:test";
import assert from "node:assert/strict";
import { startRun, playEvent, makeEvent } from "./run.js";
import { movePath, movementRoutes } from "./move-path.js";
import { newCapture, appendCapture, capturedFrames } from "./capture.js";
const east = (n) => ({
  action: "move_path",
  steps: Array(n).fill("east"),
  allowSprint: true,
});
function lane(parcel, wall) {
  const s = startRun({ sprintEnabled: true, count: 0 });
  return {
    ...s,
    pos: [0, 5],
    parcel: parcel ? [parcel, 5] : [10, 5],
    walls: wall ? [[wall, 5]] : [],
    crates: [],
    voids: [],
    workers: [],
    boosts: [],
    pickups: [],
    drones: [],
  };
}
test("one order, legal prefix, one event per tile on both clients", async () => {
  for (const actor of ["Human", "Agent"])
    for (const [p, w, n, stop] of [
      [null, null, 6, "exhausted"],
      [3, null, 3, "pickup"],
      [5, null, 5, "pickup"],
      [null, 5, 4, "blocked"],
    ]) {
      const s = lane(p, w);
      const { frames, stop: reason } = await movePath(s, east(6), actor);
      assert.equal(reason, stop);
      assert.equal(frames.length, n);
      const final = frames.at(-1);
      assert.equal(final.pos[0], n);
      assert.equal(final.turn, n >= 5 ? 2 : 1);
      assert.equal(
        frames.filter((f) => f.lastEvent.sprint).length,
        n >= 5 ? 1 : 0,
      );
      if (n < 5)
        assert.deepEqual([final.movesLeft, final.actionsLeft], [4 - n, 1]);
      if (n >= 5) assert.ok(frames[4].lastEvent.sprint);
      const route = movementRoutes(s).find(
        (r) => String(r.to) === String([n, 5]),
      );
      assert.equal(route.cost, n);
      assert.equal(route.sprint, n > 4);
      assert.deepEqual(
        frames.map((f) => f.pos),
        route.path,
      );
    }
});
test("blocked or malformed input does not charge, pickups halt paths, boost leaves ordinary steps", async () => {
  const s = lane(null, 1);
  await assert.rejects(movePath(s, east(4), "Human"), /locked/);
  for (const args of [
    east(7),
    east(0),
    { ...east(6), allowSprint: false },
    { steps: ["east", "swap"] },
    { steps: ["east"], allowSprint: 1 },
    { steps: ["climb"] },
  ])
    await assert.rejects(movePath(lane(), args, "Agent"));
  const a = lane();
  a.boosts = [[2, 5]];
  const b = (await movePath(a, east(6), "Agent")).frames.at(-1);
  assert.deepEqual([b.pos, b.movesLeft, b.actionsLeft], [[2, 5], 4, 1]);
});
test("a named agent and an interrupted path survive captured playback", async () => {
  const s = startRun({ sprintEnabled: true, count: 0 });
  const tape = newCapture(s);
  const a = playEvent(
    s,
    makeEvent(s, "set_name", { name: "Sir Parcel" }, "Agent"),
  );
  appendCapture(tape, a);
  const { frames } = await movePath(
    a,
    { steps: ["north", "north", "north", "south", "north"], allowSprint: true },
    "Agent",
  );
  for (const f of frames) appendCapture(tape, f);
  const end = [...capturedFrames(tape)].at(-1);
  assert.equal(end.agentName, "Sir Parcel");
  assert.equal(end.sprintLeft, 1);
  assert.equal(end.lastEvent.sprint, true);
});
