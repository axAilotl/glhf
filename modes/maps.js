import { LAYERS, same, has, distance, floorOf } from "../board.js";
import { arenaGraph, tileIndex, tilePoint, flood } from "../board-size.js";
import { canonicalize } from "../foundry/generate.js";
import { requestedMovement, settingsFor } from "../foundry/recipes.js";
import { rumbleMap } from "./rumble-map.js";
import {
  departureRounds,
  isRumble,
  unknownScenario,
  waveRounds,
  waves,
  waveStart,
} from "./scenarios.js";

// Author the fixed objectives relative to the centre. Room walls are solid
// overhead. Chain link occupies the ground only. Its two weak seams are crates.
function yard(b, x, y) {
  const gate = [x - 7, y];
  const seams = [
    [x - 7, y - 4],
    [x - 7, y + 4],
  ];
  b.fence = [];
  for (let dx = -7; dx <= 8; dx++)
    for (let dy = -7; dy <= 7; dy++) {
      const p = [x + dx, y + dy];
      if (dx !== -7 && dx !== 8 && Math.abs(dy) !== 7) continue;
      if (!same(p, gate) && !has(seams, p)) b.fence.push(p);
    }
  b.gate = gate;
  const keys = [
    [x - 9, y - 3],
    [x - 9, y + 3],
    [x - 8, y - 5],
    [x - 8, y + 5],
  ];
  b.keyAt = keys[Math.imul(b.seed, 2654435761) >>> 30];
  b.plates = [
    [x - 2, y - 4],
    [x + 2, y + 4, 1],
  ];
  b.packageAt = [x + 5, y, 1];
  b.dock = [x - 12, y];
  b.pads = { A: [-1, 1, -2, 2, -3, 3].map((d) => [x - 11, y + d]), B: [] };
  if (b.generatorVersion === 1)
    b.spawns = [
      [x + 4, y - 5],
      [x + 6, y + 4, 1],
      [x - 5, y + 5],
      [x + 1, y - 6],
      [x + 6, y - 2, 1],
      [x - 4, y - 6],
    ];
  else {
    // Patrols muster across the compound from the players' loading dock.
    b.spawns = [-4, 3, -5, 4].map((d) => [x + 9, y + d]);
    b.patrolEntries = b.spawns
      .slice(0, 2)
      .map(([i, j]) => ({ from: [i, j], to: [i - 2, j] }));
    b.yardSpawns = [
      [x - 5, y + 5],
      [x + 1, y - 6],
      [x - 4, y - 6],
    ];
  }
  b.crates = [
    ...seams,
    [x, y - 4],
    [x + 3, y - 2],
    [x - 3, y + 2],
    [x + 4, y + 4, 1],
    [x + 1, y + 1, 1],
  ];
  b.walls = [
    [x - 4, y - 2],
    [x - 3, y - 2],
    [x + 2, y + 1],
    [x + 2, y + 2],
    [x + 3, y + 2],
    [x + 3, y, 1],
    [x + 3, y - 1, 1],
  ];
  b.ramps = [
    [x - 3, y + 3],
    [x + 5, y - 3],
  ];
  b.elevators = [
    [x + 1, y],
    [x + 6, y + 3],
  ];
  b.repairs = [
    [x - 5, y + 1],
    [x + 4, y + 2, 1],
    [x + 4, y - 3],
  ];
  b.ammoAt = [
    [x - 4, y - 4],
    [x, y + 5, 1],
    [x + 5, y + 3],
  ];
  b.boxesAt = [
    [x - 6, y - 3],
    [x + 1, y + 5],
  ];
  b.boosts = [
    [x - 5, y - 5],
    [x + 6, y, 1],
  ];
  b.roundCap = 18;
  b.landmarks = [
    { name: "Loading dock", at: b.dock },
    { name: "Archives", at: b.packageAt },
    ...b.plates.map((at, i) => ({ name: "HVAC " + (i + 1), at })),
  ];
  // A two-tile unroofed gap along the west fence gives Grapple a legal
  // landing. Crossing the perimeter never changes the lock state.
  return (i, j) =>
    (j === y + 3 && i >= x - 6 && i < x - 3) ||
    (i >= x - 3 &&
      i <= x + 6 &&
      j >= y - 3 &&
      j <= y + 5 &&
      (j >= y + 2 || i >= x || (i === x - 3 && j === y + 1)));
}
function airport(b, x, y) {
  // Mirrored approaches, both starting depots ten steps from either gate
  // (eleven to the far pad). Every gate has room for both teams.
  b.depots = { A: [x - 6, y], B: [x + 5, y] };
  b.gates = [
    [-5, "North"],
    [5, "South"],
  ].map(([dy, name]) => ({
    name,
    tiles: [
      [x - 1, y + dy],
      [x, y + dy],
    ],
  }));
  b.gates.push({
    name: "Skybridge",
    tiles: [
      [x - 1, y - 3, 1],
      [x, y - 3, 1],
    ],
  });
  b.customs = [
    [x - 1, y],
    [x, y],
  ];
  b.displays = [
    [x - 2, y, 1],
    [x + 1, y, 1],
  ];
  b.pads = {
    A: [0, -1, 1].map((d) => [x - 8, y + d]),
    B: [0, -1, 1].map((d) => [x + 7, y + d]),
  };
  b.packageAt = b.depots.A;
  b.dock = b.depots.B;
  for (const dir of [-1, 1]) {
    const side = (n, dy, z) => [
      x + (dir === 1 ? n - 1 : -n),
      y + dy,
      ...(z ? [1] : []),
    ];
    b.ramps.push(side(4, 0));
    b.elevators.push(side(1, 3));
    b.walls.push(
      side(3, -3),
      side(3, 3),
      side(7, 4),
      side(7, -4),
      side(9, 3),
      side(9, -3),
      side(2, -7),
      side(2, 7),
      side(3, 1, 1),
    );
    b.crates.push(
      side(4, 2),
      side(4, -2),
      side(2, -1),
      side(2, 1),
      side(6, -5),
      side(6, 5),
      side(2, -1, 1),
    );
    b.repairs.push(side(7, 3), side(4, -1, 1));
    b.ammoAt.push(side(5, -4), side(5, 4));
    b.boxesAt.push(side(2, -6));
    b.boosts.push(side(8, -2));
  }
  b.roundCap = departureRounds.at(-1);
  b.landmarks = [
    { name: "Customs", at: b.customs[0] },
    ...b.gates.map((g) => ({ name: g.name + " gate", at: g.tiles[0] })),
  ];
  return (i, j) =>
    i >= x - 4 &&
    i < x + 4 &&
    Math.abs(j - y) <= (i >= x - 1 && i <= x ? 3 : 1);
}
function overtime(options, hill) {
  // Use the real Hill layout and both banks of pads. Choose reachable entry
  // points around the meeting rooms, never behind unbroken crates.
  const b = hill({
    mode: "hill",
    size: options.size ?? "large",
    seed: options.seed,
    recipe: options.recipe ?? "packing",
    theme: options.theme,
    density: options.density,
    movementVersion: requestedMovement(options),
  });
  delete b.hash;
  delete b.returns; // Nobody comes back in Overtime.
  b.mode = "overtime";
  b.pads = { A: b.pads.A.flatMap((p, i) => [p, b.pads.B[i]]), B: [] };
  const graph = arenaGraph(b, "Picketer");
  const { dist } = flood(
    graph,
    b.pads.A.map((p) => tileIndex(b, p)),
  );
  const forbidden = [
    ...b.pads.A,
    ...b.zones.flatMap((z) => z.tiles),
    ...b.repairs,
    ...b.ammoAt,
    ...b.boosts,
    ...b.boxesAt,
    ...b.ramps,
    ...b.elevators,
    ...b.stairs,
    ...b.ladders,
  ];
  const tiles = [...graph.edges.keys()]
    .filter((i) => dist[i] >= 1)
    .map((i) => tilePoint(b, i))
    .filter(
      (p) =>
        !has(forbidden, p) && !b.pads.A.some((pad) => distance(p, pad) <= 2),
    );
  b.spawns = [];
  for (const z of b.zones) {
    const center = z.tiles[Math.floor(z.tiles.length / 2)];
    const ring = tiles.filter(
      (p) =>
        floorOf(p) === floorOf(center) &&
        distance(p, center) >= 4 &&
        distance(p, center) <= 7,
    );
    for (const d of [
      [-5, 0],
      [5, 0],
      [0, -5],
      [0, 5],
    ]) {
      const target = [center[0] + d[0], center[1] + d[1]];
      const at = ring
        .filter((p) => !has(b.spawns, p))
        .sort((p, q) => distance(p, target) - distance(q, target))[0];
      if (at) b.spawns.push(at);
    }
  }
  if (b.spawns.length < 11)
    throw Error("Choose another Hill layout for Overtime.");
  b.schedule = Array.from({ length: waves }, (_, i) => ({
    name: b.zones[i % b.zones.length].name,
    start: waveStart(i),
    end: waveStart(i) + waveRounds - 1,
    notice: Math.max(1, waveStart(i) - 2),
  }));
  b.roundCap = b.schedule.at(-1).end;
  return canonicalize(b);
}

// An empty board for one of these builders to draw on. Its keys keep this order,
// since a board's hash covers it.
function blank(
  spec,
  { mode, title, generatorVersion, movementVersion, attempt = 0 },
) {
  return {
    ...spec,
    mode,
    layout: title,
    title,
    generatorVersion,
    movementVersion,
    attempt,
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    flags: {},
    chutes: {},
    zones: [],
    bus: [],
    props: [],
    landmarks: [],
    price: { legs: [], byBot: {} },
    schedule: [],
  };
}

// Regenerate from a bounded spec for room uploads and replay validation.
// Client-supplied walls, gates, objective sites and schedules are never trusted.
export function scenarioMap(options, hill) {
  if (options.size === "compact" && !isRumble(options.mode))
    throw Error("Scenarios require a large or grand map.");
  if (
    options.locks !== undefined &&
    (!Array.isArray(options.locks) || options.locks.length)
  )
    throw Error("Scenario maps do not use room locks.");
  if (options.mode === "overtime") return overtime(options, hill);
  if (isRumble(options.mode)) return rumbleMap(options, blank);
  const drill = options.mode === "drill";
  if (!drill && options.mode !== "flights") unknownScenario(options.mode);
  if (
    (options.recipe !== undefined &&
      options.recipe !== (drill ? "merger" : "duty")) ||
    (options.density !== undefined && options.density !== "normal")
  )
    throw Error(
      "Fire Drill and Connecting Flights use fixed layouts. Omit recipe and density.",
    );
  const spec = settingsFor({
    mode: "hill",
    recipe: drill ? "merger" : "duty",
    size: options.size ?? "large",
    theme: options.theme ?? (drill ? "office" : "airport"),
    seed: options.seed,
  });
  const b = blank(spec, {
    mode: options.mode,
    title: drill ? "Records Annex" : "Terminal B",
    // Archived Records Annex tapes regenerate their original spawn layer.
    generatorVersion: drill && options.generatorVersion !== 1 ? 2 : 1,
    movementVersion: requestedMovement(options),
  });
  const deck = (drill ? yard : airport)(
    b,
    b.width / 2,
    Math.floor(b.height / 2),
  );
  for (let y = 0; y < b.height; y++)
    for (let x = 0; x < b.width; x++) {
      if (!deck(x, y)) b.voids.push([x, y, 1]);
      if (!x || !y || x === b.width - 1 || y === b.height - 1)
        b.walls.push([x, y]);
    }
  b.start = b.pads.A[0];
  return canonicalize(b);
}
