import test from "node:test";
import assert from "node:assert/strict";
import { makeArena, normalizeArena } from "./arenas.js";
import { arenaGraph, flood, tileIndex } from "./board-size.js";
import { toggleRoom } from "./foundry/paint.js";
import { roomId } from "./foundry/recipes.js";
import { LAYERS } from "./board.js";

const presets = {
  hill: "95430f51a133bd7c",
  ctf: "62d3a5cf897e9892",
  dom: "b63a6937c7123fc0",
  escort: "d4b4e2e217385199",
};
test("original four starter boards are still exact presets", () => {
  for (const [mode, hash] of Object.entries(presets))
    assert.equal(makeArena({ mode, seed: 1 }).hash, hash);
});

for (const mode of Object.keys(presets))
  test(
    mode +
      " rolls different crossings, landings and objectives with no stranded tiles",
    () => {
      const sets = Array.from({ length: 4 }, () => new Set());
      for (let seed = 20; seed < 40; seed++) {
        const b = makeArena({ mode, seed });
        assert.equal(b.generatorVersion, 2);
        const features = [
          [b.packageAt, b.dock, b.zones, b.flags, b.bus],
          b.voids,
          [b.ramps, b.elevators],
          b.pads,
        ];
        features.forEach((f, i) => sets[i].add(JSON.stringify(f)));
        const graph = arenaGraph(b, "Dusty");
        const { dist } = flood(graph, [tileIndex(b, b.start)]);
        assert.ok(
          dist.every((d, i) => d >= 0 || graph.closed[i]),
          "island on " + seed,
        );
        for (const k of ["boxesAt", "ammoAt", "repairs", "boosts"]) {
          assert.equal(b[k].length, 2);
          if (mode !== "escort") {
            const [l, r] = b[k];
            assert.deepEqual([b.width - 1 - l[0], ...l.slice(1)], r);
          }
        }
      }
      for (const [i, s] of sets.entries())
        assert.ok(
          s.size >= 8,
          "feature " + i + " varied only " + s.size + " times",
        );
    },
  );

test("locking a room freezes either floor and its landmark on the next roll", () => {
  const base = makeArena({ recipe: "duty", seed: 369 });
  const duck = base.props.find((p) => p.name === "Duck");
  const id = roomId(base, duck.at);
  const keep = (p) => roomId(base, p) === id;
  const b = makeArena({ ...base, base, locks: [id], seed: 370 });
  for (const k of LAYERS)
    assert.deepEqual(b[k].filter(keep), base[k].filter(keep), k);
  assert.deepEqual(
    b.props.filter((p) => keep(p.at)),
    base.props.filter((p) => keep(p.at)),
  );
  assert.deepEqual(b.zones, base.zones);
  assert.notDeepEqual(b.walls, base.walls);
  assert.deepEqual(normalizeArena(b), b);
});

test("locked rerolls support hand-painted 2×2 domination zones", () => {
  const b = makeArena({ mode: "dom" });
  const middle = b.zones[1];
  middle.tiles = [0, 1, 3, 4].map((i) => middle.tiles[i]);
  const base = normalizeArena(b);
  const rolled = makeArena({ ...base, seed: 42, locks: [2], base });
  assert.deepEqual(rolled.zones, base.zones);
});

test("a competitive lock protects the opposite room and can be released from either side", () => {
  const base = makeArena({ seed: 2 });
  toggleRoom(base, [6, 11]);
  const rolled = makeArena({ ...base, base, seed: 3 });
  for (const id of [9, 10]) {
    const keep = (p) => roomId(base, p) === id;
    for (const k of LAYERS)
      assert.deepEqual(rolled[k].filter(keep), base[k].filter(keep), k);
  }
  toggleRoom(rolled, [15, 12, 1]);
  assert.deepEqual(rolled.locks, []);
});

test("a named prop keeps its paired cover when a distant room is locked", () => {
  for (const mode of ["hill", "dom", "ctf"]) {
    const base = makeArena({ mode, seed: 42 });
    const b = makeArena({ ...base, base, seed: 43, locks: [0] });
    for (const layer of ["walls", "crates", "voids"]) {
      const tiles = new Set(b[layer].map(String));
      for (const [x, ...rest] of b[layer])
        assert.ok(
          tiles.has(String([b.width - 1 - x, ...rest])),
          mode + " " + layer,
        );
    }
  }
});
