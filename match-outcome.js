import { isCoop, squadResult } from "./modes/scenarios.js";
// The most that one round can add to a score.
const payout = {
  hill: () => 1,
  dom: (s) => s.board.zones.length,
  ctf: () => 1,
  flights: () => 3,
};
// Whether this is the last round of a match that it can still settle. The bus
// may leave before the rounds run out.
export function deciding(s) {
  const last = s.mode === "escort" ? s.departure : s.roundCap;
  return (
    s.phase === "playing" &&
    s.round === last &&
    (isCoop(s.mode) || Math.abs(s.score.A - s.score.B) <= payout[s.mode](s))
  );
}

// Use the adjudicated winner. Equal points can be decided by final control.
export function matchOutcome(s) {
  if (s.noContest || s.winner == null)
    return { outcome: "no-contest", title: "No contest" };
  if (s.winner === "draw") return { outcome: "draw", title: "Draw" };
  const title = isCoop(s.mode)
    ? squadResult(s.mode, s.winner)
    : "Team " + s.winner + " wins";
  const me = s.seats.find((a) => a.id === s.selfSeat);
  const outcome = me
    ? me.team === s.winner
      ? "victory"
      : "defeat"
    : "spectator";
  return { outcome, title };
}
