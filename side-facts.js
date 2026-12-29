// Which side a unit is on and how a call names it. Two teams have a letter. In
// a rumble every robot is a side of its own and goes by its name.
import { stillIn } from "./modes/rumble.js";
import { isRumble } from "./modes/scenarios.js";

// Whether an id is one of a side's own robots. A decoy has no seat, and its id
// starts with a D like side D. Taking out any decoy counts as taking out a rival.
export const isMate = (seats, id, side) =>
  id[0] === side && Object.values(seats).some((a) => a.id === id);

export const sideCalled = (s, side) =>
  isRumble(s.mode)
    ? (s.seats.find((a) => a.team === side)?.name ?? side)
    : "Team " + side;

// The sides that a step paid.
export const gained = (before, after) =>
  Object.keys(after.score).filter((t) => after.score[t] > before.score[t]);

// The top scores among the robots of a rumble that can still win, best first,
// and whoever has the best one alone.
export function topScores(s) {
  const rows = stillIn(s)
    .map((a) => ({ side: a.team, name: a.name, score: s.score[a.team] }))
    .sort((a, b) => b.score - a.score);
  const [first, second] = rows;
  const alone = !!first && first.score > (second?.score ?? 0);
  return { rows, leader: alone ? first : null };
}

// Robots that the closing area took. Nobody gets the credit for those.
export const taken = ({ lastEvent, seats }) =>
  seats.filter((a) => lastEvent?.closed?.includes(a.id));
// Robots that a step put out of a rumble for good.
export const wentOut = (before, after) =>
  after.seats.filter((a, i) => a.out && !before.seats[i].out);

// A turn that ran out is no play. In a rumble its bell can still be news: the
// area closes, or the match is over.
export const idleTurn = (s) =>
  !!s.lastEvent.timeout &&
  !(
    isRumble(s.mode) &&
    (s.phase === "ended" || s.lastEvent.closed || s.lastEvent.announcement)
  );

// Twelve names would not fit in a line, so a crowd is a number.
export function named(units, most = 3) {
  const names = units.map((a) => a.name);
  if (names.length > most) return names.length + " robots";
  return [names.slice(0, -1).join(", "), names.at(-1)]
    .filter(Boolean)
    .join(" and ");
}
export const counted = (n, word) => n + " " + word + (n === 1 ? "" : "s");
