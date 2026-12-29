// Draws a Royal Rumble board. One quarter of the map is drawn and repeated in
// the other three, so the starts come in fours that are exactly alike, and what
// is left to prove is that the fours are fair to each other. A recording draws
// its board again from the seed, so what version 1 draws never changes. The
// walkers and paces it proves with are fixed here for the same reason.
import { atFloor, distance } from "../board.js";
import { arenaGraph, flood, tileIndex } from "../board-size.js";
import { fitDistricts } from "../foundry/districts.js";
import { canonicalize } from "../foundry/generate.js";
import { fitRooms, placeSupplies } from "../foundry/layout.js";
import { settingsFor } from "../foundry/recipes.js";
import { sealPockets } from "../foundry/ridge.js";
import { quadOn, reflections } from "../foundry/symmetry.js";
import { movementOf } from "../movement-budget.js";
import { sides } from "../roster.js";
import { random } from "../seed.js";
import { cardinal } from "../units.js";
import { noticeRounds, spotsIn } from "./rumble.js";
import { rumbleRoom } from "./scenarios.js";

const version = 1,
  salt = 0x7a3b,
  title = "Open Plan";
// The looks a seed picks from when none is named.
const themes =
  "warehouse server diner desert office city cyberpunk space forest lab factory airport".split(
    " ",
  );
const attempts = 64;
// The last round of each stage. The last of them is the round cap.
const stageEnds = [5, 10, 15];
const stageNames = ["Whole floor", "Inner floor", "Last spot"];
// One of each way to change floors: lifts and ramps, stairs too, ladders too.
const walkers = ["Dusty", "Biscuit", "Otto"];
// What the slowest robot walks in a turn with a Sprint. Grand boards use
// movement version 2, which adds a step.
const slowest = { compact: 4, large: 4, grand: 5 };
// The least distance between two starts and between two return tiles, and the
// fewest steps from a start to a spot.
const startGap = 5,
  returnGap = 2,
  startWalk = 6;

const around = (n) => [n - 1, n, n + 1];
const middle = (length) =>
  length % 2 ? around((length - 1) / 2) : [length / 2 - 1, length / 2];
const corner = (x, y) => ({ name: "Booth", cols: around(x), rows: around(y) });
const beside = (x) => ({ name: "Pantry", cols: around(x) });
const above = (y) => ({ name: "Copier", rows: around(y) });
// What each footprint holds. `spots` are the groups that close, first to last.
// The one in the middle never does. `margins` are the columns and the rows that
// the later stages leave out on each side. A stage takes in a spot whole or
// leaves out all of it.
const plans = {
  compact: ({ roll }) =>
    roll()
      ? {
          spots: [beside(5)],
          margins: [
            [3, 2],
            [7, 4],
          ],
        }
      : {
          spots: [above(3)],
          margins: [
            [3, 2],
            [7, 5],
          ],
        },
  large: ({ n, roll }) =>
    roll()
      ? {
          spots: [beside(4), above(4)],
          margins: [
            [6, 3],
            [9, 6],
          ],
        }
      : {
          spots: [above(2), beside(n(6, 7))],
          margins: [
            [5, 4],
            [9, 6],
          ],
        },
  grand: ({ n, roll }) => ({
    spots: [corner(n(4, 5), n(4, 6)), roll() ? beside(9) : above(6)],
    margins: [
      [7, 4],
      [12, 8],
    ],
  }),
};

function placeSpots(b, spots) {
  const cells = ({ cols = middle(b.width), rows = middle(b.height) }) =>
    cols.flatMap((x) => rows.map((y) => [x, y]));
  b.zones = [{ name: "Watercooler", tiles: cells({}) }];
  for (const spot of spots) {
    const copies = cells(spot).map((p) => reflections(b, p));
    const group = new Map(
      [0, 1, 2, 3].map((k) => {
        const tiles = copies.map((four) => four[k]).sort(byRow);
        return [String(tiles), tiles];
      }),
    );
    for (const tiles of group.values())
      b.zones.push({ name: compass(b, tiles) + " " + spot.name, tiles });
  }
}
const byRow = (p, q) => p[0] - q[0] || p[1] - q[1];
function compass(b, tiles) {
  const [x, y] = tiles[Math.floor(tiles.length / 2)];
  const off = (n, length) =>
    middle(length).includes(n) ? 0 : n < length / 2 ? -1 : 1;
  const word = [
    { "-1": "North", 0: "", 1: "South" }[off(y, b.height)],
    { "-1": "West", 0: "", 1: "East" }[off(x, b.width)],
  ].join("");
  return word[0] + word.slice(1).toLowerCase();
}

// The deck lies over the middle, open above the spot in its centre.
function placeDeck(b) {
  const wide = Math.round(b.width * 0.27),
    deep = Math.round(b.height * 0.3);
  for (let y = 0; y < b.height; y++)
    for (let x = 0; x < b.width; x++) {
      const u = Math.abs(x - (b.width - 1) / 2),
        v = Math.abs(y - (b.height - 1) / 2);
      if (u > wide || v > deep || (u < 2 && v < 2)) b.voids.push([x, y, 1]);
    }
  return {
    left: Math.ceil((b.width - 1) / 2 - wide),
    top: Math.ceil((b.height - 1) / 2 - deep),
  };
}

// Ways up. The ramps are inside the last area, so no stage strands the deck.
function placeClimbs({ b, n, roll, put, guard }, deck) {
  const [, , last] = b.schedule.map(({ keep }) => keep);
  const { left, top } = deck;
  const inner = [Math.max(left, last[0]), Math.max(top, last[1])];
  const kinds = ["ramps", "elevators", roll() ? "stairs" : "ladders"];
  for (const kind of kinds) {
    const [x0, y0] = kind === "ramps" ? inner : [left, top];
    for (let tries = 0; ; tries++) {
      if (tries === 40) throw Error("Leave room for a way up.");
      const p = [n(x0, b.width / 2 - 3), n(y0, Math.floor(b.height / 2) - 2)];
      const feet = reflections(b, p);
      if (
        !put(
          kind,
          feet,
          feet.map((q) => atFloor(q, 1)),
        )
      )
        continue;
      guard([...feet, ...feet.map((q) => atFloor(q, 1))]);
      break;
    }
  }
}
// Some cover upstairs.
function coverDeck({ b, n, roll, put, pair, doors }, { left, top }) {
  const gaps = new Set(b.voids.map(String));
  for (let i = 0; i < b.width / 6; i++) {
    const group = pair([
      n(left, b.width / 2 - 1),
      n(top, Math.floor(b.height / 2)),
      1,
    ]);
    if (!group.some((p) => doors.has(String(p)) || gaps.has(String(p))))
      put(roll() ? "crates" : "walls", group);
  }
}

// Walking distances for each kind of walker, over the whole board or inside one
// area alone. A walk leaves out the drops off a ledge.
function surveys(b, keep) {
  const outside = keep
    ? [0, 1].flatMap((z) => tilesOf(b, z).filter((p) => !inKeep(keep, p)))
    : [];
  return walkers.map((bot) => {
    const graph = arenaGraph(b, bot, outside);
    const from = (tiles) =>
      flood(
        graph,
        tiles.map((p) => tileIndex(b, p)),
      ).dist;
    return { graph, from };
  });
}
const tilesOf = (b, z) =>
  Array.from({ length: b.width * b.height }, (_, i) =>
    atFloor([i % b.width, Math.floor(i / b.width)], z),
  );
const inKeep = ([left, top, right, bottom], [x, y]) =>
  x >= left && x <= right && y >= top && y <= bottom;
const spread = (list) => Math.max(...list) - Math.min(...list);

// One tile for each four in one quarter of the map, as far apart as they go.
// Every robot ends up as far from the nearest spot as any other, give or take
// a step, and as far from the middle, give or take two.
function choose(b, { fours, keep, zones, gap, walk, clear }) {
  const maps = surveys(b, keep).map(({ graph, from }) => ({
    graph,
    middle: from(b.zones[0].tiles),
    near: from(zones.flatMap((i) => b.zones[i].tiles)),
  }));
  const pair = quadOn(b);
  const spots = tilesOf(b, 0)
    .filter(([x, y]) => x < b.width / 2 && y < Math.floor(b.height / 2))
    .filter((p) => clear(p) && (!keep || inKeep(keep, p)))
    .map((at) => {
      const i = tileIndex(b, at);
      return {
        at,
        ways: maps[0].graph.edges[i].length,
        near: maps.map((m) => m.near[i]),
        middle: maps.map((m) => m.middle[i]),
      };
    })
    .filter((s) => s.ways > 1 && s.near.every((d) => d >= walk));
  const apart = (list) => {
    const all = list.flatMap((s) => pair(s.at));
    let least = Infinity;
    for (const [i, p] of all.entries())
      for (const q of all.slice(0, i)) least = Math.min(least, distance(p, q));
    return least;
  };
  const even = (list) =>
    walkers.every(
      (_, k) =>
        spread(list.map((s) => s.near[k])) <= 1 &&
        spread(list.map((s) => s.middle[k])) <= 2,
    );
  let best,
    widest = gap - 1;
  const grow = (list, from) => {
    if (list.length && (!even(list) || apart(list) <= widest)) return;
    if (list.length === fours) {
      [best, widest] = [list, apart(list)];
      return;
    }
    for (let i = from; i < spots.length; i++) grow([...list, spots[i]], i + 1);
  };
  grow([], 0);
  if (!best) throw Error("Leave room for every robot.");
  return best.flatMap((s) => reflections(b, s.at));
}

// Everything a match counts on that the choice of tiles above has not proved.
function prove(b) {
  for (const [stage, { keep }] of b.schedule.entries()) {
    const open = spotsIn(b, b.schedule[stage]);
    const stops = [
      ...open.flatMap((i) => b.zones[i].tiles),
      ...Object.keys(b.pads).flatMap((team) => b.returns[team][stage]),
    ];
    for (const { from } of surveys(b, keep)) {
      const reach = from(b.zones[0].tiles);
      if (stops.some((p) => reach[tileIndex(b, p)] < 0))
        throw Error("An area must hold together by itself.");
    }
    const next = b.schedule[stage + 1];
    if (!next) continue;
    // A robot has a turn in each round of the notice and in the round that
    // closes the ground.
    const budget = slowest[b.size] * (noticeRounds + 1);
    const inside = [0, 1].flatMap((z) =>
      tilesOf(b, z).filter((p) => inKeep(next.keep, p)),
    );
    for (const { graph, from } of surveys(b)) {
      const out = from(inside);
      for (const z of [0, 1])
        for (const p of tilesOf(b, z)) {
          const i = tileIndex(b, p);
          if (graph.closed[i] || !inKeep(keep, p)) continue;
          if (out[i] < 0 || out[i] > budget)
            throw Error("Leave a way out of ground that is about to close.");
        }
    }
  }
}

function draw(b) {
  const rng = random(b.seed ^ salt ^ Math.imul(b.attempt + 1, 0x2c1b3c6d));
  const n = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const roll = () => rng() < 0.5;
  const { spots, margins } = plans[b.size]({ n, roll });
  const occupied = new Set(),
    doors = new Set();
  const clear = (p) => !occupied.has(String(p));
  const claim = (tiles) => tiles.forEach((p) => occupied.add(String(p)));
  const pair = quadOn(b);
  const plan = {
    b,
    rng,
    n,
    roll,
    pick: (list) => list[Math.floor(rng() * list.length)],
    x: b.width / 2,
    y: Math.floor(b.height / 2),
    versus: true,
    density: 0.75,
    pair,
    clear,
    doors,
    // `also` are tiles that the pieces need free but do not stand on.
    put(layer, tiles, also = []) {
      if (![...tiles, ...also].every(clear)) return false;
      b[layer].push(...tiles);
      claim([...tiles, ...also]);
      return true;
    },
    guard(tiles) {
      for (const [x, y, z] of tiles)
        for (const [dx, dy] of cardinal)
          doors.add(String(atFloor([x + dx, y + dy], z)));
    },
  };
  placeSpots(b, spots);
  claim(b.zones.flatMap((z) => z.tiles));
  b.packageAt = b.dock = b.zones[0].tiles[0];
  b.roundCap = stageEnds.at(-1);
  b.schedule = [[0, 0], ...margins].map(([x, y], i) => {
    const start = i ? stageEnds[i - 1] + 1 : 1;
    return {
      name: stageNames[i],
      start,
      end: stageEnds[i],
      notice: Math.max(1, start - noticeRounds),
      keep: [x, y, b.width - 1 - x, b.height - 1 - y],
    };
  });
  const deck = placeDeck(b);
  claim(b.voids);
  placeClimbs(plan, deck);
  (b.size === "grand" ? fitDistricts : fitRooms)(plan);
  coverDeck(plan, deck);
  b.start = b.zones[0].tiles[0];
  sealPockets(plan);

  const fours = rumbleRoom[b.size] / 4;
  const teams = sides.slice(0, rumbleRoom[b.size]);
  const starts = choose(b, {
    fours,
    zones: [...b.zones.keys()],
    gap: startGap,
    walk: startWalk,
    clear,
  });
  claim(starts);
  const later = b.schedule.slice(1).map((stage) => {
    const tiles = choose(b, {
      fours,
      keep: stage.keep,
      zones: spotsIn(b, stage),
      gap: returnGap,
      walk: 1,
      clear,
    });
    claim(tiles);
    return tiles;
  });
  b.pads = Object.fromEntries(teams.map((t, i) => [t, [starts[i]]]));
  b.returns = Object.fromEntries(
    teams.map((t, i) => [t, [starts, ...later].map((tiles) => [tiles[i]])]),
  );
  b.start = starts[0];
  for (let i = 0; i < (b.size === "compact" ? 1 : 2); i++) placeSupplies(plan);
  for (const at of b.crates)
    if (rng() < 0.35) b.props.push({ name: "Freight", at });
  prove(b);
  return b;
}

// `blank` comes from modes/maps.js, which draws the other scenarios.
export function rumbleMap(options, blank) {
  if (
    ![undefined, "packing"].includes(options.recipe) ||
    ![undefined, "normal"].includes(options.density)
  )
    throw Error("Royal Rumble uses its own layouts. Omit recipe and density.");
  const spec = settingsFor({
    mode: "hill",
    recipe: "packing",
    size: options.size ?? "compact",
    seed: options.seed,
    theme: options.theme,
  });
  if (options.theme === undefined)
    spec.theme = themes[Math.floor(random(spec.seed ^ salt)() * themes.length)];
  let last;
  for (let attempt = 0; attempt < attempts; attempt++)
    try {
      return canonicalize(
        draw(
          blank(spec, {
            mode: options.mode,
            title,
            generatorVersion: version,
            movementVersion: movementOf({
              size: spec.size,
              movementVersion: 2,
            }),
            attempt,
          }),
        ),
      );
    } catch (e) {
      last = e;
    }
  throw last;
}
