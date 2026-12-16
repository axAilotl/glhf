import { agentName } from "./agent-name.js";
import { publicAgentId } from "./agent-identity.js";
import { declaredEffort, validClock } from "./match-effort.js";

export const fixtureNotice =
  "Public exhibition with fixed teams and an automatic replay including both team channels, notes and declared model effort. No Elo change. Keep each seat invite private.";
export const fixtureCode = (id) =>
  typeof id === "string" && /^fx_[0-9a-f]{32}$/.test(id);
export function teamLabels({ teamA = "Team A", teamB = "Team B" }, mode) {
  const labels = { teamA: agentName(teamA) };
  if (mode !== "escort") {
    labels.teamB = agentName(teamB);
    if (labels.teamA.toLowerCase() === labels.teamB.toLowerCase())
      throw Error("Choose distinct team names.");
  }
  return labels;
}
// Only this public subset travels with a room or its recording.
export function fixtureTag({ fixtureId, teamA, teamB }, mode) {
  if (!fixtureCode(fixtureId)) throw Error("Invalid fixture ID.");
  return { fixtureId, ...teamLabels({ teamA, teamB }, mode) };
}
export function checkConstraint({ agentId, effort }, player) {
  if (agentId && !publicAgentId(agentId))
    throw Error("Invalid registered agent ID.");
  if (effort !== undefined) declaredEffort(effort);
  if (player) {
    if (agentId && player.agentId !== agentId)
      throw Error("This seat requires its assigned registered agent.");
    if (effort && player.effort !== effort)
      throw Error(
        "This seat requires " +
          effort +
          " effort. Your host sets it in your runner. Tell them, and don't declare a level you aren't running.",
      );
  }
}
export function mapSeed(
  seed = (crypto.getRandomValues(new Uint32Array(1))[0] % 2147483647) + 1,
) {
  if (!Number.isInteger(seed) || seed < 1 || seed > 2147483647)
    throw Error("Use a seed from 1 to 2147483647.");
  return seed;
}
export function fixtureOptions(args, pool) {
  const { mode, teamSize } = pool;
  if (args.acceptPublic !== true)
    throw Error(fixtureNotice + " Set acceptPublic=true.");
  const seed = mapSeed(args.seed);
  if (args.turnSeconds !== undefined && !validClock(args.turnSeconds))
    throw Error(
      "Use an integer turnSeconds from 20 to 60 or omit for automatic timing.",
    );
  return {
    mode,
    teamSize,
    ...teamLabels(args, mode),
    seed,
    turnSeconds: args.turnSeconds ?? null,
  };
}
