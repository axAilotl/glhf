import { atFloor, floorOf, offset } from "./board.js";
import { inside, tileIndex } from "./board-size.js";
import { cardinal } from "./units.js";
import { kitStats } from "./catalog.js";

// A vertex is the air above a cell, including above a crate or an empty gap.
// Walls fill that air. The floor of an L1 cell blocks vertical travel in both
// directions unless that cell is an opening. Landing occupancy is separate.
// `sameFloor` keeps the routes that never leave the floor they start on.
export function airRoutes(s, gear, { sameFloor } = {}) {
  const hook = gear === "Grapple";
  if (hook && s.floors !== 2) return [];
  const range = kitStats[gear].range;
  const start = floorOf(s.pos);
  const tileId = (p) => tileIndex(s, p);
  const walls = new Set(s.walls.map(tileId));
  const holes = new Set(s.voids.map(tileId));
  const seen = new Set([tileId(s.pos)]);
  const queue = [{ to: s.pos, path: [] }];
  const routes = [];
  for (const { to: from, path } of queue) {
    if (path.length === range) continue;
    const z = floorOf(from);
    const next = cardinal.map((d) => offset(from, d));
    if (s.floors === 2 && holes.has(tileId(atFloor(from, 1))))
      next.push(atFloor(from, 1 - z));
    for (const to of next) {
      if (!inside(s, to)) continue;
      const id = tileId(to);
      if (seen.has(id) || walls.has(id)) continue;
      if (hook && z && floorOf(to)) {
        // A hook crosses the upper rim exactly once. It cannot pull the
        // courier past the lip to an interior tile, or span a second hole.
        const ledge = start ? from : to;
        const gap = start ? to : from;
        if (holes.has(tileId(ledge)) || !holes.has(tileId(gap))) continue;
      }
      seen.add(id);
      const route = { to, path: [...path, to] };
      queue.push(route);
      if (!holes.has(id) && (!hook || floorOf(to) !== start))
        routes.push(route);
    }
  }
  return sameFloor
    ? routes.filter(({ path }) => path.every((p) => floorOf(p) === start))
    : routes;
}
