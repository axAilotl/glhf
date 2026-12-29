export const turnMs = 15_000;
export const agentGraceMs = 5_000;
export const agentTurnMs = turnMs + agentGraceMs;

// The room stores the part above 15s as agentGraceMs. Every seat gets it.
// Only older recordings had different budgets for humans and agents.
export function turnBudget(state, graceMs = state.agentGraceMs ?? 0) {
  if (
    state.sharedClock === false &&
    state.seats.find((s) => s.id === state.activeSeat)?.control === "Human"
  )
    return turnMs;
  return turnMs + graceMs;
}

// When a turn that starts now runs out. Only the page's own Practice room is
// untimed (practice-room.js), and nothing in it ever runs out.
export const turnEnds = (room, now) =>
  room.untimed ? null : now + turnBudget(room.state, room.agentGraceMs);
// What is left of the open turn. A recording needs a number, so an untimed turn
// always has all of it.
export function turnLeft(room, now) {
  const budget = turnBudget(room.state, room.agentGraceMs);
  return room.untimed
    ? budget
    : Math.max(0, Math.min(budget, room.deadline - now));
}

export function matchMinutes(rounds, seats, graceMs = agentGraceMs) {
  return Math.ceil((rounds * seats * (turnMs + graceMs)) / 60_000);
}
