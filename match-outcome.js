import { stillIn } from "./modes/rumble.js";
import { isCoop, isRumble, squadResult } from "./modes/scenarios.js";
import { present } from "./roster.js";
// The most that one round can add to a score.
const payout = {
  hill: () => 1,
  dom: (s) => s.board.zones.length,
  ctf: () => 1,
  flights: () => 3,
  // A robot stands on one spot at a time.
  rumble: () => 1,
};
// The best score less the next one, among the sides that can still win.
function lead({ mode, seats, score }) {
  const teams = isRumble(mode)
    ? stillIn({ seats }).map((a) => a.team)
    : ["A", "B"];
  const [first, second] = teams.map((t) => score[t]).sort((a, b) => b - a);
  return first - second;
}
// A rumble's robots in the order of their places, each with its place. Until one
// is final, everybody still in ranks by points, then by fewer times knocked out.
// Level robots share the better place.
export function standings({ seats, score }) {
  const rows = present(seats).map((a) => ({
    a,
    score: score[a.team],
    knockouts: a.knockouts ?? 0,
  }));
  const beats = (x, y) =>
    !!y.a.out - !!x.a.out || x.score - y.score || y.knockouts - x.knockouts;
  for (const row of rows)
    row.place =
      row.a.place ?? 1 + rows.filter((other) => beats(other, row) > 0).length;
  return rows.sort((x, y) => x.place - y.place);
}
const endings = { 1: "st", 2: "nd", 3: "rd" };
export const placeName = (n) =>
  n + ((n < 11 || n > 13) && endings[n % 10] ? endings[n % 10] : "th");

// Whether this is the last round of a match that it can still settle. The bus
// may leave before the rounds run out.
export function deciding(s) {
  const last = s.mode === "escort" ? s.departure : s.roundCap;
  return (
    s.phase === "playing" &&
    s.round === last &&
    (isCoop(s.mode) || lead(s) <= payout[s.mode](s))
  );
}

const names = new Intl.ListFormat("en-GB");
// A finished rumble in one line: who won it, and who came next. `placements`
// gives each seat's place.
export function podium({ winner, placements }, players, label = (p) => p.name) {
  const at = (place) =>
    names.format(
      players.filter((p) => placements?.[p.id] === place).map(label),
    );
  if (winner === "draw") return ["Draw", at(1)].filter(Boolean).join(" · ");
  const first = players.find((p) => p.id[0] === winner);
  return [
    (first ? label(first) : winner) + " wins",
    ...[2, 3].map((n) => at(n) && placeName(n) + " " + at(n)),
  ]
    .filter(Boolean)
    .join(" · ");
}

// Use the adjudicated winner. Equal points can be decided by final control.
export function matchOutcome(s) {
  if (s.noContest || s.winner == null)
    return { outcome: "no-contest", title: "No contest" };
  const me = s.seats.find((a) => a.id === s.selfSeat);
  if (s.winner === "draw")
    // Only the robots that share the first place of a rumble drew.
    return {
      outcome: isRumble(s.mode) && me && me.place !== 1 ? "defeat" : "draw",
      title: "Draw",
    };
  const title = isCoop(s.mode)
    ? squadResult(s.mode, s.winner)
    : isRumble(s.mode)
      ? s.seats.find((a) => a.team === s.winner).name + " wins"
      : "Team " + s.winner + " wins";
  const outcome = me
    ? me.team === s.winner
      ? "victory"
      : "defeat"
    : "spectator";
  return { outcome, title };
}
