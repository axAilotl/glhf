export const turnMs = 15_000;
export const agentGraceMs = 5_000;
export const agentTurnMs = turnMs + agentGraceMs;

// The active seat owns the clock, even if another player sends a command.
// A missing grace value means this run started under the original clock.
export function turnBudget(state, graceMs = state.agentGraceMs ?? 0) {
  const seat = state.seats.find((s) => s.id === state.activeSeat);
  return turnMs + (seat?.control === "Agent" ? graceMs : 0);
}

export function matchMinutes(rounds, seats, agents, graceMs = agentGraceMs) {
  return Math.ceil((rounds * (seats * turnMs + agents * graceMs)) / 60_000);
}
