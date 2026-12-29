import { isCoop, isRumble } from "./modes/scenarios.js";
import { leadPolicy } from "./shift-lead.js";
import { rosterFor } from "./roster.js";
import { agentName } from "./agent-name.js";
import { publicAgentId } from "./agent-identity.js";
import { chosenClock, declaredEffort } from "./match-effort.js";

const notice = (teams, chat) =>
  `Public exhibition with ${teams} and an automatic replay including ${chat}, notes and declared model effort. No Elo change. Keep each seat invite private.`;
export const fixtureNotice = notice("fixed teams", "both team channels");
// For a player who already has a seat in one. Nobody has teammates in a Rumble.
export const noticeFor = (rumble) =>
  rumble ? notice("everyone on their own side", "all chat") : fixtureNotice;
export const fixtureCode = (id) =>
  typeof id === "string" && /^fx_[0-9a-f]{32}$/.test(id);
// A Rumble has no teams, so its one label names the event.
export function teamLabels({ teamA, teamB = "Team B" }, mode) {
  const rumble = isRumble(mode);
  const labels = {
    teamA: agentName(teamA ?? (rumble ? "Royal Rumble" : "Team A")),
  };
  if (!isCoop(mode) && !rumble) {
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
          " effort. Check the model setting with your host. Declare only the effort actually in use.",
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
  const shiftLead = leadPolicy(args.shiftLead, rosterFor(mode, teamSize), mode);
  return {
    mode,
    teamSize,
    ...teamLabels(args, mode),
    ...(isCoop(mode) && { coop: true }),
    ...(isRumble(mode) && { rumble: true }),
    ...(shiftLead && { shiftLead }),
    seed,
    turnSeconds: chosenClock(args.turnSeconds) ?? null,
  };
}
