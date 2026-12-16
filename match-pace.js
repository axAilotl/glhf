// How long each recorded step of a match stays on screen. Live play, replays
// and their sounds all follow this clock, so a step is never cut off by the
// next one and a whole path arriving in one poll still plays tile by tile.
import { distance, floorOf, same } from "./board.js";
import { lengthOf } from "./effect-timing.js";
import { matchGear } from "./match-effects.js";

export const walkMs = 320;
const dashMs = 230,
  rideMs = 480,
  climbMs = 720;
const units = (s) => [...s.seats, ...s.patrol, ...s.workers, ...s.doubles];
const spot = (s, id) => units(s).find((u) => u.id === id)?.pos;

// Being carried and being knocked out both leave a piece without a tile.
const unmoved = (a, b) => (a && b ? same(a, b) : !a && !b);

export const follows = (before, after) =>
  !!before && before.runId === after.runId && before.seq + 1 === after.seq;

// Only split a patrol phase at a recorded turn in the path. A later courier
// event may still contain the previous patrol's path, e.g. after a shove.
function corner(before, after) {
  if (after.round === before.round && after.phase === before.phase) return;
  const chaser = after.patrol.find((a) => a.chaser && a.path?.length === 2);
  const from = chaser && spot(before, chaser.id);
  if (
    from &&
    same(chaser.path[1], chaser.pos) &&
    distance(from, chaser.pos) === 2
  )
    return { id: chaser.id, at: chaser.path[0] };
}

export function matchStep(before, after) {
  const effects = matchGear(before, after);
  const turn = corner(before, after);
  const moved = units(after).some((u) => !unmoved(spot(before, u.id), u.pos));
  const climbed = units(after).some((u) => {
    const from = spot(before, u.id);
    return from && u.pos && floorOf(from) !== floorOf(u.pos);
  });
  const ride = after.lastEvent?.action === "ride" && !climbed;
  const walk = turn
    ? dashMs * 2
    : climbed
      ? climbMs
      : ride
        ? rideMs
        : moved
          ? walkMs
          : 0;
  return {
    before,
    after,
    effects,
    corner: turn,
    walk,
    length: Math.max(
      walk,
      120,
      ...effects.map((e) => e.wait + lengthOf(e.kind)),
    ),
  };
}

// Where a piece goes during one step, as legs with a start and end time.
export function legsOf(step, id) {
  const a = spot(step.before, id),
    b = spot(step.after, id);
  if (unmoved(a, b)) return [];
  if (step.corner?.id === id)
    return [
      { a, b: step.corner.at, from: 0, to: dashMs },
      { a: step.corner.at, b, from: dashMs, to: dashMs * 2 },
    ];
  const e = step.after.lastEvent;
  // A belt carries its rider without a stride or a turn of the head.
  const slide = e?.action === "ride" && e.seat === id;
  return [{ a, b, from: 0, to: step.walk, ...(slide && { slide }) }];
}
export const onFoot = ({ a, b }) =>
  !!a && !!b && floorOf(a) === floorOf(b) && distance(a, b) === 1;

// On a lift, stairs or a ladder, one floor up or down in place.
export const climbs = ({ a, b }) =>
  !!a && !!b && floorOf(a) !== floorOf(b) && distance(a, b) <= 2;

// Where a piece changes decks within a step, in ms. The camera goes with it.
export function crossing(step, id) {
  const a = spot(step.before, id),
    b = spot(step.after, id);
  if (!a || !b || floorOf(a) === floorOf(b)) return;
  const flight = step.effects.find((e) => e.id === id && e.recoil);
  const at = flight
    ? flight.wait +
      lengthOf(flight.kind) * (flight.kind === "Grapple" ? 0.76 : 0.5)
    : step.walk / 2;
  return { at, up: floorOf(b) ? 1 : -1 };
}

// Catch up gently when several turns arrive together.
export const catchUp = (ms) => Math.max(1, Math.min(4, ms / 2000));
