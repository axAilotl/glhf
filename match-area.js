import { has, offset } from "./board.js";
import { inside, tileIndex } from "./board-size.js";
import { kitStats } from "./match-kit.js";
import { clearLine } from "./patrol.js";

export const isRadial = (gear) => gear === "Chainsword" || gear === "Bass";

// A pulse has one activation point (the courier) and a separate footprint.
// Share that footprint between the rules, the agent's view and playback.
export function areaTiles({ board, crates }, { gear, pos }) {
  const solid = new Set(
    [...board.walls, ...board.voids, ...crates].map((p) => tileIndex(board, p)),
  );
  const { range } = kitStats[gear];
  const tiles = [];
  for (let x = -range; x <= range; x++)
    for (let y = -range; y <= range; y++) {
      if (!x && !y) continue;
      if (gear === "Bass" && Math.abs(x) + Math.abs(y) > range) continue;
      const p = offset(pos, [x, y]);
      if (!solid.has(tileIndex(board, p)) && clearLine(pos, p, solid, board))
        tiles.push(p);
    }
  return tiles;
}

// Chainsword spins through everyone around you, allies and workers included,
// the way a Mortar blast does. Bass picks out rivals, decoys and picketers.
export function areaHits(s, a, units) {
  const tiles = areaTiles(s, a);
  const anyone = a.gear === "Chainsword";
  return units.filter(
    (u) =>
      u.pos &&
      u.hp &&
      (anyone || (u.team !== a.team && u.kind !== "worker")) &&
      has(tiles, u.pos),
  );
}

// Boinger's line: the tiles from beside you outward in one direction, as far
// as its range. Sight ends it, so it stops before a wall, gap or crate.
export function punchLine({ board, crates }, pos, d) {
  const tiles = [];
  for (let i = 0, p = pos; i < kitStats.Boinger.range; i++) {
    p = offset(p, d);
    if (
      !inside(board, p) ||
      has(board.walls, p) ||
      has(board.voids, p) ||
      has(crates, p)
    )
      break;
    tiles.push(p);
  }
  return tiles;
}
