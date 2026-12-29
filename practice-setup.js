// What a practice match is set up with, before it starts: the board, the size,
// the player's kit and what every other robot does. It is also read from a link
// and from this browser. The rules are those of the room (practice-room.js).
import { makeArena, matchModes, newMap, recipes } from "./arenas.js";
import { presetArena, sizeOn } from "./arena-setup.js";
import { kitProblem, freeUtilities, utilityProblem } from "./crew-rules.js";
import { chosenBot, requireKit } from "./gear-facts.js";
import {
  playsProblem,
  practiceSeat,
  readSetup,
  seatPlays,
} from "./practice-room.js";
import { rosterFor, sizeFor, sizesFor, teamSizeOf } from "./roster.js";

const firstKit = { bot: "Dusty", weapon: "Glock", utility: "Bubble" };
const teamOf = (id) => id[0];

// The other robots of a match of this size. Each keeps what it did, unless the
// mode refuses that. New ones do what all the others do, or are computers.
export function crewFor(mode, teamSize, before = []) {
  const same = before.every((o) => o.plays === before[0].plays);
  const plays = (same && before[0]?.plays) || "computer";
  const crew = rosterFor(mode, teamSize)
    .filter((id) => id !== practiceSeat)
    .map((id) => ({ id, plays, ...before.find((o) => o.id === id) }));
  return crew.map((o) =>
    playsProblem(mode, crew, o.id, o.plays) ? { ...o, plays: "computer" } : o,
  );
}

// Why all the others can't do this at once, or null if they can.
export function allProblem(mode, others, plays) {
  const crew = others.map((o) => ({ ...o, plays }));
  return playsProblem(mode, crew, crew[0].id, plays);
}

// The seats a kit form looks at. A robot without a chosen kit holds back
// nobody, since its kit is drawn around the chosen ones.
export const kitSeats = ({ kit, others }) =>
  [{ id: practiceSeat, plays: "human", kit }, ...others].map((o) => ({
    ...{ id: o.id, team: teamOf(o.id), ...firstKit, ...o.kit },
    ready: !!o.kit && o.plays !== "none",
  }));

// Drops the kits that a change has ruled out. The player's own choice comes
// first, and only loses a utility the mode has no use for.
function fitKits(mode, kit, others) {
  const own = utilityProblem(kit.utility, mode)
    ? { ...kit, utility: freeUtilities(mode)[0] }
    : kit;
  const taken = [{ seat: practiceSeat, team: teamOf(practiceSeat), ...own }];
  return {
    kit: own,
    others: others.map(({ kit: theirs, ...o }) => {
      if (!theirs || o.plays === "none") return o;
      const team = teamOf(o.id);
      const mates = taken.filter((mate) => mate.team === team);
      if (kitProblem(theirs, mates, null, mode)) return o;
      taken.push({ seat: o.id, team, ...theirs });
      return { ...o, kit: theirs };
    }),
  };
}

// A setup with some of it changed, and the rest made to fit.
export function changeSetup(setup, change) {
  const next = { ...setup, ...change };
  const { mode } = next.board;
  const teamSize = sizeOn(next.board, next.teamSize);
  const crew = crewFor(mode, teamSize, next.others);
  return { ...next, teamSize, ...fitKits(mode, next.kit, crew) };
}

// A duel, which is the quickest way into a match.
export const firstSetup = () =>
  changeSetup(
    { board: presetArena("hill", 1), teamSize: 1, kit: firstKit, others: [] },
    {},
  );

// What createPractice takes.
export const roomSetup = ({ board, teamSize, kit, others }) => ({
  ...{ mode: board.mode, teamSize, map: board, kit, others },
});
export function pageSetup(
  { teamSize, map, kit, others },
  { customBoard = false } = {},
) {
  return { board: map, teamSize, customBoard, kit, others };
}
// A setup from outside, through the validators of a room.
export function checkSetup(setup) {
  const read = readSetup(roomSetup(setup));
  const seats = kitSeats(read);
  for (const { id, kit } of read.others) {
    if (!kit) continue;
    const mates = seats
      .filter((a) => a.ready && a.id !== id && a.team === teamOf(id))
      .map((a) => ({ ...a, seat: a.id }));
    const problem = kitProblem(kit, mates, null, read.mode);
    if (problem) throw Error(problem);
  }
  const problem = utilityProblem(read.kit.utility, read.mode);
  if (problem) throw Error(problem);
  return pageSetup(read, setup);
}

const mapKeys = {
  recipe: "recipe",
  size: "size",
  cover: "density",
  theme: "theme",
  seed: "seed",
};
const drawMap = ({ mode, recipe, size, density, theme, seed }) =>
  makeArena(newMap({ mode, recipe, size, density, theme, seed }));

// A setup as the query of a link, or null for a map that no seed draws, such as
// one painted by hand. A seat reads "still" or "computer,Dusty,Glock,Bubble".
export function linkQuery({ board, teamSize, kit, others }) {
  if (drawMap(board).hash !== board.hash) return null;
  const query = new URLSearchParams({
    mode: board.mode,
    players: rosterFor(board.mode, teamSize).length,
  });
  for (const [key, field] of Object.entries(mapKeys))
    if (board[field] !== undefined) query.set(key, board[field]);
  const words = ({ bot, weapon, utility }) => [bot, weapon, utility].join();
  query.set("kit", words(kit));
  // The seats that differ from what the first other robot does.
  const usual = others[0].plays;
  query.set("others", usual);
  for (const { id, plays, kit } of others)
    if (kit || plays !== usual)
      query.set(id, plays + (kit ? "," + words(kit) : ""));
  return query;
}

function readKit([bot, weapon, utility]) {
  try {
    return requireKit({ bot, weapon, utility });
  } catch {
    // The full answer lists every kit there is, for agents.
    throw Error(
      chosenBot({ bot }).refused ?? "It names gear that does not exist.",
    );
  }
}
const maxSeed = 0xffffffff;
const anyOf = new Intl.ListFormat("en-GB", { type: "disjunction" });
// The setup a link asks for, or null if it asks for none. What it leaves out
// stays at its default. `others` is what every seat it doesn't name does.
export function readLink(query) {
  const get = (key) => query.get(key) ?? undefined;
  const seats = [...query.keys()].filter((key) => /^[A-L]\d$/.test(key));
  if (
    !["mode", "players", "kit", "others", ...Object.keys(mapKeys)].some((key) =>
      query.has(key),
    ) &&
    !seats.length
  )
    return null;
  const mode = get("mode") ?? "hill";
  if (!Object.hasOwn(matchModes, mode)) throw Error("It names no known mode.");
  const asksSize = query.has("players");
  const counts = [
    ...new Set(sizesFor(mode).map((size) => rosterFor(mode, size).length)),
  ];
  if (asksSize && !counts.includes(Number(get("players"))))
    throw Error(
      `${matchModes[mode]} takes ${counts.length > 3 ? `${counts[0]} to ${counts.at(-1)}` : anyOf.format(counts.map(String))} players.`,
    );
  const seed = Number(get("seed") || NaN);
  if (
    query.has("seed") &&
    !(Number.isInteger(seed) && seed >= 0 && seed <= maxSeed)
  )
    throw Error(`The map seed must be a whole number from 0 to ${maxSeed}.`);
  const wanted = asksSize
    ? sizeFor(mode, Number(get("players")))
    : mode === "hill"
      ? 1
      : teamSizeOf({ mode });
  const recipe = get("recipe");
  if (recipe && !Object.hasOwn(recipes, recipe))
    throw Error("It names no known recipe.");
  const given = Object.fromEntries(
    Object.entries(mapKeys)
      .filter(([key]) => query.has(key))
      .map(([key, field]) => [field, key === "seed" ? seed : get(key)]),
  );
  const preset = presetArena(mode, wanted, recipe);
  const board = Object.keys(given).length
    ? drawMap({
        ...{ mode, recipe: preset.recipe, size: preset.size },
        ...{ seed: preset.seed, ...given },
      })
    : preset;
  // Without a number of players, a map too big for a duel is played 2v2.
  const teamSize = asksSize ? wanted : sizeOn(board, wanted);
  const asked = (id) => {
    const [plays, ...kit] = (get(id) ?? get("others") ?? "computer").split(",");
    if (!Object.hasOwn(seatPlays, plays))
      throw Error("Choose computer, still or none for each robot.");
    return { id, plays, ...(kit.length && { kit: readKit(kit) }) };
  };
  const ids = rosterFor(mode, teamSize).filter((id) => id !== practiceSeat);
  if (seats.some((id) => !ids.includes(id)))
    throw Error("It names a robot that is not in this match.");
  return checkSetup({
    ...{ board, teamSize, others: ids.map(asked) },
    kit: query.has("kit") ? readKit(get("kit").split(",")) : firstKit,
  });
}
