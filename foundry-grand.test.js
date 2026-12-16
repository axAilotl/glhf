import test from "node:test";
import assert from "node:assert/strict";
import { makeArena, normalizeArena, recipes, sizes } from "./arenas.js";
import { optionsFor, roomId } from "./foundry/recipes.js";
import { arenaGraph, flood, tileIndex } from "./board-size.js";
import { foundryGeneration } from "./match-protocol.js";
import { lobbyState, seatRequest, expireTurn } from "./match-room.js";
import { matchFrames, matchTape } from "./match-tape.js";
import { publication } from "./publication.js";
import { atFloor, floorOf } from "./board.js";
import { readySeat } from "./test-kits.js";

const seeds = Array.from({ length: 12 }, (_, i) => i + 1);
const ground = (b) => new Set([...b.walls, ...b.crates].map(String));

// Straight sight lines stop at walls and crates. Count the open tiles that see
// at least `range` tiles along a row or a column, themselves included.
function sight(b, range) {
  const cover = ground(b);
  const clear = (x, y) =>
    x >= 0 &&
    y >= 0 &&
    x < b.width &&
    y < b.height &&
    !cover.has(String([x, y]));
  const look = (x, y, dx, dy) => {
    let n = 0;
    while (clear(x + dx * (n + 1), y + dy * (n + 1))) n++;
    return n;
  };
  let open = 0,
    long = 0,
    covered = 0;
  for (let y = 0; y < b.height; y++)
    for (let x = 0; x < b.width; x++) {
      if (!clear(x, y)) continue;
      open++;
      const across = look(x, y, 1, 0) + look(x, y, -1, 0) + 1,
        down = look(x, y, 0, 1) + look(x, y, 0, -1) + 1;
      if (across >= range && down >= range) long++;
      if (
        [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ].some(([dx, dy]) => cover.has(String([x + dx, y + dy])))
      )
        covered++;
    }
  return { long: long / open, covered: covered / open };
}
function rooms(b) {
  const count = Array((b.width / 6) * Math.floor(b.height / 5)).fill(0);
  for (const p of [...b.walls, ...b.crates])
    if (!floorOf(p)) count[roomId(b, p)]++;
  return count;
}

test("grand boards pair long open lanes with packed clusters of cover", (t) => {
  const report = [];
  for (const [recipe, r] of Object.entries(recipes))
    for (const mode of r.modes) {
      const boards = seeds.map((seed) =>
        makeArena({ recipe, mode, size: "grand", seed }),
      );
      const views = boards.map((b) => sight(b, 8));
      for (const [i, b] of boards.entries()) {
        const at = [recipe, mode, b.seed].join(" ");
        const load = rooms(b);
        // A third of the floor sees eight tiles on both axes, and a fifth of
        // it has cover to lean on.
        assert.ok(views[i].long > 0.3, at + " long " + views[i].long);
        assert.ok(views[i].covered > 0.2, at + " cover " + views[i].covered);
        // Rooms differ. The evenly spread rooms on smaller boards hold fewer
        // than one packed room in thirty, so a uniform grid fails here.
        assert.ok(load.filter((n) => n <= 2).length >= 8, at + " " + load);
        assert.ok(load.filter((n) => n >= 6).length >= 8, at + " " + load);
      }
      const mean = (k) =>
        Math.round((100 * views.reduce((n, v) => n + v[k], 0)) / views.length);
      report.push([recipe, mode, mean("long"), mean("covered")].join(" "));
    }
  t.diagnostic("long% covered%: " + report.join(", "));
});

test("grand keeps all three pads per team valid, reachable and within the old caps", () => {
  const ceiling = { hill: 20, ctf: 30, dom: 25, escort: 45 };
  for (const [recipe, r] of Object.entries(recipes))
    for (const mode of r.modes)
      for (const seed of seeds) {
        const b = makeArena({ recipe, mode, size: "grand", seed });
        assert.deepEqual([b.width, b.height], [36, 27]);
        assert.ok(b.roundCap <= ceiling[mode]);
        const graph = arenaGraph(b, "Dusty");
        const { dist } = flood(graph, [tileIndex(b, b.start)]);
        for (const p of [...b.pads.A, ...b.pads.B]) {
          assert.ok(dist[tileIndex(b, p)] >= 0);
          assert.ok(graph.edges[tileIndex(b, p)].length > 1);
        }
        assert.ok(dist.every((d, i) => d >= 0 || graph.closed[i]));
      }
});

test("every size reaches the agent schema, the locks and the replay limits", () => {
  assert.deepEqual(foundryGeneration.properties.size.enum, Object.keys(sizes));
  const base = makeArena({
    recipe: "duty",
    mode: "dom",
    size: "grand",
    seed: 8,
  });
  const every = Array.from({ length: 30 }, (_, i) => i);
  assert.equal(optionsFor({ ...base, base, locks: every }).locks.length, 30);
  assert.throws(() => optionsFor({ ...base, locks: [30] }), /lock/);
  const rolled = makeArena({ ...base, base, locks: [29], seed: 9 });
  const keep = (p) => [29, 24].includes(roomId(base, p));
  for (const k of ["walls", "crates", "voids"])
    assert.deepEqual(rolled[k].filter(keep), base[k].filter(keep), k);
});

test("a match on a grand board replays from its tape", () => {
  const board = makeArena({
    recipe: "ridge",
    mode: "hill",
    size: "grand",
    seed: 4,
  });
  const room = lobbyState({ hostSeat: null, board, opener: "A" });
  for (const seat of room.state.seats) readySeat(room, seat.id, false);
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  const entries = [{ delta: initial }];
  while (room.deadline) entries.push(...expireTurn(room, room.deadline));
  const { data } = publication("replay", {
    title: "Wide load",
    data: matchTape(room, entries),
  });
  assert.deepEqual(data.initial.board, board);
  const frames = [...matchFrames(data)];
  assert.equal(frames.at(-1).round, board.roundCap);
  assert.deepEqual(frames.at(-1).seats, room.state.seats);
});

for (const size of Object.keys(sizes))
  test(
    "Company Retreat at " + size + " keeps its ridges on parts of the edge",
    () => {
      for (const mode of recipes.ridge.modes)
        for (const seed of seeds) {
          const at = [mode, size, seed].join(" ");
          const b = makeArena({ recipe: "ridge", mode, size, seed });
          assert.equal(b.theme, "forest");
          const sky = new Set(b.voids.map(String));
          const up = [];
          let edge = 0,
            rim = 0;
          for (let y = 0; y < b.height; y++)
            for (let x = 0; x < b.width; x++) {
              const from = Math.min(x, y, b.width - 1 - x, b.height - 1 - y);
              const ridge = !sky.has(String([x, y, 1]));
              if (!from) {
                edge++;
                if (ridge) rim++;
              }
              if (ridge) up.push([x, y, from]);
            }
          // Nothing upstairs in the interior, and gaps in the outline.
          assert.ok(
            up.every(([, , from]) => from < 7),
            at,
          );
          assert.ok(
            rim / edge > 0.25 && rim / edge < 0.8,
            at + " " + rim / edge,
          );
          assert.ok(
            up.length < b.width * b.height * 0.45,
            at + " " + up.length,
          );
          // Mirrored for fairness, and crossed by two ways up for Dusty.
          for (const k of ["voids", "walls", "crates"]) {
            const set = new Set(b[k].map(String));
            for (const [x, y, z] of b[k])
              assert.ok(set.has(String(atFloor([b.width - 1 - x, y], z))), at);
          }
          assert.ok(b.ramps.length + b.elevators.length >= 4);
          // Both floors matter in every mode.
          const sites = [
            ...b.zones.map((z) => z.tiles[4]),
            ...Object.values(b.flags),
            ...Object.values(b.chutes),
          ].map(floorOf);
          assert.ok(sites.includes(0) && sites.includes(1), at);
          // Plenty of rim to jump off, onto clear ground.
          const closed = arenaGraph(b).closed;
          const drops = b.voids.filter(([x, y, z]) => {
            if (!z || closed[tileIndex(b, [x, y])]) return false;
            return [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ].some(([dx, dy]) => {
              const [i, j] = [x + dx, y + dy];
              return (
                i >= 0 &&
                j >= 0 &&
                i < b.width &&
                j < b.height &&
                !closed[tileIndex(b, [i, j, 1])]
              );
            });
          });
          assert.ok(drops.length >= 12, at + " drops " + drops.length);
          assert.deepEqual(normalizeArena(JSON.parse(JSON.stringify(b))), b);
        }
    },
  );

test("ridge rejects Last Bus as a new layout and rerolls around a locked room", () => {
  assert.throws(
    () => makeArena({ recipe: "ridge", mode: "escort" }),
    /support/,
  );
  for (const mode of recipes.ridge.modes) {
    const base = makeArena({ recipe: "ridge", mode, seed: 5 });
    const b = makeArena({ ...base, base, seed: 50, locks: [0] });
    assert.deepEqual(b.zones, base.zones);
    assert.notEqual(b.hash, base.hash);
  }
});
