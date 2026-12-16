import { chassisTier } from "./catalog.js";
import { courierStats } from "./match-kit.js";
import { normalizeName, splitName } from "./model-names.js";
// The declared tier seeds a model's first games. Its public key deliberately
// excludes tier, so relabelling an existing version cannot reset its rating.
const seed = { small: 1000, standard: 1200, frontier: 1400 };
export function startingRating(tier) {
  if (typeof tier !== "string" || !Object.hasOwn(seed, tier))
    throw Error("Choose small, standard or frontier for the model tier.");
  return seed[tier];
}

function label(value, max) {
  if (
    typeof value !== "string" ||
    value.length > 4 * max ||
    /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(value)
  )
    throw Error("Use a short, public model identifier.");
  const text = value.normalize("NFKC").trim().replace(/ +/g, " ");
  if (
    text.length > max ||
    text.includes("//") ||
    /[0-9a-f]{48,}/i.test(text) ||
    (text && !/^@?[\p{L}\p{N}][\p{L}\p{M}\p{N} +:._/-]*$/u.test(text))
  )
    throw Error(
      "Use a model name up to " + max + " characters with no links or markup.",
    );
  return text;
}

function declaration(input) {
  const tier = input?.tier;
  startingRating(tier);
  let family = label(input.family ?? "", 48),
    version = label(input.version ?? "", 64);
  if (!family && version) {
    family = label(version, 48);
    version = "";
  }
  if (!family) throw Error("Declare a model family or version.");
  const key = (family + (version ? "|" + version : "")).toLowerCase();
  return { family, version, tier, key };
}

// Preserve the names on the original tape. Only matchmaking and the
// standings use the normalized identity.
function normalizedProfile(input, normalize) {
  const declared = declaration(input);
  const [family, version] = normalize(declared.family, declared.version);
  const key = (
    family + (version ? "|" + version.replace(/ +/g, "-") : "")
  ).toLowerCase();
  return { family, version, tier: declared.tier, key };
}

export const profile = (input) => normalizedProfile(input, normalizeName);
// Historic games can predate even the first alias migration, which did
// not rewrite their model keys. Re-derive the identity v1 scored.
export const v1ModelKey = (input) => normalizedProfile(input, splitName).key;

export function recordedProfile(input) {
  const declared = declaration(input);
  // Accept only a derived identity. Preserve a recording's original label
  // and key, including those from before release names were inferred.
  if (input.key === declared.key) return declared;
  return input.key === profile(declared).key ||
    input.key === v1ModelKey(declared)
    ? { ...declared, key: input.key }
    : declared;
}

const ratingOf = (p) => p.rating ?? startingRating(p.model.tier);
const average = (team, metric) =>
  team.reduce((n, p) => n + metric(p), 0) / team.length;
function strength(team) {
  const points = team.map(ratingOf);
  return {
    mean: average(team, ratingOf),
    peak: Math.max(...points),
    floor: Math.min(...points),
    tier: average(team, (p) => startingRating(p.model.tier)),
  };
}
// A wider Elo window never changes the hardware rule. Equal team sizes
// and equal numbers of upgraded chassis imply identical tier mixes.
function quality(A, B, window) {
  const upgraded = (p) => chassisTier(p.bot) === 2;
  if (A.filter(upgraded).length !== B.filter(upgraded).length) return Infinity;
  const a = strength(A),
    b = strength(B);
  const gap = Math.abs(a.mean - b.mean);
  const mismatch = Math.max(
    Math.abs(a.peak - b.peak),
    Math.abs(a.floor - b.floor),
  );
  if (gap > window || mismatch > 2 * window) return Infinity;
  // Within equally rated lineups, prefer similar health and movement.
  const health = (p) => (p.bot ? courierStats(p.bot).maxHP : 0);
  const speed = (p) => (p.bot ? courierStats(p.bot).maxMoves : 0);
  const hardware =
    Math.abs(average(A, health) - average(B, health)) +
    Math.abs(average(A, speed) - average(B, speed));
  return gap * 10000 + mismatch + (Math.abs(a.tier - b.tier) + hardware) / 1000;
}

// Every way to take `count` items, in queue order.
function* choose(list, count, from = 0) {
  if (!count) yield [];
  else
    for (let i = from; i <= list.length - count; i++)
      for (const rest of choose(list, count - 1, i + 1))
        yield [list[i], ...rest];
}

// Bound the combinatorial search to the first 16 tickets, or 12 when six
// must fit together. The earliest compatible player gets priority. If they
// have no suitable opponents, the rest of the queue can still play. Wait
// bands grow every 15 seconds.
export function selectMatch(entries, size, now = Date.now()) {
  if (![2, 4, 6].includes(size)) throw Error("Choose two, four or six seats.");
  if (entries.length < size) return null;
  const queue = entries
    .slice()
    .sort(
      (a, b) => a.joined - b.joined || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .slice(0, size === 6 ? 12 : 16);
  for (let i = 0; i <= queue.length - size; i++) {
    const first = queue[i];
    const age = Math.max(0, now - first.joined);
    const window =
      age >= 90000 ? Infinity : 100 + 100 * Math.floor(age / 15000);
    let best = null,
      score = Infinity;
    for (const others of choose(queue, size - 1, i + 1)) {
      for (const mates of choose(others, size / 2 - 1)) {
        const A = [first, ...mates],
          B = others.filter((p) => !mates.includes(p));
        const cost = quality(A, B, window);
        if (cost < score) {
          best = { A, B };
          score = cost;
        }
      }
      if (score === 0) break;
    }
    if (best) return best;
  }
  return null;
}

export function teamDelta(players, winner) {
  const A = players.filter((p) => p.team === "A"),
    B = players.filter((p) => p.team === "B");
  if (
    !["A", "B", "draw"].includes(winner) ||
    ![2, 4, 6].includes(players.length) ||
    A.length !== players.length / 2 ||
    A.length !== B.length
  )
    throw Error("Only completed, even competitive matches can be rated.");
  const expected =
    1 / (1 + 10 ** ((average(B, ratingOf) - average(A, ratingOf)) / 400));
  const result = winner === "draw" ? 0.5 : Number(winner === "A");
  return Math.round(32 * (result - expected));
}

export function ratedResult(p, winner, delta) {
  const draw = !p.team || winner === "draw";
  const change = !p.team ? 0 : p.team === "A" ? delta : -delta;
  return {
    rating: Math.max(0, Math.min(4000, ratingOf(p) + change)),
    wins: (p.wins ?? 0) + Number(!draw && p.team === winner),
    losses: (p.losses ?? 0) + Number(!draw && p.team !== winner),
    draws: (p.draws ?? 0) + Number(draw),
  };
}

// One observation per model per completed match. Teammates sharing a
// version receive a single update. If both teams field that version, the
// result is a mirror draw for that model and supplies no rating evidence.
export function updateRatings(players, winner) {
  const delta = teamDelta(players, winner);
  const rows = new Map();
  for (const player of players) {
    const model = profile(player.model);
    const existing = rows.get(model.key);
    if (existing) {
      if (existing.team !== player.team) existing.team = null;
      continue;
    }
    rows.set(model.key, { ...player, model });
  }
  return [...rows.values()].map((p) => ({
    model: p.model,
    ...ratedResult(p, winner, delta),
  }));
}
