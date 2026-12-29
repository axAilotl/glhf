// How long each recorded step of a match stays on screen. Live play, replays
// and their sounds all follow this clock, so a step is never cut off by the
// next one and a whole path arriving in one poll still plays tile by tile.
import { distance, floorOf, same } from "./board.js";
import { hitsAt, lengthOf, settlesAt, slideMs } from "./effect-timing.js";
import { pieces } from "./frame-facts.js";
import { isPunch } from "./match-area.js";
import { matchGear } from "./match-effects.js";

export const walkMs = 320;
const dashMs = 230,
  rideMs = 480,
  climbMs = 720;
const spot = (s, id) => pieces(s).find((u) => u.id === id)?.pos;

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

// Everyone a push or grease sent over the floor, a slip from where it began.
const slidesOf = (e) => [
  ...(e?.slides ?? []),
  ...(e?.slips ?? [])
    .filter(({ path }) => path.length)
    .map(({ id, at, path }) => ({ id, path: [at, ...path] })),
];
// Where it went, tile by tile, from where it stood. A fall off the end is an
// effect of its own.
function glideOf(before, after, id) {
  const e = after.lastEvent;
  const slides = slidesOf(e).filter((g) => g.id === id);
  if (!slides.length) return;
  const points = [spot(before, id)];
  if (e.seat === id && e.to) points.push(e.to);
  points.push(...slides.flatMap((g) => g.path));
  const end = spot(after, id);
  if (end) points.push(end);
  return points.filter((p, i) => i === 0 || !same(p, points[i - 1]));
}

export function matchStep(before, after) {
  const effects = matchGear(before, after);
  const turn = corner(before, after);
  const moved = pieces(after).some((u) => !unmoved(spot(before, u.id), u.pos));
  const climbed = pieces(after).some((u) => {
    const from = spot(before, u.id);
    return from && u.pos && floorOf(from) !== floorOf(u.pos);
  });
  const ride = after.lastEvent?.action === "ride" && !climbed;
  const glides = slidesOf(after.lastEvent).map(
    ({ id }) => glideOf(before, after, id).length - 1,
  );
  const walk = turn
    ? Math.max(dashMs * 2, ...glides.map((n) => n * slideMs))
    : glides.length
      ? Math.max(...glides) * slideMs
      : climbed
        ? climbMs
        : ride
          ? rideMs
          : moved
            ? walkMs
            : 0;
  const until = (lasts) =>
    Math.max(walk, 120, ...effects.map((e) => e.wait + lasts(e.kind)));
  return {
    before,
    after,
    effects,
    corner: turn,
    walk,
    // The next step may start after `length`. The last sparks are gone by `end`.
    length: until(settlesAt),
    end: until(lengthOf),
  };
}

// Slow motion is a stretch of a step, not a speed for all of it. These two turn
// the time of a step into time on screen and back. Pictures, sounds, hosts and
// the plan all use them, so they stay together.
export const onScreen = (ms, slow) =>
  !slow || ms <= slow.from
    ? ms
    : ms + (Math.min(ms, slow.to) - slow.from) * (1 / slow.rate - 1);
export function inStep(ms, slow) {
  if (!slow || ms <= slow.from) return ms;
  const inside = slow.from + (ms - slow.from) * slow.rate;
  return inside <= slow.to
    ? inside
    : ms - (slow.to - slow.from) * (1 / slow.rate - 1);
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
  // Pushed over the floor without a stride. A belt works the same way below.
  const glide = glideOf(step.before, step.after, id);
  if (glide)
    return glide.slice(1).map((b, i) => ({
      a: glide[i],
      b,
      from: i * slideMs,
      to: (i + 1) * slideMs,
      slide: true,
    }));
  const e = step.after.lastEvent;
  // Keep a stomp or Boinger survivor on its tile until impact. A knocked-out
  // unit that respawns immediately is still marked out in the recorded hit.
  const impact = step.effects.find(
    (f) =>
      (["trample", "Jetpack", "fall"].includes(f.kind) || isPunch(f.kind)) &&
      f.hits?.some((h) => h.id === id && !h.out),
  );
  if (impact && b) {
    const from = hitsAt(impact);
    return [
      { a, b, from, to: Math.min(from + slideMs, step.length), slide: true },
    ];
  }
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
