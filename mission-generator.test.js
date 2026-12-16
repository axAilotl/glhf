import test from "node:test";
import assert from "node:assert/strict";
import { generateMission } from "./mission-generator.js";
import {
  HEIGHT,
  WIDTH,
  atFloor,
  floorOf,
  has,
  inBounds,
  offset,
  path,
  same,
  terrain,
  validateMap,
} from "./board.js";
import { normalizeMap, mapThemes } from "./shared-map.js";
import { launch, step, dirs } from "./game.js";
import { airRoutes } from "./air-paths.js";
import { cardinal } from "./units.js";

const densities = ["light", "normal", "dense"];
const themes = Object.keys(mapThemes);
const count = process.env.GLHF_SWEEP === "1000" ? 1000 : 30;

test("Solo Foundry settings round-trip into fresh playable maps", () => {
  for (const seed of [0, 1, 0x80000000, 0xffffffff]) {
    const options = { seed, floors: 2, density: "dense", theme: "city" };
    const mission = generateMission(options);
    const saved = normalizeMap(mission);
    assert.ok(mission.title.includes(String(seed)));
    assert.deepEqual(launch(saved).visitors, mission.spawns.slice(0, 14));
    mission.walls.length = 0;
    assert.deepEqual(normalizeMap(generateMission(options)), saved);
  }
  for (const bad of [
    null,
    [],
    3,
    { seed: -1 },
    { seed: 0x100000000 },
    { seed: "7" },
    { seed: 1.1 },
    { theme: "toString" },
    { floors: "2" },
    { density: "none" },
    { walls: [] },
  ])
    assert.throws(() => generateMission(bad));
});

for (const floors of [1, 2])
  test(`Solo Foundry · ${floors}F · ${count} seeds per density`, () => {
    const totals = [];
    for (const density of densities) {
      let mass = 0;
      const routes = new Set();
      for (let seed = 0; seed < count; seed++) {
        const theme = themes[seed % themes.length];
        const m = generateMission({ seed, floors, density, theme });
        assert.equal(validateMap(m), "");
        assert.equal(m.theme, theme);
        assert.equal(m.floors, floors);
        assert.equal(m.spawns.length, 12 * floors);
        assert.equal(m.boxesAt.length, 2);
        assert.equal(floorOf(m.packageAt) + floorOf(m.dock), floors - 1);
        mass += m.walls.length + m.crates.length;
        routes.add(JSON.stringify([m.start, m.packageAt, m.dock]));
        // Use the solo pathfinder, independent of the Foundry graph.
        const closed = [...terrain(m), ...m.workers];
        let walk = 0,
          cleared = 0;
        for (const [i, [from, to]] of [
          [m.start, m.packageAt],
          [m.packageAt, m.dock],
        ].entries()) {
          const route = path(from, to, closed, m);
          assert.ok(route.length >= 9);
          walk += route.length;
          cleared += path(
            from,
            to,
            [...m.walls, ...m.voids, ...m.workers],
            m,
          ).length;
          const patrol = path(m.spawns[i], to, closed, m);
          assert.ok(patrol.length >= 2 && patrol.length <= 3);
          if (seed < 10)
            for (const p of route.slice(0, -1))
              assert.ok(path(from, to, [...closed, p], m).length);
        }
        assert.ok(cleared < walk);
        assert.ok(
          walk >= (floors === 2 ? 25 : 21) && walk <= (floors === 2 ? 39 : 34),
        );
      }
      totals.push(mass);
      assert.ok(routes.size >= count * 0.95);
    }
    assert.ok(totals[0] < totals[1] && totals[1] < totals[2]);
  });

test("Two-floor missions have real grapple and jetpack shortcuts", () => {
  for (const [seed, density] of densities.entries()) {
    const m = generateMission({ seed, density, floors: 2 });
    const [lower, upper] = [m.packageAt, m.dock].sort(
      (a, b) => floorOf(a) - floorOf(b),
    );
    const blocked = [...terrain(m), ...m.workers];
    const length = (a, b) =>
      same(a, b) ? 0 : path(a, b, blocked, m).length || Infinity;
    for (const gear of ["Grapple", "Jetpack"]) {
      const fast = m.voids.filter(floorOf).some((gap) => {
        const pos = atFloor(gap, 0);
        return airRoutes({ ...m, pos }, gear).some(
          ({ to, path: steps }) =>
            floorOf(to) &&
            !has(blocked, to) &&
            length(lower, pos) + steps.length + length(to, upper) <
              length(lower, upper),
        );
      });
      assert.ok(fast);
    }
  }
});

test("Dusty and Stampede can deliver on both tiers without mobility gear", () => {
  for (const floors of [1, 2])
    for (const bot of ["Dusty", "Stampede"]) {
      let s = launch({
        ...generateMission({ seed: 2026, floors }),
        count: 0,
        bot,
        liveAI: false,
      });
      while (s.phase === "playing") {
        const blocks = [
          ...terrain(s),
          ...s.workers,
          ...s.drones.map((d) => d.pos),
        ];
        const [next] = path(s.pos, s.parcel ?? s.dock, blocks, s, s.bot);
        const action =
          !next || !s.movesLeft
            ? "wait"
            : floorOf(next) !== floorOf(s.pos)
              ? "climb"
              : Object.keys(dirs).find((k) =>
                  same(offset(s.pos, dirs[k]), next),
                );
        s = step(s, action);
      }
      assert.equal(s.phase, "won");
    }
});

test("Forest missions ring part of the edge with a ridge and leave the middle open", () => {
  for (const density of densities)
    for (let seed = 0; seed < count; seed++) {
      const m = generateMission({ seed, floors: 2, density, theme: "forest" });
      assert.equal(validateMap(m), "");
      assert.deepEqual(normalizeMap(m).theme, "forest");
      const at = density + " " + seed;
      const sky = new Set(m.voids.map(String));
      const open = new Set([...m.walls, ...m.crates].map(String));
      let rim = 0,
        edge = 0;
      const crossings = new Set();
      for (let y = 0; y < HEIGHT; y++)
        for (let x = 0; x < WIDTH; x++) {
          const from = Math.min(x, y, WIDTH - 1 - x, HEIGHT - 1 - y);
          const ridge = !sky.has(String([x, y, 1]));
          if (ridge) assert.ok(from < 4, at);
          if (!from) {
            edge++;
            if (ridge) rim++;
          }
          if (ridge || open.has(String([x, y]))) continue;
          if (sky.has(String([x, y]))) continue;
          if (
            cardinal.some(([dx, dy]) => {
              const p = [x + dx, y + dy, 1];
              return inBounds(p) && !sky.has(String(p)) && !open.has(String(p));
            })
          )
            crossings.add(String([x, y]));
        }
      assert.ok(rim / edge > 0.3 && rim / edge < 0.85, at + " " + rim / edge);
      assert.ok(crossings.size >= 8, at + " " + crossings.size);
    }
});
