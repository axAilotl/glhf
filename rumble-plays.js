// The plays of a Royal Rumble that no other mode has, as [score, category,
// title] like those in highlight-picks.js. Robots that the closing area takes
// are nobody's play, so they make no highlight.
import { standings } from "./match-outcome.js";
import { gained, named, topScores, wentOut } from "./side-facts.js";

export const lastStanding = "Last robot standing";

function ending(s) {
  if (s.phase !== "ended" || s.winner === "draw") return;
  const [first, second] = standings(s);
  const { name } = first.a;
  if (s.reason === lastStanding + ".")
    return [125, lastStanding, name + " is the last robot standing"];
  if (first.score === second.score)
    return [95, "Photo finish", name + " takes it, knocked out fewer times"];
  if (first.score - second.score === 1)
    return [
      95,
      "Photo finish",
      `${name} takes it · ${first.score}–${second.score}`,
    ];
}

export function rumblePlay(s, before) {
  const end = ending(s);
  if (end) return end;
  const gone = wentOut(before, s).filter((a) =>
    s.lastEvent.disabled?.includes(a.id),
  );
  if (gone.length)
    return [
      gone.length > 1 ? 104 : 97,
      "Elimination",
      `${named(gone)} out for good`,
    ];
}

// A robot that scores its way into the lead. A leader that goes out hands it
// over without a play.
export function newLeader(s, before) {
  const { rows, leader } = topScores(s);
  if (!leader || !gained(before, s).includes(leader.side)) return;
  if (topScores(before).leader?.side === leader.side) return;
  return { ...leader, next: rows[1]?.score ?? 0 };
}
