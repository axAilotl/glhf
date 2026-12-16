// The Mortar's 3 × 3 blast. Rules, previews, drawings, agent data and text all
// take the shape from here and the damage from the catalogue.
import { has, offset, same } from "./board.js";
import { inside } from "./board-size.js";
import { kitStats } from "./catalog.js";

const { damage, splash } = kitStats.Mortar;
const around = [-1, 0, 1]
  .flatMap((y) => [-1, 0, 1].map((x) => [x, y]))
  .filter(([x, y]) => x || y);

// A shell carries its own ring damage. One fired before the blast grew, in an
// old recording or a resumed room, has none and lands on its single tile.
export const shell = (at) => ({ at, remaining: 2, splash });

// What a shell hits on this board, marked tile first. Walls and gaps are out.
export function blastTiles(board, mark) {
  const ring = mark.splash
    ? around.map((by) => ({ at: offset(mark.at, by), damage: mark.splash }))
    : [];
  return [
    { at: mark.at, damage },
    ...ring.filter(
      ({ at }) =>
        inside(board, at) && !has(board.walls, at) && !has(board.voids, at),
    ),
  ];
}

// `round` is the one being played. A shell lands as its last round closes.
const landsAfter = (round, { remaining }) => round + remaining - 1;
export const incoming = (board, marks, round) =>
  marks.map((mark) => ({
    at: mark.at,
    landsAfterRound: landsAfter(round, mark),
    tiles: blastTiles(board, mark),
  }));
// The same pattern for every target, as offsets from the chosen tile.
export const targetArea = (round) => ({
  landsAfterRound: landsAfter(round, shell()),
  offsets: [[0, 0], ...around].map((by, i) => ({
    by,
    damage: i ? splash : damage,
  })),
});

export const roundsText = (n) => n + (n === 1 ? " round" : " rounds");
export const areaText = (mark) =>
  damage + " damage" + (mark.splash ? ", " + mark.splash + " around it" : "");
// One line for each shell due on a tile.
export const blastNotes = (board, marks, p) =>
  marks.flatMap((mark) =>
    blastTiles(board, mark)
      .filter(({ at }) => same(at, p))
      .map(
        ({ damage }) =>
          "Mortar · " + damage + " damage · " + roundsText(mark.remaining),
      ),
  );
