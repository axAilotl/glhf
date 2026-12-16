import test from "node:test";
import assert from "node:assert/strict";
import { launch, step } from "./game.js";
import { has } from "./board.js";
import { refresh, respond, seed } from "./patrol.js";

function arena(tier, overrides = {}) {
  const state = seed({
    ...launch({ count: 0 }),
    pos: [5, 4],
    visitors: [[5, 1]],
    walls: [],
    voids: [],
    crates: [],
    workers: [],
    pickups: [],
    boosts: [],
    ammoPacks: [],
    repairs: [],
    ...overrides,
  });
  state.patrol[0].tier = tier;
  state.patrol[0].face = 0;
  return refresh(state);
}

test("Lookouts step across to search the exit lane and cannot follow a second unseen step", () => {
  const seen = arena(2);
  assert.ok(has(seen.sight, seen.pos));
  const exit = step(seen, "west");
  assert.equal(exit.patrol[0].memory.remaining, 1);
  assert.deepEqual(exit.patrol[0].memory.target, [4, 4]);
  assert.equal(exit.patrol[0].memory.direction, 1);
  const saved = structuredClone(exit);
  refresh(exit);
  refresh(exit);
  assert.deepEqual(exit, saved);
  const swapped = step(exit, "swap");
  assert.deepEqual(swapped.patrol, exit.patrol);
  const hidden = step(step(swapped, "west"), "wait");
  assert.deepEqual(hidden.pos, [3, 4]);
  assert.deepEqual(hidden.visitors, exit.nextVisitors);
  assert.deepEqual(hidden.visitors, [[4, 1]]);
  assert.equal(hidden.patrol[0].mode, "search");
  assert.ok(has(hidden.sight, [4, 4]));
  assert.ok(!has(hidden.sight, hidden.pos));
  assert.equal(hidden.patrol[0].memory, undefined);
  assert.equal(step(hidden, "wait").patrol[0].mode, "patrol");
});

test("Marshals investigate for two patrol phases, ignoring unseen subsequent turns", () => {
  let s = arena(3, { pos: [4, 3] });
  s = step(s, "west");
  assert.equal(s.patrol[0].memory.remaining, 2);
  s = step(step(s, "west"), "wait");
  assert.equal(s.patrol[0].mode, "search");
  assert.equal(s.patrol[0].memory.remaining, 1);
  assert.deepEqual(s.patrol[0].memory.target, [3, 3]);
  assert.deepEqual(s.visitors, [[4, 1]]);
  s = step(s, "south");
  assert.deepEqual(s.patrol[0].memory.target, [3, 3]);
  s = step(s, "wait");
  assert.equal(s.patrol[0].mode, "search");
  assert.deepEqual(s.visitors, [[3, 1]]);
  assert.equal(s.patrol[0].memory, undefined);
});

test("Rookies forget and observers cannot inherit another picketer's clue", () => {
  const start = arena(1, {
    visitors: [
      [5, 1],
      [9, 1],
    ],
  });
  start.patrol[1].face = 0;
  const exit = step(refresh(start), "west");
  assert.ok(exit.patrol.every((u) => !u.memory));
});

test("Disguises, line blockers, teleporting and distraction prevent tracking", () => {
  for (const patch of [
    { cover: 2 },
    { walls: [[5, 3]] },
    { crates: [[5, 3]] },
    { voids: [[5, 3]] },
  ]) {
    const exit = step(arena(2, patch), "west");
    assert.equal(exit.patrol[0].memory, undefined);
  }
  const jump = step(
    step(
      arena(2, { walls: [[4, 4]], utility: "Portal", gear: "Portal" }),
      "use",
      [3, 4],
    ),
    "wait",
  );
  assert.deepEqual(jump.pos, [3, 4]);
  assert.equal(jump.patrol[0].memory, undefined);
  const approach = step(arena(3, { pos: [5, 3] }), "north");
  assert.equal(approach.patrol[0].memory.visible, true);
  const distracted = step(step(approach, "ask"), "wait");
  assert.equal(distracted.patrol[0].memory, undefined);
  assert.equal(distracted.patrol[0].mode, "stunned");
});

test("Search routes around a blocked sidestep and takes priority over a dock order", () => {
  const s = step(arena(2, { walls: [[4, 1]] }), "west");
  respond(s, false, { order: "guard" });
  assert.equal(s.patrol[0].mode, "search");
  assert.deepEqual(s.visitors, [[5, 2]]);
});

test("Team orders direct legal single steps and keep stunned units still", () => {
  for (const [order, mode, next] of [
    ["guard", "guard", [6, 1]],
    ["sweep", "pursue", [5, 2]],
    ["cutoff", "intercept", [4, 1]],
    ["normal", "patrol", [5, 2]],
  ]) {
    const state = arena(1, {
      pos: [2, 8],
      visitors: [
        [5, 1],
        [10, 7],
      ],
      lastSeen: [5, 6],
      parcel: [3, 1],
      dock: [7, 1],
    });
    state.patrol[1].stun = 2;
    respond(state, false, { order });
    assert.equal(state.patrol[0].mode, mode);
    assert.deepEqual(state.visitors, [next, [10, 7]]);
    assert.equal(state.patrol[1].mode, "stunned");
  }
});

test("Old patrol versions ignore search and team orders", () => {
  for (const patrolVersion of [1, undefined]) {
    const exit = step(arena(2, { patrolVersion }), "west");
    assert.equal(exit.patrol[0].memory, undefined);
    respond(exit, false, { order: "guard" });
    assert.equal(exit.patrol[0].mode, "patrol");
    assert.deepEqual(exit.visitors, [[5, 2]]);
  }
});
