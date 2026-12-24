import { bots, utilities, weapons } from "./catalog.js";
import { chassisHolder, readyMates, weaponHolder } from "./crew-rules.js";

const holders = { bot: chassisHolder, weapon: weaponHolder };
// What the loadout form offers a seat. A ready teammate's chassis and weapon
// are theirs, and so is the side's one Tier 2 weapon. The form names who has
// it and selects the next free one instead.
export function loadoutOptions(seats, seat) {
  const mates = readyMates(seats, seat);
  const choices = (key, values) => {
    const rows = values.map((value) => {
      const holder = holders[key]?.(value, mates);
      const theirs = holder?.[key] === value ? "it" : holder?.[key];
      return {
        value,
        taken: !!holder,
        label: holder ? `${value} · ${holder.seat} has ${theirs}` : value,
      };
    });
    const free = rows.filter((row) => !row.taken);
    const chosen = free.find((row) => row.value === seat[key]) ?? free[0];
    return rows.map((row) => ({ ...row, selected: row === chosen }));
  };
  return {
    bot: choices("bot", bots),
    weapon: choices("weapon", weapons),
    utility: choices("utility", utilities),
  };
}
