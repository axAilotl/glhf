// Small facts about recorded frames that the picture, the sound and the words
// all need. Knows only the board, so any of them can ask here.
import { has, same } from "./board.js";
import { openZones } from "./modes/rumble.js";
import { isRumble, parcelName } from "./modes/scenarios.js";

export const pieces = (s) => [
  ...s.seats,
  ...s.patrol,
  ...s.workers,
  ...s.doubles,
];

export const scored = (before, after) =>
  Object.keys(after.score).some(
    (side) => before.score[side] !== after.score[side],
  );

// Whoever brought in the parcel that was just paid for. The turn may be somebody
// else's: a courier who waits on the chute banks when their own turn comes, on
// the last step of the turn before.
export function banker(before, after) {
  const side = ["A", "B"].find((t) => after.score[t] > before.score[t]);
  return after.seats.find(
    (a) => a.team === side && a.pos && same(a.pos, after.board.chutes[side]),
  );
}

// Whoever stands on the ground that earned a team its points. They are paid when
// a round closes, often on a step by somebody else. Ground that changed hands at
// this bell comes first, because that is what was new about it.
export function holder(before, after, team) {
  const { zones } = after.board;
  const mine = zones.filter((_, i) => after.owners?.[i] === team);
  const taken = mine.filter((z) => before.owners[zones.indexOf(z)] !== team);
  const sites =
    after.mode === "hill" || isRumble(after.mode)
      ? openZones(before).map((i) => zones[i])
      : [...taken, ...mine];
  const seats = after.seats.filter((a) => a.hp && a.team === team && a.pos);
  for (const { tiles } of sites) {
    const found = seats.find((a) => has(tiles, a.pos));
    if (found) return found;
  }
  return null;
}

// In Capture, the parcels that a step knocked out of somebody's hands. Setting
// one down is a choice.
export const loosened = (before, after) =>
  after.lastEvent.action === "drop"
    ? []
    : before.seats.flatMap(({ flag }, i) =>
        flag && !after.seats[i].flag && after.flags[flag].dropRound
          ? [flag]
          : [],
      );
// And those that are back on their stand after lying around, on a touch or in
// their own time.
export const sentHome = (before, after) =>
  ["A", "B"].filter(
    (t) =>
      after.mode === "ctf" &&
      before.flags[t].dropRound &&
      !after.flags[t].dropRound &&
      same(after.flags[t].at, after.board.flags[t]),
  );
// One parcel on the move needs no name. With both of them out, it does.
export const parcelCalled = (before, after, team) =>
  ["A", "B"].every((t) =>
    [before, after].some(({ flags }) => flags[t].carrier || flags[t].dropRound),
  )
    ? parcelName(team)
    : "parcel";
