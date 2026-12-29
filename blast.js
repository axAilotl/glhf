// The 3 × 3 area of a blast or a patch of grease. Rules, previews, drawings,
// agent data and text all take the shape from here and the damage from the
// catalogue.
import { floorOf, has, offset, same } from "./board.js";
import { inside } from "./board-size.js";
import { isShell, kitStats } from "./catalog.js";

const { damage, splash } = kitStats.Mortar;
const around = [-1, 0, 1]
  .flatMap((y) => [-1, 0, 1].map((x) => [x, y]))
  .filter(([x, y]) => x || y);

// A shell carries its own ring damage. One fired before the blast grew, in an
// old recording or a resumed room, has none and lands on its single tile. A
// mark that names no gear is the Mortar's, and so is its damage in the middle.
export const shell = (at) => ({ at, remaining: 2, splash });
// What gear with an area does to the tile it is aimed at and those around it.
export const markOf = (gear, at) =>
  isShell(gear)
    ? shell(at)
    : {
        at,
        gear,
        damage: kitStats[gear].damage,
        splash: kitStats[gear].splash,
      };
export const gearOf = (mark) => mark.gear ?? "Mortar";
const middle = (mark) => mark.damage ?? damage;
// Whether a unit on p is in the area around a tile, on its floor.
export const inArea = (at, p) =>
  floorOf(at) === floorOf(p) &&
  Math.abs(at[0] - p[0]) < 2 &&
  Math.abs(at[1] - p[1]) < 2;

// What a mark covers on this board, marked tile first. Walls and gaps are out.
export function blastTiles(board, mark) {
  const ring = mark.splash
    ? around.map((by) => ({ at: offset(mark.at, by), damage: mark.splash }))
    : [];
  return [
    { at: mark.at, damage: middle(mark) },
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
// The same pattern for every target, as offsets from the chosen tile. A blast
// that is not a shell lands at once.
export const targetArea = (round, mark = shell()) => ({
  ...(mark.remaining && { landsAfterRound: landsAfter(round, mark) }),
  offsets: [[0, 0], ...around].map((by, i) => ({
    by,
    damage: i ? mark.splash : middle(mark),
  })),
});

export const roundsText = (n) => n + (n === 1 ? " round" : " rounds");
export const areaText = (mark) =>
  middle(mark) +
  " damage" +
  (mark.splash ? ", " + mark.splash + " around it" : "");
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

// Grease is kept as patches, each by its middle tile. A match without any has
// no list.
const greaseMark = (at) => markOf("Grease Gun", at);
export const patchTiles = (board, at) =>
  blastTiles(board, greaseMark(at)).map((tile) => tile.at);
export const greaseTiles = ({ board, grease = [] }) =>
  grease.flatMap(({ at }) => patchTiles(board, at));
// For a tile somebody stands on, so it is neither a wall nor a gap.
export const greasy = ({ grease = [] }, p) =>
  grease.some(({ at }) => inArea(at, p));
