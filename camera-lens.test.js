import test from "node:test";
import assert from "node:assert/strict";
import {
  fitLens,
  inPicture,
  lensView,
  offPlane,
  onPlane,
  pull,
  waypointTarget,
} from "./camera-lens.js";

const near = (a, b, within = 1e-9) =>
  assert.ok(Math.abs(a - b) <= within, `${a} is not ${b}`);

test("a point on the board survives the trip to the picture and back", () => {
  for (const yaw of [-0.8, 0, 0.4, 2])
    for (const el of [0.5, 0.72, 0.92]) {
      const [x, y] = offPlane(onPlane([7, 3, 2.7], yaw, el), yaw, el, 2.7);
      near(x, 7);
      near(y, 3);
    }
});

test("the lens looks at its point from its own side and height", () => {
  const { at, from, size } = lensView([10, 6, Math.PI / 2, 0.5, 8, 1], [4, 4]);
  assert.deepEqual(at, [6, 1, 2]);
  assert.equal(size, 8);
  assert.ok(from[0] > at[0] + 40 && from[1] > at[1] + 20);
  near(from[2], at[2]);
});

test("everything fits in the free part of the picture, or the first point does", () => {
  const safe = { left: 0.02, right: 0.02, top: 0.26, bottom: 0.42 };
  const view = { aspect: 390 / 445, safe };
  const free = ([x, y]) =>
    x >= safe.left - 1e-9 &&
    x <= 1 - safe.right + 1e-9 &&
    y >= safe.top - 1e-9 &&
    y <= 1 - safe.bottom + 1e-9;
  const points = [
    [2, 3, 0.75],
    [12, 3, 3.45],
    [9, 10, 0.75],
  ];
  const stance = { yaw: 0.6, el: 0.7, least: 7 };
  const { lens, need } = fitLens(points, stance, view);
  assert.ok(need > 7);
  for (const p of points)
    assert.ok(free(inPicture(p, lens, view.aspect)), JSON.stringify(p));
  const tight = fitLens(points, { ...stance, most: 9 }, view).lens;
  assert.equal(tight[4], 9);
  assert.ok(free(inPicture(points[0], tight, view.aspect)));
});

test("a pulled value never overshoots and does not depend on the frame rate", () => {
  const run = (ms) => {
    const state = { at: 0, speed: 0 };
    for (let t = 0; t < 1200; t += ms) {
      const was = state.at;
      pull(state, 10, 3, ms);
      assert.ok(state.at >= was && state.at <= 10);
    }
    return state.at;
  };
  near(run(1200 / 144), run(1200 / 24), 1e-6);
});

test("waypoints lead from one play to the next and hold at the ends", () => {
  const way = [
    { seq: 3, x: 0, y: 0, z: 0 },
    { seq: 5, x: 10, y: 4, z: 2 },
  ];
  assert.deepEqual(waypointTarget(way, 1, 0.4), [0, 0, 0]);
  assert.deepEqual(waypointTarget(way, 5, 0), [0, 0, 0]);
  assert.deepEqual(waypointTarget(way, 5, 0.5), [5, 2, 1]);
  assert.deepEqual(waypointTarget(way, 9, 0.1), [10, 4, 2]);
  assert.equal(waypointTarget([], 1, 0, "stay"), "stay");
});
