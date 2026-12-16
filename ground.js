// Rubble, belts and team ramps are optional Foundry fields. A board without
// them keeps its original layout and hash, and every rule here falls away.
import { atFloor, canRide, connectorAt, has, same } from "./board.js";
import { driveOf, drives } from "./catalog.js";
import { cardinal } from "./units.js";

export const GROUND = ["rubble", "belts", "teamRamps"];
export const BELT_RIDE = 2;
export const headings = ["north", "east", "south", "west"];
export const drive = (bot) => drives[driveOf[bot]];
export const heading = (dir) => cardinal[headings.indexOf(dir)];

export const isRubble = (board, p) => has(board.rubble ?? [], p);
export const beltAt = (board, p) =>
  board.belts?.find((belt) => same(belt.at, p))?.dir;
export const rampTeam = (board, p) =>
  ["A", "B"].find((team) => has(board.teamRamps?.[team] ?? [], atFloor(p, 0)));
// Every tile a ground feature stands on, including both ramp landings.
export const groundTiles = (board) => [
  ...(board.rubble ?? []),
  ...(board.belts ?? []).map((belt) => belt.at),
  ...["A", "B"].flatMap((team) =>
    (board.teamRamps?.[team] ?? []).flatMap((p) => [p, atFloor(p, 1)]),
  ),
];

// Movement spent to walk onto a tile. Flights, shoves and falls pay nothing.
export const stepCost = (board, p, bot) =>
  isRubble(board, p) ? (drive(bot)?.rubble ?? 1) : 1;
export const linkAt = (board, p) =>
  rampTeam(board, p) ? "teamRamps" : connectorAt(board, p);
export function canClimb(board, p, { bot, team }) {
  const owner = rampTeam(board, p);
  return owner ? owner === team : canRide(bot, connectorAt(board, p));
}
