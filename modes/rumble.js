// Royal Rumble's area, spots and places. The area follows from the board's
// schedule and the round alone, so it is never stored or written to the board.
import { isRumble } from "./scenarios.js";

// How often a robot comes back. Its next knock-out is final.
export const redeploys = 3;
// How many rounds before it takes effect a new area is announced.
export const noticeRounds = 2;

// The stage whose area holds as this round closes, by its place in the
// schedule. The last one never ends.
export function stageOf({ schedule }, round) {
  const i = schedule.findIndex(({ end }) => end >= round);
  return i < 0 ? schedule.length - 1 : i;
}
// Areas are [left, top, right, bottom], both ends included, on both floors.
const within = ([left, top, right, bottom], [x, y]) =>
  x >= left && x <= right && y >= top && y <= bottom;
export const insideArea = (board, round, p) =>
  within(board.schedule[stageOf(board, round)].keep, p);
// The next stage, from the round it is announced in.
export function closing({ board, round }) {
  const next = board.schedule[stageOf(board, round) + 1];
  return next?.notice <= round ? next : null;
}
// A spot is open while the area holds all of it.
export const spotsIn = ({ zones }, { keep }) =>
  zones.flatMap(({ tiles }, i) =>
    tiles.every((p) => within(keep, p)) ? [i] : [],
  );
// The zones that can pay as this round closes, by index, in any mode.
export function openZones({ mode, board, round, zoneIndex }) {
  if (isRumble(mode))
    return spotsIn(board, board.schedule[stageOf(board, round)]);
  if (mode === "hill") return board.zones[zoneIndex] ? [zoneIndex] : [];
  return [...board.zones.keys()];
}

// A robot waiting to come back is still in.
export const stillIn = ({ seats }) => seats.filter((a) => !a.out);
const startingAt = (ids, id) => {
  const i = ids.indexOf(id);
  return [...ids.slice(i), ...ids.slice(0, i)];
};
// The order of the round under way. A seat that is out keeps its place and is
// passed over, so the turn being played tells which seat the round began with.
export function roundOrder({ seats, activeSeat, turnIndex }) {
  const ids = seats.map((a) => a.id),
    n = ids.length;
  const first = ids.indexOf(activeSeat) - ((turnIndex - 1) % n);
  return startingAt(ids, ids[(first + n) % n]);
}
// The order of the round after it. The opening moves on one robot that is still
// in. The last two keep the order they have, or one would play twice in a row.
export function nextOrder(s) {
  const order = roundOrder(s);
  const left = order.filter((id) => stillIn(s).some((a) => a.id === id));
  const moves = left.length > 2 && left[0] === order[0];
  return startingAt(order, left[Number(moves)]);
}
// Places among robots that nothing else separates: more points, then fewer
// times knocked out. Level ones share the better place.
function placeSeats(s, group, first) {
  const beats = (a, b) =>
    s.score[a.team] - s.score[b.team] || b.knockouts - a.knockouts;
  for (const a of group)
    a.place = first + group.filter((b) => beats(b, a) > 0).length;
}
// Places whoever just went out, below everybody still in and above everybody
// who went before, and tells how the match ended if it has.
export function rumbleOutcome(s, last = false) {
  const left = stillIn(s);
  const fell = s.seats.filter((a) => a.out && a.place == null);
  placeSeats(s, fell, left.length + 1);
  if (left.length > 1 && !last) return;
  placeSeats(s, left, 1);
  const [winner, rival] = s.seats
    .filter((a) => a.place === 1)
    .concat(s.seats.filter((a) => a.place === 2));
  if (left.length === 1) return [winner.team, "Last robot standing."];
  const together = left.length ? "" : "The last robots went out together. ";
  if (rival.place === 1)
    return ["draw", together + "Equal points and times knocked out."];
  return [
    winner.team,
    together +
      (s.score[winner.team] === s.score[rival.team]
        ? "Tied points. Knocked out fewer times."
        : left.length
          ? "Most points among the robots still in."
          : "Most points."),
  ];
}

const span = (axis, a, b) => `${axis} ${a} to ${b}`;
export const openText = ({ keep: [left, top, right, bottom] }) =>
  span("x", left, right) + ", " + span("y", top, bottom) + " stays open";
