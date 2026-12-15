export { maps, stages, preset } from "./board.js";
export const chassis = {
  Dusty: "Autonomous vacuum",
  Biscuit: "Quadruped courier",
  Otto: "Humanoid courier",
  Tread: "Tracked salvage bot",
};
const starting = {
  Dusty: [2, 2],
  Biscuit: [3, 3],
  Otto: [4, 2],
  Tread: [5, 1],
};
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
      "Cross one thin wall. No crates or gaps. Recharges for 3 rounds.",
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
