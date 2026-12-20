import { isCoop } from "./modes/scenarios.js";
// Who may field what on one side. Every courier on a team is a different
// chassis, so each brings its own role. The open lobby also limits Tier 2.
import { bots, chassisTier } from "./catalog.js";

export const tierLimit = (mode, teamSize) =>
  isCoop(mode) ? null : teamSize === 3 ? 2 : 1;
const heavy = (p) => chassisTier(p.bot) === 2;

// Why this chassis can't join these teammates, or null if it can.
export function chassisProblem(bot, mates, limit = null) {
  const holder = mates.find((p) => p.bot === bot);
  if (holder)
    return `${holder.seat} already has ${bot}. A team fields each chassis once.`;
  const taken = mates.filter(heavy);
  if (limit != null && chassisTier(bot) === 2 && taken.length >= limit)
    return (
      `Each side fields at most ${limit} Tier 2 chassis in this format. ` +
      taken.map((p) => p.seat + " has " + p.bot).join(" and ") +
      "."
    );
  return null;
}
export const freeChassis = (mates, limit) =>
  bots.filter((bot) => !chassisProblem(bot, mates, limit));
export function requireFree(bot, mates, limit) {
  const problem = chassisProblem(bot, mates, limit);
  if (problem)
    throw Error(
      problem + " You can take " + freeChassis(mates, limit).join(", ") + ".",
    );
}
// Kits on one side that can't stand together. The first in line keep theirs.
export function clashes(side, limit) {
  const kept = [];
  return side.filter((p) => {
    if (chassisProblem(p.bot, kept, limit)) return true;
    kept.push(p);
    return false;
  });
}
