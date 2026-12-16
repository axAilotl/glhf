import {
  WIDTH,
  HEIGHT,
  LAYERS,
  CONNECTORS,
  atFloor,
  inBounds,
  offset,
  floorOf,
  tileId,
  distance,
  validateMap,
} from "./board.js";
import { arenaGraph, flood, tilePoint } from "./board-size.js";
import { mapThemes } from "./shared-map.js";
import { cardinal } from "./units.js";
import { random } from "./seed.js";

const area = WIDTH * HEIGHT;
const densities = ["light", "normal", "dense"];

function shuffle(list, rng) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Leave a street between blocks. Stagger each strip's cross streets, so the
// next junction might open onto a shelf, a shortcut or an exposed ledge.
function streets(size, rng) {
  const cuts = [0];
  let x = 0;
  // Fit two blocks at least two tiles wide before cutting a street.
  while (size - 1 - x >= 6) {
    x += 3 + Math.floor(rng() * Math.min(3, size - x - 6));
    cuts.push(x);
  }
  return cuts.map((from, i) => [from + 1, (cuts[i + 1] ?? size - 1) - 1]);
}

function buildFloor(board, z, density, rng) {
  const turn = rng() < 0.5;
  const [w, h] = turn ? [HEIGHT, WIDTH] : [WIDTH, HEIGHT];
  const tile = (x, y) => atFloor(turn ? [y, x] : [x, y], z);
  const blocks = streets(h, rng).flatMap(([t, b]) =>
    streets(w, rng).map(([l, r]) => [l, r, t, b]),
  );
  shuffle(blocks, rng);
  const wells = Math.round(blocks.length * (z ? 0.58 : 0.17));
  for (const [i, [l, r, t, b]] of blocks.entries()) {
    const gap = i < wells;
    const left = rng() < 0.5,
      top = rng() < 0.5;
    // Service alleys at ground level, cut back the upper deck at its rim.
    const edge = gap && (z || i === 0);
    const a = edge && l === 1 ? 0 : l;
    const end = edge && r === w - 2 ? w - 1 : r;
    const shape = density - Number(rng() < 0.2);
    const shelf = rng() < 0.5;
    const door =
      (shelf ? t : l) + Math.floor(rng() * (shelf ? b - t + 1 : r - l + 1));
    for (let y = t; y <= b; y++)
      for (let x = a; x <= end; x++) {
        if (gap) {
          board.voids.push(tile(x, y));
          continue;
        }
        const dx = left ? x - l : r - x,
          dy = top ? y - t : b - y;
        const [depth, side] = shelf ? [dx, dy] : [dy, dx];
        // A shelf, an L-shaped loading bay, or a filled block. A strip of
        // crates can be cleared to cut straight through instead of going round.
        if (depth && (shape <= 0 || (shape === 1 && side))) continue;
        if (shape < 0 && !side) continue;
        const crate = (shelf ? y : x) === door && side > 0;
        if (!crate || depth < 2)
          board[crate ? "crates" : "walls"].push(tile(x, y));
      }
  }
}

// Outdoors the upper floor is one bent ridge. It follows most of a long edge,
// turns a corner and sometimes a second, and leaves the middle open to the sky.
// Rock fills the outer row of ground beneath it.
function buildRidge(board, density, rng) {
  const roll = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const east = rng() < 0.5,
    south = rng() < 0.5;
  const tile = (x, y, z) =>
    atFloor([east ? WIDTH - 1 - x : x, south ? HEIGHT - 1 - y : y], z);
  const hook = rng() < 0.35;
  const length = hook ? WIDTH : roll(10, 13);
  const rim = Array.from({ length: WIDTH }, (_, x) =>
    x < length ? roll(3, 4) : 0,
  );
  const flanks = [
    [roll(7, 9), (x) => x],
    ...(hook ? [[roll(5, 6), (x) => WIDTH - 1 - x]] : []),
  ].map(([reach, inwards]) => {
    const width = Array.from({ length: reach }, () => roll(3, 4));
    return (x, y) => y < reach && inwards(x) < width[y];
  });
  const ridge = (x, y) => y < rim[x] || flanks.some((on) => on(x, y));
  const buried = new Set(
    [...board.walls, ...board.crates, ...board.voids].map(String),
  );
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) {
      if (!ridge(x, y)) {
        board.voids.push(tile(x, y, 1));
        continue;
      }
      const edge = !x || !y || x === WIDTH - 1 || y === HEIGHT - 1;
      if (!edge) continue;
      const rock = tile(x, y, 0);
      if (!buried.has(String(rock))) board.walls.push(rock);
      // Boulders stay on the summit, clear of the path along the rim.
      if (rng() < 0.06 + 0.1 * density)
        board[rng() < 0.3 ? "crates" : "walls"].push(tile(x, y, 1));
    }
}

// A picketer occupying any single intermediate tile must leave another
// walking route. Test just the first path, as every cut vertex lies on it.
function hasDetour(graph, source, { prev }, target) {
  for (let via = prev[target]; via !== source; via = prev[via]) {
    if (flood(graph, [source], new Set([via])).dist[target] < 0) return false;
  }
  return true;
}

// From open ground under a hole, one step up + one across reaches a rim.
// The same two steps in reverse descend. Both endpoints must be walkable.
function ledges(board, graph) {
  const jumps = [];
  for (const gap of board.voids.filter(floorOf)) {
    const under = tileId(gap) - area;
    if (graph.closed[under]) continue;
    for (const direction of cardinal) {
      const p = offset(gap, direction);
      if (inBounds(p) && !graph.closed[tileId(p)])
        jumps.push([under, tileId(p)]);
    }
  }
  return jumps;
}

function objectives(board, slots, graph, rng) {
  const start = tileId(board.start);
  const first = flood(graph, [start]);
  if (first.dist.some((d, i) => d < 0 && !graph.closed[i])) return false;
  const jumps = ledges(board, graph);
  const two = board.floors === 2;
  if (two && new Set(jumps.map(([i]) => i)).size < 8) return false;
  const open = arenaGraph({ ...board, crates: [] }, undefined, board.workers);
  const z = Number(two && rng() < 0.5);
  const deliveryFloor = two ? 1 - z : 0;
  const choices = slots.filter(
    (p) => distance(p, board.start) >= 8 && graph.edges[tileId(p)].length >= 2,
  );
  for (const parcel of choices.filter((p) => floorOf(p) === z).slice(0, 6)) {
    const a = tileId(parcel);
    if (first.dist[a] < 9 || first.dist[a] > 21) continue;
    const second = flood(graph, [a]);
    const shortcut = flood(open, [a]);
    if (!hasDetour(graph, start, first, a)) continue;
    for (const dock of choices) {
      if (floorOf(dock) !== deliveryFloor || distance(parcel, dock) < 7)
        continue;
      const b = tileId(dock),
        trip = first.dist[a] + second.dist[b];
      if (
        second.dist[b] < 9 ||
        second.dist[b] > 22 ||
        trip < (two ? 25 : 21) ||
        trip > (two ? 39 : 34)
      )
        continue;
      // Breaking crates must save steps, and a ledge crossing must
      // beat the usual parcel-to-dock route on two-floor missions.
      if (shortcut.dist[start] + shortcut.dist[b] >= trip) continue;
      if (two) {
        const exit = flood(graph, [b]);
        if (
          !jumps.some(
            (pair) =>
              second.dist[pair[z]] + 2 + exit.dist[pair[1 - z]] <
              second.dist[b],
          )
        )
          continue;
      }
      if (!hasDetour(graph, a, second, b)) continue;
      board.packageAt = parcel;
      board.dock = dock;
      return true;
    }
  }
  return false;
}

function populate(board, rng) {
  const { floors } = board;
  const terrain = arenaGraph(board);
  const slots = shuffle(
    Array.from({ length: area * floors }, (_, i) => tilePoint(board, i)).filter(
      (p) => !terrain.closed[tileId(p)],
    ),
    rng,
  );
  function take(test) {
    const i = slots.findIndex(test);
    return i < 0 ? null : slots.splice(i, 1)[0];
  }
  if (floors === 2) {
    const links = [];
    for (const kind of [...CONNECTORS, "ramps"]) {
      const point = take(
        (p) =>
          !floorOf(p) &&
          !terrain.closed[tileId(p) + area] &&
          links.every((q) => distance(p, q) >= 4),
      );
      if (!point) return false;
      links.push(point);
      board[kind].push(point);
      take((p) => tileId(p) === tileId(point) + area);
    }
  }
  board.start = take(
    ([x, y, z]) =>
      !z &&
      (x <= 1 || y <= 1 || x >= WIDTH - 2 || y >= HEIGHT - 2) &&
      terrain.edges[tileId([x, y])].length >= 2,
  );
  if (!board.start) return false;
  for (let i = 0; i < 2; i++) {
    const worker = take(
      (p) =>
        floorOf(p) === i % floors &&
        distance(p, board.start) >= 4 &&
        terrain.edges[tileId(p)].length >= 3,
    );
    if (!worker) return false;
    board.workers.push(worker);
  }
  const graph = arenaGraph(board, undefined, board.workers);
  return (
    objectives(board, slots, graph, rng) && populateTraffic(board, graph, take)
  );
}

function populateTraffic(board, graph, take) {
  const { floors, count } = board;
  const goals = [board.packageAt, board.dock];
  for (const goal of goals) take((p) => p === goal);
  // Put guards at both objectives even at low population. Interleave the
  // remaining patrols across decks and spread them before filling the gaps.
  for (let i = 0; i < 12 * floors; i++) {
    const goal = goals[i % 2];
    const patrol = i < 2 ? flood(graph, [tileId(goal)]).dist : null;
    const suits = (p) =>
      distance(atFloor(p, 0), board.start) >= 7 &&
      (!patrol || patrol[tileId(p)] <= 3) &&
      goals.every((q) => distance(p, q) >= 2) &&
      board.spawns.every((q) => distance(p, q) >= (i < count ? 3 : 2));
    let guard = take((p) => floorOf(p) === floorOf(goal) && suits(p));
    // A ridge is narrower than a deck. The overflow patrols the woods.
    if (!guard && !patrol && board.theme === "forest") guard = take(suits);
    if (!guard) return false;
    board.spawns.push(guard);
  }
  for (const kind of ["boxesAt", "repairs", "ammoAt", "boosts", "dronesAt"]) {
    for (let i = 0; i < 2; i++) {
      const p = take(
        (p) =>
          floorOf(p) === i % floors &&
          distance(p, board.start) >= (kind === "boxesAt" ? 6 : 3) &&
          board[kind].every((q) => distance(p, q) >= 4),
      );
      if (!p) return false;
      board[kind].push(p);
    }
  }
  return true;
}

export function generateMission(options = {}) {
  if (
    !options ||
    typeof options !== "object" ||
    Array.isArray(options) ||
    Object.keys(options).some(
      (k) => !["theme", "floors", "density", "seed"].includes(k),
    )
  )
    throw Error("Choose mission settings.");
  const {
    seed = 1,
    theme = "warehouse",
    floors = 1,
    density = "normal",
  } = options;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw Error("Seed must be an unsigned 32-bit integer.");
  if (typeof theme !== "string" || !Object.hasOwn(mapThemes, theme))
    throw Error("Unknown map theme.");
  if (floors !== 1 && floors !== 2) throw Error("Choose one or two floors.");
  if (!densities.includes(density))
    throw Error("Choose light, normal or dense cover.");
  const rng = random(seed);
  // Ridges have less room for five landings and a delivery, so roll longer.
  const ridge = theme === "forest" && floors === 2;
  const attempts = ridge ? 256 : 48;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const board = {
      layout: "Custom",
      title: `${mapThemes[theme]} #${seed} · ${floors}F · ${density}`,
      theme,
      floors,
      count: 7 * floors,
      ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    };
    const cover = densities.indexOf(density);
    buildFloor(board, 0, cover, rng);
    if (floors === 2) {
      if (ridge) buildRidge(board, cover, rng);
      else buildFloor(board, 1, cover, rng);
    }
    if (!populate(board, rng)) continue;
    const error = validateMap(board);
    if (error) throw Error(error);
    return board;
  }
  throw Error("No playable route for this seed. Try another layout.");
}
