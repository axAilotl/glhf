import { movementAllowance } from "./movement-budget.js";
import { roundOrder, stillIn } from "./modes/rumble.js";
import { isRumble } from "./modes/scenarios.js";
import { scoreZones } from "./modes/zones.js";
import { departureIfDispatched, offTheBus } from "./escort.js";

// nextSeats can wrap into the following round. Only count the suffix of
// this one, including the active turn even if some moves are already spent. A
// rumble leaves out the seats that are out, so there it counts turns instead.
export function stillToAct(s, id) {
  const n = s.seats.length,
    spent = (s.turnIndex - 1) % n;
  if (isRumble(s.mode))
    return (
      s.phase === "playing" &&
      roundOrder(s).slice(spent).includes(id) &&
      stillIn(s).some((a) => a.id === id)
    );
  return [s.activeSeat, ...s.nextSeats].slice(0, n - spent).includes(id);
}

export function turnsLeft(s) {
  const close = s.dispatched && s.aboard === 4 ? s.round : s.departure;
  return Object.fromEntries(
    s.seats.map((a) => [
      a.id,
      s.phase === "playing" && a.hp
        ? close - s.round + Number(stillToAct(s, a.id))
        : 0,
    ]),
  );
}

// What a dispatch this turn would fix: the departure round and the living
// workers still off the bus. options.dispatch, field.dispatchWarning and the
// HUD all read this one preview.
export function dispatchPreview(s) {
  const departure = departureIfDispatched(s);
  const waiting = offTheBus(s).map(({ name, pos }) => ({ name, pos }));
  return {
    warning: dispatchWarning(s, departure, waiting),
    departure,
    waiting,
  };
}

function dispatchWarning(s, departure, waiting) {
  if (s.dispatched || !waiting.length) return null;
  const names = waiting.map((w) => w.name).join(", ");
  return [
    `Dispatch now fixes departure after R${departure}.`,
    s.aboard < 2
      ? `You lose if fewer than 2 workers board. Only ${s.aboard} aboard so far.`
      : `${s.aboard}/4 aboard. The goal is all 4.`,
    `Left behind unless aboard by then: ${names}.`,
  ].join(" ");
}

export function domination(s) {
  if (s.phase !== "playing")
    return { pointsLeft: 0, afterRound: 0, clinchIfHeld: null };
  const points = s.board.zones.length;
  const afterRound = points * (s.roundCap - s.round);
  // Use real payouts, including contested and unattended branches. Never
  // let the projection update actual scores or ownership in an observation.
  const result =
    afterRound &&
    scoreZones({
      ...s,
      score: { ...s.score },
      owners: [...s.owners],
    });
  return {
    pointsLeft: points + afterRound,
    afterRound,
    clinchIfHeld: result?.[0] ?? null,
  };
}

export function rotation(s, me, goal) {
  if (!me.hp || goal.walk == null) return {};
  const current = s.activeSeat === me.id;
  const turns = goal.start - s.round - Number(!stillToAct(s, me.id));
  const held = Math.min(turns, me.stun);
  const now = current && !me.stun;
  const future = turns - held - Number(now);
  const fresh = {
    ...me,
    movesLeft: me.maxMoves,
    sprintLeft: 0,
    actionsLeft: 1,
  };
  // Moves from a teammate are added to the first turn out of slime.
  const waiting = future > 0 ? (me.boost ?? 0) : 0;
  const budget = (sprint) =>
    future * movementAllowance(fresh, sprint) +
    waiting +
    (now ? movementAllowance(me, sprint) : 0);
  const movesBeforeStart = budget(false),
    withSprint = budget(true);
  return {
    movesBeforeStart,
    withSprint,
    needsSprint: goal.walk > movesBeforeStart && goal.walk <= withSprint,
  };
}
