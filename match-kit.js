import { stats, sizeOf, kitStats as base } from "./catalog.js";

// Dusty hurries when rivals are after the same point. Solo keeps its pace.
const arenaMoves = { Dusty: 6, Overhead: 4 };
export function courierStats(bot) {
  const { maxHP, maxMoves } = stats(bot);
  return { maxHP, maxMoves: arenaMoves[bot] ?? maxMoves };
}

// Only adjacent Trample recharges. All three hits use damage based on the
// chassis at full health, so an injured courier can still be knocked out.
export const trampleCooldown = 2;
export function stompDamage(bot) {
  const fraction = { small: 1, medium: 0.75, large: 0.5 }[sizeOf[bot]];
  return Math.floor(courierStats(bot).maxHP * fraction);
}

// Arena gear affects other players. Solo's picketer effects stay independent,
// and so do its descriptions. Arena rules are worded in gear-facts.js.
const numbers = Object.fromEntries(
  Object.entries(base).map(([name, { description, ...item }]) => [name, item]),
);
// Overhead's own flight. It follows the Jetpack's path rules with no charges to
// spend, and recharges instead.
export const jump = { bot: "Overhead", path: "Jetpack", cooldown: 3 };
export const kitStats = {
  ...numbers,
  Slime: { ...numbers.Slime, stun: 1, cooldown: 2 },
};
