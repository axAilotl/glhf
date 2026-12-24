// Rank plays by what they did to a match, and be able to say why. The recorded
// clip score rates the move itself. The match facts say what it was worth. The
// show's countdown, the daily top five and the reel share these rules.
import { selectReel } from "./highlight-picks.js";
import { rival } from "./match-facts.js";

const spoken = ([a, b]) => Math.max(a, b) + " to " + Math.min(a, b);
const scoreAfter = (facts, round) =>
  facts.line.findLast(([r]) => r <= round)?.slice(1) ?? [0, 0];

// Every true reason for a play, strongest first: [code, bonus, ...wordings].
export function playReasons(clip, facts) {
  if (!facts) return [];
  const { decider: d, winner, cap } = facts;
  const { start, end, round, team, kos = 0 } = clip;
  const theirs = team && rival[winner] === team;
  const ours = team && winner === team;
  const level = facts.score[0] === facts.score[1];
  const won = level
    ? "won it on the tiebreak"
    : "won it " + spoken(facts.score);
  const lost = level ? "lost on the tiebreak" : "lost " + spoken(facts.score);
  const out = [];
  const add = (code, bonus, ...texts) => out.push([code, bonus, ...texts]);
  if (kos > 1) add("multi", 12, `${kos} robots out in one action.`);
  if (facts.coop) {
    if (facts.mode === "escort" && winner === "A")
      add("bus", 0, `The bus left with ${facts.aboard} of 4 aboard.`);
    return out;
  }
  if (d && !theirs && d.seq >= start && d.seq <= end) {
    const at = `round ${d.round}`;
    const to = spoken(d.to);
    if (d.round === cap)
      add(
        "won-it",
        34,
        `The winning point, in the last round. ${to}.`,
        `It came down to the last round, and this made it ${to}.`,
        `Decided in the last round, ${to}.`,
      );
    else if (facts.finish === "capture" && facts.line.length === 1)
      add(
        "only-delivery",
        8,
        `The only delivery of the match, in ${at} of ${cap}.`,
        `One delivery settled it, in ${at} of ${cap}.`,
        `No other parcel got home in this match. This one did, in ${at}.`,
        `Nobody else delivered. This one came in ${at} of ${cap}.`,
        `A match with a single delivery. It came in ${at}.`,
      );
    else
      add(
        "ahead-for-good",
        16,
        `${to} in ${at}, and that lead never went back.`,
        `In front from ${at} to the end. This made it ${to}.`,
        `It was ${to} after this in ${at}, and they stayed ahead.`,
      );
  }
  const [a, b] = scoreAfter(facts, round - 1);
  const behind = winner === "A" ? b - a : a - b;
  if (ours && behind >= 2)
    add(
      "rally",
      12,
      `Their side trailed by ${behind} when the round began, and ${won}.`,
    );
  if (clip.category === "Carrier down" && facts.score.every((n) => n === 0))
    add(
      "denied",
      10,
      `It stopped a delivery in round ${round}. Nobody made one all match.`,
    );
  if (theirs) add("in-vain", -4, `It was not enough. Their side ${lost}.`);
  if (ours) add("result", 0, `Their side ${won}.`);
  if (winner === "draw" && level)
    add("level", 0, `It ended level at ${facts.score[0]} each.`);
  return out.sort((x, y) => y[1] - x[1]);
}

// How the match ended is true of every play in it. It explains none of them.
const ofTheMatch = new Set(["result", "level", "in-vain"]);
export const ownReasons = (reasons = []) =>
  reasons.filter(([code]) => !ofTheMatch.has(code));

export function weighPlay(clip, facts, actor) {
  const reasons = playReasons({ ...clip, ...actor }, facts);
  if (!reasons.length) return clip;
  return { ...clip, score: clip.score + reasons[0][1], reasons };
}

// Best first, by the reel's variety rules: another match and another kind of
// play before any repeat. Each pick takes its strongest reason that still has a
// wording no better play used, so a countdown doesn't say the same thing twice.
export function topPlays(candidates, limit = 5) {
  const used = new Map();
  const times = (code) => used.get(code) ?? 0;
  return selectReel(candidates, limit).map(({ clip, ...pick }) => {
    const { reasons = [], ...rest } = clip;
    const best =
      reasons.find(([code, , ...texts]) => times(code) < texts.length) ??
      reasons[0];
    if (!best) return { ...pick, clip: rest };
    const [code, , ...texts] = best;
    const reason = texts[times(code) % texts.length];
    used.set(code, times(code) + 1);
    return { ...pick, clip: { ...rest, reason } };
  });
}
