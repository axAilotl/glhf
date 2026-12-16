import test from "node:test";
import assert from "node:assert/strict";
import { LAYERS, has } from "./board.js";
import { step } from "./game.js";
import { startRun, makeEvent, playEvent } from "./run.js";
import { newCapture, appendCapture, frames, normalizeTape } from "./tape.js";

function arena(gear, changes = {}) {
  return startRun({
    layout: "Custom",
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    floors: 2,
    ramps: [[12, 3]],
    start: [4, 5],
    packageAt: [0, 1],
    dock: [0, 2],
    liveAI: false,
    utility: gear,
    gear,
    ...changes,
  });
}

test("solid decks block jetpack, equipped grapple and Faxwell even when an agent supplies an unlisted landing", () => {
  for (const upper of [false, true]) {
    const start = upper ? [4, 5, 1] : [4, 5];
    const other = upper ? [4, 5] : [4, 5, 1];
    for (const gear of ["Jetpack", "Grapple"]) {
      const s = arena(gear, { start, bot: "Faxwell" });
      assert.ok(!has(s.exits, other));
      assert.deepEqual(s.specialExits, []);
      const forged = { ...s, exits: [other], specialExits: [other] };
      for (const action of ["use", "special"]) {
        assert.throws(() => step(forged, action, other), /landing/);
      }
      assert.equal(s.jetCharges, gear === "Jetpack" ? 3 : 0);
    }
    const portal = arena("Portal", { start });
    assert.deepEqual(step(portal, "use", other).pos, other);
  }
});

test("a flight may cross a crate and a gap but cannot cut a corner, cross a wall or exceed three air steps", () => {
  const flight = arena("Jetpack", { crates: [[5, 5]], voids: [[6, 5]] });
  const next = step(flight, "use", [7, 5]);
  assert.deepEqual(next.jump.path, [
    [5, 5],
    [6, 5],
    [7, 5],
  ]);
  assert.equal(next.jetCharges, 2);
  for (const p of [
    [5, 5],
    [6, 5],
    [8, 5],
  ])
    assert.throws(() => step(flight, "use", p));
  const wall = arena("Jetpack", { walls: [[5, 5]] });
  assert.throws(() => step(wall, "use", [6, 5]));
  assert.deepEqual(step(wall, "use", [5, 4]).jump.path, [
    [4, 4],
    [5, 4],
  ]);
  const corner = arena("Jetpack", {
    walls: [
      [5, 5],
      [4, 4],
    ],
  });
  assert.throws(() => step(corner, "use", [5, 4]));
});

test("a real opening permits a three-step ascent, descent, or detour around an exposed rim", () => {
  for (const gear of ["Jetpack", "Grapple"]) {
    const hole = [5, 5, 1],
      rim = [6, 5, 1];
    const low = arena(gear, { bot: "Faxwell", voids: [hole] });
    const high = arena(gear, { bot: "Faxwell", start: rim, voids: [hole] });
    for (const action of ["use", "special"]) {
      assert.deepEqual(step(low, action, rim).jump.path, [[5, 5], hole, rim]);
      assert.deepEqual(step(high, action, low.start).jump.path, [
        hole,
        [5, 5],
        low.start,
      ]);
      assert.deepEqual(step(low, action, [4, 5, 1]).jump.path, [
        [5, 5],
        hole,
        [4, 5, 1],
      ]);
    }
    const plugged = arena(gear, { walls: [[5, 5]], voids: [hole] });
    assert.throws(() => step(plugged, "use", rim));
  }
});

test("the hook needs a lip immediately beside the shaft while a jetpack can fly on past it", () => {
  const opening = { voids: [[4, 5, 1]] };
  const hook = arena("Grapple", opening);
  assert.ok(has(hook.exits, [5, 5, 1]));
  assert.ok(!has(hook.exits, [6, 5, 1]));
  assert.throws(() => step(hook, "use", [6, 5, 1]));
  const down = arena("Grapple", { ...opening, start: [6, 5, 1] });
  assert.throws(() => step(down, "use", [4, 5]));
  const jet = arena("Jetpack", opening);
  assert.deepEqual(step(jet, "use", [6, 5, 1]).jump.path, [
    [4, 5, 1],
    [5, 5, 1],
    [6, 5, 1],
  ]);
});

test("a portal ignores the intervening tile but requires an open horizontal or vertical exit", () => {
  for (const layer of ["walls", "crates", "workers", "voids"]) {
    const open = arena("Portal", { [layer]: [[5, 5]] });
    assert.deepEqual(step(open, "use", [6, 5]).pos, [6, 5]);
    const blocked = arena("Portal", {
      [layer]: [
        [6, 5],
        [4, 5, 1],
      ],
    });
    for (const p of [
      [6, 5],
      [4, 5, 1],
    ])
      assert.throws(() => step(blocked, "use", p));
  }
  assert.deepEqual(step(arena("Portal"), "use", [6, 5]).pos, [6, 5]);
});

test("replays retain a detour through a side opening even when the target is directly overhead", () => {
  const start = arena("Jetpack", { voids: [[5, 5, 1]] });
  const tape = newCapture(start);
  const event = makeEvent(
    start,
    "play",
    { action: "use", target: [4, 5, 1] },
    "Agent",
  );
  appendCapture(tape, playEvent(start, event));
  const playback = frames(normalizeTape(JSON.parse(JSON.stringify(tape))));
  assert.deepEqual(playback[1].jump.path, [
    [5, 5],
    [5, 5, 1],
    [4, 5, 1],
  ]);
});
