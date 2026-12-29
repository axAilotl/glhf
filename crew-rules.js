import { isCoop, isRumble } from "./modes/scenarios.js";
// Who may field what on one side. Every courier on a team is a different
// chassis with a different weapon, so each brings its own role. The open lobby
// also limits Tier 2 chassis. A side has one custom chassis at most, which takes
// a Tier 2 place where those are limited. In a Rumble everyone is their own side,
// so nothing here holds anybody back, but gear that only works on teammates stays
// out.
import {
  bots,
  chassisTier,
  utilities,
  weapons,
  weaponTier,
} from "./catalog.js";
import { chassisLabel, customBots, isCustom } from "./drives.js";
import { customBot, isTeammateOnly } from "./gear-facts.js";

export const tierLimit = (mode, teamSize) =>
  isCoop(mode) || isRumble(mode) ? null : teamSize === 3 ? 2 : 1;
export const usesTier2 = (p) => chassisTier(p.bot) >= 2;

// The ready teammates of a seat in a private room. A kit is taken once its
// courier is ready. Until then it's only a thought.
export const readyMates = (seats, seat) =>
  seats
    .filter((a) => a !== seat && a.team === seat.team && a.ready)
    .map(({ id, bot, weapon }) => ({ seat: id, bot, weapon }));

// The teammate whose kit rules out a choice, if there is one.
export const chassisHolder = (bot, mates) =>
  mates.find((p) => p.bot === bot || (isCustom(bot) && isCustom(p.bot)));
export const weaponHolder = (weapon, mates) =>
  mates.find((p) => p.weapon === weapon) ??
  (weaponTier(weapon) === 2
    ? mates.find((p) => weaponTier(p.weapon) === 2)
    : undefined);

// Why this chassis can't join these teammates, or null if it can.
export function chassisProblem(bot, mates, limit = null) {
  const holder = chassisHolder(bot, mates);
  if (holder && isCustom(bot))
    return `${holder.seat} already has a custom chassis. Each side fields at most one Tier 3 chassis.`;
  if (holder)
    return `${holder.seat} already has ${bot}. A team fields each chassis once.`;
  const taken = mates.filter(usesTier2);
  if (limit != null && usesTier2({ bot }) && taken.length >= limit)
    return (
      `Each side fields at most ${limit} Tier 2 chassis in this format. ` +
      taken.map((p) => p.seat + " has " + chassisLabel(p.bot)).join(" and ") +
      "." +
      ([{ bot }, ...taken].some((p) => isCustom(p.bot))
        ? " A custom chassis counts as one."
        : "")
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
// Why a mode has no use for a utility. Teammates never rule one out.
export const utilityProblem = (utility, mode) =>
  isRumble(mode) && isTeammateOnly(utility)
    ? `${utility} only works on teammates, and nobody has any in Royal Rumble.`
    : null;
// Every reason that applies, so nobody fixes one and then meets the other.
export const kitProblem = (
  { bot, weapon, utility },
  mates,
  limit = null,
  mode,
) =>
  [
    chassisProblem(bot, mates, limit),
    weaponProblem(weapon, mates),
    utilityProblem(utility, mode),
  ]
    .filter(Boolean)
    .join(" ") || null;
export const freeWeapons = (mates) =>
  weapons.filter((name) => !weaponProblem(name, mates));
export const freeChassis = (mates, limit) =>
  bots.filter((bot) => !chassisProblem(bot, mates, limit));
export const customFree = (mates, limit) =>
  !chassisProblem(customBots[0], mates, limit);
export const freeUtilities = (mode) =>
  utilities.filter((name) => !utilityProblem(name, mode));
export function requireFree({ bot, weapon, utility }, mates, limit, mode) {
  const refusals = [
    [
      chassisProblem(bot, mates, limit),
      freeChassis(mates, limit).concat(
        customFree(mates, limit) ? customBot : [],
      ),
    ],
    [weaponProblem(weapon, mates), freeWeapons(mates)],
    [utilityProblem(utility, mode), freeUtilities(mode)],
  ]
    .filter(([problem]) => problem)
    .map(([problem, free]) => `${problem} You can take ${free.join(", ")}.`);
  if (refusals.length) throw Error(refusals.join(" "));
}
// Kits on one side that can't stand together. The first in line keep theirs.
export function clashes(side, limit, mode) {
  const kept = [];
  return side.filter((p) => {
    if (kitProblem(p, kept, limit, mode)) return true;
    kept.push(p);
    return false;
  });
}
