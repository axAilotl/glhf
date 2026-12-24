import { isSquad, squadResult } from "./modes/scenarios.js";

// How a finished match reads in the title of its replay.
export function matchResult(s) {
  if (isSquad(s.mode)) return squadResult(s.mode, s.winner) + " · R" + s.round;
  return s.mode === "escort"
    ? squadResult(s.mode, s.winner) + " · " + s.aboard + "/4"
    : (s.winner === "draw" ? "Draw" : s.winner + " wins") +
        " " +
        s.score.A +
        "–" +
        s.score.B;
}
const squads = ["escort", "drill", "overtime"].flatMap((mode) =>
  ["A", "loss"].map((winner) => squadResult(mode, winner)),
);
const written = new RegExp(
  ` · (?:(?:[AB] wins|Draw) \\d+–\\d+|(?:${squads.join("|")}) · (?:\\d+/4|R\\d+))$`,
);
// The Arena puts the result in the titles it writes. This is the title without
// it, for a link and for a list with the results hidden. A title somebody typed
// stays as it is.
export const openTitle = ({ title, auto }) =>
  auto ? title.replace(written, "") : title;
