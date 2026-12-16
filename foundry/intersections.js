import { atFloor, CONNECTORS } from "../board.js";
import { recipes, square } from "./recipes.js";
import { random } from "../seed.js";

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
  if (b.mode === "escort") {
    // Parallel jobs. A low worker concourse and a high dispatch line share
    // landings near the last worker and the bus, with room to turn the tail.
    home(n(8, 10), n(-1, 1));
    b.packageAt = p(-n(2, 5), -n(3, 5), 1);
    b.dock = p(n(7, 9), -n(1, 3), 1);
    const lane = n(3, 5),
      stop = n(7, 9);
    b.bus = [-1, 0, 1].map((j) => p(stop, lane + j));
    b.workers = [
      p(-n(5, 6), n(2, 4)),
      p(-n(0, 2), lane),
      p(n(1, 3), lane),
      p(n(3, 5), -n(3, 5), 1),
    ];
    b.spawns = [p(n(-1, 2), -6), p(5, 6), p(9, -5, 1), p(-8, 6)];
    b.elevators = [p(-n(6, 7), -2), p(n(4, 6), 0)];
    b.ramps = [p(-n(3, 5), 1), p(n(3, 5), 2)];
    b.stairs = [p(6, -n(2, 4))];
    b.ladders = [p(-n(1, 2), 0)];
    mark(rooms[0], b.workers[0]);
    mark(rooms[1], b.workers[3]);
    mark(rooms[2], b.bus[1]);
    mark("Loading", b.dock);
  } else if (b.mode === "ctf") {
    // The flag starts on the skyway; the return chute forces a descent.
    const high = -n(1, 3),
      low = n(1, 2);
    home(n(6, 7), high + n(0, 1), 1);
    [b.flags.A, b.flags.B] = pair(n(8, 9), high, 1);
    [b.chutes.A, b.chutes.B] = pair(n(5, 6), low);
    b.elevators = [...pair(n(7, 8), low + 1), ...pair(n(3, 4), high)];
    b.ramps = pair(n(3, 4), low);
    b.stairs = pair(2, high + 1);
    b.ladders = pair(n(8, 9), 0);
    mark(rooms[0], p(0, low));
    mark(rooms[1], p(0, high, 1));
    mark(rooms[2], p(-9, low, 1));
  } else {
    const mid = n(-1, 0);
    if (b.mode === "dom") {
      const branch = n(5, 7),
        row = n(3, 5),
        junction = -n(1, 3);
      home(n(6, 9), -n(1, 4));
      b.zones = [
        square(rooms[0], x - branch, y + sign * row, 0),
        square(rooms[1], x + mid, y + sign * junction, 1),
        square(rooms[2], x + branch - 1, y + sign * row, 0),
      ];
      b.ramps = pair(n(3, 5), junction);
      b.elevators = pair(n(3, 5), 1);
      b.stairs = pair(n(6, 8), 0);
      b.ladders = pair(2, 2);
    } else {
      const first = n(4, 6),
        last = n(4, 6);
      home(n(6, 9), -first + n(0, 3));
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
      b.ramps = pair(n(3, 5), -n(2, 4));
      b.elevators = pair(n(3, 5), n(2, 4));
      b.stairs = pair(n(5, 6), 0);
      b.ladders = pair(n(6, 8), n(1, 3));
    }
    for (const z of b.zones) mark(z.name, z.tiles[4]);
  }
  b.start = b.pads.A[0];
  b.packageAt ??= b.flags.B ?? b.zones[0].tiles[4];
  b.dock ??= b.chutes.A ?? b.zones[2].tiles[4];
}
