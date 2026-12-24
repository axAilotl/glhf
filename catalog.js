import { sizeOf, driveOf, drives } from "./drives.js";
export { maps, stages, preset } from "./board.js";
export const chassis = {
  Dusty: "Autonomous vacuum",
  Biscuit: "Quadruped courier",
  Otto: "Humanoid courier",
  Tread: "Tracked salvage bot",
  Overhead: "Hovering middle manager",
  Stampede: "Armored express mail press",
  Faxwell: "Tracked fax machine on a mission",
  Reboot: "Self-repairing returns clerk",
};
export { sizeOf, driveOf, drives };
const starting = {
  Dusty: [2, 4],
  Biscuit: [3, 4],
  Otto: [4, 3],
  Tread: [5, 2],
  Overhead: [3, 3],
  Stampede: [9, 2],
  Faxwell: [6, 3],
  Reboot: [7, 3],
};
export const upgrades = {
  Faxwell: {
    deliveries: 1,
    title: "Zip line",
    marshalOnly: true,
    detail: "Unlimited grapple between floors at exposed ledges.",
  },
  Reboot: {
    deliveries: 2,
    title: "Factory reset",
    marshalOnly: true,
    detail: "Repair 3 HP and block shoves for two rounds. Once per run.",
  },
  Stampede: {
    deliveries: 3,
    title: "Trample",
    anchored: true,
    detail: "Flatten an adjacent unit or land on a picketer from above.",
  },
};
// Every built-in special the F key fires in solo: the express upgrades, and
// Overhead's jump, which comes with the tier 1 hull as it does in a match.
export const soloSpecials = {
  ...upgrades,
  Overhead: {
    title: "Jump",
    detail:
      "Fly up to three steps along a Jetpack path, including to the other floor, without a charge.",
  },
};
export const chassisTier = (bot) => (Object.hasOwn(upgrades, bot) ? 2 : 1);
export const chassisByTier = (tier) =>
  Object.keys(chassis).filter((bot) => chassisTier(bot) === tier);

// A drop to the ground floor costs everyone else 1 HP.
export const landsSafely = (bot) =>
  !!(upgrades[bot] || drives[driveOf[bot]]?.floats);

export function shoveRule(bot) {
  if (upgrades[bot]?.anchored) return "Holds ground against all picketers.";
  if (upgrades[bot]?.marshalOnly) return "Only Marshals can move you.";
  return "";
}
export function resistsPush(bot, tier) {
  return !!(
    upgrades[bot]?.anchored ||
    (upgrades[bot]?.marshalOnly && tier < 3)
  );
}
export const unlockedBot = (bot, wins) =>
  (upgrades[bot]?.deliveries ?? 0) <= wins;
export const difficulties = ["Easy", "Normal", "Hard"];
export function stats(bot, level = 1, classic = false) {
  const [hp, moves] = starting[bot];
  return {
    maxHP: hp + Number(level >= 2),
    maxMoves: Math.min(
      5,
      moves - Number(classic) + Number(level >= 3 && !upgrades[bot]),
    ),
    maxActions: 1,
  };
}
// The Mortar hits its marked tile, then each tile around it.
const mortar = { damage: 4, splash: 2 };
// A throw hits the passenger and the first unit it lands on. Lifting and
// setting a unit down use the Forklift's ordinary, harmless "use" action.
export const throwDamage = 1;
export const kitStats = {
  Glock: {
    ammo: 8,
    damage: 1,
    range: 4,
    breakage: 2,
    description: "Foam pop. Tag one picketer or service bot at range.",
  },
  Chainsword: {
    damage: 3,
    range: 1,
    breakage: 3,
    description: "Spin through every adjacent picketer and service bot.",
  },
  Boomer: {
    ammo: 5,
    damage: 2,
    range: 3,
    breakage: 2,
    description: "A flying arcade disc. Hits one target.",
  },
  Slime: {
    ammo: 6,
    damage: 1,
    range: 3,
    breakage: 2,
    description:
      "Hit one picketer or service bot. A picketer stays stuck for two patrol phases.",
  },
  Bass: {
    ammo: 4,
    damage: 2,
    range: 2,
    breakage: 3,
    description:
      "A noisy pulse hits every visible picketer and service bot in range. Recharges for 2 rounds.",
    cooldown: 2,
  },
  Boinger: {
    damage: 4,
    range: 2,
    breakage: 3,
    description: "Spring punch. Recharges for 2 rounds.",
    cooldown: 2,
  },
  Flamer: {
    ammo: 5,
    damage: 1,
    range: 3,
    breakage: 1,
    description: "Lay a line of hot sauce. Burns on contact for three rounds.",
  },
  Mortar: {
    ammo: 4,
    ...mortar,
    range: 5,
    breakage: 0,
    description: `Mark a tile on this floor. Lands at the end of the next round, before patrols move. ${mortar.damage} damage on the marked tile and ${mortar.splash} on each of the eight around it. Hits everyone there, including allies and you. Crates take the same damage.`,
  },
  Arc: {
    ammo: 6,
    damage: 2,
    range: 4,
    breakage: 1,
    description: "Arc caster. Jumps through adjacent robots, including you.",
  },
  Gauss: {
    ammo: 3,
    damage: 3,
    range: 10,
    breakage: 3,
    cooldown: 4,
    warmup: 2,
    tier: 2,
    description: "One slug down a long line of sight.",
  },
  Transpose: {
    damage: 0,
    range: 4,
    breakage: 0,
    cooldown: 2,
    description:
      "Swap places with a visible unit. No direct damage. Recharges for 2 rounds.",
  },
  Double: {
    damage: 0,
    range: 2,
    breakage: 0,
    cooldown: 3,
    description:
      "Deploy a decoy that repeats your last three moves, one each round.",
  },
  Forklift: {
    damage: 0,
    range: 1,
    breakage: 0,
    description: `Lift or drop beside you. Throw up to three tiles to push a line. The passenger and the first unit hit each lose ${throwDamage} HP.`,
  },
  Magnet: {
    damage: 0,
    range: 3,
    breakage: 0,
    description: "Pull the parcel across a clear line of tiles.",
  },
  Portal: {
    damage: 0,
    range: 2,
    breakage: 0,
    cooldown: 3,
    description:
      "Skip two tiles straight or shift one floor vertically. Only the landing must be clear. Recharges in 3 rounds.",
  },
  Jetpack: {
    damage: 0,
    range: 3,
    breakage: 0,
    description:
      "Fly over crates and gaps. Change floors through an opening. Walls block flight. Three charges.",
  },
  Grapple: {
    damage: 0,
    range: 3,
    breakage: 0,
    cooldown: 2,
    description:
      "Cross floors at an exposed ledge beside an opening. Recharges in 2 rounds.",
  },
  Bubble: {
    damage: 0,
    range: 0,
    breakage: 0,
    description: "Block shoves this round and next. Recharges for 3 rounds.",
    cooldown: 3,
  },
  Hotfix: {
    damage: 0,
    heal: 3,
    range: 2,
    breakage: 0,
    cooldown: 3,
    description: "Restore 3 HP to a hurt teammate in clear sight.",
  },
};
export function describeKit(d) {
  return (
    (d.damage ? d.damage + " DMG · " : "") +
    (d.range ? d.range + (d.range === 1 ? " tile · " : " tiles · ") : "") +
    d.description
  );
}
export const kits = Object.fromEntries(
  Object.entries(kitStats).map(([name, d]) => [name, describeKit(d)]),
);
export const bots = Object.keys(chassis),
  tools = Object.keys(kits);

export const weapons = tools.filter((t) => kitStats[t].damage);
export const utilities = tools.filter((t) => !kitStats[t].damage);

export const weaponTier = (name) => kitStats[name].tier ?? 1;
const inSolo = (name) => !["Hotfix", "Gauss"].includes(name);
export const soloWeapons = weapons.filter(inSolo);
export const soloUtilities = utilities.filter(inSolo);
export const soloTools = tools.filter(inSolo);
