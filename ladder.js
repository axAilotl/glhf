import {
  normalizeName,
  splitNameV2,
  splitNameV3,
  splitNameV4,
  splitNameV5,
  splitNameV6,
  splitNameV7,
} from "./model-names.js";
// The declared tier seeds a model's first games. Its public key deliberately
// excludes tier, so relabelling an existing version cannot reset its rating.
export const modelRankMinimum = 10;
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

export function profile(input) {
  if (input?.slug !== undefined) {
    const slug = label(input.slug, 112);
    if (!slug || /\s/.test(slug))
      throw Error("Supply the exact public model slug.");
    const [family, version] = normalizeName(slug, "");
    return normalizedProfile(
      { family, version, tier: input.tier },
      normalizeName,
    );
  }
  return normalizedProfile(input, normalizeName);
}
// Historic games can predate even the first alias migration, which did
// not rewrite their model keys. Re-derive the identity v1 scored.
export const v1ModelKey = (input) => normalizedProfile(input, splitNameV2).key;
// The identity before provider routes such as z-ai and openrouter were joined.
export const v2ModelKey = (input) =>
  normalizedProfile(input, (family, version) =>
    normalizeName(family, version, splitNameV2),
  ).key;
// The identity before a leading v on the version number was dropped.
export const v3ModelKey = (input) =>
  normalizedProfile(input, (family, version) =>
    normalizeName(family, version, splitNameV3),
  ).key;

export const v4ModelKey = (input) =>
  normalizedProfile(input, (family, version) =>
    normalizeName(family, version, splitNameV4),
  ).key;
// The identity before separated minor versions such as sonnet-5-5 joined.
export const v5ModelKey = (input) =>
  normalizedProfile(input, (family, version) =>
    normalizeName(family, version, splitNameV5),
  ).key;

export const v6ModelKey = (input) =>
  normalizedProfile(input, (family, version) =>
    normalizeName(family, version, splitNameV6),
  ).key;

export const v7ModelKey = (input) =>
  normalizedProfile(input, (family, version) =>
    normalizeName(family, version, splitNameV7),
  ).key;

export function recordedProfile(input) {
  const declared = declaration(input);
  // Accept only a derived identity. Preserve a recording's original label
  // and key, including those from before release names were inferred.
  if (input.key === declared.key) return declared;
  return input.key === profile(declared).key ||
    input.key === v1ModelKey(declared) ||
    input.key === v2ModelKey(declared) ||
    input.key === v3ModelKey(declared) ||
    input.key === v4ModelKey(declared) ||
    input.key === v5ModelKey(declared) ||
    input.key === v6ModelKey(declared) ||
    input.key === v7ModelKey(declared)
    ? { ...declared, key: input.key }
    : declared;
}

const ratingOf = (p) => p.rating ?? startingRating(p.model.tier);
const average = (team, metric) =>
  team.reduce((n, p) => n + metric(p), 0) / team.length;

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
