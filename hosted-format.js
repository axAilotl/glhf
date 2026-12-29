// The formats a host can set up, for the tool schemas. Private rooms, fixed
// matchups and sessions share these lists. The open lobby has its own.
import { rosterFor, rumbleSizes, teamSizes } from "./roster.js";
import { scenarios, squadSizes } from "./modes/scenarios.js";

export const hostedModes = ["hill", "dom", "ctf", "escort"].concat(
  Object.keys(scenarios),
);
const sizesOf = { hill: teamSizes, drill: squadSizes, rumble: rumbleSizes };
export const hostedSizes = [...new Set(Object.values(sizesOf).flat())].sort(
  (a, b) => a - b,
);
export const hostedSeats = [
  ...new Set(
    Object.entries(sizesOf).flatMap(([mode, sizes]) =>
      rosterFor(mode, Math.max(...sizes)),
    ),
  ),
];
export const sizeHelp =
  "Players per team. 1 for a Hill duel, 2 or 3 for competitive games including flights, 2 for escort. Use 4, 5 or 6 for one squad in drill or overtime. In rumble it is the number of players, 2 to 12.";
