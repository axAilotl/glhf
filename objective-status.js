import { movementAllowance } from "./movement-budget.js";
import { scoreZones } from "./modes/zones.js";

// nextSeats can wrap into the following round. Only count the suffix of
// this one, including the active turn even if some moves are already spent.
function stillToAct(s, id) {
  const remaining = s.seats.length - ((s.turnIndex - 1) % s.seats.length);
  return [s.activeSeat, ...s.nextSeats].slice(0, remaining).includes(id);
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

export function dispatchWarning(s) {
  if (s.dispatched || s.aboard >= 2) return null;
  const departure = Math.min(s.roundCap, s.round + 2);
  return `Dispatch now locks departure after R${departure}. You lose if fewer than 2 workers board. Only ${s.aboard} aboard so far.`;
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
  const budget = (sprint) =>
    future * movementAllowance(fresh, sprint) +
    (now ? movementAllowance(me, sprint) : 0);
  const movesBeforeStart = budget(false),
    withSprint = budget(true);
  return {
    movesBeforeStart,
    withSprint,
    needsSprint: goal.walk > movesBeforeStart && goal.walk <= withSprint,
  };
}
