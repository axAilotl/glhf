import { bots, utilities, weapons } from "./catalog.js";
import { customBots, isCustom } from "./drives.js";
import { customBot } from "./gear-facts.js";
import {
  chassisHolder,
  readyMates,
  utilityProblem,
  weaponHolder,
} from "./crew-rules.js";

const holders = {
  // Any build stands for all of them: a side has one custom chassis at most.
  bot: (value, mates) =>
    chassisHolder(value === customBot ? customBots[0] : value, mates),
  weapon: weaponHolder,
};
// What the loadout form offers a seat. A ready teammate's chassis and weapon
// are theirs, and so is the side's one Tier 2 weapon. The form names who has
// it and selects the next free one instead. A utility the mode has no use for is
// closed too. "Custom" stands for every build, and the seat keeps its own.
export function loadoutOptions(seats, seat, mode) {
  const mates = readyMates(seats, seat);
  const kit = { ...seat, bot: isCustom(seat.bot) ? customBot : seat.bot };
  const choices = (key, values) => {
    const rows = values.map((value) => {
      const holder = holders[key]?.(value, mates);
      const theirs =
        holder?.[key] === value
          ? "it"
          : value === customBot
            ? "one"
            : holder?.[key];
      const useless = key === "utility" && utilityProblem(value, mode);
      return {
        value,
        taken: !!(holder || useless),
        label: holder
          ? `${value} · ${holder.seat} has ${theirs}`
          : value + (useless ? " · teammates only" : ""),
      };
    });
    const free = rows.filter((row) => !row.taken);
    const chosen = free.find((row) => row.value === kit[key]) ?? free[0];
    return rows.map((row) => ({ ...row, selected: row === chosen }));
  };
  return {
    bot: choices("bot", [...bots, customBot]),
    weapon: choices("weapon", weapons),
    utility: choices("utility", utilities),
  };
}
