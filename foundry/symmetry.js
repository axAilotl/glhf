import { atFloor } from "../board.js";

// Versus boards repeat one half of the map for the other team. The original
// generator mirrors it left to right. A turned board spins it half way round
// its centre, so the two halves face each other across a diagonal.
export const turned = (b) => b.symmetry === "turn";
export const twin = (b, [x, y, z]) =>
  atFloor([b.width - 1 - x, turned(b) ? b.height - 1 - y : y], z);
export const pairOn = (b) => (p) => [atFloor(p, p[2]), twin(b, p)];

// A free for all repeats one quarter of the map in the other three: the tile
// itself, its half turn, across and below. A tile in the middle row or column
// is its own reflection, so quadOn lists it once.
export const reflections = (b, [x, y, z]) => {
  const [i, j] = [b.width - 1 - x, b.height - 1 - y];
  return [
    [x, y],
    [i, j],
    [i, y],
    [x, j],
  ].map((p) => atFloor(p, z));
};
export const quadOn = (b) => (p) => [
  ...new Map(reflections(b, p).map((q) => [String(q), q])).values(),
];

const opposite = { north: "south", south: "north", east: "west", west: "east" };
export const twinHeading = (b, dir) =>
  turned(b) || dir === "east" || dir === "west" ? opposite[dir] : dir;
