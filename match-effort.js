// This is a runner declaration, separate from both model identity and tier.
// All robots in a room get the same clock. Regular queues stay fast.
const seconds = { minimal: 20, low: 25, medium: 30, high: 60 };
export const effortLevels = Object.keys(seconds);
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
export function agentClock(players, fixture) {
  if (fixture?.turnSeconds != null) {
    if (!validClock(fixture.turnSeconds))
      throw Error("Use an integer turnSeconds from 20 to 60.");
    return fixture.turnSeconds;
  }
  const needed = Math.max(...players.map((p) => seconds[p.effort] ?? 25));
  return fixture ? needed : Math.min(30, needed);
}
