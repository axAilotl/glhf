import { floorOf, has } from "./board.js";

function onPad(s, a) {
  return (
    a?.control === "Agent" &&
    a.id === s.activeSeat &&
    a.hp &&
    !a.stun &&
    a.movesLeft === a.maxMoves &&
    has(s.board.pads[a.team], a.pos)
  );
}

// Count completed idle activations, never observations, invalid commands or
// another player's off-turn accept. A real move or action clears the streak.
export function recordSpawnTurn(room, event) {
  const s = room.state;
  if (event.respawn && room.spawnIdle) delete room.spawnIdle[event.respawn];
  if (event.action === "accept" || event.action === "swap") return;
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

function candidate(s, a, goal, options) {
  if (s.mode === "hill") return goal.kind === "active";
  if (s.mode === "dom")
    return (
      goal.presence !== a.team &&
      (goal.owner !== a.team || goal.presence != null)
    );
  if (s.mode === "ctf")
    return a.flag
      ? goal.kind === "chute" && goal.team === a.team
      : goal.kind === "flag" && goal.team !== a.team && !goal.carrier;
  if (options.tail.length) return goal.kind === "bus";
  if (a.parcel) return goal.kind === "dispatch";
  return goal.kind === "parcel" || !!goal.interact;
}

// Offer one of the route prefixes already visible to this seat. No hidden
// map data, new path search, automatic action or changes to the clock.
export function spawnNudge(s, a, objectives, options, revision, idle) {
  if (!onPad(s, a) || !options.routes.length) return;
  if (s.board.zones.some((z) => has(z.tiles, a.pos))) return;
  const goal = objectives
    .filter(
      (g) =>
        candidate(s, a, g, options) && g.route && g.route.stop !== "damage",
    )
    .sort((x, y) => x.walk - y.walk)[0];
  if (!goal) return;
  const { steps, allowSprint } = goal.route;
  const turns = idle?.turns ?? 0;
  const intro = turns >= 2 ? "Hey, dipshit. Your parking permit expired. " : "";
  const last = !turns
    ? "Your turn."
    : idle.lastTimeout
      ? "Your last turn timed out at spawn."
      : "You passed at spawn last turn.";
  const floor = floorOf(goal.tiles[0]);
  return {
    message:
      intro +
      last +
      " Get moving. One route toward " +
      goal.name +
      " on L" +
      floor +
      " is ready to play.",
    objective: goal.name,
    floor,
    idleTurns: turns,
    timeouts: idle?.timeouts ?? 0,
    play: { revision, action: "move_path", steps, allowSprint },
  };
}
