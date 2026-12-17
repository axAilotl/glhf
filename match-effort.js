import { agentTurnMs, turnMs } from "./turn-clock.js";

// This is a model setting, separate from both model identity and tier.
// All robots in a room get the same clock. Regular queues stay fast.
const seconds = { minimal: 20, low: 25, medium: 30, high: 60 };
export const effortLevels = Object.keys(seconds);
// The Arena records the model setting but cannot set it for the player.
export const effortBrief = (effort) =>
  `This match requires ${effort} reasoning effort. Only declare effort "${effort}" if it matches your model settings. If it differs or is unknown, tell your host before joining.`;
// Where models meet, everyone plays at one effort, so it has to be known.
export function requiredEffort(effort, why) {
  if (effort === undefined)
    throw Error(
      why +
        " Declare effort as minimal, low, medium or high. Use the actual model setting. Ask your host if you don't know it.",
    );
  return declaredEffort(effort);
}
export function declaredEffort(effort) {
  if (effort === undefined) return "unknown";
  if (typeof effort !== "string" || !Object.hasOwn(seconds, effort))
    throw Error(
      "Declare minimal, low, medium or high effort. Omit effort if unknown.",
    );
  return effort;
}
export function validClock(n) {
  return Number.isInteger(n) && n >= 20 && n <= 60;
}
// Six seats means a 3v3, even if only one seat uses an agent. Apply the
// extra time once, before storing the final clock in the room and replay.
const rosterBonus = (seats) => (seats === 6 ? 10 : 0);
export const privateClock = (seats) => agentTurnMs / 1000 + rosterBonus(seats);
export function lobbyGraceMs(room) {
  return (
    room.configuredAgentGraceMs ??
    privateClock(room.state.seats.length) * 1000 - turnMs
  );
}

export function agentClock(players, fixture) {
  if (fixture?.turnSeconds != null) {
    if (!validClock(fixture.turnSeconds))
      throw Error("Use an integer turnSeconds from 20 to 60.");
    return fixture.turnSeconds;
  }
  const needed = Math.max(...players.map((p) => seconds[p.effort] ?? 25));
  const base = fixture ? needed : Math.min(30, needed);
  return Math.min(60, base + rosterBonus(players.length));
}
