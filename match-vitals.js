// What the health bar and the shield of a unit should show at any moment of a
// play. A frame holds the state after its step, so a board drawn from it alone
// pays out the damage before the shot has landed.
import { hitsAt, lengthOf } from "./effect-timing.js";
import { pieces } from "./frame-facts.js";

const reading = (s, id) => {
  const u = pieces(s).find((x) => x.id === id);
  return {
    pos: u?.pos,
    hp: u?.hp ?? 0,
    shield: u?.shield ?? 0,
    // Recordings from before shields had health say nothing about it.
    shieldHP: u?.shield ? (u.shieldHP ?? null) : 0,
  };
};
const alike = (a, b) =>
  a.hp === b.hp && a.shield === b.shield && a.shieldHP === b.shieldHP;

// Whether a step knocked a unit out, by a hit or by the closing floor.
const wentDown = ({ after }, id) =>
  [after.lastEvent?.disabled, after.lastEvent?.closed].some((ids) =>
    ids?.includes(id),
  );

// When a change to one unit shows within a step, in ms.
function woundAt({ effects }, id) {
  // Whoever the closing floor takes is down when it closes, whatever hit them on
  // the way.
  const is = (kind) => (e) => e.kind === kind && e.id === id;
  const hit =
    effects.find(is("closed")) ??
    effects.find(
      (e) =>
        e.hits?.some((h) => h.id === id) ||
        (e.id === id && ["bump", "burn", "fall"].includes(e.kind)) ||
        (e.carry && [e.id, e.other].includes(id)),
    );
  return hit ? hitsAt(hit) : 0;
}
function healedAt({ effects }, id) {
  const heal = effects.find((e) => e.kind === "heal" && e.id === id);
  return heal ? heal.wait + lengthOf("heal") * 0.35 : 0;
}
function shieldAt({ effects }, id) {
  const hit = effects.find(
    (e) => ["block", "pop"].includes(e.kind) && e.id === id,
  );
  return hit?.wait ?? 0;
}

// The states a unit goes through over the steps on screen, oldest first, each
// with the time it starts. Everything follows from the clock, so a play can be
// scrubbed backwards. `run` is a list of steps with their own start in `from`.
export function vitals(run, id) {
  const states = [{ at: -Infinity, ...reading(run[0].before, id) }];
  for (const step of run) {
    const was = states.at(-1),
      now = reading(step.after, id);
    if (alike(was, now)) continue;
    // Knocked out, and maybe back within the same step. A stand-in takes the
    // hit, and the robot that came back is a new one, with all of its health.
    if (wentDown(step, id)) {
      states.push({ ...now, at: step.from + woundAt(step, id) });
      continue;
    }
    const wound =
      now.hp === was.hp
        ? null
        : step.from + (now.hp < was.hp ? woundAt : healedAt)(step, id);
    const cover = step.from + shieldAt(step, id);
    const parts = [
      { at: cover, shield: now.shield, shieldHP: now.shieldHP },
      ...(wound == null ? [] : [{ at: wound, hp: now.hp }]),
    ].sort((a, b) => a.at - b.at);
    for (const part of parts) {
      const next = { ...states.at(-1), ...part };
      if (!alike(next, states.at(-1))) states.push(next);
    }
  }
  return states;
}

// From a knock-out until the robot is due back, or for good. Nothing is there
// in between but the stand-in that takes the hit.
export function absence(run, id) {
  let gone;
  for (const step of run) {
    const back = step.effects.find((e) => e.kind === "back" && e.id === id);
    if (wentDown(step, id) && (back || !reading(step.after, id).pos))
      gone = { from: step.from, to: Infinity };
    if (back)
      gone = { from: gone?.from ?? step.from, to: step.from + back.wait };
  }
  return gone;
}
export const stateAt = (states, clock) => states.findLast((s) => s.at <= clock);

// A frame with what the board shows at this moment, for the page around it:
// everybody's health, and the end of a match only once the play that ends it
// has landed, `at` ms into its step.
export function asShown(s, run, clock, at = 0) {
  if (!run) return s;
  // The first picture can be due a moment before the run begins.
  const playing = run.findLast((step) => step.from <= clock) ?? run[0];
  const { before, from } = playing;
  if (s.phase === "ended" && before.phase !== "ended" && clock - from < at)
    s = { ...before, lastEvent: s.lastEvent, seats: s.seats, patrol: s.patrol };
  const seen = (u) => {
    const { hp, shield, shieldHP } = stateAt(vitals(run, u.id), clock);
    return { ...u, hp, shield, shieldHP };
  };
  return { ...s, seats: s.seats.map(seen), patrol: s.patrol.map(seen) };
}
