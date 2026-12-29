import { has, offset } from "./board.js";
import { inside, tileIndex } from "./board-size.js";
import { kitStats } from "./match-kit.js";
import { clearLine } from "./patrol.js";

export const isRadial = (gear) => gear === "Chainsword" || gear === "Bass";
// Aimed north, east, south or west by naming the tile beside you.
export const isPunch = (gear) => gear === "Boinger" || gear === "Powerfist";
export const isCone = (gear) => gear === "Glizzy";
export const isDirected = (gear) => isPunch(gear) || isCone(gear);

const solids = ({ board, crates }) =>
  new Set(
    [...board.walls, ...board.voids, ...crates].map((p) => tileIndex(board, p)),
  );

// A pulse has one activation point (the courier) and a separate footprint.
// Share that footprint between the rules, the agent's view and playback.
export function areaTiles({ board, crates }, { gear, pos }) {
  const solid = solids({ board, crates });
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

// Neither sweep includes the user's own tile. Everyone else in it is exposed.
export function areaHits(s, a, units) {
  const tiles = areaTiles(s, a);
  return units.filter((u) => u.pos && u.hp && has(tiles, u.pos));
}

// A punch covers the tiles from beside you outward in one direction, as far as
// its range. Sight ends it, so it stops before a wall, gap or crate.
function punchLine({ board, crates }, gear, pos, d) {
  const tiles = [];
  for (let i = 0, p = pos; i < kitStats[gear].range; i++) {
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

// Rows of 1, 2, 3 and 4 tiles, seen from the shooter. A row that cannot be
// centred has its extra tile on the shooter's right. Every tile needs its own
// clear line.
function coneTiles(s, gear, pos, [dx, dy]) {
  const solid = solids(s);
  const tiles = [];
  for (let row = 1; row <= kitStats[gear].range; row++)
    for (let i = 0; i < row; i++) {
      const right = i - Math.floor((row - 1) / 2);
      const p = offset(pos, [dx * row - dy * right, dy * row + dx * right]);
      if (
        inside(s.board, p) &&
        !solid.has(tileIndex(s.board, p)) &&
        clearLine(pos, p, solid, s.board)
      )
        tiles.push(p);
    }
  return tiles;
}

// The tiles directed gear covers in one direction, the one beside you first.
// None means the way is blocked right there.
export const directedTiles = (s, gear, pos, d) =>
  (isCone(gear) ? coneTiles : punchLine)(s, gear, pos, d);
