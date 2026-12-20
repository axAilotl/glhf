import test from "node:test";
import assert from "node:assert/strict";
import { LAYERS, has } from "./board.js";
import { launch, step } from "./game.js";
import { seed } from "./patrol.js";
import { startRun, makeEvent, playEvent } from "./run.js";
import { newCapture, appendCapture, normalizeTape, frames } from "./tape.js";
import { throwTargets, toss, shove } from "./units.js";

function platform(changes = {}) {
  return launch({
    ...Object.fromEntries(LAYERS.map((key) => [key, []])),
    layout: "Custom",
    liveAI: false,
    bot: "Biscuit",
    gear: "Forklift",
    utility: "Forklift",
    floors: 2,
    start: [3, 5, 1],
    workers: [[3, 4, 1]],
    ramps: [[10, 9]],
    packageAt: [0, 0],
    dock: [14, 0],
    ...changes,
  });
}

function loaded(changes) {
  const lifted = step(platform(changes), "use", [3, 4, 1]);
  return step(lifted, "wait");
}

test("a pre-impact room and its command log can lift the same worker after four throws", () => {
  let room = startRun(platform().initial);
  delete room.throwDamage;
  delete room.initial.throwDamage;
  const tape = newCapture(room);
  const at = [3, 4, 1];
  const act = (action, target) => {
    room = playEvent(
      room,
      makeEvent(room, "play", { action, target }, "Human"),
    );
    appendCapture(tape, room);
  };
  for (let i = 0; i < 4; i++) {
    act("use", at);
    act("wait");
    act("throw", at);
    act("wait");
  }
  act("use", at);
  assert.equal(room.carry.unit.hp, 4);
  for (const version of [2, 3]) {
    const copy = normalizeTape({ ...tape, version });
    assert.equal(copy.initial.throwDamage, 0);
    assert.equal(frames(copy).at(-1).carry.unit.hp, 4);
    // A fresh launch always uses today's rules, even with an old loadout.
    assert.deepEqual(step(loaded(copy.initial), "throw", at).workerHP, [3]);
  }
});

test("Forklift throws cost an action, preserve movement and require a passenger in the active slot", () => {
  const start = platform();
  assert.deepEqual(throwTargets(start), []);
  assert.throws(() => step(start, "throw", [4, 5, 1]));
  const lifting = step(start, "use", [3, 4, 1]);
  assert.throws(() => step(lifting, "throw", [4, 5, 1]), /actions left/);
  const ready = step(lifting, "wait");
  assert.throws(() => step(ready, "throw", [7, 5, 1]));
  const swapped = step(ready, "swap");
  assert.deepEqual(swapped.throwTargets, []);
  assert.throws(() => step(swapped, "throw", [4, 5, 1]));
  assert.equal(swapped.carry.kind, "worker");
  const aimed = step(step(swapped, "swap"), "west");
  assert.ok(has(aimed.throwTargets, [5, 5, 1]));
  const thrown = step(aimed, "throw", [5, 5, 1]);
  assert.equal(thrown.turn, aimed.turn);
  assert.equal(thrown.actionsLeft, 0);
  assert.equal(thrown.movesLeft, aimed.movesLeft);
  assert.equal(thrown.used, aimed.used + 1);
  assert.deepEqual(thrown.heading, [1, 0]);
  assert.equal(thrown.carry, null);
  assert.deepEqual(thrown.throwTargets, []);
  assert.deepEqual(thrown.workers, [[5, 5, 1]]);
  assert.deepEqual(thrown.workerHP, [3]);
  const dropped = step(aimed, "use", [3, 5, 1]);
  assert.deepEqual(dropped.workerHP, [4]);
  assert.deepEqual(step(thrown, "south").pos, [2, 6, 1]);
});

test("a throw pushes the whole line but only hurts the passenger and the first unit on impact", () => {
  const state = loaded({ voids: [[8, 5, 1]] });
  state.visitors = [
    [6, 5, 1],
    [7, 5, 1],
  ];
  seed(state);
  const direct = structuredClone(state);
  direct.pos = [5, 5, 1];
  shove(direct, [6, 5, 1]);
  toss(state, [6, 5, 1]);
  assert.deepEqual(state.visitors, [
    [7, 5, 1],
    [8, 5],
  ]);
  assert.deepEqual(
    state.patrol.map((u) => u.hp),
    [1, 2],
  );
  assert.deepEqual(
    state.patrol.map((u) => u.stun),
    [1, 1],
  );
  assert.deepEqual(
    direct.patrol.map((u) => u.hp),
    [2, 2],
  );
  for (const key of ["visitors", "falls", "heading"])
    assert.deepEqual(state[key], direct[key]);
  assert.deepEqual(state.workers, [[6, 5, 1]]);
  assert.deepEqual(state.workerHP, [3]);
});

test("an adjacent throw can knock out both units and charges each loss once", () => {
  const s = loaded();
  s.carry.unit.hp = 1;
  s.visitors = [[4, 5, 1]];
  seed(s);
  s.patrol[0].hp = 1;
  const after = step(s, "throw", [4, 5, 1]);
  assert.equal(after.carry, null);
  assert.equal(after.workersLost, 1);
  assert.equal(after.cleared, 1);
  assert.deepEqual(after.workers, []);
  assert.deepEqual(after.visitors, []);
});

test("walls, crates, occupied lanes and blocked chain reactions preserve the entire load", () => {
  const state = loaded({
    walls: [
      [3, 3, 1],
      [7, 5, 1],
    ],
    crates: [[3, 6, 1]],
    workers: [
      [3, 4, 1],
      [5, 5, 1],
      [6, 5, 1],
      [0, 5, 1],
    ],
  });
  const before = structuredClone(state);
  for (const p of [
    [3, 2, 1],
    [3, 3, 1],
    [3, 6, 1],
    [3, 8, 1],
    [5, 5, 1],
    [6, 5, 1],
    [4, 4, 1],
    [4, 5],
    [0, 5, 1],
    [-1, 5, 1],
  ]) {
    assert.equal(has(throwTargets(state), p), false);
    assert.throws(() => toss(state, p));
    assert.deepEqual(state, before);
  }
  const open = loaded({
    workers: [
      [3, 4, 1],
      [5, 5, 1],
    ],
  });
  assert.ok(has(throwTargets(open), [5, 5, 1]));
  assert.throws(() => toss(open, [6, 5, 1]));
  assert.throws(() => toss(open, [7, 5, 1]));
  assert.equal(open.carry.kind, "worker");
});

test("throw across gaps or aim into an opening to push a unit below and land in hot sauce", () => {
  const state = loaded({
    voids: [
      [4, 5, 1],
      [5, 5, 1],
    ],
    walls: [[4, 5]],
    workers: [
      [3, 4, 1],
      [5, 5],
    ],
  });
  assert.throws(() => toss(state, [4, 5, 1]));
  const across = step(state, "throw", [6, 5, 1]);
  assert.deepEqual(across.workers, [
    [5, 5],
    [6, 5, 1],
  ]);
  assert.deepEqual(across.workerHP, [4, 3]);
  assert.deepEqual(across.falls, []);
  state.fires = [{ at: [5, 5], remaining: 2 }];
  const down = step(state, "throw", [5, 5, 1]);
  assert.deepEqual(down.workers, [
    [6, 5],
    [5, 5],
  ]);
  assert.deepEqual(down.workerHP, [3, 1]);
  assert.equal(down.falls.length, 1);
  assert.deepEqual(down.falls[0].to, [5, 5]);
});

test("throwing a picketer into a ledge shove triggers both fall and tile damage on the target", () => {
  const s = platform({ workers: [], voids: [[7, 5, 1]] });
  s.visitors = [[3, 4, 1]];
  seed(s);
  const loadedPicketer = step(step(s, "use", [3, 4, 1]), "wait");
  loadedPicketer.drones = [{ id: 0, hp: 3, pos: [6, 5, 1] }];
  loadedPicketer.fires = [{ at: [7, 5], remaining: 2 }];
  const thrown = step(loadedPicketer, "throw", [6, 5, 1]);
  assert.deepEqual(thrown.visitors, [[6, 5, 1]]);
  assert.equal(thrown.patrol[0].stun, 1);
  assert.equal(thrown.patrol[0].hp, 1);
  assert.deepEqual(thrown.falls[0].to, [7, 5]);
  assert.deepEqual(thrown.drones, []);
  assert.equal(thrown.cleared, 0);
});
