import {
  bots,
  describeKit,
  chassisTier,
  stats,
  upgrades,
  kitStats as base,
} from "./catalog.js";

// Arena gear affects other players. Solo's picketer effects stay independent.
export const kitStats = {
  ...base,
  Glock: { ...base.Glock, description: "Tag one visible target." },
  Chainsword: {
    ...base.Chainsword,
    description:
      "Spin without a target. Hit visible rivals in the eight surrounding tiles.",
  },
  Slime: {
    ...base.Slime,
    stun: 1,
    cooldown: 2,
    description: "Root one target for its next turn. It keeps its action.",
  },
  Bass: {
    ...base.Bass,
    description: "Pulse without a target. Hit all visible rivals in range.",
  },
  Boinger: { ...base.Boinger, description: "Spring punch." },
  Transpose: {
    ...base.Transpose,
    description: "Swap places with a visible unit. No direct damage.",
  },
  Portal: {
    ...base.Portal,
    description:
      "Skip two tiles straight or shift one floor vertically. Only the landing must be clear.",
  },
  Grapple: {
    ...base.Grapple,
    description: "Cross floors at an exposed ledge beside an opening.",
  },
  Magnet: {
    ...base.Magnet,
    description: "Pull a loose parcel or rival flag in clear sight.",
  },
  Forklift: {
    ...base.Forklift,
    description:
      "Lift or set down an adjacent worker or picketer in Escort. Throw up to three tiles to shove.",
  },
  Bubble: {
    ...base.Bubble,
    description: "Block pushes and patrol bumps this round and next.",
  },
};

export function kitDetails(name) {
  const item = kitStats[name];
  return (
    describeKit(item) +
    (item.ammo ? " " + item.ammo + " ammo." : "") +
    (item.cooldown ? " Ready again in " + item.cooldown + " turns." : "")
  );
}

const abilities = {
  Stampede: "Trample an adjacent unit. Immune to pushes.",
  Faxwell: "Built-in grapple. Can be shoved by players and Marshals.",
  Reboot:
    "Restore 3 HP and shield once. Can be shoved by players and Marshals.",
};
export const botRows = bots.map((name) => {
  const { maxHP, maxMoves } = stats(name);
  return [
    name,
    chassisTier(name),
    maxHP,
    maxMoves,
    upgrades[name] ? "Immune" : "1 HP",
    abilities[name] ?? "—",
  ];
});
export function itemRow(name) {
  const item = kitStats[name];
  return [
    name,
    item.damage,
    item.range,
    item.ammo ?? "—",
    item.cooldown ?? 0,
    item.breakage,
    item.description,
  ];
}
export const kitSummary = [
  "Bots (chassis tier, HP, walk, fall cost, ability). " +
    botRows.map((row) => row.join(" ")).join(" / "),
  "Gear (damage, range, ammo, cooldown, crate damage). A cooldown of 2 means ready on your second turn after use. " +
    Object.keys(kitStats)
      .map((name) => itemRow(name).join(" "))
      .join(" / "),
].join(" ");
