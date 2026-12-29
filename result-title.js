import { isCustom } from "./drives.js";
import { isRumble, isSquad, squadResult } from "./modes/scenarios.js";

const verdict = ({ winner }) => (winner === "draw" ? "Draw" : winner + " wins");
// How a finished match reads in the title of its replay.
export function matchResult(s) {
  if (isRumble(s.mode)) return verdict(s) + " · R" + s.round;
  if (isSquad(s.mode)) return squadResult(s.mode, s.winner) + " · R" + s.round;
  return s.mode === "escort"
    ? squadResult(s.mode, s.winner) + " · " + s.aboard + "/4"
    : verdict(s) + " " + s.score.A + "–" + s.score.B;
}
const squads = ["escort", "drill", "overtime"].flatMap((mode) =>
  ["A", "loss"].map((winner) => squadResult(mode, winner)),
);
const written = new RegExp(
  ` · (?:(?:[AB] wins|Draw) \\d+–\\d+|(?:[A-L] wins|Draw) · R\\d+|(?:${squads.join("|")}) · (?:\\d+/4|R\\d+))$`,
);
// The Arena puts the result in the titles it writes. This is the title without
// it, for a link and for a list with the results hidden. A title somebody typed
// stays as it is.
export const openTitle = ({ title, auto }) =>
  auto ? title.replace(written, "") : title;
// Which robot ran a mission and where. A build and a painted map have no name of
// their own.
export const soloRun = ({ bot, layout }, name, word = "at") =>
  (name || (isCustom(bot) ? "Custom chassis" : bot)) +
  (layout === "Custom" ? " on a custom map" : ` ${word} ${layout}`);
