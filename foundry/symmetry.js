import { atFloor } from "../board.js";

// Versus boards repeat one half of the map for the other team. The original
// generator mirrors it left to right. A turned board spins it half way round
// its centre, so the two halves face each other across a diagonal.
export const turned = (b) => b.symmetry === "turn";
export const twin = (b, [x, y, z]) =>
  atFloor([b.width - 1 - x, turned(b) ? b.height - 1 - y : y], z);
export const pairOn = (b) => (p) => [atFloor(p, p[2]), twin(b, p)];

const opposite = { north: "south", south: "north", east: "west", west: "east" };
export const twinHeading = (b, dir) =>
  turned(b) || dir === "east" || dir === "west" ? opposite[dir] : dir;
