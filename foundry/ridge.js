import { atFloor, floorOf } from "../board.js";
import { arenaGraph, flood, tileIndex, tilePoint } from "../board-size.js";
import { square } from "./recipes.js";

// Outdoor plans. The ground is the whole board. Upstairs is a crown along the
// middle of one long edge and a shoulder on each flank, with sky in between.
// Rows count inwards from the crown's edge, so a flipped plan shares the code.
const spans = {
  compact: {
    depth: 4,
    spread: 2,
    home: [5, 7],
    branch: [5, 7],
    crown: [7, 8],
    chute: [2, 4],
    runner: [5, 7],
    approach: [5, 7],
    tilt: [0, 2],
  },
  large: {
    depth: 4,
    spread: 3,
    home: [6, 9],
    branch: [6, 8],
    crown: [7, 10],
    chute: [2, 4],
    runner: [5, 7],
    approach: [6, 8],
    tilt: [-1, 1],
  },
  grand: {
    depth: 5,
    spread: 5,
    home: [7, 10],
    branch: [6, 8],
    crown: [8, 12],
    chute: [1, 3],
    runner: [4, 6],
    approach: [7, 10],
    tilt: [-3, -1],
  },
};

export function ridgePlan(b, { n, sign, rooms, mark }) {
  const x = b.width / 2,
    last = b.height - 1,
    d = spans[b.size];
  const at = (dx, r, z) => atFloor([x + dx, sign > 0 ? r : last - r], z);
  const rim = d.depth - 1,
    summit = d.depth - 3;
  const pair = (dx, r, z) => [at(-dx, r, z), at(dx - 1, r, z)];
  const flank = (col, r, z) => pair(x - col, r, z);
  const home = (dx, r) => {
    for (const step of [0, 1, -1]) {
      const [a, c] = pair(dx, r + step);
      b.pads.A.push(a);
      b.pads.B.push(c);
    }
  };
  const zone = (name, dx, r, z) => {
    const [i, j] = at(dx, r);
    return square(name, i, j, z);
  };
  const middle = Math.floor(b.height / 2);
  const shoulder = middle + n(1, 3);
  const crown = n(...d.crown);
  if (b.mode === "ctf") {
    // Each parcel waits on the far flank. Steal it, then get down and home.
    const outcrop = summit + n(0, 1);
    [b.flags.A, b.flags.B] = flank(outcrop, shoulder, 1);
    b.ramps = flank(rim, shoulder - n(2, 3));
    b.elevators = [
      ...flank(rim, shoulder + n(2, 3)),
      ...pair(crown - 1, rim - n(0, 1)),
    ];
    home(n(...d.runner), middle + n(-3, 3));
    [b.chutes.A, b.chutes.B] = pair(
      n(...d.chute),
      shoulder + (n(0, 1) ? 1 : -1) * n(2, 3),
    );
    b.stairs = pair(n(2, 3), rim);
    b.ladders = pair(crown - 3, rim);
    mark(rooms[0], flank(0, shoulder, 1)[0]);
    mark(rooms[1], at(0, summit, 1));
    mark(rooms[2], at(0, middle));
  } else {
    const offset = n(-1, 0);
    b.ramps = pair(n(4, 5), rim);
    b.stairs = pair(crown - 1, rim - n(0, 1));
    b.elevators = flank(rim - n(0, 1), shoulder);
    b.ladders = flank(rim, shoulder + n(2, 3));
    if (b.mode === "dom") {
      const branch = n(...d.branch),
        row = middle + n(...d.tilt);
      home(n(...d.home), row - n(3, 4));
      b.zones = [
        zone(rooms[0], -branch, row),
        zone(rooms[1], offset, summit, 1),
        zone(rooms[2], branch - 1, row),
      ];
    } else {
      // Work down the mountain or up it, never straight past the middle.
      const climb = n(0, 1);
      const far = last - n(2, 4);
      const stops = [
        [offset, summit, 1],
        [n(-1, 0), middle + n(-1, 0)],
        [n(-1, 0), far],
      ];
      if (climb) stops.reverse();
      home(n(...d.home), climb ? far - n(1, 4) : n(...d.approach));
      b.zones = stops.map(([dx, r, z]) =>
        zone(rooms[z ? 1 : r === far ? 2 : 0], dx, r, z),
      );
    }
    for (const z of b.zones) mark(z.name, z.tiles[4]);
  }
}

// Grow rock back from every landing and objective to its nearest edge. Painted
// plans on a locked reroll go through here too, wherever their landings moved.
export function ridgeDeck(b, nodes, rng) {
  const { depth, spread } = spans[b.size];
  const open = new Set();
  const w = b.width,
    h = b.height;
  const add = (i, j) => {
    if (i < 0 || j < 0 || i >= w || j >= h) return;
    open.add(j * w + i);
    open.add(j * w + w - 1 - i);
  };
  const edges = { north: [], south: [], flank: [] };
  for (const [col, row] of nodes) {
    const i = Math.min(col, w - 1 - col);
    const near = Math.min(i, row, h - 1 - row);
    edges[near === i ? "flank" : near === row ? "north" : "south"].push([
      i,
      row,
    ]);
  }
  for (const [edge, points] of Object.entries(edges)) {
    if (!points.length) continue;
    const side = edge === "flank";
    // Measure [along the edge, in from the edge] on every side alike.
    const local = points.map(([i, j]) =>
      side ? [j, i] : [i, edge === "north" ? j : h - 1 - j],
    );
    const tile = (along, inward) =>
      side
        ? add(inward, along)
        : add(along, edge === "north" ? inward : h - 1 - inward);
    const along = local.map(([a]) => a);
    const from = Math.max(
      0,
      Math.min(...along) - 1 - Math.floor(rng() * spread),
    );
    const to = side
      ? Math.min(h - 1, Math.max(...along) + 1 + Math.floor(rng() * spread))
      : w / 2 - 1;
    for (let a = from; a <= to; a++) {
      // An uneven rim, sloping off at both ends.
      const end = a === from || (side && a === to);
      const reach = end ? 2 : depth - 1 + Math.floor(rng() * 2.4);
      for (let k = 0; k < reach; k++) tile(a, k);
    }
    for (const [a, k] of local)
      for (let u = a - 1; u <= a + 1; u++)
        for (let v = 0; v <= k; v++) tile(u, v);
  }
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      if (!open.has(j * w + i)) b.voids.push([i, j, 1]);
}

// Cover can leave a nook between the trees that nobody can walk into. Close
// it with rock downstairs or open it to the sky upstairs.
export function sealPockets({ b, put, versus, pair }) {
  const graph = arenaGraph(b, "Dusty", [], "A");
  const { dist } = flood(graph, [tileIndex(b, b.start)]);
  for (const [i, d] of dist.entries()) {
    if (d >= 0 || graph.closed[i]) continue;
    const p = tilePoint(b, i);
    put(floorOf(p) ? "voids" : "walls", versus ? pair(p) : [p]);
  }
}

// Fill the ground beneath with rock, leaving a two-wide overhang at the rim,
// then set boulders along the summit where they can't pinch the path.
export function fitRidge({ b, rng, x, pair, put, doors, density }) {
  const sky = new Set(b.voids.map(String));
  const ridge = (i, j) =>
    i < 0 ||
    j < 0 ||
    i >= b.width ||
    j >= b.height ||
    !sky.has(String([i, j, 1]));
  const around = [-2, -1, 0, 1, 2];
  for (let j = 0; j < b.height; j++)
    for (let i = 0; i < x; i++) {
      const rock = around.every((v) =>
        around.every(
          (u) => Math.abs(u) + Math.abs(v) > 2 || ridge(i + u, j + v),
        ),
      );
      if (rock && !pair([i, j]).some((p) => doors.has(String(p))))
        put("walls", pair([i, j]));
      const summit = i === 0 || j === 0 || j === b.height - 1;
      if (summit && ridge(i, j) && rng() < density * 0.3) {
        const group = pair([i, j, 1]);
        if (!group.some((p) => doors.has(String(p))))
          put(rng() < 0.3 ? "crates" : "walls", group);
      }
    }
}
