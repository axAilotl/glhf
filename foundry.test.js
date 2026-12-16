import test from "node:test";
import assert from "node:assert/strict";
import { makeArena, normalizeArena } from "./arenas.js";
import { roomId } from "./foundry/recipes.js";
import { paint } from "./foundry/paint.js";
import { publication } from "./publication.js";
import { tileIndex, tilePoint, inside } from "./board-size.js";

test("canonical generated board retains the two floors and ignores stale clocks and room state", () => {
  const board = makeArena({ mode: "ctf", seed: 13 });
  assert.deepEqual(makeArena({ mode: "ctf", seed: 13 }), board);
  const altered = {
    ...board,
    walls: [...board.walls].reverse(),
    roundCap: 500,
    hash: "bad",
    invites: { A: "private" },
    chat: ["private"],
    price: null,
  };
  assert.deepEqual(normalizeArena(altered), board);
  assert.deepEqual(
    publication("map", { title: "Shipment", data: altered }).data,
    board,
  );
  assert.ok(inside(board, [29, 21, 1]));
  assert.ok(!inside(board, [30, 21, 1]));
  assert.deepEqual(
    tilePoint(board, tileIndex(board, [29, 21, 1])),
    [29, 21, 1],
  );
  paint(board, [29, 21, 1], "floor");
  board.generatorVersion = 0;
  const saved = normalizeArena(board);
  assert.notEqual(saved.hash, altered.hash);
  assert.equal(saved.generatorVersion, 0);
  assert.equal(
    saved.voids.some((p) => String(p) === "29,21,1"),
    false,
  );
  assert.deepEqual(normalizeArena(JSON.parse(JSON.stringify(saved))), saved);
});

test("room rerolls preserve hand edits and reject a blocked locked exit", () => {
  const board = makeArena({ mode: "ctf", seed: 13 });
  const p = [29, 21, 1];
  paint(board, p, "floor");
  const lock = roomId(board, p);
  const next = makeArena({ ...board, locks: [lock], base: board, seed: 14 });
  assert.equal(
    next.voids.some((v) => String(v) === String(p)),
    false,
  );
  assert.notEqual(next.hash, board.hash);
  const block = makeArena();
  // Close the entire west deployment area, leaving every pad itself clear.
  const [x, y] = block.pads.A[0];
  for (let j = y - 1; j <= y + 1; j++)
    for (const i of [x - 1, x + 1]) paint(block, [i, j], "walls");
  for (const j of [y - 2, y + 2]) paint(block, [x, j], "walls");
  assert.throws(
    () =>
      makeArena({
        ...block,
        base: block,
        seed: 14,
        locks: [...new Set(block.walls.map((p) => roomId(block, p)))],
      }),
    /Locked room/,
  );
});

test("published arena input enforces board shape, bounded plain labels and separate objective tiles", () => {
  const b = makeArena();
  const malformed = [
    { width: 31 },
    { height: -1 },
    { floors: 3 },
    { seed: 2 ** 32 },
    { theme: "toString" },
    { recipe: ["packing"] },
    { title: "<b>hello</b>" },
    { title: "hello\u202e" },
    { title: "x".repeat(61) },
    { title: {} },
    { locks: [-1] },
    { locks: [1.5] },
    { locks: [30] },
    { walls: Array(1321).fill([1, 1]) },
    { voids: [[0, 0, 0]] },
    { spawns: [[0, 0]] },
    { walls: [[1.5, 1]] },
    {
      walls: [
        [0, 0],
        [0, 0],
      ],
    },
    { pads: { ...b.pads, A: [...b.pads.B] } },
    { props: [{ name: "Sofa", at: [0, 0] }] },
    { landmarks: [{ name: "Duck", at: [] }] },
    { props: Array(129).fill(b.props[0]) },
    { landmarks: [{ name: "<svg>", at: [0, 0] }] },
    { zones: [] },
    { attempt: 32 },
    { attempt: [1] },
    { zones: [{ ...b.zones[0], name: "bad\nname" }, ...b.zones.slice(1)] },
  ];
  for (const patch of malformed)
    assert.throws(
      () => normalizeArena({ ...b, ...patch }),
      Error,
      Object.keys(patch)[0],
    );
  assert.throws(() => makeArena({ recipe: "packing", mode: "ctf" }));
  assert.throws(() => makeArena({ recipe: "bus", size: ["compact"] }));
  assert.throws(
    () => normalizeArena({ ...b, walls: [...b.walls, b.start] }),
    /home pad/,
  );
  const trip = makeArena({ mode: "escort" });
  assert.throws(
    () => normalizeArena({ ...trip, bus: [trip.bus[0], trip.bus[2]] }),
    /continuous/,
  );
});

test("a single-tile choke and a one-sided opening are rejected before launch", () => {
  const b = makeArena();
  const [x, y] = b.start;
  for (let j = y - 1; j <= y + 1; j++)
    for (const i of [x - 1, x + 1]) {
      if (i !== x + 1 || j !== y) paint(b, [i, j], "walls");
    }
  for (const j of [y - 2, y + 2]) paint(b, [x, j], "walls");
  paint(b, [x + 1, y], "floor");
  paint(b, [x + 2, y], "floor");
  assert.throws(() => normalizeArena(b), /Widen this passage|two exits/);
  const unbalanced = makeArena();
  unbalanced.pads.A[0] = [0, 0];
  assert.throws(() => normalizeArena(unbalanced), /more than one step/);
});
