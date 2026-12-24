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

export function matchMinutes(rounds, seats, graceMs = agentGraceMs) {
  return Math.ceil((rounds * seats * (turnMs + graceMs)) / 60_000);
}
