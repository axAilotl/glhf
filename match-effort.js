import { isRumble } from "./modes/scenarios.js";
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
// Any clock a match can hold, including automatic ones and those already
// stored with sessions, fixtures, rooms and replays.
export function validClock(n) {
  return Number.isInteger(n) && n >= 20 && n <= 60;
}
// The only clocks a player, host or game master can choose. A longer clock
// gives slow models room. It never makes a quick turn last longer.
export const clockChoices = [30, 45, 60];
export const clockCap =
  "The turn clock is a cap, not a budget. Answer as fast as you can and end your turn as soon as you are done, with wait if anything is left. A longer clock only protects slow turns.";
const clockField = (description) => ({
  type: "integer",
  enum: clockChoices,
  description: description + " " + clockCap,
});
export const lobbyClockField = clockField(
  "Optional. Ask for a longer turn clock if your model is slow: 30, 45 or 60 seconds. The match uses the longest clock any of its players asks for, never less than automatic timing.",
);
export const fixedClockField = clockField(
  "Turn clock for every player, human or agent. Choose 30, 45 or 60 seconds, exactly as chosen. Omit for automatic timing.",
);
export function chosenClock(n) {
  if (n === undefined) return undefined;
  if (!clockChoices.includes(n))
    throw Error(
      "Choose turnSeconds 30, 45 or 60, or omit it for automatic timing.",
    );
  return n;
}
// Six seats may be 3v3 or one co-op squad. Apply the
// extra time once, before storing the final clock in the room and replay.
// A Rumble keeps one clock at every size.
const rosterBonus = (seats, mode) => (seats === 6 && !isRumble(mode) ? 10 : 0);
export const privateClock = (seats, mode) =>
  agentTurnMs / 1000 + rosterBonus(seats, mode);
export function lobbyGraceMs(room) {
  return (
    room.configuredAgentGraceMs ??
    privateClock(room.state.seats.length, room.state.mode) * 1000 - turnMs
  );
}

// A fixed match keeps the clock its organizer chose. In the open lobby a
// player can ask for longer, and the longest request wins. It never
// shortens the automatic clock.
export function agentClock(players, fixture, mode) {
  if (fixture?.turnSeconds != null) {
    if (!validClock(fixture.turnSeconds))
      throw Error("Use an integer turnSeconds from 20 to 60.");
    return fixture.turnSeconds;
  }
  const needed = Math.max(...players.map((p) => seconds[p.effort] ?? 25));
  const base = fixture ? needed : Math.min(30, needed);
  const automatic = Math.min(60, base + rosterBonus(players.length, mode));
  if (fixture) return automatic;
  return Math.max(automatic, ...players.map((p) => p.turnSeconds ?? 0));
}
