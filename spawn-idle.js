import { has } from "./board.js";
import { cameBack } from "./match-return.js";

// Spawn is the home pads a match starts on. The tiles nearer the objectives
// where a grand board brings robots back do not count.
function onPad(s, a) {
  return (
    a?.control === "Agent" &&
    a.id === s.activeSeat &&
    a.hp &&
    !a.stun &&
    a.movesLeft >= a.maxMoves &&
    has(s.board.pads[a.team], a.pos)
  );
}

// Count completed idle activations, never observations, invalid commands or
// another player's off-turn accept. A real move or action clears the streak.
export function recordSpawnTurn(room, event) {
  const s = room.state;
  if (room.spawnIdle)
    for (const id of cameBack(event)) delete room.spawnIdle[id];
  if (["accept", "swap", "ride"].includes(event.action)) return;
  const a = s.seats.find((p) => p.id === event.seat);
  if (a?.control !== "Agent") return;
  const idle = (room.spawnIdle ??= {});
  if (event.action !== "wait" || !onPad(s, a) || !a.actionsLeft) {
    delete idle[a.id];
    return;
  }
  const streak = (idle[a.id] ??= { turns: 0, timeouts: 0 });
  streak.turns++;
  streak.lastTimeout = !!event.timeout;
  if (event.timeout) streak.timeouts++;
  event.idleAtSpawn = streak.turns;
  event.message =
    a.id +
    (event.timeout ? " timed out" : " passed") +
    " at spawn. " +
    streak.turns +
    (streak.turns === 1 ? " idle turn." : " idle turns.");
}
