import { stats, kitStats as base } from "./catalog.js";

// Dusty hurries when rivals are after the same point. Solo keeps its pace.
const arenaMoves = { Dusty: 6 };
export function courierStats(bot) {
  const { maxHP, maxMoves } = stats(bot);
  return { maxHP, maxMoves: arenaMoves[bot] ?? maxMoves };
}

// Arena gear affects other players. Solo's picketer effects stay independent,
// and so do its descriptions. Arena rules are worded in gear-facts.js.
const numbers = Object.fromEntries(
  Object.entries(base).map(([name, { description, ...item }]) => [name, item]),
);
export const kitStats = {
  ...numbers,
  Slime: { ...numbers.Slime, stun: 1, cooldown: 2 },
};
