export { maps, stages, preset } from "./board.js";
export const chassis = {
  Dusty: "Autonomous vacuum",
  Biscuit: "Quadruped courier",
  Otto: "Humanoid courier",
  Tread: "Tracked salvage bot",
  Stampede: "Armored express mail press",
  Faxwell: "Tracked fax machine on a mission",
  Reboot: "Self-repairing returns clerk",
};
const starting = {
  Dusty: [2, 2],
  Biscuit: [3, 3],
  Otto: [4, 2],
  Tread: [5, 1],
  Stampede: [9, 2],
  Faxwell: [6, 3],
  Reboot: [7, 3],
};
export const upgrades = {
  Faxwell: {
    deliveries: 1,
    title: "Zip line",
    detail: "Unlimited built-in grappling hook between floors.",
  },
  Reboot: {
    deliveries: 2,
    title: "Factory reset",
    detail: "Repair 3 HP and block shoves for two rounds. Once per run.",
  },
  Stampede: {
    deliveries: 3,
    title: "Trample",
    detail: "Flatten an adjacent unit or land on a picketer from above.",
  },
};
export const unlockedBot = (bot, wins) =>
  (upgrades[bot]?.deliveries ?? 0) <= wins;
export const difficulties = ["Easy", "Normal", "Hard"];
export function stats(bot, level = 1) {
  const [hp, moves] = starting[bot];
  return {
    maxHP: hp + Number(level >= 2),
    maxMoves: moves + Number(level >= 3),
  };
}
export const kitStats = {
  Glock: {
    ammo: 8,
    damage: 1,
    range: 4,
    breakage: 2,
    description: "Foam pop. Tag one picketer at range.",
  },
  Chainsword: {
    damage: 3,
    range: 1,
    breakage: 3,
    description: "Spin through all adjacent picketers.",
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
    description: "Stick one picketer in place for two patrol phases.",
  },
  Bass: {
    ammo: 4,
    damage: 2,
    range: 2,
    breakage: 3,
    description:
      "A noisy pulse hits every visible picketer in range. Recharges for 2 rounds.",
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
    damage: 4,
    range: 5,
    breakage: 0,
    description:
      "Mark a tile on this floor. Impact after your next turn, before patrols move.",
  },
  Arc: {
    ammo: 6,
    damage: 2,
    range: 4,
    breakage: 1,
    description: "Arc caster. Jumps through adjacent robots, including you.",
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
    description:
      "Lift an adjacent unit. Use again to place it, even over a ledge.",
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
      "Cross a thin wall or shift directly up or down. Recharges for 3 rounds.",
  },
  Jetpack: {
    damage: 0,
    range: 3,
    breakage: 0,
    description: "Fly over obstacles or between floors. Three charges per run.",
  },
  Grapple: {
    damage: 0,
    range: 3,
    breakage: 0,
    cooldown: 2,
    description: "Hook a landing on the other floor. Recharges for 2 rounds.",
  },
  Bubble: {
    damage: 0,
    range: 0,
    breakage: 0,
    description: "Block shoves this round and next. Recharges for 3 rounds.",
    cooldown: 3,
  },
};
export const kits = Object.fromEntries(
  Object.entries(kitStats).map(([name, d]) => [
    name,
    (d.damage ? d.damage + " DMG · " : "") +
      (d.range ? d.range + (d.range === 1 ? " tile · " : " tiles · ") : "") +
      d.description,
  ]),
);
export const bots = Object.keys(chassis),
  tools = Object.keys(kits);

export const weapons = tools.filter((t) => kitStats[t].damage);
export const utilities = tools.filter((t) => !kitStats[t].damage);
