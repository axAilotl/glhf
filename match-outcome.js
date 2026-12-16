// Use the adjudicated winner. Equal points can be decided by final control.
export function matchOutcome(s) {
  if (s.noContest || s.winner == null)
    return { outcome: "no-contest", title: "No contest" };
  if (s.winner === "draw") return { outcome: "draw", title: "Draw" };
  const title =
    s.mode === "escort"
      ? s.winner === "A"
        ? "Made the bus"
        : "Missed the bus"
      : "Team " + s.winner + " wins";
  const me = s.seats.find((a) => a.id === s.selfSeat);
  const outcome = me
    ? me.team === s.winner
      ? "victory"
      : "defeat"
    : "spectator";
  return { outcome, title };
}
