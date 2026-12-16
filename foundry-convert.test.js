import test from "node:test";
import assert from "node:assert/strict";
import { makeArena, normalizeArena, recipes, modes, sizes } from "./arenas.js";
import { convertMode } from "./foundry/convert.js";
import { paint } from "./foundry/paint.js";
import { CONNECTORS, floorOf } from "./board.js";

const terrain = ["walls", "crates", "voids", ...CONNECTORS];
const supplies = ["boosts", "ammoAt", "boxesAt", "repairs"];

for (const size of Object.keys(sizes))
  test("any recipe's terrain can change mode in place at " + size, () => {
    for (const [recipe, r] of Object.entries(recipes))
      for (const [i, from] of r.modes.entries())
        for (const to of Object.keys(modes)) {
          if (from === to) continue;
          const board = makeArena({ recipe, mode: from, size, seed: 3 + i });
          board.title = "Bring a coat";
          const before = structuredClone(board);
          const b = convertMode(board, to);
          const at = [recipe, size, from, to].join(" ");
          assert.deepEqual(board, before, "leaves its input alone");
          assert.equal(b.mode, to, at);
          assert.equal(b.recipe, recipe);
          assert.equal(b.title, "Bring a coat");
          for (const k of terrain) assert.deepEqual(b[k], board[k], at + k);
          assert.deepEqual(b.props, board.props);
          for (const k of supplies) assert.equal(b[k].length, board[k].length);
          // Importing, sharing and the lobby all use this gate.
          assert.deepEqual(normalizeArena(JSON.parse(JSON.stringify(b))), b);
          if (size === "compact") assert.deepEqual(convertMode(board, to), b);
          assert.equal(b.zones.length, ["hill", "dom"].includes(to) ? 3 : 0);
          assert.equal(b.workers.length, to === "escort" ? 4 : 0);
          assert.equal(b.pads.B.length, to === "escort" ? 0 : 3);
          if (to === "ctf") {
            assert.equal(floorOf(b.flags.A), 1);
            assert.equal(floorOf(b.chutes.A), 0);
          }
        }
  });

test("round trips don't pile up old landmarks, and the result can be painted", () => {
  // Hostile Merger has both a Handshake room and a Handshake prop.
  let b = makeArena({ recipe: "merger", mode: "dom", seed: 9 });
  const names = b.zones.map((z) => z.name);
  for (const mode of ["hill", "dom", "escort", "ctf", "hill"])
    b = convertMode(b, mode);
  assert.deepEqual(
    b.zones.map((z) => z.name),
    names,
  );
  const labels = b.landmarks.map((l) => l.name);
  assert.equal(
    labels.length,
    new Set(b.landmarks.map((l) => l.name + l.at)).size,
  );
  for (const name of names) {
    const marks = b.landmarks.filter((l) => l.name === name);
    const props = b.props.filter((p) => p.name === name);
    assert.equal(marks.length, 1 + props.length, name);
  }
  assert.ok(!labels.includes("Bus Stop"));
  const [x, y, z] = b.zones[0].tiles[4];
  const clear = structuredClone(b);
  paint(clear, z ? [x, y, z] : [x, y], "zone0");
  assert.deepEqual(normalizeArena(clear), b);
});

test("a board converted beyond its recipe can refit rooms around a lock", () => {
  const rolled = makeArena({ recipe: "packing", mode: "hill", seed: 6 });
  const base = convertMode(rolled, "ctf");
  assert.throws(() => makeArena({ ...base, seed: 7 }), /Convert a board/);
  const b = makeArena({ ...base, base, locks: [0], seed: 7 });
  assert.equal(b.mode, "ctf");
  assert.deepEqual(b.flags, base.flags);
  assert.notEqual(b.hash, base.hash);
});

test("a board with no room for the new mode says what to clear", () => {
  const b = makeArena({ recipe: "packing", mode: "hill", seed: 1 });
  assert.throws(() => convertMode(b, "race"), /game mode/);
  // Leave one single-file corridor round each floor.
  const keep = new Set(
    [
      ...b.pads.A,
      ...b.pads.B,
      ...b.zones.flatMap((zone) => zone.tiles),
      ...CONNECTORS.flatMap((k) => b[k].flatMap((p) => [p, [...p, 1]])),
    ].map(String),
  );
  for (let y = 0; y < b.height; y++)
    for (let x = 0; x < b.width; x++)
      for (const p of [
        [x, y],
        [x, y, 1],
      ])
        if ((x * y) % 2 && !keep.has(String(p))) paint(b, p, "walls");
  b.zones.forEach((zone) => paint(b, zone.tiles[4], "walls"));
  assert.throws(
    () => convertMode(b, "dom"),
    /Hostile Takeover doesn't fit.*Clear/,
  );
});
