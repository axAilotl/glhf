import test from "node:test";
import assert from "node:assert/strict";
import { MAP_FIELDS } from "./board.js";
import { setup, launch } from "./game.js";
import { editMap, mapTool } from "./map-tools.js";

function room() {
  return {
    ...setup({
      layout: "Burger Borough",
      bot: "Tread",
      weapon: "Slime",
      utility: "Portal",
      gear: "Portal",
      level: 3,
      goal: "Ghost",
      brief: "Please build a winding route.",
    }),
    revision: 12,
    agentSetup: true,
    unlocked: true,
  };
}

test("an agent can design every editable layer and launch the same mission", () => {
  const s = room();
  const map = {
    theme: "server",
    start: [1, 10],
    packageAt: [6, 0],
    dock: [14, 1],
    walls: [
      [4, 3],
      [4, 4],
    ],
    voids: [[6, 8]],
    crates: [[8, 7]],
    workers: [[8, 3]],
    spawns: [
      [7, 3],
      [9, 4],
    ],
    boxesAt: [
      [1, 3],
      [11, 3],
    ],
    boosts: [[10, 8]],
    repairs: [[5, 6]],
    ammoAt: [[4, 7]],
  };
  const args = { revision: s.revision, base: "blank", ...map };
  const proposed = editMap(s, { ...args, preview: true });
  const applied = editMap(s, args);
  assert.deepEqual(proposed, applied);
  assert.equal(applied.count, 2);
  assert.equal(applied.layout, "Custom");
  for (const key of [
    "bot",
    "weapon",
    "utility",
    "gear",
    "level",
    "goal",
    "brief",
  ])
    assert.equal(applied[key], s[key]);
  const playing = launch(applied);
  for (const key of MAP_FIELDS) {
    assert.ok(Object.hasOwn(mapTool.inputSchema.properties, key));
    assert.deepEqual(playing[key], map[key]);
  }
  assert.deepEqual(playing.visitors, map.spawns);
  assert.deepEqual(playing.pos, map.start);
  assert.deepEqual(playing.parcel, map.packageAt);
  assert.deepEqual(playing.ammoPacks, map.ammoAt);
});

test("a partial patch replaces only supplied layers, with ordered reserves and a bounded active count", () => {
  const s = room();
  const before = structuredClone(s);
  const patch = editMap(s, { revision: 12, walls: [], count: 3 });
  assert.equal(patch.theme, s.theme);
  assert.equal(patch.count, 3);
  assert.deepEqual(patch.walls, []);
  for (const key of MAP_FIELDS.filter((key) => key !== "walls"))
    assert.deepEqual(patch[key], s[key]);
  const reduced = editMap(patch, {
    revision: 13,
    spawns: patch.spawns.slice(0, 1),
  });
  assert.equal(reduced.count, 1);
  const blank = editMap(s, { revision: 12, base: "blank" });
  assert.equal(blank.count, 0);
  assert.deepEqual(blank.start, [0, 10]);
  assert.deepEqual(blank.packageAt, [0, 0]);
  assert.deepEqual(blank.dock, [14, 0]);
  assert.deepEqual(s, before);
});

test("invalid proposals never alter the room, even when a layer is malformed", () => {
  const s = room();
  const before = structuredClone(s);
  for (const [patch, reason] of [
    [{ start: null }, /Invalid start/],
    [{ packageAt: [-1, 10] }, /Invalid packageAt/],
    [{ voids: [15, 0] }, /inside/],
    [{ walls: 42 }, /Invalid walls/],
    [{ walls: [[0, 0]] }, /Only one/],
    [
      {
        crates: [
          [1, 10],
          [0, 9],
        ],
      },
      /parcel/,
    ],
    [
      {
        workers: [
          [13, 0],
          [14, 1],
        ],
      },
      /dock/,
    ],
    [{ boxesAt: [[1, 10]] }, /at least 6/],
    [{ spawns: [[0, 8]] }, /at least 7/],
    [{ count: 1 }, /count/],
    [{ theme: "bad" }, /theme/],
    [{ base: null }, /base/],
    [{ preview: "true" }, /preview/],
    [{ agentSetup: true }, /Unknown/],
    [{ goal: "Rush" }, /Unknown/],
    [{ brief: "Replacement" }, /Unknown/],
    [{ level: 1 }, /Unknown/],
  ]) {
    assert.throws(
      () => editMap(s, { revision: 12, base: "blank", ...patch }),
      reason,
    );
    assert.deepEqual(s, before);
  }
});
