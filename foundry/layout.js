import { atFloor, CONNECTORS, LAYERS, distance } from "../board.js";
import { arenaGraph, flood, tileIndex } from "../board-size.js";
import { axes, roomId, lockedRooms, recipes } from "./recipes.js";
import { intersections } from "./intersections.js";
import { fitDistricts } from "./districts.js";
import { ridgeDeck, fitRidge, sealPockets } from "./ridge.js";
import { random } from "../seed.js";

function upperNodes(b, links, base) {
  const elevated = [
    ...axes(b),
    ...(base
      ? [...base.boosts, ...base.ammoAt, ...base.boxesAt, ...base.repairs]
      : []),
    ...b.workers,
    ...b.spawns,
    ...b.landmarks.map((l) => l.at),
  ].filter((p) => p[2]);
  return [...links, ...elevated];
}
// Build the upper floor outwards from its destinations. Wide landings join
// two crosswalks at different heights on the plan, leaving open air between.
function skyway(b, nodes, rng) {
  const xs = nodes.map((p) => p[0]),
    ys = nodes.map((p) => p[1]);
  const x = b.width / 2;
  const open = new Set();
  const add = (i, j) => {
    open.add(j * b.width + i);
    if (b.mode !== "escort") open.add(j * b.width + b.width - 1 - i);
  };
  const rect = (left, top, right, bottom) => {
    for (let j = Math.max(top, 0); j <= Math.min(b.height - 1, bottom); j++)
      for (let i = Math.max(left, 0); i <= Math.min(b.width - 1, right); i++)
        add(i, j);
  };
  const mid = Math.floor(b.height / 2);
  const row = b.flags.A?.[1] ?? (b.packageAt[2] ? b.packageAt[1] : null);
  const center = b.zones[1]?.tiles;
  const first = row ?? center?.[Math.floor(center.length / 2)][1] ?? mid;
  const outer = first < mid ? Math.max(...ys) : Math.min(...ys);
  const second = outer + (outer < mid ? -1 : 1) * Math.floor(rng() * 3);
  const left = Math.min(...xs),
    right = Math.max(...xs);
  const inset = Math.floor(rng() * 3);
  rect(left, first - 1, right, first + 1);
  rect(left + inset, second - 1, right - inset, second + Number(rng() < 0.5));
  const riser = 2 + Math.floor(rng() * 3);
  for (const col of [left + inset, right - inset, x - riser])
    rect(col - 1, Math.min(first, second), col + 1, Math.max(first, second));
  for (const [i, j] of nodes) {
    const to = Math.abs(j - first) < Math.abs(j - second) ? first : second;
    const radius = rng() < 0.4 ? 2 : 1;
    rect(i - radius, j - 1, i + radius, j + 1);
    rect(i - 1, Math.min(j, to), i + 1, Math.max(j, to));
  }
  for (let j = 0; j < b.height; j++)
    for (let i = 0; i < b.width; i++)
      if (!open.has(j * b.width + i)) b.voids.push([i, j, 1]);
}

// Each footprint has a clear border. Two adjacent rooms share a two-wide
// street. Rotate/refit the corners, loading bays and breakable shortcuts.
const rooms = [
  ["###.", "#...", "...."],
  ["..#.", "..+.", "..#."],
  ["....", "#++#", "...."],
  ["##..", "....", "..++"],
  ["....", ".##.", ".##."],
  ["....", "....", "++.."],
  [".#..", ".#..", ".#++"],
  ["....", ".~~.", ".~~."],
];

// Preserve the authored tiles, including both halves of paired cover.
// Props are only a visual treatment. A single named prop on one half must
// never cause the collision tile opposite it to disappear on a reroll.
function keepRooms(b, base, locked, versus, pair) {
  b.props = structuredClone(
    base.props.filter((v) => locked(v.at) || v.name !== "Freight"),
  );
  const featureTiles = new Set(
    b.props.flatMap(({ at }) => (versus ? pair(at) : [at])).map(String),
  );
  const keep = (p) => locked(p) || featureTiles.has(String(p));
  for (const k of ["voids", "walls", "crates"])
    b[k] = [...b[k].filter((p) => !keep(p)), ...base[k].filter(keep)];
  for (const k of ["boosts", "ammoAt", "boxesAt", "repairs", "dronesAt"])
    b[k] = structuredClone(base[k]);
  // Rubble and belts belong to their room. Team ramps stay put like any other
  // connector, so the rooms around them refit to the same landings.
  const rubble = base.rubble?.filter(locked);
  const belts = base.belts?.filter((belt) => locked(belt.at));
  if (rubble?.length) b.rubble = structuredClone(rubble);
  if (belts?.length) b.belts = structuredClone(belts);
  if (base.teamRamps) b.teamRamps = structuredClone(base.teamRamps);
}

export function layOut(b, base, attempt, decor) {
  b.generatorVersion = 2;
  intersections(b, base, attempt);
  const rng = random(
      b.seed ^ recipes[b.recipe].salt ^ Math.imul(attempt + 1, 0x5a9d31),
    ),
    pick = (list) => list[Math.floor(rng() * list.length)];
  const links = [
    ...CONNECTORS.flatMap((k) => b[k]),
    ...Object.values(base?.teamRamps ?? {}).flat(),
  ];
  const x = b.width / 2,
    y = Math.floor(b.height / 2);
  const versus = b.mode !== "escort";
  const pair = ([i, j, z]) => [
    atFloor([i, j], z),
    atFloor([b.width - 1 - i, j], z),
  ];
  const ridge = b.recipe === "ridge";
  (ridge ? ridgeDeck : skyway)(b, upperNodes(b, links, base), rng);
  const frozen = lockedRooms(b);
  const locked = (p) => frozen.has(roomId(b, p));
  if (base) keepRooms(b, base, locked, versus, pair);
  const required = [
    ...axes(b),
    ...b.spawns,
    ...b.workers,
    ...links,
    ...links.map((p) => atFloor(p, 1)),
    ...b.landmarks.map((m) => m.at),
  ];
  const occupied = new Set(
    [...required, ...LAYERS.flatMap((k) => b[k])].map(String),
  );
  const clear = (p) => !occupied.has(String(p)) && !locked(p);
  function put(layer, points) {
    if (!points.every(clear)) return false;
    b[layer].push(...points);
    for (const p of points) occupied.add(String(p));
    return true;
  }
  const doors = new Set();
  for (const p of [
    ...b.pads.A,
    ...b.pads.B,
    ...b.bus,
    ...b.workers,
    ...links,
    ...links.map((p) => atFloor(p, 1)),
  ]) {
    for (const [dx, dy] of [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
    ])
      doors.add(String(atFloor([p[0] + dx, p[1] + dy], p[2])));
  }
  const plan = {
    b,
    base,
    pick,
    rng,
    x,
    y,
    pair,
    put,
    doors,
    clear,
    versus,
    density: { light: 0.53, normal: 0.79, dense: 1 }[b.density],
  };
  if (ridge) fitRidge(plan);
  if (!base) placeMascot(plan);
  (b.size === "grand" ? fitDistricts : fitRooms)(plan);
  if (!ridge) fitDeck(plan);
  if (!base && (ridge || b.size === "grand")) sealPockets(plan);

  const graph = arenaGraph(b, "Dusty");
  const { dist } = flood(graph, [tileIndex(b, b.start)]);
  // Existing hand-painted rooms can contain intentionally isolated scenery.
  if (!base && dist.some((d, i) => d < 0 && !graph.closed[i]))
    throw Error("An isolated platform needs a second connection.");
  if (
    base &&
    [...b.ammoAt, ...b.repairs, ...b.boosts, ...b.boxesAt].some(
      (p) => dist[tileIndex(b, p)] < 0,
    )
  )
    throw Error("The locked plan cuts off a supply tile.");
  if (!base) placeSupplies(plan);
  for (const at of b.crates)
    if (!locked(at) && decor() < 0.35) b.props.push({ name: "Freight", at });
}

// The recipe's mascot is real cover with a stable name for route calls.
function placeMascot({ b, x, y, pair, put, doors, versus }) {
  const candidates = versus
    ? [0, 1, -1, 2, -2, 3, -3, 4, -4].map((j) => [x - 1, y + j])
    : [
        [b.bus[1][0] + 1, b.bus[1][1]],
        [b.bus[1][0] + 2, b.bus[1][1]],
      ];
  for (const p of candidates) {
    const group = versus ? pair(p) : [p];
    if (!group.some((q) => doors.has(String(q))) && put("walls", group)) {
      const feature = { name: recipes[b.recipe].prop, at: p };
      b.props.push(feature);
      b.landmarks.push(structuredClone(feature));
      break;
    }
  }
}

function fitRooms({ b, pick, rng, x, pair, put, doors, versus, density }) {
  for (let j = 0; j + 4 < b.height; j += 5) {
    for (let i = 0; i < (versus ? x : b.width); i += 6) {
      const pattern = pick(rooms),
        flip = rng() < 0.5,
        reverse = rng() < 0.5;
      if (rng() > density) continue;
      for (let v = 0; v < 3; v++)
        for (let u = 0; u < 4; u++) {
          const key = { "#": "walls", "+": "crates", "~": "voids" }[
            pattern[v][u]
          ];
          if (!key) continue;
          const p = [i + 1 + (flip ? 3 - u : u), j + 1 + (reverse ? 2 - v : v)];
          if (versus && p[0] >= x) continue;
          const group = versus ? pair(p) : [p];
          if (!group.some((q) => doors.has(String(q)))) put(key, group);
        }
    }
  }
}
function fitDeck({
  b,
  pick,
  rng,
  x,
  y,
  pair,
  put,
  doors,
  clear,
  versus,
  density,
}) {
  // Cut light wells between the landings. They double as drop routes and
  // openings for mobility gear. Each well has a clear landing underneath.
  const well = pick([2, 3, 4]);
  for (const dx of [well, well + 1]) {
    const row = y + (b.mode === "dom" ? 0 : pick([-1, 0, 1]));
    for (const j of [row, row + 1]) {
      const lower = pair([x - dx, j]);
      if (lower.every(clear)) put("voids", pair([x - dx, j, 1]));
    }
  }
  // Switch the flag run between a direct crossing and a split approach.
  if (b.mode === "ctf" && rng() < 0.75) {
    const col = x - pick([1, 2, 5]);
    const crossing = b.flags.A[1];
    put(pick(["crates", "walls", "voids"]), pair([col, crossing, 1]));
    put("crates", pair([col, crossing + pick([-1, 1]), 1]));
  }
  // Stagger baffles along the deck, keeping the approaches to lifts open.
  for (let i = x - 2; i > 1; i -= 3) {
    const row = y + pick([-3, -2, 0, 2, 3]);
    for (const j of [row, row + 1]) {
      const group = pair([i, j, 1]);
      if (rng() < density && group.every((p) => !doors.has(String(p))))
        put(pick(["crates", "walls"]), group);
    }
  }
  // A few single pieces of cover along exposed deck rims.
  const gaps = new Set(b.voids.map(String));
  for (let j = 1; j < b.height - 1; j += 2)
    for (let i = 1; i < x - 1; i += 3) {
      const p = [i, j, 1];
      if (
        rng() >= density * 0.7 ||
        ![j + 1, j - 1].some((v) => gaps.has(String([i, v, 1])))
      )
        continue;
      const group = versus ? pair(p) : [p];
      if (group.every((q) => !doors.has(String(q))))
        put(rng() < 0.55 ? "crates" : "walls", group);
    }
}
function placeSupplies({ b, x, pick, pair, put, clear }) {
  const candidates = [];
  for (let j = 1; j < b.height - 1; j++)
    for (let i = 1; i < x - 1; i++) {
      for (const p of [
        [i, j],
        [i, j, 1],
      ])
        if (pair(p).every(clear)) candidates.push(p);
    }
  for (const [layer, upper] of [
    ["repairs", false],
    ["boosts", true],
    ["ammoAt", false],
    ["boxesAt", false],
  ]) {
    const eligible = candidates.filter(
      (p) =>
        !!p[2] === upper &&
        pair(p).every(
          (q) =>
            clear(q) &&
            [...b.pads.A, ...b.pads.B].every(
              (s) => distance(q, s) >= (layer === "boxesAt" ? 6 : 3),
            ) &&
            b.landmarks.every((m) => distance(q, m.at) > 1) &&
            [...b.ammoAt, ...b.repairs, ...b.boosts].every(
              (a) => distance(q, a) > 2,
            ),
        ),
    );
    if (!eligible.length) throw Error("Leave a free bay for supplies.");
    put(layer, pair(pick(eligible)));
  }
}
