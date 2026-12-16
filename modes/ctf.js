import { same } from "../board.js";
import { adjacent } from "../escort.js";

export const other = (t) => (t === "A" ? "B" : "A");

export function newFlags(board) {
  return Object.fromEntries(
    ["A", "B"].map((team) => [
      team,
      {
        at: board.flags[team],
        carrier: null,
        dropRound: null,
        handoffRound: null,
      },
    ]),
  );
}
function resetFlag(s, team) {
  const flag = s.flags[team];
  const owner = s.seats.find((a) => a.id === flag.carrier);
  if (owner) owner.flag = null;
  flag.at = s.board.flags[team];
  flag.dropRound = flag.carrier = null;
}
export function dropCargo(s, a) {
  if (a.flag) {
    const flag = s.flags[a.flag];
    if (!a.pos) resetFlag(s, a.flag);
    else {
      flag.dropRound = s.round;
      flag.carrier = null;
      flag.at = a.pos;
    }
    a.flag = null;
  }
  if (a.parcel) {
    s.parcel = a.pos ?? s.board.packageAt;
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
  s.lastEvent.announcement = a.name + " banked a parcel for " + a.team + ".";
  return "Capture";
}

export function cargoAt(s, a, point = a.pos) {
  if (s.mode === "escort" && same(point, s.parcel)) {
    s.parcel = null;
    a.parcel = true;
    a.sprintLeft = 0;
    return "Parcel aboard";
  }
  if (s.mode !== "ctf") return;
  const ours = s.flags[a.team],
    rival = other(a.team),
    theirs = s.flags[rival];
  let reason;
  if (ours.dropRound && same(point, ours.at)) {
    resetFlag(s, a.team);
    reason = "Parcel returned";
  }
  if (same(point, theirs.at)) {
    a.flag = rival;
    a.sprintLeft = 0;
    theirs.carrier = a.id;
    theirs.at = theirs.dropRound = null;
    reason = "Flag aboard";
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
export function ctfClose(s) {
  for (const t of ["A", "B"]) {
    const drop = s.flags[t].dropRound;
    if (drop && s.round - drop >= 2) resetFlag(s, t);
  }
  if (s.score.A !== s.score.B)
    return [s.score.A > s.score.B ? "A" : "B", "Unanswered capture."];
  if (s.round >= s.roundCap) return ["draw", "Equal captures."];
  if (s.score.A > s.tiedCaptures) {
    s.tiedCaptures = s.score.A;
    for (const t of ["A", "B"]) resetFlag(s, t);
    s.lastEvent.announcement = "Double capture! Both parcels returned.";
  }
}
