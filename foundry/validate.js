import { LAYERS, CONNECTORS, atFloor } from "../board.js";
import { GROUND, headings } from "../ground.js";
import { inside, tileIndex, tilePoint, arenaGraph } from "../board-size.js";
import { clockOf } from "../arena-clock.js";
import { movementOf } from "../movement-budget.js";
import { chuteName, parcelName } from "../modes/scenarios.js";
import { settingsFor, recipes, axes } from "./recipes.js";

const propNames = new Set([
  ...Object.values(recipes).map((r) => r.prop),
  "Freight",
]);
const label = (text, max = 48) => {
  if (
    typeof text !== "string" ||
    !text.trim() ||
    text.length > max ||
    /[<>\x00-\x1F\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(text)
  )
    throw Error("Use a plain name up to " + max + " characters.");
  return text.trim();
};
export function problem(message, at) {
  const e = Error(
    message + (at ? " · L" + (at[2] || 0) + " [" + at.slice(0, 2) + "]" : ""),
  );
  e.at = at;
  throw e;
}

// Boards mirror left to right unless they say otherwise.
function symmetry(board) {
  if (board.symmetry === undefined) return {};
  if (board.symmetry !== "turn") throw Error("Invalid board symmetry.");
  return { symmetry: "turn" };
}

// Never spread submitted board data. Rebuild just the known board fields
// to strip room state, stale prices, hashes or browser-only metadata.
export function validateShape(board) {
  if (!board || typeof board !== "object") throw Error("Choose an arena.");
  if (
    ["recipe", "mode", "theme", "size"].some(
      (k) => typeof board[k] !== "string",
    )
  )
    throw Error("Missing arena settings.");
  const spec = settingsFor(board);
  if (
    board.width !== spec.width ||
    board.height !== spec.height ||
    board.floors !== 2
  )
    throw Error("Arena size does not match its footprint.");
  const natural = (n, limit) => Number.isInteger(n) && n >= 0 && n <= limit;
  const generatorVersion = board.generatorVersion ?? 1,
    attempt = board.attempt ?? 0;
  if (!natural(generatorVersion, 65535) || !natural(attempt, 31))
    throw Error("Invalid Foundry metadata.");
  const b = {
    ...spec,
    layout: recipes[spec.recipe].title,
    title: label(board.title ?? board.layout, 60),
    generatorVersion,
    movementVersion: movementOf(board),
    ...clockOf(board),
    attempt,
    ...symmetry(board),
  };
  const point = (p) => {
    if (!inside(b, p)) throw Error("Use an in-bounds [x,y] or [x,y,1] tile.");
    return p.slice();
  };
  const list = (v, key, max = b.width * b.height * 2, min = 0) => {
    if (!Array.isArray(v) || v.length > max || v.length < min)
      throw Error(
        key + " needs " + (min === max ? max : min + "–" + max) + " tiles.",
      );
    const a = v.map(point);
    if (new Set(a.map(String)).size !== a.length)
      throw Error("Duplicate " + key + " tile.");
    return a;
  };
  const escort = b.mode === "escort",
    flag = b.mode === "ctf",
    control = b.mode === "hill" || b.mode === "dom";
  const taken = new Map();
  function requireClear(p, key) {
    const at = tileIndex(b, p);
    if (taken.has(at)) problem(key + " overlaps " + taken.get(at), p);
    taken.set(at, key);
  }
  const limits = {
    workers: escort ? 4 : 0,
    spawns: escort ? 24 : 0,
    dronesAt: 0,
  };
  for (const k of LAYERS) {
    b[k] = list(
      board[k] ?? [],
      k,
      limits[k],
      k === "workers" && escort ? 4 : 0,
    );
    for (const p of b[k]) {
      requireClear(p, k);
      if (CONNECTORS.includes(k)) {
        if (p.length !== 2) problem("Place connectors on L0", p);
        requireClear(atFloor(p, 1), k);
      }
    }
  }
  b.pads = {
    A: list(board.pads?.A, "Home A", 3, 3),
    B: list(board.pads?.B, "Home B", escort ? 0 : 3, escort ? 0 : 3),
  };
  b.start = b.pads.A[0];
  for (const p of [...b.pads.A, ...b.pads.B]) requireClear(p, "home pad");
  b.flags = {};
  b.chutes = {};
  if (flag)
    for (const [k, nameOf] of [
      ["flags", parcelName],
      ["chutes", chuteName],
    ])
      for (const side of ["A", "B"]) {
        const p = point(board[k]?.[side]);
        b[k][side] = p;
        requireClear(p, nameOf(side));
      }
  b.zones = [];
  if (control) {
    if (!Array.isArray(board.zones) || board.zones.length !== 3)
      throw Error("Mark all three control zones.");
    for (const z of board.zones) {
      const name = label(z?.name);
      const tiles = list(z.tiles, name, 9, b.mode === "hill" ? 9 : 4);
      const [x, y, level] = tiles[0];
      if (tiles.some((p) => p[2] !== level))
        problem(name + " must stay on one floor", tiles[0]);
      const xs = tiles.map((p) => p[0]),
        ys = tiles.map((p) => p[1]);
      const width = Math.max(...xs) - Math.min(...xs) + 1,
        height = Math.max(...ys) - Math.min(...ys) + 1;
      if (
        width * height !== tiles.length ||
        width < 2 ||
        height < 2 ||
        width > 3 ||
        height > 3
      )
        problem(name + " needs a solid square or rectangle", [x, y]);
      for (const p of tiles) requireClear(p, name);
      b.zones.push({ name, tiles });
    }
  }
  b.bus = list(board.bus ?? [], "Bus stripe", escort ? 6 : 0, escort ? 2 : 0);
  b.packageAt = escort
    ? point(board.packageAt)
    : (b.flags.B ?? b.zones[0].tiles[4] ?? b.zones[0].tiles[0]);
  b.dock = escort
    ? point(board.dock)
    : (b.chutes.A ?? b.zones[2].tiles[4] ?? b.zones[2].tiles[0]);
  if (escort) {
    for (const p of [...b.bus, b.packageAt, b.dock])
      requireClear(p, "Dispatch or bus");
    const length = (axis) =>
      Math.max(...b.bus.map((p) => p[axis])) -
      Math.min(...b.bus.map((p) => p[axis])) +
      1;
    if (
      b.bus.some((p) => p[2] !== b.bus[0][2]) ||
      Math.max(length(0), length(1)) !== b.bus.length ||
      Math.min(length(0), length(1)) !== 1
    )
      problem("Use a continuous straight bus stripe on one floor", b.bus[0]);
  }
  for (const k of ["props", "landmarks"]) {
    if (!Array.isArray(board[k]) || board[k].length > 128)
      throw Error("Invalid " + k + ".");
    b[k] = board[k].map((v) => ({ name: label(v?.name), at: point(v?.at) }));
  }
  for (const prop of b.props) {
    if (!propNames.has(prop.name)) throw Error("Unknown arena prop.");
    const need = prop.name === "Freight" ? "crates" : "walls";
    if (taken.get(tileIndex(b, prop.at)) !== need)
      problem("Prop needs matching terrain", prop.at);
  }
  if (new Set(b.props.map((v) => String(v.at))).size !== b.props.length)
    throw Error("One prop per tile.");
  return Object.assign(b, ground(board, b, { list, requireClear }));
}

// Ground features are optional. A board without one leaves its field out, so
// older boards keep the same layout and hash.
function ground(board, b, { list, requireClear }) {
  const used = {};
  const rubble = list(board.rubble ?? [], "rubble");
  for (const p of rubble) requireClear(p, "rubble");
  if (rubble.length) used.rubble = rubble;
  const belts = board.belts ?? [];
  if (
    !Array.isArray(belts) ||
    belts.some((belt) => !headings.includes(belt?.dir))
  )
    throw Error("Point each belt north, east, south or west.");
  const at = list(
    belts.map((belt) => belt.at),
    "belts",
  );
  for (const p of at) requireClear(p, "belts");
  if (at.length) used.belts = at.map((p, i) => ({ at: p, dir: belts[i].dir }));
  const teamRamps = {};
  for (const team of ["A", "B"]) {
    const key = "Team " + team + " ramp";
    teamRamps[team] = list(board.teamRamps?.[team] ?? [], key);
    for (const p of teamRamps[team]) {
      if (p.length !== 2) problem("Place connectors on L0", p);
      requireClear(p, key);
      requireClear(atFloor(p, 1), key);
    }
  }
  if (teamRamps.A.length + teamRamps.B.length) used.teamRamps = teamRamps;
  if (b.mode === "escort" && GROUND.some((key) => used[key]))
    throw Error("Last Bus has no rubble, belts or team ramps.");
  return used;
}

// Each team needs its own proof once a ramp belongs to only one of them.
export function proveAccess(b) {
  const A = proveTeam(b, "A");
  return { A, B: b.teamRamps ? proveTeam(b, "B") : A };
}
// A low-link traversal proves that occupying any one ordinary tile cannot
// sever a mandatory route. Ignore decorative dead ends that house no target.
function proveTeam(b, team) {
  const graph = arenaGraph(b, "Dusty", [], team);
  const ramps = [...b.elevators, ...b.ramps, ...(b.teamRamps?.[team] ?? [])];
  const { edges, closed } = graph;
  const vital = new Uint8Array(edges.length);
  const anchors = [...axes(b), ...b.workers, ...b.spawns, ...ramps];
  for (const p of anchors) vital[tileIndex(b, p)] = 1;
  const total = vital.reduce((sum, n) => sum + n, 0);
  const first = tileIndex(b, b.start);
  const age = new Int16Array(edges.length),
    low = age.slice(),
    count = age.slice();
  let clock = 0,
    bottleneck = null;
  const visit = (u, parent) => {
    age[u] = low[u] = ++clock;
    count[u] = vital[u];
    for (const v of edges[u]) {
      if (!age[v]) {
        visit(v, u);
        count[u] += count[v];
        low[u] = Math.min(low[u], low[v]);
        if (low[v] >= age[u] && count[v] && total - count[v] - vital[u] > 0)
          bottleneck ??= tilePoint(b, u);
      } else if (v !== parent) low[u] = Math.min(low[u], age[v]);
    }
  };
  visit(first, -1);
  for (const p of anchors)
    if (closed[tileIndex(b, p)] || !age[tileIndex(b, p)])
      problem("No route for Dusty. Open a ramp or lift", p);
  if (bottleneck)
    problem("One courier blocks the route. Widen this passage", bottleneck);
  if (ramps.length < 2) throw Error("Place two independent ramps or lifts.");
  for (const p of [...b.pads.A, ...b.pads.B])
    if (edges[tileIndex(b, p)].length < 2) problem("Home needs two exits", p);
  return graph;
}
