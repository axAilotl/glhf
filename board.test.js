import test from "node:test";
import assert from "node:assert/strict";
import {
  maps,
  preset,
  inBounds,
  path,
  validateMap,
  expandLegacy,
  MAX_SPAWNS,
  atFloor,
  same as equal,
} from "./board.js";

const taxi = (p, q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]);
const includes = (list, t) => list.some((p) => equal(p, t));
function trip(m, blocks) {
  const a = path(m.start, m.packageAt, blocks, m),
    b = path(m.packageAt, m.dock, blocks, m);
  assert.ok(a.length && b.length, "Both delivery legs need walking routes");
  return [...a, ...b];
}
function wallGaps(m, blocks, depth) {
  const floor = (p) => inBounds(p) && !includes(blocks, p);
  return m.walls.filter(([x, y, z]) =>
    [
      [1, 0],
      [0, 1],
    ].some(([dx, dy]) => {
      const tile = (n) => atFloor([x + n * dx, y + n * dy], z);
      return (
        floor(tile(-1)) &&
        floor(tile(depth)) &&
        includes(m.walls, tile(depth - 1))
      );
    }),
  );
}
for (const name of maps)
  test(name + " · free routes, shortcuts and safe setup", () => {
    const m = preset(name);
    assert.equal(validateMap(m), "");
    assert.equal(m.spawns.length, m.floors === 2 ? MAX_SPAWNS : 12);
    assert.ok(m.spawns.every((p) => taxi(m.start, p) >= 7));
    assert.equal(m.boxesAt.length, 2);
    assert.ok(m.boxesAt.every((p) => taxi(m.start, p) >= 6));
    assert.ok(
      m.repairs.length &&
        m.ammoAt.length &&
        m.boosts.length &&
        m.workers.length &&
        m.voids.length,
    );
    const solid = [...m.walls, ...m.voids, ...m.workers];
    const blocked = [...solid, ...m.crates];
    const ordinary = trip(m, blocked);
    for (const box of m.boxesAt)
      assert.ok(
        path(m.start, box, blocked, m).length,
        "Both boxes are reachable without breaking crates",
      );
    assert.ok(
      trip(m, solid).length < ordinary.length,
      "Crates should provide a shortcut",
    );
    // No single open square (apart from objectives) can cut off the delivery.
    for (const p of ordinary)
      if (!equal(p, m.packageAt) && !equal(p, m.dock)) trip(m, [...blocked, p]);
    for (const depth of [1, 2])
      assert.ok(wallGaps(m, blocked, depth).length > 0);
  });

test("four-direction search cannot wrap across board edges", () => {
  assert.deepEqual(
    path(
      [14, 0],
      [0, 1],
      [
        [13, 0],
        [14, 1],
      ],
    ),
    [],
  );
  assert.deepEqual(
    path(
      [0, 10],
      [1, 9],
      [
        [0, 9],
        [1, 10],
      ],
    ),
    [],
  );
  assert.deepEqual(path([2, 0], [3, 0], [[3, 0]]), []);
  assert.deepEqual(path([0, 0], [0, 1], []), [[0, 1]]);
  assert.deepEqual(path([0, 0], [15, 0], []), []);
});

test("unsafe edits are rejected without mutating the preset", () => {
  const m = preset("Dock 01");
  for (const [key, point] of Object.entries({
    boxesAt: [0, 9],
    spawns: [3, 10],
    repairs: [1, 10],
    ammoAt: [0, 9],
    boosts: [1, 9],
  })) {
    assert.match(validateMap({ ...m, [key]: [point] }), /from the robot/);
  }
  assert.match(validateMap({ ...m, walls: [m.start] }), /Only one/);
  assert.match(validateMap({ ...m, packageAt: [NaN, 0] }), /inside/);
  assert.match(validateMap({ ...m, dock: [1, 9.5] }), /inside/);
  assert.match(
    validateMap({
      ...m,
      voids: [
        [1, 10],
        [0, 9],
      ],
    }),
    /parcel/,
  );
  assert.match(
    validateMap({
      ...m,
      crates: [
        [14, 1],
        [13, 0],
      ],
    }),
    /dock/,
  );
  assert.match(
    validateMap({
      ...m,
      boxesAt: [
        [8, 8],
        [10, 7],
        [14, 7],
      ],
    }),
    /two/,
  );
  m.walls.length = 0;
  assert.ok(preset("Dock 01").walls.length);
});

test("existing 9×7 layouts expand into the new grid", () => {
  const walls = [
    [1, 1],
    [2, 1],
    [3, 1],
    [3, 2],
    [3, 3],
    [3, 4],
    [3, 5],
    [7, 3],
  ];
  const m = expandLegacy(walls, "desert");
  assert.equal(m.theme, "desert");
  assert.equal(m.layout, "Custom");
  assert.deepEqual(
    m.walls,
    walls.map(([x, y]) => [x + 3, y + 2]),
  );
  assert.equal(validateMap(m), "");
});
