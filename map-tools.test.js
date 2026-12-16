import test from "node:test";
import assert from "node:assert/strict";
import { MAP_FIELDS, CONNECTORS } from "./board.js";
import { setup, launch } from "./game.js";
import { editMap, mapTool } from "./map-tools.js";
import { generateMission } from "./mission-generator.js";
import { normalizeMap } from "./shared-map.js";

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
    dronesAt: [[10, 7]],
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
    assert.deepEqual(playing[key], CONNECTORS.includes(key) ? [] : map[key]);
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

test("MCP two-level edits and saved maps preserve distinct floors and shared landings", () => {
  const s = room();
  const patch = {
    base: "blank",
    theme: "city",
    floors: 2,
    elevators: [[4, 6]],
    ramps: [[6, 5]],
    stairs: [[10, 3]],
    ladders: [[7, 4]],
    packageAt: [3, 1, 1],
    walls: [
      [2, 6],
      [5, 5, 1],
    ],
    boosts: [[2, 6, 1]],
    spawns: Array.from({ length: 24 }, (_, i) =>
      i < 12 ? [i + 1, 0] : [i - 11, 0, 1],
    ),
  };
  const preview = editMap(s, { ...patch, preview: true });
  const map = editMap(s, patch);
  assert.deepEqual(preview, map);
  assert.equal(map.count, 24);
  assert.equal(map.floors, 2);
  assert.deepEqual(map.packageAt, [3, 1, 1]);
  assert.equal(map.theme, "city");
  const saved = normalizeMap(map);
  assert.deepEqual(
    saved,
    normalizeMap(setup(JSON.parse(JSON.stringify(saved)))),
  );
  assert.deepEqual(launch(saved).visitors, map.spawns);
  for (const key of CONNECTORS) assert.deepEqual(saved[key], patch[key]);
  assert.deepEqual(saved.boosts, [[2, 6, 1]]);
  const updated = editMap(map, { theme: "office", walls: [[9, 4, 1]] });
  assert.equal(updated.floors, 2);
  assert.deepEqual(updated.elevators, [[4, 6]]);
  assert.deepEqual(updated.walls, [[9, 4, 1]]);
  assert.deepEqual(map.walls, [
    [2, 6],
    [5, 5, 1],
  ]);
  for (const invalid of [
    { floors: 0 },
    { floors: 1 },
    { floors: 3 },
    { ramps: [], elevators: [] },
    { stairs: [[4, 6]] },
    { ladders: [[10, 4, 1]] },
    { crates: [[10, 3, 1]] },
    { packageAt: [4, 6] },
    { walls: [[2, 5, 2]] },
  ])
    assert.throws(() => editMap(map, invalid));
  assert.equal(mapTool.inputSchema.properties.spawns.maxItems, 24);
  assert.equal(mapTool.inputSchema.properties.walls.items.maxItems, 3);
  assert.equal(mapTool.inputSchema.properties.ramps.items.maxItems, 2);
});

test("existing one-level saved maps can still be opened, edited and re-shared", () => {
  const original = normalizeMap({ ...room(), dronesAt: [] });
  const legacy = structuredClone(original);
  delete legacy.floors;
  delete legacy.dronesAt;
  for (const key of CONNECTORS) delete legacy[key];
  assert.deepEqual(normalizeMap(legacy), original);
  assert.deepEqual(normalizeMap(editMap(legacy, {})), original);
  assert.equal(editMap(legacy, { floors: 2, ramps: [[3, 10]] }).floors, 2);
});

test("neutral robots on either floor save independently of the picketer count", () => {
  const map = editMap(room(), {
    base: "blank",
    floors: 2,
    ramps: [[2, 8]],
    spawns: [[8, 2]],
    count: 0,
  });
  assert.deepEqual(map.dronesAt, []);
  assert.equal(mapTool.inputSchema.properties.dronesAt.maxItems, 6);
  const dronesAt = [
    [3, 10],
    [3, 10, 1],
    [5, 4],
    [4, 3],
    [6, 7, 1],
    [8, 9, 1],
  ];
  const edited = editMap(map, { dronesAt });
  assert.equal(edited.count, 0);
  const saved = normalizeMap(edited);
  assert.deepEqual(saved.dronesAt, dronesAt);
  assert.deepEqual(launch(saved).dronesAt, dronesAt);
  assert.deepEqual(editMap(edited, { count: 1 }).dronesAt, dronesAt);
  assert.deepEqual(editMap(edited, { dronesAt: [] }).dronesAt, []);
  assert.equal(
    normalizeMap({ ...saved, dronesAt: undefined }).dronesAt.length,
    0,
  );
  for (const invalid of [
    [...dronesAt, [13, 2]],
    [[1, 10]],
    [[8, 2]],
    [[2, 8, 1]],
    [
      [5, 5],
      [5, 5],
    ],
    [[8, 4, 2]],
    "bad",
  ]) {
    assert.throws(() => editMap(edited, { dronesAt: invalid }));
    assert.deepEqual(edited.dronesAt, dronesAt);
  }
});

test("procedural solo previews use the editor's board and can be patched or applied", () => {
  const s = room(),
    snapshot = structuredClone(s);
  const generate = { seed: 0, theme: "city", floors: 2, density: "dense" };
  const expected = generateMission(generate);
  const preview = editMap(s, { generate, preview: true });
  assert.deepEqual(s, snapshot);
  assert.deepEqual(
    normalizeMap(preview),
    normalizeMap({ ...expected, count: s.count }),
  );
  assert.deepEqual(preview, editMap(s, { generate }));
  const actual = editMap(s, { generate, count: 15, workers: [] });
  assert.equal(actual.count, 15);
  assert.deepEqual(actual.workers, []);
  assert.deepEqual(actual.dock, preview.dock);
  for (const invalid of [
    { generate: null },
    { generate: [] },
    { generate: {} },
    { generate: { seed: 4, extra: 1 } },
    { generate, base: "blank" },
    { generate, theme: "city" },
    { generate: { seed: -1 } },
  ])
    assert.throws(() => editMap(s, invalid));
});
