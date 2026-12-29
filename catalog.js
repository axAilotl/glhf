import { chassisOf, isCustom, sizeOf, driveOf, drives } from "./drives.js";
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
export const upgrades = {
  Faxwell: {
    deliveries: 1,
    title: "Zip line",
    marshalOnly: chassisOf("Faxwell").marshalOnly,
    detail: "Unlimited grapple between floors at exposed ledges.",
  },
  Reboot: {
    deliveries: 2,
    title: "Factory reset",
    marshalOnly: chassisOf("Reboot").marshalOnly,
    detail: "Repair 3 HP and block shoves for two rounds. Once per run.",
  },
  Stampede: {
    deliveries: 3,
    title: "Trample",
    anchored: chassisOf("Stampede").anchored,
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
const leap = {
  title: "Leap",
  detail:
    "Jump up to three steps along a Jetpack path on the same floor, over crates and gaps, without a charge. Then it recharges.",
};
// The special of any chassis in a mission, a custom one included, if it has one.
export const soloSpecial = (bot) =>
  soloSpecials[bot] ?? (chassisOf(bot)?.special === "leap" ? leap : undefined);
export const chassisTier = (bot) => chassisOf(bot)?.tier ?? 1;
export const chassisByTier = (tier) =>
  Object.keys(chassis).filter((bot) => chassisTier(bot) === tier);

// A drop to the ground floor costs everyone else 1 HP.
export const landsSafely = (bot) => !!chassisOf(bot)?.softLanding;

export function shoveRule(bot) {
  const { anchored, marshalOnly } = chassisOf(bot) ?? {};
  if (anchored) return "Holds ground against all picketers.";
  if (marshalOnly) return "Only Marshals can move you.";
  return "";
}
export function resistsPush(bot, tier) {
  const { anchored, marshalOnly } = chassisOf(bot) ?? {};
  return !!(anchored || (marshalOnly && tier < 3));
}
// Deliveries before a mission can use a chassis. No number of them opens a name
// that is not one.
export const customDeliveries = 4;
export function deliveriesFor(bot) {
  if (isCustom(bot)) return customDeliveries;
  return Object.hasOwn(chassis, bot)
    ? (upgrades[bot]?.deliveries ?? 0)
    : Infinity;
}
export const unlockedBot = (bot, wins) => deliveriesFor(bot) <= wins;
export const difficulties = ["Easy", "Normal", "Hard"];
export function stats(bot, level = 1, classic = false) {
  const { hp, moves, tier } = chassisOf(bot);
  return {
    maxHP: hp + Number(level >= 2),
    maxMoves: moves - Number(classic) + Number(level >= 3 && tier === 1),
    maxActions: 1,
  };
}
// The Mortar hits its marked tile, then each tile around it.
const mortar = { damage: 4, splash: 2 };
// A throw hits the passenger and the first unit it lands on. Lifting and
// setting a unit down use the Forklift's ordinary, harmless "use" action.
export const throwDamage = 1;
// How many rounds grease stays down, the one it is fired in included, and how
// far a unit slips in it.
export const greaseRounds = 2;
export const slipTiles = 2;
// Heals in a Health Pack, the turns of its wearer that Point Defense is up for,
// and the moves of one Hyper Capacitor charge.
export const packUses = 4;
export const guardTurns = 2;
export const boostMoves = 3;
// traits say what an item is, for the rules that ask by kind:
//   projectile: something flies to the target and can be stopped on the way.
//   shell: it is marked now and lands as a later round closes.
//   rolled: each hit does a random damage, from 1 to the item's number.
//   fullTurn: it takes a turn in which its owner has not walked yet, and ends it.
const gear = {
  Glock: {
    traits: ["projectile"],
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
    traits: ["projectile"],
    ammo: 5,
    damage: 2,
    range: 3,
    breakage: 2,
    description: "A flying arcade disc. Hits one target.",
  },
  Slime: {
    traits: ["projectile"],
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
    traits: ["projectile", "shell"],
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
    traits: ["projectile"],
    ammo: 3,
    damage: 3,
    range: 10,
    breakage: 3,
    cooldown: 4,
    warmup: 2,
    tier: 2,
    description:
      "One slug down a long line of sight. Not ready in round 1. Recharges for 4 rounds.",
  },
  Treadfefer: {
    traits: ["projectile"],
    ammo: 2,
    ...mortar,
    range: 5,
    breakage: 0,
    cooldown: 3,
    tier: 2,
    description: `A rocket to any tile in sight on this floor. It lands at once. ${mortar.damage} damage on that tile and ${mortar.splash} on each of the eight around it. Hits everyone there, including workers and you. Crates take the same damage. Recharges for 3 rounds.`,
  },
  "Grease Gun": {
    traits: ["projectile"],
    ammo: 3,
    damage: 1,
    splash: 1,
    range: 4,
    breakage: 0,
    cooldown: 2,
    description: `Grease a tile in sight on this floor and the eight around it for ${greaseRounds} rounds, this one included. Everyone in it or coming into it loses 1 HP and slips up to ${slipTiles} tiles in a random direction, once a round. That includes workers and you. Hover drives do not slip. Recharges for 2 rounds.`,
  },
  Glizzy: {
    traits: ["projectile", "rolled"],
    ammo: 3,
    damage: 3,
    range: 4,
    breakage: 2,
    description:
      "Aim north, east, south or west. A cone of ten tiles, 1 wide beside you and 4 wide at the far end. Hits everyone in sight in it, including workers. The damage is rolled for each of them.",
  },
  Powerfist: {
    damage: 4,
    range: 2,
    breakage: 3,
    cooldown: 4,
    tier: 2,
    melee: true,
    description:
      "Aim north, east, south or west. Hits everyone on the next two tiles in line, including workers, and pushes each of them one tile. Recharges for 4 rounds.",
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
  "Health Pack": {
    damage: 0,
    heal: 4,
    range: 2,
    breakage: 0,
    description: "Restore 4 HP to a hurt teammate in clear sight. Four uses.",
  },
  "Point Defense": {
    damage: 0,
    range: 1,
    breakage: 0,
    cooldown: 3,
    description: "Shoot down projectiles that would hit you or a teammate.",
  },
  "Hyper Capacitor": {
    damage: 0,
    range: 0,
    breakage: 0,
    cooldown: 3,
    description: `${boostMoves} more moves this round. Recharges for 3 rounds.`,
  },
  Nanoassembler: {
    traits: ["fullTurn"],
    damage: 0,
    range: 0,
    breakage: 0,
    description:
      "Refill your weapon's ammo. It takes the whole round and can't be used after a move or an action.",
  },
};
// The numbers alone. Solo agents and the arena rules read these rows whole.
export const kitStats = Object.fromEntries(
  Object.entries(gear).map(([name, { traits, ...item }]) => [name, item]),
);
const hasTrait = (trait) => (name) => !!gear[name]?.traits?.includes(trait);
export const isShell = hasTrait("shell");
export const isProjectile = hasTrait("projectile");
export const isRolled = hasTrait("rolled");
export const isFullTurn = hasTrait("fullTurn");
// The damage of a hit as text, with the whole span where it is rolled.
export const damageText = (name, { damage }) =>
  (isRolled(name) ? "1–" : "") + damage;
export function describeKit(name, d) {
  return (
    (d.damage ? damageText(name, d) + " DMG · " : "") +
    (d.range ? d.range + (d.range === 1 ? " tile · " : " tiles · ") : "") +
    d.description
  );
}
export const kits = Object.fromEntries(
  Object.entries(kitStats).map(([name, d]) => [name, describeKit(name, d)]),
);
export const bots = Object.keys(chassis),
  tools = Object.keys(kits);

export const weapons = tools.filter((t) => kitStats[t].damage);
export const utilities = tools.filter((t) => !kitStats[t].damage);

export const weaponTier = (name) => kitStats[name].tier ?? 1;
// Gear that missions do not have, and why. Multiplayer and Practice have it.
const noTeammates = "There are no teammates to heal.";
export const notInMissions = {
  Hotfix: noTeammates,
  "Health Pack": noTeammates,
  "Point Defense": "Nothing is fired at you.",
};
const inSolo = (name) => !Object.hasOwn(notInMissions, name);
export const soloWeapons = weapons.filter(inSolo);
export const soloUtilities = utilities.filter(inSolo);
// Weapons that a mission opens after the first delivery.
export const deliveryWeapons = soloWeapons.filter(
  (name) => name === "Boinger" || weaponTier(name) === 2,
);
export const needsDelivery = (weapon) => deliveryWeapons.includes(weapon);
export const soloTools = tools.filter(inSolo);
