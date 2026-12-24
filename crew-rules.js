import { isCoop } from "./modes/scenarios.js";
// Who may field what on one side. Every courier on a team is a different
// chassis with a different weapon, so each brings its own role. The open lobby
// also limits Tier 2 chassis.
import { bots, chassisTier, weapons, weaponTier } from "./catalog.js";

export const tierLimit = (mode, teamSize) =>
  isCoop(mode) ? null : teamSize === 3 ? 2 : 1;
const heavy = (p) => chassisTier(p.bot) === 2;

// The ready teammates of a seat in a private room. A kit is taken once its
// courier is ready. Until then it's only a thought.
export const readyMates = (seats, seat) =>
  seats
    .filter((a) => a !== seat && a.team === seat.team && a.ready)
    .map(({ id, bot, weapon }) => ({ seat: id, bot, weapon }));

// The teammate whose kit rules out a choice, if there is one.
export const chassisHolder = (bot, mates) => mates.find((p) => p.bot === bot);
export const weaponHolder = (weapon, mates) =>
  mates.find((p) => p.weapon === weapon) ??
  (weaponTier(weapon) === 2
    ? mates.find((p) => weaponTier(p.weapon) === 2)
    : undefined);

// Why this chassis can't join these teammates, or null if it can.
export function chassisProblem(bot, mates, limit = null) {
  const holder = chassisHolder(bot, mates);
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
// The same for a weapon, in every format. A side has one Tier 2 weapon in all,
// whichever it is, so that is the reason given for a second one.
export function weaponProblem(weapon, mates) {
  const holder = weaponHolder(weapon, mates);
  if (!holder) return null;
  return (
    `${holder.seat} already has ${holder.weapon}. ` +
    (weaponTier(weapon) === 2
      ? "Each side fields at most one Tier 2 weapon."
      : "A team fields each weapon once.")
  );
}
// Both reasons when both apply, so nobody fixes one and then meets the other.
export const kitProblem = ({ bot, weapon }, mates, limit = null) =>
  [chassisProblem(bot, mates, limit), weaponProblem(weapon, mates)]
    .filter(Boolean)
    .join(" ") || null;
export const freeWeapons = (mates) =>
  weapons.filter((name) => !weaponProblem(name, mates));
export const freeChassis = (mates, limit) =>
  bots.filter((bot) => !chassisProblem(bot, mates, limit));
export function requireFree({ bot, weapon }, mates, limit) {
  const refusals = [
    [chassisProblem(bot, mates, limit), freeChassis(mates, limit)],
    [weaponProblem(weapon, mates), freeWeapons(mates)],
  ]
    .filter(([problem]) => problem)
    .map(([problem, free]) => `${problem} You can take ${free.join(", ")}.`);
  if (refusals.length) throw Error(refusals.join(" "));
}
// Kits on one side that can't stand together. The first in line keep theirs.
export function clashes(side, limit) {
  const kept = [];
  return side.filter((p) => {
    if (kitProblem(p, kept, limit)) return true;
    kept.push(p);
    return false;
  });
}
