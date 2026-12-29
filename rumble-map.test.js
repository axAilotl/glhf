// The boards of Royal Rumble: frozen seeds, fair starts and a floor that closes.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { makeArena, newMap, normalizeArena } from "./arenas.js";
import {
  CONNECTORS,
  LAYERS,
  atFloor,
  canRide,
  distance,
  floorOf,
  has,
} from "./board.js";
import { arenaGraph, flood, tileIndex, tilePoint } from "./board-size.js";
import { bots } from "./catalog.js";
import { customBots } from "./drives.js";
import { drive } from "./ground.js";
import { quadOn } from "./foundry/symmetry.js";
import { courierStats } from "./match-kit.js";
import { returnTiles } from "./match-return.js";
import { scenarioMap } from "./modes/maps.js";
import { insideArea, noticeRounds, openZones } from "./modes/rumble.js";
import { rumbleRoom } from "./modes/scenarios.js";
import { formatProblem } from "./roster.js";

const sizes = Object.keys(rumbleRoom);
const make = (size, seed, more) =>
  makeArena(newMap({ mode: "rumble", size, seed, ...more }));
const spread = (list) => Math.max(...list) - Math.min(...list);
const lowest = (list) => Math.min(...list);

// Recordings draw their board from its seed again. These cover whole boards of
// version 1. A change to one breaks every recording made on it.
const golden = {
  compact: "b631bd00c8f0bc57",
  large: "9da9d52d5f219844",
  grand: "ac310ded10724b93",
};
for (const size of sizes)
  test("version 1 still draws the same " + size + " rumbles", () => {
    const boards = [0, 1, 2, 7, 42, 0xffffffff].map((seed) => make(size, seed));
    boards.push(make(size, 9, { theme: "forest" }));
    const hash = createHash("sha256").update(JSON.stringify(boards));
    assert.equal(hash.digest("hex").slice(0, 16), golden[size]);
  });

test("a rumble board is drawn again from its seed, whatever else it says", () => {
  for (const size of sizes) {
    const b = make(size, 11);
    assert.equal(b.generatorVersion, 1);
    assert.equal(b.movementVersion, size === "grand" ? 2 : 1);
    assert.deepEqual(makeArena({ mode: "rumble", size, seed: 11 }), b);
    const bent = structuredClone(b);
    Object.assign(bent, { roundCap: 99, walls: [], zones: [], returns: {} });
    bent.pads.A = [[0, 0]];
    bent.schedule[2].keep = [0, 0, 1, 1];
    assert.deepEqual(normalizeArena(bent), b);
    assert.equal(formatProblem(b, rumbleRoom[size]), null);
    assert.deepEqual(Object.values(b.pads).flat().length, rumbleRoom[size]);
  }
  assert.equal(makeArena({ mode: "rumble" }).size, "compact");
  assert.throws(() => make("large", 1, { recipe: "duty" }), /its own layouts/);
  assert.throws(() => make("large", 1, { density: "dense" }), /its own layout/);
  assert.throws(() => make("large", 1, { locks: [1] }), /room locks/);
  assert.throws(() => scenarioMap({ mode: "picnic" }, makeArena), /picnic/);
});

// One robot for each way of getting around, out of every chassis there is.
const travellers = [
  ...new Map(
    [...bots, ...customBots].map((bot) => [
      CONNECTORS.filter((k) => canRide(bot, k)).join() + drive(bot).rubble,
      bot,
    ]),
  ).values(),
];
const slowest = lowest(
  [...bots, ...customBots].map((bot) => courierStats(bot).maxMoves),
);

for (const size of sizes)
  test(
    "every start of a " + size + " rumble is fair and reaches it all",
    () => {
      for (let seed = 100; seed < 130; seed++) {
        const b = make(size, seed);
        const say = (what) => `${what} on ${size} seed ${seed}`;
        const quad = quadOn(b);
        for (const layer of LAYERS)
          for (const p of b[layer])
            assert.ok(
              quad(p).every((q) => has(b[layer], q)),
              say(layer + " lopsided at " + p),
            );
        const teams = Object.keys(b.pads);
        const starts = teams.map((t) => b.pads[t][0]);
        for (const { name, tiles } of b.zones)
          for (const { end } of b.schedule)
            assert.equal(
              new Set(tiles.map((p) => insideArea(b, end, p))).size,
              1,
              say(name + " is cut by an area"),
            );
        for (const [i, p] of starts.entries())
          for (const q of starts.slice(0, i))
            assert.ok(distance(p, q) >= 5, say("starts too close"));
        // Two, four, eight and twelve players all have exactly alike starts.
        for (let i = 0; i < starts.length; i += 4)
          assert.deepEqual(
            starts
              .slice(i, i + 4)
              .map(String)
              .sort(),
            quad(starts[i]).map(String).sort(),
          );

        const solid = [...b.walls, ...b.voids, ...b.crates];
        for (const bot of travellers) {
          const graph = arenaGraph(b, bot);
          const to = b.zones.map(
            (z) =>
              flood(
                graph,
                z.tiles.map((p) => tileIndex(b, p)),
              ).dist,
          );
          const walks = starts.map((p) => to.map((d) => d[tileIndex(b, p)]));
          assert.ok(
            walks.flat().every((d) => d > 0),
            say(bot + " is cut off"),
          );
          const [middle, ...outer] = to;
          const near = walks.map(lowest);
          assert.ok(
            lowest(near) >= 6 && spread(near) <= 1,
            say("unfair start"),
          );
          assert.ok(spread(walks.map(([d]) => d)) <= 2, say("unfair middle"));
          assert.ok(outer.length && middle);
          // No tile of the floor is sealed off.
          for (const [i, d] of middle.entries())
            assert.ok(d >= 0 || graph.closed[i], say("pocket"));

          for (const [
            stage,
            { keep, start, end, notice },
          ] of b.schedule.entries()) {
            const inside = (p) => insideArea(b, end, p);
            const beyond = [...graph.edges.keys()]
              .map((i) => tilePoint(b, i))
              .filter((p) => !inside(p));
            const own = flood(arenaGraph(b, bot, beyond), [
              tileIndex(b, b.zones[0].tiles[0]),
            ]).dist;
            const back = teams.flatMap((t) => b.returns[t][stage]);
            assert.equal(new Set(back.map(String)).size, teams.length);
            for (const p of back) {
              assert.ok(inside(p) && !has(solid, p), say("closed return tile"));
              assert.ok(!b.zones.some((z) => has(z.tiles, p)));
              assert.ok(own[tileIndex(b, p)] >= 0, say("return tile cut off"));
            }
            for (const i of openZones({ mode: b.mode, board: b, round: end }))
              for (const p of b.zones[i].tiles)
                assert.ok(own[tileIndex(b, p)] >= 0, say("open spot cut off"));
            const before = b.schedule[stage - 1];
            if (!before) continue;
            assert.equal(start, before.end + 1);
            assert.equal(notice, start - noticeRounds);
            assert.ok(
              keep.every((n, i) =>
                i < 2 ? n > before.keep[i] : n < before.keep[i],
              ),
            );
            // The slowest robot walks out in its turns of the notice.
            const pace = slowest + 2 + (size === "grand" ? 1 : 0);
            const out = flood(
              graph,
              [...graph.edges.keys()].filter((i) => inside(tilePoint(b, i))),
            ).dist;
            for (const [i, d] of out.entries())
              if (
                !graph.closed[i] &&
                insideArea(b, before.end, tilePoint(b, i))
              )
                assert.ok(d <= pace * (noticeRounds + 1), say("no way out"));
          }
        }
        // Some way up stays open to everyone for as long as there is a deck.
        const last = b.schedule.at(-1).end;
        assert.ok(b.ramps.every((p) => insideArea(b, last, p)));
        assert.ok(b.boosts.every((p) => floorOf(p) && !has(b.voids, p)));
        assert.ok(b.ramps.every((p) => !has(b.voids, atFloor(p, 1))));
      }
    },
  );

test("spots close with the floor, from many to one", () => {
  const counts = (size) => {
    const b = make(size, 5);
    return Array.from(
      { length: b.roundCap },
      (_, i) => openZones({ mode: "rumble", board: b, round: i + 1 }).length,
    ).join(" ");
  };
  assert.equal(counts("compact"), "3 3 3 3 3 3 3 3 3 3 1 1 1 1 1");
  assert.equal(counts("large"), "5 5 5 5 5 3 3 3 3 3 1 1 1 1 1");
  assert.equal(counts("grand"), "7 7 7 7 7 3 3 3 3 3 1 1 1 1 1");
  for (const size of sizes) {
    const b = make(size, 5);
    assert.equal(new Set(b.zones.map((z) => z.name)).size, b.zones.length);
    // A robot that comes back does so on ground that is open a round later.
    for (let round = 1; round <= b.roundCap; round++)
      for (const team of Object.keys(b.pads)) {
        const [at, ...more] = returnTiles({ board: b, round }, team);
        assert.equal(more.length, 0);
        assert.ok(insideArea(b, round + 1, at) && insideArea(b, round, at));
      }
  }
});
