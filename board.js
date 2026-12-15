export const WIDTH = 15,
  HEIGHT = 11;
export const ANCHORS = ["start", "packageAt", "dock"];
export const LAYERS = [
  "walls",
  "voids",
  "crates",
  "boxesAt",
  "repairs",
  "ammoAt",
  "boosts",
  "workers",
  "spawns",
];
export const MAP_FIELDS = [...ANCHORS, ...LAYERS];
export const MAX_SPAWNS = 12;
export const BOX_STEPS = 3;
export const inBounds = (p) =>
  Array.isArray(p) &&
  p.length === 2 &&
  Number.isInteger(p[0]) &&
  Number.isInteger(p[1]) &&
  p[0] >= 0 &&
  p[1] >= 0 &&
  p[0] < WIDTH &&
  p[1] < HEIGHT;
const id = ([x, y]) => y * WIDTH + x;
export const distance = ([x, y], [a, b]) => Math.abs(x - a) + Math.abs(y - b);

export const same = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1];
export const has = (list, tile) => list.some((p) => same(p, tile));
export const terrain = (s) => [...s.walls, ...s.voids, ...s.crates];

// Return actual walked tiles, excluding the origin. No diagonal or wraparound steps.
export function path(start, end, blocked = []) {
  if (!inBounds(start) || !inBounds(end)) return [];
  const origin = id(start),
    target = id(end);
  if (origin === target) return [];
  const prev = new Int16Array(WIDTH * HEIGHT).fill(-1);
  for (const p of blocked) if (inBounds(p)) prev[id(p)] = -2;
  if (prev[target] === -2) return [];
  prev[origin] = origin;
  const queue = [origin];
  for (const n of queue) {
    const col = n % WIDTH;
    for (const next of [
      n + WIDTH,
      col ? n - 1 : -1,
      n - WIDTH,
      col < WIDTH - 1 ? n + 1 : -1,
    ]) {
      if (prev[next] !== -1) continue;
      prev[next] = n;
      if (next === target) {
        const route = [];
        for (let at = target; at !== origin; at = prev[at])
          route.push([at % WIDTH, Math.floor(at / WIDTH)]);
        return route.reverse();
      }
      queue.push(next);
    }
  }
  return [];
}

// Uppercase letters A–L order the picketers as their count increases.
const legend = {
  s: "start",
  p: "packageAt",
  d: "dock",
  "#": "walls",
  "~": "voids",
  "+": "crates",
  b: "boxesAt",
  r: "repairs",
  a: "ammoAt",
  t: "boosts",
  w: "workers",
};
function readStage(theme, title, rows) {
  const map = {
    theme,
    title,
    ...Object.fromEntries(LAYERS.map((key) => [key, []])),
  };
  if (rows.length !== HEIGHT || rows.some((row) => row.length !== WIDTH))
    throw Error("Incorrect map dimensions");
  rows.forEach((row, y) =>
    [...row].forEach((glyph, x) => {
      const p = [x, y],
        key = legend[glyph];
      if (glyph === ".") return;
      if (/^[A-L]$/.test(glyph)) map.spawns[glyph.charCodeAt(0) - 65] = p;
      else if (ANCHORS.includes(key)) map[key] = p;
      else map[key].push(p);
    }),
  );
  const blocked = [...map.walls, ...map.voids, ...map.crates];
  map.workers.sort(
    (a, b) =>
      path(map.start, a, blocked).length - path(map.start, b, blocked).length,
  );
  return map;
}
export const stages = {
  "Dock 01": readStage("warehouse", "Warehouse Delivery", [
    "p..K#...+.L...d",
    "..C.r.a##.##.F.",
    "..##.##..B##t.#",
    "..##.##E...w..#",
    ".H...##.I##....",
    "+b..A...+##rD..",
    "..##a.~..##.#..",
    "..##.t~G...J#..",
    "....+w..b##....",
    "....##...##.a~~",
    "s..........~~~~",
  ]),
  Overflow: readStage("warehouse", "Warehouse Overflow", [
    "p..H..+....#..d",
    "..###r..D#...G.",
    "..~~~a##.#.#..w",
    ".C....##....B.#",
    "#b.+#A.b.+....#",
    "...##.~~~.F##a.",
    "..w#.E..I..##tK",
    ".#.#..###+.J...",
    "...t..##..r~~~.",
    "....+.aL.#.~~~.",
    "s..~~~...#.....",
  ]),
  "Data Center": readStage("server", "Cold Aisle", [
    "p..+....+...F.d",
    ".#.#.#E...#..#.",
    ".#Ca.#.##K#t.#.",
    ".#.#+#.##.#B.#H",
    "...#A..##...~~.",
    "#b.......D#.~~.",
    "..r#.##I#.#b.J.",
    ".#.#Ga+.#.#.##.",
    ".#.t.##.#r.L##.",
    "...#.##.+.#a.w.",
    "s..#w...~~~..~~",
  ]),
  "Burger Borough": readStage("diner", "Drive-Thru Duty", [
    "p....K+..+....d",
    ".I##.a.D....L#.",
    "..##.##.##w..#.",
    "....A##b##..tG.",
    "+#C.....H.B.+..",
    "..b#.t+##.a#...",
    "..r#F.~~~~.#.##",
    "..w+..~~~~rE...",
    "...#.a.J...##..",
    ".#...##.##....~",
    "s....##.##..~~~",
  ]),
  "Dune Shift": readStage("desert", "Sunstone Market", [
    "p.K.~~G..+....d",
    ".w#...a#J...##.",
    "....Ar.#.#.tF..",
    ".+..##.D.#B.#..",
    "#bC.##.~~~..#.#",
    "...H+..~~~a+#L.",
    "....w#bE....#..",
    ".#..t#..##Ir..~",
    "...+..a.##..~~~",
    "....~~#....~~~~",
    "s..~~~#..~~~~~~",
  ]),
};
export const maps = Object.keys(stages);
export function preset(layout) {
  const { title, ...board } = stages[layout];
  return { layout, ...structuredClone(board) };
}

export function validateMap(map) {
  if (!map || typeof map !== "object") return "Missing map.";
  const occupied = new Set();
  for (const key of MAP_FIELDS) {
    const layer = ANCHORS.includes(key) ? [map[key]] : map[key];
    if (!Array.isArray(layer) || layer.length > WIDTH * HEIGHT)
      return "Invalid map layer.";
    for (const p of layer) {
      if (!inBounds(p)) return "Place all tiles inside the grid.";
      if (occupied.has(id(p))) return "Only one object can occupy a tile.";
      occupied.add(id(p));
    }
  }
  if (map.boxesAt.length > 2) return "Use at most two disguises.";
  if (map.spawns.length > MAX_SPAWNS) return "Use at most 12 picketer spawns.";
  if (map.workers.length > 4) return "Use at most four workers.";
  if (map.boxesAt.some((p) => distance(p, map.start) < 6))
    return "Place disguises at least 6 tiles from the robot.";
  if (map.spawns.some((p) => distance(p, map.start) < 7))
    return "Place picketers at least 7 tiles from the robot.";
  if (
    [...map.repairs, ...map.ammoAt, ...map.boosts].some(
      (p) => distance(p, map.start) < 3,
    )
  )
    return "Place power-ups at least 3 tiles from the robot.";
  const fixed = [...map.walls, ...map.voids];
  const blocked = [...fixed, ...map.crates, ...map.workers];
  if (!path(map.start, map.packageAt, blocked).length)
    return "Open a path to the parcel without breaking crates.";
  if (!path(map.packageAt, map.dock, blocked).length)
    return "Open a path from the parcel to the dock without breaking crates.";
  for (const p of [
    ...map.boxesAt,
    ...map.repairs,
    ...map.ammoAt,
    ...map.boosts,
    ...map.spawns,
    ...map.workers,
  ]) {
    if (!path(map.start, p, fixed).length)
      return "An item or character is cut off from the floor.";
  }
  return "";
}

export function expandLegacy(walls = [], theme = "warehouse") {
  if (
    !Array.isArray(walls) ||
    walls.length > 24 ||
    walls.some((p) => !inBounds(p) || p[0] > 8 || p[1] > 6)
  )
    throw Error("Invalid 9 × 7 layout.");
  const map = preset("Dock 01");
  map.layout = "Custom";
  map.theme = theme;
  map.walls = walls.map(([x, y]) => [x + 3, y + 2]);
  map.voids = [];
  map.crates = [];
  for (const key of [
    "boxesAt",
    "repairs",
    "ammoAt",
    "boosts",
    "workers",
    "spawns",
  ])
    map[key] = map[key].filter((p) => path(map.start, p, map.walls).length > 0);
  return map;
}
