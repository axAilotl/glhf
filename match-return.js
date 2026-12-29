import { has, same } from "./board.js";

// Rounds a robot needs from coming back to standing on an objective, on boards
// that bring it back nearer than home. Set it to Infinity to undo that alone,
// since no tile is that far out and still nearer than home.
export const returnRounds = 2;

// The tiles a team comes back on now, one for each seat. Most boards use the
// home pads. A grand Hill board has a set for each meeting, and the one that
// counts is on when a robot returning now can get there.
export function returnTiles({ board, round }, team) {
  if (!board.returns) return board.pads[team];
  const next = board.schedule.findIndex(
    ({ end }) => end >= round + returnRounds - 1,
  );
  // Dom has one set and no schedule. In the last round Hill keeps its last.
  return board.returns[team].at(next);
}

// Every tile a board brings robots back on besides its home pads. The map
// editor shows them all alike.
export const returnSpots = ({ pads, returns }) =>
  Object.keys(pads).flatMap((team) =>
    (returns?.[team] ?? [])
      .flat()
      .filter((at) => !has(pads[team], at))
      .map((at) => ({ team, at })),
  );

// The marks to draw during a match. A Hill board has a set for each meeting,
// so `now` tells the one in use from those that wait their turn. Home gets a
// mark only while it is the one in use.
export function returnMarks(s) {
  if (!s.board.returns) return [];
  const live = Object.keys(s.board.pads).flatMap((team) =>
    returnTiles(s, team).map((at) => ({ team, at, now: true })),
  );
  const taken = live.map(({ at }) => at);
  const later = returnSpots(s.board).filter(
    ({ at }, i, all) =>
      !has(taken, at) && all.findIndex((mark) => same(mark.at, at)) === i,
  );
  return [...live, ...later.map((mark) => ({ ...mark, now: false }))];
}

// Every robot that came back on a step. `respawn` is the last of them, and any
// before it were knocked out again at once.
export const cameBack = ({ returned = [], respawn }) =>
  respawn ? [...returned, respawn] : [];

// What the match feed says when a knocked-out robot is on the board again.
export function returnNote({ lastEvent, seats }, place) {
  return cameBack(lastEvent ?? {})
    .map((id) => seats.find((a) => a.id === id))
    .map(({ id, pos }) =>
      pos
        ? `${id} is back at ${place(pos)}.`
        : `${id} came back and was knocked out again.`,
    )
    .join(" ");
}
