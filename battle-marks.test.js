import test from "node:test";
import assert from "node:assert/strict";
import { landsAt } from "./effect-timing.js";
import { traceMatch } from "./battle-marks.js";
import { moments } from "./fixtures/moments.js";
import { matchStep } from "./match-pace.js";
import { scarLayer } from "./scar-layer.js";

const seat = (id, pos) => ({ id, team: id[0], pos, hp: 5, maxHP: 5 });
const frame = (seq, round, more = {}) => ({
  runId: "r",
  seq,
  round,
  mode: "hill",
  phase: "playing",
  board: { width: 9, height: 9, walls: [], voids: [] },
  seats: [seat("A1", [1, 1]), seat("B1", [4, 4])],
  ...Object.fromEntries(
    ["patrol", "workers", "doubles", "crates", "crateHP", "fires", "marks"].map(
      (key) => [key, []],
    ),
  ),
  score: { A: 0, B: 0 },
  lastEvent: { seat: "A1", action: "wait" },
  ...more,
});

test("a blast marks its tiles when it lands, for that round and the next", () => {
  const start = traceMatch(null, frame(1, 1));
  assert.deepEqual(start.scars, []);
  const blast = { at: [4, 4], splash: 2, hits: [] };
  const lastEvent = { seat: "A1", action: "wait", blasts: [blast] };
  const hit = traceMatch(start, frame(2, 2, { lastEvent }));
  assert.equal(hit.scars.length, 9);
  assert.deepEqual(hit.scars[0].at, [4, 4]);
  assert.ok(
    hit.scars.every((s) => s.seq === 2 && s.lands >= landsAt("impact")),
  );
  // The same frame again adds nothing, and nor does a quiet step.
  assert.equal(traceMatch(hit, frame(2, 2, { lastEvent })).scars.length, 9);
  const next = traceMatch(hit, frame(3, 3));
  assert.equal(next.scars.length, 9);
  assert.deepEqual(traceMatch(next, frame(4, 4)).scars, []);
});

test("nothing is known after a gap or in another match", () => {
  const lastEvent = {
    seat: "A1",
    action: "wait",
    blasts: [{ at: [4, 4], splash: 2, hits: [] }],
  };
  const hit = traceMatch(frame(1, 1), frame(2, 1, { lastEvent }));
  assert.ok(hit.scars.length);
  assert.deepEqual(traceMatch(hit, frame(5, 1)).scars, []);
  assert.deepEqual(traceMatch(hit, frame(3, 1, { runId: "s" })).scars, []);
});

test("a mark is on the floor from the blow on, and not before", () => {
  const [before, after] = moments["knock-out and point"];
  const state = traceMatch(before, after);
  const [{ lands }] = state.scars;
  assert.ok(lands > 100, "the blow takes time to arrive");
  const step = { ...matchStep(before, after), from: 5000 };
  const { mesh, show } = scarLayer(state, {
    ...{ run: [step], shown: () => true, level: () => 0 },
  });
  const seen = (ms) => {
    show(5000 + ms);
    return mesh.count;
  };
  assert.deepEqual([0, lands - 1, lands, 9999, 0].map(seen), [0, 0, 1, 1, 0]);
});
