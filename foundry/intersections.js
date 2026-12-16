import { atFloor, CONNECTORS } from "../board.js";
import { recipes, square } from "./recipes.js";
import { ridgePlan } from "./ridge.js";
import { random } from "../seed.js";

// Distances from the centre line, as inclusive ranges. Compact and large share
// one set, so every seed already in the wild keeps its plan. Grand stretches
// each crossing as far as the slowest courier's round cap allows.
const spans = {
  standard: {
    escort: {
      home: [8, 10],
      homeRow: [-1, 1],
      parcel: [2, 5],
      parcelRow: [3, 5],
      dock: [7, 9],
      dockRow: [1, 3],
      lane: [3, 5],
      stop: [7, 9],
      mo: [5, 6],
      moRow: [2, 4],
      jo: [0, 2],
      flo: [1, 3],
      bo: [3, 5],
      boRow: [3, 5],
      north: [-1, 2],
      edge: 6,
      east: [5, 6],
      high: [9, 5],
      west: 8,
      lifts: [
        [6, 7],
        [4, 6],
      ],
      ramps: [3, 5],
      stairs: 6,
      stairsRow: [2, 4],
      ladder: [1, 2],
    },
    ctf: {
      high: [1, 3],
      low: [1, 2],
      home: [6, 7],
      flag: [8, 9],
      chute: [5, 6],
      outerLift: [7, 8],
      innerLift: [3, 4],
      ramp: [3, 4],
      stairs: 2,
      ladder: [8, 9],
      atrium: 9,
    },
    dom: {
      branch: [5, 7],
      row: [3, 5],
      junction: [1, 3],
      home: [6, 9],
      homeRow: [1, 4],
      ramps: [3, 5],
      lifts: [3, 5],
      stairs: [6, 8],
      ladder: 2,
    },
    hill: {
      first: [4, 6],
      last: [4, 6],
      home: [6, 9],
      ramps: [3, 5],
      rampRow: [2, 4],
      lifts: [3, 5],
      liftRow: [2, 4],
      stairs: [5, 6],
      ladder: [6, 8],
      ladderRow: [1, 3],
    },
  },
  grand: {
    escort: {
      home: [10, 12],
      homeRow: [-1, 1],
      parcel: [3, 6],
      parcelRow: [4, 6],
      dock: [9, 11],
      dockRow: [1, 4],
      lane: [4, 6],
      stop: [9, 11],
      mo: [6, 8],
      moRow: [3, 5],
      jo: [0, 2],
      flo: [1, 4],
      bo: [4, 6],
      boRow: [4, 6],
      north: [-1, 2],
      edge: 8,
      east: [6, 8],
      high: [12, 7],
      west: 10,
      lifts: [
        [7, 9],
        [5, 7],
      ],
      ramps: [3, 6],
      stairs: 8,
      stairsRow: [2, 5],
      ladder: [1, 2],
    },
    ctf: {
      high: [2, 4],
      low: [1, 3],
      home: [7, 9],
      flag: [10, 12],
      chute: [5, 7],
      outerLift: [8, 10],
      innerLift: [3, 5],
      ramp: [3, 5],
      stairs: 2,
      ladder: [10, 12],
      atrium: 11,
    },
    dom: {
      branch: [7, 9],
      row: [5, 7],
      junction: [2, 4],
      home: [8, 12],
      homeRow: [1, 5],
      ramps: [4, 6],
      lifts: [4, 6],
      stairs: [7, 10],
      ladder: 2,
    },
    hill: {
      first: [5, 8],
      last: [5, 8],
      home: [8, 12],
      ramps: [4, 6],
      rampRow: [3, 5],
      lifts: [4, 6],
      liftRow: [3, 5],
      stairs: [7, 8],
      ladder: [8, 11],
      ladderRow: [1, 4],
    },
  },
};

// Fix the destinations first. A separate stream handles the order of the
// meeting rooms so moving a wall or changing the scenery can't reorder them.
export function intersections(b, base, attempt) {
  if (base) {
    // Rerolling a locked plan keeps the mission, named rooms and landings.
    for (const k of [
      "pads",
      "zones",
      "flags",
      "chutes",
      "bus",
      "start",
      "packageAt",
      "dock",
      "workers",
      "spawns",
      "landmarks",
      ...CONNECTORS,
    ])
      b[k] = structuredClone(base[k]);
    return;
  }
  const rng = random(
    b.seed ^ recipes[b.recipe].salt ^ Math.imul(attempt + 1, 0x94d049bb),
  );
  const n = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const x = b.width / 2,
    y = Math.floor(b.height / 2);
  const sign = rng() < 0.5 ? 1 : -1;
  const rooms = recipes[b.recipe].rooms;
  const p = (dx, dy, z) => atFloor([x + dx, y + sign * dy], z);
  const pair = (d, j, z) => [p(-d, j, z), p(d - 1, j, z)];
  const mark = (name, at) => b.landmarks.push({ name, at });
  function home(d, j, z) {
    for (const dy of [0, 1, -1]) {
      const [a, c] = pair(d, j + dy, z);
      b.pads.A.push(a);
      if (b.mode !== "escort") b.pads.B.push(c);
    }
  }
  const d = spans[b.size === "grand" ? "grand" : "standard"][b.mode];
  if (b.recipe === "ridge") ridgePlan(b, { n, sign, rooms, mark });
  else if (b.mode === "escort") {
    // Parallel jobs. A low worker concourse and a high dispatch line share
    // landings near the last worker and the bus, with room to turn the tail.
    home(n(...d.home), n(...d.homeRow));
    b.packageAt = p(-n(...d.parcel), -n(...d.parcelRow), 1);
    b.dock = p(n(...d.dock), -n(...d.dockRow), 1);
    const lane = n(...d.lane),
      stop = n(...d.stop);
    b.bus = [-1, 0, 1].map((j) => p(stop, lane + j));
    b.workers = [
      p(-n(...d.mo), n(...d.moRow)),
      p(-n(...d.jo), lane),
      p(n(...d.flo), lane),
      p(n(...d.bo), -n(...d.boRow), 1),
    ];
    b.spawns = [
      p(n(...d.north), -d.edge),
      p(...d.east),
      p(d.high[0], -d.high[1], 1),
      p(-d.west, d.edge),
    ];
    b.elevators = [p(-n(...d.lifts[0]), -2), p(n(...d.lifts[1]), 0)];
    b.ramps = [p(-n(...d.ramps), 1), p(n(...d.ramps), 2)];
    b.stairs = [p(d.stairs, -n(...d.stairsRow))];
    b.ladders = [p(-n(...d.ladder), 0)];
    mark(rooms[0], b.workers[0]);
    mark(rooms[1], b.workers[3]);
    mark(rooms[2], b.bus[1]);
    mark("Loading", b.dock);
  } else if (b.mode === "ctf") {
    // The flag starts on the skyway; the return chute forces a descent.
    const high = -n(...d.high),
      low = n(...d.low);
    home(n(...d.home), high + n(0, 1), 1);
    [b.flags.A, b.flags.B] = pair(n(...d.flag), high, 1);
    [b.chutes.A, b.chutes.B] = pair(n(...d.chute), low);
    b.elevators = [
      ...pair(n(...d.outerLift), low + 1),
      ...pair(n(...d.innerLift), high),
    ];
    b.ramps = pair(n(...d.ramp), low);
    b.stairs = pair(d.stairs, high + 1);
    b.ladders = pair(n(...d.ladder), 0);
    mark(rooms[0], p(0, low));
    mark(rooms[1], p(0, high, 1));
    mark(rooms[2], p(-d.atrium, low, 1));
  } else {
    const mid = n(-1, 0);
    if (b.mode === "dom") {
      const branch = n(...d.branch),
        row = n(...d.row),
        junction = -n(...d.junction);
      home(n(...d.home), -n(...d.homeRow));
      b.zones = [
        square(rooms[0], x - branch, y + sign * row, 0),
        square(rooms[1], x + mid, y + sign * junction, 1),
        square(rooms[2], x + branch - 1, y + sign * row, 0),
      ];
      b.ramps = pair(n(...d.ramps), junction);
      b.elevators = pair(n(...d.lifts), 1);
      b.stairs = pair(n(...d.stairs), 0);
      b.ladders = pair(d.ladder, 2);
    } else {
      const first = n(...d.first),
        last = n(...d.last);
      home(n(...d.home), -first + n(0, 3));
      const order = random(b.seed ^ 0x353389);
      const names = [...rooms];
      if (order() < 0.5) [names[0], names[2]] = [names[2], names[0]];
      b.zones = [-first, n(-1, 1), last].map((dy, i) =>
        square(
          names[i],
          x + (i === 1 ? mid : n(-1, 0)),
          y + sign * dy,
          +(i === 1),
        ),
      );
      b.ramps = pair(n(...d.ramps), -n(...d.rampRow));
      b.elevators = pair(n(...d.lifts), n(...d.liftRow));
      b.stairs = pair(n(...d.stairs), 0);
      b.ladders = pair(n(...d.ladder), n(...d.ladderRow));
    }
    for (const z of b.zones) mark(z.name, z.tiles[4]);
  }
  b.start = b.pads.A[0];
  b.packageAt ??= b.flags.B ?? b.zones[0].tiles[4];
  b.dock ??= b.chutes.A ?? b.zones[2].tiles[4];
}
