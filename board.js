import { upperStages } from "./upper-stages.js";
import { driveOf, drives } from "./drives.js";
export const WIDTH = 15,
  HEIGHT = 11;
export const ANCHORS = ["start", "packageAt", "dock"];
export const CONNECTORS = ["elevators", "ramps", "stairs", "ladders"];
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
  "dronesAt",
  ...CONNECTORS,
];
export const MAP_FIELDS = [...ANCHORS, ...LAYERS];
export const MAX_SPAWNS = 24;
export const MAX_DRONES = 6;
export const BOX_STEPS = 3;

// Preserve the original two-coordinate format on the ground floor.
export const floorOf = (p) => p?.[2] ?? 0;
export const atFloor = ([x, y], z) => (z === 1 ? [x, y, 1] : [x, y]);
export const offset = (p, [dx, dy]) =>
  atFloor([p[0] + dx, p[1] + dy], floorOf(p));
export const inBounds = (p) =>
  Array.isArray(p) &&
  (p.length === 2 || (p.length === 3 && p[2] === 1)) &&
  Number.isInteger(p[0]) &&
  Number.isInteger(p[1]) &&
  p[0] >= 0 &&
  p[0] < WIDTH &&
  p[1] >= 0 &&
  p[1] < HEIGHT;
const area = WIDTH * HEIGHT;
export const tileId = (p) => floorOf(p) * area + p[1] * WIDTH + p[0];
const position = (n) =>
  atFloor([n % WIDTH, Math.floor((n % area) / WIDTH)], Math.floor(n / area));
export const distance = (p, q) =>
  Math.abs(p[0] - q[0]) +
  Math.abs(p[1] - q[1]) +
  Math.abs(floorOf(p) - floorOf(q));
export const same = (a, b) =>
  !!a && !!b && a[0] === b[0] && a[1] === b[1] && floorOf(a) === floorOf(b);
export const has = (list, tile) => list.some((p) => same(p, tile));
export const terrain = (s) => [...s.walls, ...s.voids, ...s.crates];
export const connectorAt = (board, point) =>
  CONNECTORS.find((key) => has(board[key] ?? [], atFloor(point, 0)));
export function canRide(bot, kind) {
  if (kind === "elevators" || kind === "ramps") return true;
  if (bot === "Picketer") return ["stairs", "ladders"].includes(kind);
  return !!drives[driveOf[bot]]?.climbs.includes(kind);
}

// Cross floors at a connector only. Without a chassis, look for a path
// that every robot can take so custom maps never require a specific unlock.
export function path(start, end, blocked, board, bot) {
  if (!inBounds(start) || !inBounds(end)) return [];
  const origin = tileId(start),
    target = tileId(end);
  if (origin === target) return [];
  const two = board?.floors === 2;
  const prev = new Int16Array(
    area * (two || floorOf(start) || floorOf(end) ? 2 : 1),
  ).fill(-1);
  for (const p of blocked) if (inBounds(p)) prev[tileId(p)] = -2;
  if (prev[target] === -2) return [];
  const links = new Set();
  if (two)
    for (const k of CONNECTORS)
      if (canRide(bot, k))
        for (const point of board[k] ?? []) links.add(tileId(point));
  prev[origin] = origin;
  const queue = [origin];
  for (const n of queue) {
    const index = n % area,
      col = n % WIDTH;
    for (const next of [
      index < area - WIDTH ? n + WIDTH : -1,
      col ? n - 1 : -1,
      index >= WIDTH ? n - WIDTH : -1,
      col < WIDTH - 1 ? n + 1 : -1,
      links.has(index) ? (n < area ? n + area : n - area) : -1,
    ]) {
      if (prev[next] !== -1) continue;
      prev[next] = n;
      if (next === target) {
        const route = [];
        for (let at = target; at !== origin; at = prev[at])
          route.push(position(at));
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
  j: "dronesAt",
  e: "elevators",
  m: "ramps",
  h: "stairs",
  l: "ladders",
};
function readStage(theme, title, lower, upper) {
  const map = {
    theme,
    title,
    floors: upper ? 2 : 1,
    ...Object.fromEntries(LAYERS.map((key) => [key, []])),
  };
  for (const [z, rows] of (upper ? [lower, upper] : [lower]).entries()) {
    if (rows.length !== HEIGHT || rows.some((row) => row.length !== WIDTH))
      throw Error("Incorrect map dimensions");
    rows.forEach((row, y) =>
      [...row].forEach((glyph, x) => {
        const p = atFloor([x, y], z),
          key = legend[glyph];
        if (glyph === ".") return;
        if (/^[A-X]$/.test(glyph)) map.spawns[glyph.charCodeAt(0) - 65] = p;
        else if (ANCHORS.includes(key)) map[key] = p;
        else map[key].push(p);
      }),
    );
  }
  const blocked = [...map.walls, ...map.voids, ...map.crates];
  map.workers.sort(
    (a, b) =>
      path(map.start, a, blocked, map).length -
      path(map.start, b, blocked, map).length,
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
    "...+....+...F..",
    ".#.#.#E...#p.#.",
    "d#Ca.#.##K#t.#.",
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
    ".....K+..+.....",
    ".I##.a.D....L#.",
    "..##.##.##w..#.",
    ".d..A##b##..tG.",
    "+#C.....H.B.+..",
    "..b#.t+##.a#...",
    "..r#F.~~~~.#.#.",
    "..w+..~~~~rE+p.",
    "...#.a.J...##..",
    ".#...##.##....~",
    "s....##.##..~~~",
  ]),
  "Dune Shift": readStage("desert", "Sunstone Market", [
    "..K.~~G..+.....",
    ".w#...a#J...##.",
    "....Ar.#.#.tF..",
    ".+..##.D.#B.#p.",
    "#bC.##.~~~..#.#",
    "...H+..~~~a+#L.",
    "....w#bE....#..",
    ".#..t#..##Ir..~",
    "...+..ad##..~~~",
    "....~~#....~~~~",
    "s..~~~#..~~~~~~",
  ]),
  "Neon Alley": readStage("cyberpunk", "Do Androids Dream of Tips?", [
    ".J..#...#......",
    ".##.I.#.#.##.#D",
    "F##.#L#...##.db",
    "a..+#...#...Cw.",
    "##.##+~~#.##.##",
    "rtK...~~...+~~.",
    ".#+##G...##.~~.",
    ".#.##r##a##....",
    "......##E...#..",
    ".##.#..H.##+#A.",
    "s...#.##.B..pb+",
  ]),
  "Airlock Nine": readStage("space", "One Small Step for Freight", [
    "~~....#K.L.~~~~",
    "~Hd##.+.##G~~~~",
    "D..##.#.##....+",
    ".#C.+.#.J..##.A",
    "r##.#E..##b##+#",
    "..Ib#a~~.#B..p.",
    ".##.+.~~..w##..",
    "a##.#..#.#+##.#",
    "....#.##.#.t...",
    ".##.r....#.##F~",
    "s...~~.#.....~~",
  ]),
  "Clean Room": readStage("lab", "Peer-Reviewed Delivery", [
    "r..#w.F..+..A..",
    ".#.#.##.##.##.p",
    ".#D..##a.#.b#..",
    "H.b..#J..#..#..",
    ".#+#.~~~...K...",
    ".#...~~~.##.##.",
    ".##+#.I..##E.t+",
    "....C##.....##.",
    ".##.#.##.#.##..",
    "....t..L....Bd.",
    "s.....a....G...",
  ]),
  ...Object.fromEntries(
    Object.entries(upperStages).map(([name, args]) => [
      name,
      readStage(...args),
    ]),
  ),
};
export const maps = Object.keys(stages);
export function preset(layout) {
  const { title, ...board } = stages[layout];
  return { layout, ...structuredClone(board) };
}

export function validateMap(map) {
  if (!map || typeof map !== "object") return "Missing map.";
  const floors = map.floors ?? 1;
  if (floors !== 1 && floors !== 2) return "Choose one or two floors.";
  const occupied = new Set();
  for (const key of MAP_FIELDS) {
    const link = CONNECTORS.includes(key);
    const layer = ANCHORS.includes(key)
      ? [map[key]]
      : (link || key === "dronesAt") && map[key] === undefined
        ? []
        : map[key];
    if (!Array.isArray(layer) || layer.length > area * floors)
      return "Invalid map layer.";
    for (const p of layer) {
      if (!inBounds(p) || floorOf(p) >= floors)
        return "Place all tiles inside the grid.";
      if (link && (floors !== 2 || floorOf(p) !== 0))
        return "Place connectors on both floors using ground coordinates.";
      if (link) {
        const top = tileId(p) + area;
        if (occupied.has(top)) return "Keep both ends of a connector clear.";
        occupied.add(top);
      }
      if (occupied.has(tileId(p))) return "Only one object can occupy a tile.";
      occupied.add(tileId(p));
    }
  }
  if (map.boxesAt.length > 2) return "Use at most two disguises.";
  if (floors === 2 && !map.elevators?.length && !map.ramps?.length)
    return "Add an elevator or ramp for every chassis.";
  if (map.spawns.length > 12 * floors)
    return "Use at most " + 12 * floors + " picketer spawns.";
  if ((map.dronesAt?.length ?? 0) > MAX_DRONES)
    return "Use at most 6 service bots.";
  if (map.workers.length > 4) return "Use at most four workers.";
  if (map.boxesAt.some((p) => distance(p, map.start) < 6))
    return "Place disguises at least 6 tiles from the robot.";
  if (map.spawns.some((p) => distance(p, map.start) < 7))
    return "Place picketers at least 7 tiles from the robot.";
  if (
    [
      ...map.repairs,
      ...map.ammoAt,
      ...map.boosts,
      ...(map.dronesAt ?? []),
    ].some((p) => distance(p, map.start) < 3)
  )
    return "Place power-ups and service bots at least 3 tiles from the robot.";
  const fixed = [...map.walls, ...map.voids];
  const blocked = [...fixed, ...map.crates, ...map.workers];
  if (!path(map.start, map.packageAt, blocked, map).length)
    return "Open a path to the parcel without breaking crates.";
  if (!path(map.packageAt, map.dock, blocked, map).length)
    return "Open a path from the parcel to the dock without breaking crates.";
  for (const p of [
    ...map.boxesAt,
    ...map.repairs,
    ...map.ammoAt,
    ...map.boosts,
    ...map.spawns,
    ...(map.dronesAt ?? []),
    ...map.workers,
    ...CONNECTORS.flatMap((k) =>
      (map[k] ?? []).flatMap((p) => [p, atFloor(p, 1)]),
    ),
  ]) {
    if (!path(map.start, p, fixed, map, "Picketer").length)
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
