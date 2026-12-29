import { isRumble, isScenario, scenarios } from "./modes/scenarios.js";
// The open lobby's rules, free of storage and clocks of its own. Players wait
// in one place, then a size, a mode, a map and the sides are drawn for them.
// Modes and maps take turns. The store keeps whose turn it is.
import { makeArena } from "./arenas.js";
import { clashes, tierLimit } from "./crew-rules.js";
import {
  defaultRecipe,
  generator,
  modes,
  newMap,
  recipes,
  themes,
} from "./foundry/recipes.js";
import { footprintFor, rosterFor, turnOrder } from "./roster.js";

export const gatherMs = 30_000;
export const kitMs = 60_000;
export const partyHoldMs = 60_000;
export const lobbySizes = [2, 4, 6];
export const partyLimit = 3;
// Royal Rumble has no teams, so any number of players between these can start.
export const rumbleLimits = { min: 3, max: 12 };
// What the lobby plays, in the order a new lobby starts on.
export const lobbyModes = ["hill", "ctf", "dom", "escort", "rumble"];
// A bounded look down the line. Everyone behind it moves up as games form.
const lookahead = 24;

export function preferredSizes(sizes = lobbySizes) {
  if (
    !Array.isArray(sizes) ||
    !sizes.length ||
    new Set(sizes).size !== sizes.length ||
    !sizes.every((n) => lobbySizes.includes(n))
  )
    throw Error("List preferred sizes from 2, 4 and 6, once each.");
  return lobbySizes.filter((n) => sizes.includes(n));
}

// Two partners can share a duel-sized game only by riding the same bus.
const fits = (party, size) => party.length <= (size === 2 ? 2 : size / 2);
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
  return [...units.values()].filter((party) => heldUntil(party) <= now);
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
  // A trio needs a whole side in a six. Seat it here so the singles can
  // still form a smaller match. Preserve arrival order within each group.
  if (size === 6)
    able.sort((a, b) => Number(b.length === 3) - Number(a.length === 3));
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
function bestTeams(units) {
  for (const size of lobbySizes.toReversed()) {
    const group = fill(units, size);
    if (group) return { size, units: group, players: group.flat() };
  }
  return null;
}
// The Rumble these players would get now, or null. `turns` lists the modes from
// the longest unplayed to the latest. Parties share a side, so they stay out,
// and a Rumble that seats fewer than the team game would never replaces it. It
// comes ahead of its turn when it seats more, with over six waiting or an odd
// one a team game would leave out, but never twice in a row, nor on a new line,
// where it is last in the order.
function rumbleGroup(units, teams, turns) {
  const able = units.filter((party) => party.length === 1);
  const seated = able.slice(0, rumbleLimits.max);
  const size = seated.length,
    inTeams = teams?.size ?? 0;
  if (size < rumbleLimits.min || size < inTeams) return null;
  const next = turns.find(
    (mode) => isRumble(mode) || (teams && modesFor(teams).includes(mode)),
  );
  const waiting = units.flat().length;
  const crowd = waiting > Math.max(...lobbySizes) || waiting % 2 === 1;
  const early = crowd && size > inTeams && !isRumble(turns.at(-1));
  if (!isRumble(next) && !early) return null;
  return { mode: "rumble", size, units: seated, players: seated.flat() };
}
// The game these players would get now, or null: the largest with teams, or a
// Rumble if `turns` says so. Only a Rumble has its mode settled here.
export function bestGroup(units, turns = []) {
  const teams = bestTeams(units);
  return rumbleGroup(units, teams, turns) ?? teams;
}
// The fewest more players, each on their own, that bring a waiting one into the
// next match, with its size and mode. Undefined if no number of them would.
export function wayIn(units, ticket, turns) {
  const more = [];
  while (more.length < Math.max(...lobbySizes)) {
    more.push([{ ticket: more.length }]);
    const group = bestGroup([...units, ...more], turns);
    if (group?.players.some((p) => p.ticket === ticket)) {
      const { size, mode } = group;
      return { missing: more.length, size, ...(mode && { mode }) };
    }
  }
}
// Size preferences can shorten the window, never veto a playable group. A
// Rumble gathers until nobody else fits.
export const groupIsFull = ({ mode, size, players }) =>
  isRumble(mode)
    ? size === rumbleLimits.max
    : size === 6 ||
      players.every(
        (p) =>
          p.sizes.includes(size) &&
          size >= Math.min(p.prefers?.size ?? Infinity, Math.max(...p.sizes)),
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

// The modes with teams that suit a group.
const modesFor = ({ size, units }) =>
  size > 2
    ? ["hill", "ctf", "dom"]
    : units.length === 1
      ? ["escort"]
      : ["hill", "escort"];
// One player's vote is drawn. Without a suitable preference it goes to a mode
// that suits the size: the one `next` picks, or any.
export function drawMode(group, random, next = (list) => pick(list, random)) {
  if (group.mode) return group.mode;
  const suits = modesFor(group);
  const vote = pick(group.players, random).prefers?.mode;
  return suits.includes(vote) ? vote : next(suits);
}

// Random sides with every party whole. Among the splits, prefer those where
// the fewest kits chosen in advance have to be chosen again.
export function drawTeams({ size, units }, mode, random) {
  if (mode === "escort" || isRumble(mode)) {
    const players = shuffle(units.flat(), random);
    return new Map(rosterFor(mode, size).map((id, i) => [id, players[i]]));
  }
  const half = size / 2,
    limit = tierLimit(mode, half);
  let best = [],
    least = Infinity;
  for (let mask = 0; mask < 1 << units.length; mask++) {
    const A = units.filter((_, i) => mask & (1 << i)).flat();
    if (A.length !== half) continue;
    const B = units.filter((_, i) => !(mask & (1 << i))).flat();
    const excess = [A, B].reduce(
      (n, team) =>
        n +
        clashes(
          team.filter((p) => p.bot),
          limit,
          mode,
        ).length,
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

// What a public room generates. The kit step shows this same board, so every
// choice is spelled out here. A format keeps its size on every recipe.
export function publicMap({ mode, teamSize, seed, map }) {
  return newMap({
    mode,
    seed,
    size: isScenario(mode)
      ? footprintFor(mode, teamSize)
      : teamSize === 3
        ? "grand"
        : recipes[defaultRecipe[mode]].size,
    ...map,
  });
}
// `next` picks from the looks a mode has, by recipe or by theme.
export function drawMap(
  mode,
  teamSize,
  random,
  next = (list) => pick(list, random),
) {
  const names = Object.keys(recipes).filter((name) =>
    teamSize === 1 && mode === "hill"
      ? name === "packing"
      : recipes[name].modes.includes(mode),
  );
  // A Rumble that shrinks before the start stays on the map it was shown, so
  // its footprint is settled here.
  const rumble = isRumble(mode) && { size: footprintFor(mode, teamSize) };
  for (let attempt = 0; attempt < 8; attempt++) {
    const plan = {
      mode,
      teamSize,
      seed: 1 + Math.floor(random() * 2147483646),
      map: rumble
        ? { ...rumble, theme: next(themes) }
        : {
            recipe: next(names),
            // A deploy between the kit step and the launch must not move a
            // wall.
            generatorVersion: generator,
            // Last Bus has a theme of its own unless one is named. Other
            // layouts come with a theme that suits them.
            ...(mode === "escort" && { theme: pick(themes, random) }),
          },
    };
    try {
      makeArena(publicMap(plan));
      return plan;
    } catch {
      // A rare seed has no fair layout. Roll another.
    }
  }
  return { mode, teamSize, seed: 1, ...(rumble && { map: rumble }) };
}
// A public room opens with the side its seed picks.
export const firstRound = (mode, teamSize, seed) =>
  turnOrder(mode, rosterFor(mode, teamSize).length, seed % 2 ? "A" : "B", 1);

export const modeName = (mode) => modes[mode] ?? scenarios[mode];
