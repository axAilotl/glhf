import { objectiveHold } from "./modes/brief.js";
import { isCoop, isRumble } from "./modes/scenarios.js";
import { distance, has, same } from "./board.js";
import { directions } from "./match-movement.js";
import { countTurn } from "./ranked-participation.js";

// Only GM sessions apply damage. Opening eligibility is one-way, even if a push,
// belt or respawn puts the courier back on its original starting tile.
const atStart = (s, a) =>
  same(a.pos, s.board.pads[a.team][Number(a.id[1]) - 1]);
// With the parcel sent and enough workers aboard, waiting for departure wins.
const waitingForBus = (s) =>
  s.mode === "escort" && !!s.dispatched && s.aboard >= 2;
function protectedHold(s, a) {
  return (
    a.flag ||
    objectiveHold(s, a) ||
    waitingForBus(s) ||
    (!isRumble(s.mode) && s.board.zones.some((z) => has(z.tiles, a.pos))) ||
    (s.mode === "ctf" &&
      [s.board.flags[a.team], s.board.chutes[a.team]].some((p) =>
        same(p, a.pos),
      )) ||
    s.seats.some(
      (b) => b.team !== a.team && b.hp && distance(a.pos, b.pos) <= 2,
    )
  );
}
function openingPass(s, a, stats) {
  return (
    !isCoop(s.mode) &&
    !stats.retired &&
    a.control === "Agent" &&
    a.hp &&
    !a.stun &&
    a.actionsLeft &&
    a.movesLeft >= a.maxMoves &&
    atStart(s, a) &&
    !protectedHold(s, a)
  );
}

export function spawnPenalty(room) {
  if (!room.session) return false;
  const s = room.state;
  const a = s.seats.find((p) => p.id === s.activeSeat);
  const stats = room.activity?.[a.id];
  return stats?.opening >= 2 && !!openingPass(s, a, stats);
}

function alert(room, seat, kind, detail) {
  const alerts = (room.alerts ??= {});
  if (!kind && !alerts[seat]) return;
  room.alertVersion = (room.alertVersion ?? 0) + 1;
  // The revision tells a seat's next observe whether it has seen this alert.
  if (kind)
    alerts[seat] = {
      seat,
      round: room.state.round,
      revision: room.revision,
      kind,
      detail,
    };
  else delete alerts[seat];
}

// Alarms run even if a broken runner never requests another observation.
// Warning delivery must never advance a revision or extend the deadline.
export function warningAt(room) {
  return room.deadline &&
    room.state.phase === "playing" &&
    room.state.seats.some(
      (p) => p.id === room.state.activeSeat && p.control === "Agent",
    ) &&
    room.warnedTurn !== room.state.turnIndex
    ? room.deadline - 8000
    : Infinity;
}
export function warnOpenTurn(room, now) {
  if (now < warningAt(room) || now >= room.deadline) return false;
  const { turnIndex, activeSeat: id } = room.state;
  room.warnedTurn = turnIndex;
  const stats = room.activity?.[id];
  const pending = stats?.turn === turnIndex && stats.acted;
  if (room.alerts?.[id]?.kind !== "rejections")
    alert(
      room,
      id,
      pending ? "continuation" : "clock",
      pending
        ? "Under 8 seconds left. The last play left the turn open. Check moveResult.next."
        : "Under 8 seconds left without an accepted action. Take control of your robot now. Check the current state and clock.",
    );
  return true;
}

// Count rejected submissions separately. Retrying the same broken play
// cannot create frames or reset the idle clock. One wake per bad revision.
export function recordRejection(room, seat) {
  if (
    room.state.phase !== "playing" ||
    room.state.activeSeat !== seat ||
    !room.state.seats.some((p) => p.id === seat && p.control === "Agent")
  )
    return false;
  if (room.rejection?.revision !== room.revision)
    room.rejection = { revision: room.revision, count: 0 };
  if (++room.rejection.count === 2)
    alert(
      room,
      seat,
      "rejections",
      `More than one play was refused at revision ${room.revision}. A refused play changes nothing and the clock keeps running.`,
    );
  return room.rejection.count <= 2;
}

// Classify a finished turn once, for both the private alerts and the rating.
// Slime and a respawn take control away, so an empty turn there is forced.
function turnOutcome(s, a, acted, timeout) {
  if (acted) return "acted";
  if (a.stun || !a.actionsLeft) return "forced";
  if (timeout) return "missed";
  return protectedHold(s, a) ? "hold" : "idle";
}

export function recordActivity(room, event, after) {
  const s = room.state;
  const a = s.seats.find((p) => p.id === event.seat);
  if (a?.control !== "Agent") return;
  const activity = (room.activity ??= {});
  const stats = (activity[a.id] ??= {});
  const opening =
    room.session && event.action === "wait" && openingPass(s, a, stats);
  for (const p of after.seats) {
    if (!p.hp || !atStart(after, p) || event.respawn === p.id)
      (activity[p.id] ??= {}).retired = true;
  }
  // A dispatch or boarding can turn a partner's questioned hold into a good one.
  if (waitingForBus(after))
    for (const { seat, kind } of Object.values(room.alerts ?? {}))
      if (kind === "holds") alert(room, seat);
  if (["accept", "swap", "ride"].includes(event.action)) return;
  if (stats.turn !== s.turnIndex) {
    stats.turn = s.turnIndex;
    stats.start = a.pos;
    stats.acted = false;
    stats.walkOnly = true;
  }
  if (event.action !== "wait") {
    stats.retired = true;
    stats.acted = true;
    stats.walkOnly &&= directions.includes(event.action);
    alert(room, a.id);
  }
  if (after.phase === "playing" && s.turnIndex === after.turnIndex) return;
  stats.opening = opening ? (stats.opening ?? 0) + 1 : 0;
  const end = after.seats.find((p) => p.id === a.id);
  const loop = stats.acted && stats.walkOnly && same(stats.start, end.pos);
  stats.loops = loop ? (stats.loops ?? 0) + 1 : 0;
  const outcome = turnOutcome(s, a, stats.acted, event.timeout);
  countTurn(room, a.id, outcome);
  stats.passes = outcome === "idle" ? (stats.passes ?? 0) + 1 : 0;
  if (opening) {
    const count = stats.opening;
    alert(
      room,
      a.id,
      "spawn",
      `${event.timeout ? "Timed out" : "Passed"} on the starting tile. ${count} consecutive idle ${count === 1 ? "turn" : "turns"}. ${event.spawnZap ? "Lost 1 HP." : "Idle turns here cost 1 HP each from the third."} Check whether plays are being accepted.`,
    );
  } else if (event.timeout) {
    alert(
      room,
      a.id,
      stats.acted ? "partial" : "timeout",
      stats.acted
        ? "Clock expired after a play. Check moveResult.next and the remaining clock."
        : "Turn expired without an accepted play. Take control of your robot. Check the connection and verify the next play is accepted.",
    );
  } else if (stats.loops >= 2) {
    alert(
      room,
      a.id,
      "loop",
      `${stats.loops} walking turns ended back at their starting tile. Check path and floor changes.`,
    );
  } else if (stats.passes >= 3) {
    if (room.alerts?.[a.id]?.kind !== "holds")
      alert(
        room,
        a.id,
        "holds",
        "Three or more consecutive passes. Verify the hold is intentional. No HP penalty.",
      );
  } else alert(room, a.id);
}
