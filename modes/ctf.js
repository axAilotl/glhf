import { collect } from "./operations.js";
import { same } from "../board.js";
import { adjacent } from "../escort.js";
import { arenaGraph, flood, tileIndex } from "../board-size.js";

export const other = (t) => (t === "A" ? "B" : "A");

// The rest of the drop round plus two full rounds to recover it.
// Old v4 recordings contain dropRound only.
export function returnRound(flag) {
  if (flag.dropRound == null) return null;
  return flag.returnRound ?? flag.dropRound + 3;
}

export function newFlags(board) {
  return Object.fromEntries(
    ["A", "B"].map((team) => [
      team,
      {
        at: board.flags[team],
        carrier: null,
        dropRound: null,
        returnRound: null,
        handoffRound: null,
      },
    ]),
  );
}
function takeFlag(s, a, team) {
  const flag = s.flags[team];
  a.flag = team;
  a.sprintLeft = 0;
  flag.carrier = a.id;
  flag.at = flag.dropRound = flag.returnRound = null;
}
function resetFlag(s, team) {
  const flag = s.flags[team];
  const owner = s.seats.find((a) => a.id === flag.carrier);
  if (owner) owner.flag = null;
  flag.at = s.board.flags[team];
  flag.dropRound = flag.returnRound = flag.carrier = null;
  // Returning to an occupied stand counts as a pickup, without re-running
  // landing effects or banking the newly returned flag in this phase.
  const rival = s.seats.find(
    (a) => a.team !== team && a.hp && !a.flag && same(a.pos, flag.at),
  );
  if (rival) takeFlag(s, rival, team);
}
export function dropCargo(s, a) {
  if (a.flag) {
    const flag = s.flags[a.flag];
    if (!a.pos) resetFlag(s, a.flag);
    else {
      flag.dropRound = s.round;
      flag.returnRound = returnRound(flag);
      flag.carrier = null;
      flag.at = a.pos;
    }
    a.flag = null;
  }
  if (a.parcel) {
    if (s.mode === "flights")
      s.mission.cases[a.team] = a.pos ?? s.board.depots[a.team];
    else s.parcel = a.pos ?? s.board.packageAt;
    a.parcel = false;
  }
}
export function bank(s, a) {
  if (
    !a.flag ||
    !same(a.pos, s.board.chutes[a.team]) ||
    s.flags[a.flag].handoffRound === s.round
  )
    return;
  // A banked flag is out of play through the reply. A tied close resets both.
  s.flags[a.flag].carrier = null;
  a.flag = null;
  s.score[a.team]++;
  s.lastEvent.announcement =
    a.name + " captured the parcel for " + a.team + ".";
  return "Capture";
}

export function cargoAt(s, a, point = a.pos) {
  if (s.mode === "escort" && same(point, s.parcel)) {
    s.parcel = null;
    a.parcel = true;
    a.sprintLeft = 0;
    return "Parcel aboard";
  }
  if (s.mode !== "ctf") return collect(s, a, point);
  const ours = s.flags[a.team],
    rival = other(a.team),
    theirs = s.flags[rival];
  let reason;
  if (ours.dropRound && same(point, ours.at)) {
    resetFlag(s, a.team);
    reason = "Parcel returned";
  }
  if (same(point, theirs.at)) {
    takeFlag(s, a, rival);
    reason = "Parcel aboard";
  }
  return bank(s, a) || reason;
}

export function handoffTargets(s, a) {
  if (!a.flag || s.flags[a.flag].handoffRound === s.round) return [];
  return s.seats
    .filter(
      (b) =>
        b.team === a.team &&
        b.hp &&
        b.accept &&
        !b.flag &&
        adjacent(a.pos, b.pos),
    )
    .map((b) => b.pos);
}
export function handoff(s, a, target) {
  const next = s.seats.find((b) => same(b.pos, target));
  const flag = s.flags[a.flag];
  flag.carrier = next.id;
  flag.handoffRound = s.round;
  next.flag = a.flag;
  next.sprintLeft = 0;
  a.flag = null;
  return "Handoff to " + next.name + ". Eligible next round.";
}
// Using the remaining walk instead of a straight line respects walls, broken
// crates, decks and chassis permissions.
export function remainingWalk(s, carrier) {
  const board = { ...s.board, crates: s.crates };
  const graph = arenaGraph(board, carrier.bot, [], carrier.team);
  const { dist } = flood(graph, [tileIndex(board, carrier.pos)]);
  const steps = dist[tileIndex(board, board.chutes[carrier.team])];
  return steps < 0 ? Infinity : steps;
}
// The fewest steps each team had left to its own chute with the rival parcel,
// at the end of any turn. Null is a team without a carry. Recordings and rooms
// from before the rule have no record until somebody carries.
export const noCarries = () => ({ A: null, B: null });
export function measureCarries(s) {
  for (const a of s.seats) {
    if (!a.hp || !a.flag) continue;
    const walk = remainingWalk(s, a);
    if (!Number.isFinite(walk)) continue;
    const best = (s.bestCarry ??= noCarries());
    best[a.team] = Math.min(best[a.team] ?? walk, walk);
  }
}
// The team whose best carry is closer, if there is one.
export function carryLead({ bestCarry } = {}) {
  const { A, B } = bestCarry ?? noCarries();
  if (A === B) return null;
  return B === null || (A !== null && A < B) ? "A" : "B";
}
// The turn that won a finished match on its carry, from all its frames. A double
// capture starts the record again, so the last change to it is the one.
export function decidingCarry(frames) {
  const last = frames.at(-1);
  const level = last.phase === "ended" && last.score.A === last.score.B;
  const team = level && last.mode === "ctf" && carryLead(last);
  if (!team || last.winner !== team) return;
  const steps = last.bestCarry[team];
  const seq = frames.findLastIndex(
    (s, i) => i && frames[i - 1].bestCarry?.[team] !== s.bestCarry?.[team],
  );
  if (seq < 1) return;
  // The close of a round can take the parcel from a robot after it was measured.
  const carrier = [frames[seq], frames[seq - 1]]
    .flatMap((s) => s.seats)
    .find((a) => a.team === team && a.flag && a.pos);
  const { round } = frames[seq - 1];
  return { seq, round, steps, rival: last.bestCarry[other(team)], carrier };
}
export const stepsAway = (n) => n + (n === 1 ? " step" : " steps");
function atCap(s) {
  const lead = carryLead(s);
  const { A, B } = s.bestCarry ?? noCarries();
  const level = s.score.A ? "Equal captures" : "No capture";
  if (!lead)
    return [
      "draw",
      A === null
        ? level + " and no parcel carry to compare."
        : `${level}. Both teams carried the parcel to ${stepsAway(A)} from the chute.`,
    ];
  const [near, far] = lead === "A" ? [A, B] : [B, A];
  const from = stepsAway(near) + " from the chute";
  return [
    lead,
    far === null
      ? `${level}. Only Team ${lead} ended a turn carrying the parcel, ${from}.`
      : `${level}. Team ${lead} carried the parcel closer: ${from}, Team ${other(lead)} ${far}.`,
  ];
}
export function ctfClose(s) {
  if (s.score.A !== s.score.B)
    return [s.score.A > s.score.B ? "A" : "B", "Unanswered capture."];
  // Both teams captured this round, so the next parcel starts a new record.
  const doubled = s.score.A > s.tiedCaptures;
  if (doubled) s.bestCarry = noCarries();
  if (s.round >= s.roundCap) return atCap(s);
  for (const t of ["A", "B"]) {
    const due = returnRound(s.flags[t]);
    if (due != null && s.round + 1 >= due) resetFlag(s, t);
  }
  if (doubled) {
    s.tiedCaptures = s.score.A;
    for (const t of ["A", "B"]) resetFlag(s, t);
    s.lastEvent.announcement = "Double capture! Both parcels returned.";
  }
}
