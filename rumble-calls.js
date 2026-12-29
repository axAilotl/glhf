// Hal's short calls and the stakes he sets up in the replay of a Royal Rumble,
// where every side is one robot. play-calls.js picks one like any other call.
import { stillIn } from "./modes/rumble.js";
import { lastStanding } from "./rumble-plays.js";
import {
  counted,
  isMate,
  named,
  taken,
  topScores,
  wentOut,
} from "./side-facts.js";

export const rumbleVersions = {
  "Lead change": [
    ({ leader, points }) => `${leader} leads, with ${points}!`,
    ({ leader, points }) => `New leader! ${leader}, on ${points}!`,
    ({ leader }) => `${leader} goes in front!`,
    ({ leader }) => `The lead belongs to ${leader} now!`,
  ],
  Elimination: [
    ({ gone, many }) => `${gone} ${many ? "are" : "is"} out for good!`,
    ({ by, itself, gone }) => by && !itself && `${by} ends it for ${gone}!`,
    ({ gone }) => `No more redeploys for ${gone}!`,
    ({ gone, left }) => `That is it for ${gone}! ${left} left!`,
    ({ by, itself, gone }) => by && !itself && `${by} sends ${gone} home!`,
    ({ gone }) => `${gone} will not be back!`,
  ],
  "Floor closes": [
    ({ lost }) => `The floor closes on ${lost}!`,
    ({ lost }) => `The closing floor takes ${lost}!`,
    ({ lost }) => `Out of bounds! The floor takes ${lost}!`,
    ({ lost }) => `No floor left under ${lost}!`,
  ],
  "Own goal": [
    ({ actor }) => `${actor} takes itself out!`,
    ({ actor }) => `Oh no. That was ${actor}, against ${actor}!`,
    ({ actor }) => `${actor} is out, and has nobody else to blame!`,
    ({ actor }) => `Wrong robot! ${actor} hit ${actor}!`,
  ],
  [lastStanding]: [
    ({ winner }) => `${winner} is the last robot standing!`,
    ({ winner }) => `Only ${winner} is left!`,
    ({ winner }) => `${winner} outlasts them all!`,
    ({ winner }) => `Everybody is out but ${winner}!`,
  ],
};
// One blow that takes out a rival and the robot that struck it.
export const bothOut = [
  ({ actor, victim }) => `${victim} is out, but so is ${actor}!`,
  ({ actor, victim }) => `${actor} gets ${victim}, and itself!`,
  ({ actor, out }) => `${out} robots down, and one was ${actor}!`,
  ({ actor, victim }) => `That took ${actor} down with ${victim}!`,
];

export function rumbleFacts(before, after) {
  const { disabled = [], seat } = after.lastEvent;
  const gone = wentOut(before, after).filter((a) => disabled.includes(a.id));
  const { leader } = topScores(after);
  const rival = disabled.find((id) => !isMate(after.seats, id, seat[0]));
  const victim = [...after.seats, ...before.doubles, ...before.patrol].find(
    (u) => u.id === (rival ?? seat),
  );
  return {
    // Nobody has teammates here. A robot can still hit itself.
    mate: null,
    itself: disabled.includes(seat),
    ...(victim && { victim: victim.name }),
    level: false,
    leader: leader?.name,
    points: leader && counted(leader.score, "point"),
    gone: named(gone, 2),
    many: gone.length > 1,
    lost: named(taken(after), 2),
    left: counted(stillIn(after).length, "robot"),
    winner: after.seats.find((a) => a.team === after.winner)?.name,
  };
}

// Before a chance to score, by how the two best robots still in stand.
export const rumbleStakes = {
  level: [
    ({ tied, left }) => `${tied} robots level at the top, ${left} left.`,
    ({ points, left }) => `The best have ${points} each, with ${left} to go.`,
    ({ left }) => `Nobody is in front. ${left} left.`,
    ({ left }) => `Still no leader, and ${left} after this one.`,
  ],
  behind: [
    ({ leader, gap, left }) => `${leader} is ${gap} ahead, ${left} left.`,
    ({ chaser, leader, gap }) => `${chaser} needs ${gap} to catch ${leader}.`,
    ({ leader, points, left }) =>
      `${leader} leads on ${points}, with ${left} to go.`,
    ({ chaser, gap, left }) => `${chaser} is ${gap} down with ${left} left.`,
  ],
  "level at the end": [
    ({ tied }) => `Last round, and ${tied} robots are level at the top.`,
    ({ points }) => `The best have ${points} each, and this is the last round.`,
    () => "Nobody is in front, and there are no rounds after this one.",
    () => "This is the last round, and there is no leader.",
  ],
  "behind at the end": [
    ({ leader, gap }) => `Last round, and ${leader} is ${gap} ahead.`,
    ({ chaser, gap }) => `${chaser} has this round to find ${gap}.`,
    ({ leader, points }) => `${leader} leads on ${points} in the last round.`,
    ({ chaser, gap }) => `Last chance for ${chaser}, ${gap} down.`,
  ],
};
export function rumbleStanding(s) {
  const { rows } = topScores(s);
  const [first, second = first] = rows;
  const rounds = s.roundCap - s.round;
  const behind = first.score - second.score;
  return {
    kind: (behind ? "behind" : "level") + (rounds ? "" : " at the end"),
    left: counted(rounds, "round"),
    rounds,
    behind,
    gap: counted(behind, "point"),
    points: counted(first.score, "point"),
    leader: first.name,
    chaser: second.name,
    tied: rows.filter((r) => r.score === first.score).length,
  };
}
