// The open lobby's rules, free of storage and clocks of its own. Players wait
// in one place, then a size, a mode, a map and two teams are drawn for them.
import { makeArena } from "./arenas.js";
import { bots, chassisTier, utilities, weapons } from "./catalog.js";
import { modes, recipes, themes } from "./foundry/recipes.js";
import { turnOrder } from "./roster.js";

export const gatherMs = 30_000;
export const kitMs = 60_000;
export const partyHoldMs = 60_000;
export const lobbySizes = [2, 4, 6];
export const partyLimit = 3;
// A bounded look down the line. Everyone behind it moves up as games form.
const lookahead = 24;

export function acceptedSizes(sizes = lobbySizes) {
  if (
    !Array.isArray(sizes) ||
    !sizes.length ||
    new Set(sizes).size !== sizes.length ||
    !sizes.every((n) => lobbySizes.includes(n))
  )
    throw Error("List the sizes you accept from 2, 4 and 6, once each.");
  return lobbySizes.filter((n) => sizes.includes(n));
}

// Two partners can share a duel-sized game only by riding the same bus.
const fits = (party, size) =>
  party.length <= (size === 2 ? 2 : size / 2) &&
  party.every((p) => p.sizes.includes(size));
export const partySizes = (party) => lobbySizes.filter((n) => fits(party, n));

// Party members move as one. A party that named its size is held briefly while
// the rest arrive.
export function lobbyUnits(players, now) {
  const units = new Map();
  for (const p of players) {
    const key = p.party ?? p.ticket;
    if (!units.has(key)) units.set(key, []);
    units.get(key).push(p);
  }
  return [...units.values()].filter(
    (party) => !(heldUntil(party) > now) && partySizes(party).length,
  );
}
export function heldUntil(party) {
  const expected = Math.max(...party.map((p) => p.partySize ?? 1));
  return party.length < expected
    ? Math.min(...party.map((p) => p.joined)) + partyHoldMs
    : 0;
}

function fill(units, size) {
  const able = units.filter((party) => fits(party, size)).slice(0, lookahead);
  if (size === 2) {
    let first;
    for (const party of able) {
      if (party.length === 2) return [party];
      if (first) return [first, party];
      first = party;
    }
    return null;
  }
  // The first complete fill in arrival order, so nobody is passed over for
  // someone who came later.
  function seat(i, a, b) {
    if (!a && !b) return [];
    if (i === able.length) return null;
    const n = able[i].length;
    const rest =
      (n <= a && seat(i + 1, a - n, b)) || (n <= b && seat(i + 1, a, b - n));
    return rest ? [able[i], ...rest] : seat(i + 1, a, b);
  }
  return seat(0, size / 2, size / 2);
}
// The largest game these players can fill, or null.
export function bestGroup(units) {
  for (const size of lobbySizes.toReversed()) {
    const group = fill(units, size);
    if (group) return { size, units: group, players: group.flat() };
  }
  return null;
}
// Waiting longer can't give any of these players a bigger game they asked for.
export const groupIsFull = ({ size, players }) =>
  players.every(
    (p) => size >= Math.min(p.prefers?.size ?? Infinity, Math.max(...p.sizes)),
  );

const pick = (list, random) => list[Math.floor(random() * list.length)];
function shuffle(list, random) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// One player's vote is drawn. Without a suitable preference it goes to any
// mode that suits the size.
export function drawMode({ size, units, players }, random) {
  const suits =
    size > 2
      ? ["hill", "ctf", "dom"]
      : units.length === 1
        ? ["escort"]
        : ["hill", "escort"];
  const vote = pick(players, random).prefers?.mode;
  return suits.includes(vote) ? vote : pick(suits, random);
}

export const tierLimit = (mode, teamSize) =>
  mode === "escort" ? null : teamSize === 3 ? 2 : 1;
const heavy = (p) => !!p.bot && chassisTier(p.bot) === 2;

// Random sides with every party whole. Among the splits, prefer those where
// kits chosen in advance already respect the Tier 2 limit.
export function drawTeams({ size, units }, mode, random) {
  if (mode === "escort")
    return new Map(
      shuffle(units.flat(), random).map((p, i) => ["A" + (i + 1), p]),
    );
  const half = size / 2,
    limit = tierLimit(mode, half);
  let best = [],
    least = Infinity;
  for (let mask = 0; mask < 1 << units.length; mask++) {
    const A = units.filter((_, i) => mask & (1 << i)).flat();
    if (A.length !== half) continue;
    const B = units.filter((_, i) => !(mask & (1 << i))).flat();
    const excess = [A, B].reduce(
      (n, team) => n + Math.max(0, team.filter(heavy).length - limit),
      0,
    );
    if (excess > least) continue;
    if (excess < least) best = [];
    least = excess;
    best.push({ A, B });
  }
  const teams = pick(best, random);
  return new Map(
    ["A", "B"].flatMap((side) =>
      shuffle(teams[side], random).map((p, i) => [side + (i + 1), p]),
    ),
  );
}

// What a public room generates. Anything unstated keeps the mode's usual map.
export function publicMap({ mode, teamSize, seed, map }) {
  return { mode, seed, ...(teamSize === 3 && { size: "grand" }), ...map };
}
export function drawMap(mode, teamSize, random) {
  const names = Object.keys(recipes).filter((name) =>
    teamSize === 1 && mode === "hill"
      ? name === "packing"
      : recipes[name].modes.includes(mode),
  );
  for (let attempt = 0; attempt < 8; attempt++) {
    const plan = {
      mode,
      teamSize,
      seed: 1 + Math.floor(random() * 2147483646),
      map: { recipe: pick(names, random), theme: pick(themes, random) },
    };
    try {
      makeArena(publicMap(plan));
      return plan;
    } catch {
      // A rare seed has no fair layout. Roll another.
    }
  }
  return { mode, teamSize, seed: 1 };
}
// A public room opens with the side its seed picks.
export const firstRound = (mode, teamSize, seed) =>
  turnOrder(
    mode,
    mode === "escort" ? 2 : teamSize * 2,
    seed % 2 ? "A" : "B",
    1,
  );

export function chosenKit({ bot, weapon, utility }) {
  if (
    !bots.includes(bot) ||
    !weapons.includes(weapon) ||
    !utilities.includes(utility)
  )
    throw Error(
      "Choose a bot, a weapon and a utility. Nothing is chosen for you. Bots are " +
        bots.join(", ") +
        ". Weapons are " +
        weapons.join(", ") +
        ". Utilities are " +
        utilities.join(", ") +
        ".",
    );
  return { bot, weapon, utility };
}
export const modeName = (mode) => modes[mode];
