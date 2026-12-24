import { modelLabel } from "./arena-public.js";
import { matchModes as modes } from "./arenas.js";
import { goals } from "./game.js";
import { validDay } from "./highlight-index.js";
import { clipSpellings } from "./highlight-picks.js";
import { splitName } from "./model-names.js";

const pageSize = 12;
export const fold = (text) => text.trim().normalize("NFKC").toLowerCase();

export function communityQuery(params) {
  const kind = params.get("kind") ?? "replay";
  const sort = params.get("sort") ?? "new";
  const q = fold(params.get("q") ?? "");
  if (
    !["map", "replay", "highlight"].includes(kind) ||
    !["new", "old", "top"].includes(sort) ||
    q.length > 120
  )
    return null;
  const query = { kind, sort, q };
  if (kind === "highlight" && params.has("day")) {
    const day = params.get("day");
    if (!validDay(day)) return null;
    query.day = day;
  }
  if (kind === "replay") {
    const players = params.get("players");
    const mode = params.get("mode");
    const family = params.get("family")?.trim();
    if (players && !["solo", "multi"].includes(players)) return null;
    if (mode && !Object.hasOwn(modes, mode) && !goals.includes(mode))
      return null;
    if (family && (family.length > 120 || /\p{Cc}/u.test(family))) return null;
    if (players) query.players = players;
    if (mode) query.mode = mode;
    if (family) query.family = family;
  }
  const cursor = params.get("cursor");
  if (!cursor) return query;
  const match = /^(\d{1,15})-(\d{1,15})-([0-9a-f]{32})$/.exec(cursor);
  if (!match) return null;
  const [, likes, created, id] = match;
  query.after = { likes: +likes, created: +created, id };
  return query;
}

// Early cards kept only display labels. Use the ladder's vendor and runner
// aliases and known archive prefixes. Keep unknown registry names intact.
function legacyFamily(label) {
  const [name] = splitName(label, "");
  return (
    ["Amazon", "Qwen", "Thinking Machines"].find((family) =>
      fold(name).startsWith(fold(family) + " "),
    ) ?? name
  );
}

const familyPath =
  "CASE WHEN json_type(card,'$.families') IS NULL THEN '$.models' ELSE '$.families' END";

// Normalize distinct labels once for the full facet list. Match exact raw
// values in SQLite before pagination. Prefixes and SQL patterns cannot turn
// one family into another, even in the presence of underscores or pluses.
function familyOptions(sql, family) {
  const names = new Map();
  const matched = { models: [], families: [] };
  const filter = family && fold(family);
  for (const { field, label } of sql.exec(
    `SELECT DISTINCT ${familyPath} AS field,m.value AS label
     FROM posts, json_each(card,${familyPath}) m
     WHERE json_extract(card,'$.auto')=1 AND m.type='text'
     ORDER BY label`,
  )) {
    const name = field === "$.models" ? legacyFamily(label) : label;
    const key = fold(name);
    if (!names.has(key)) names.set(key, name);
    if (key === filter) matched[field.slice(2)].push(label);
  }
  return {
    families: [...names.values()].sort((a, b) => a.localeCompare(b)),
    matched,
  };
}

export function browsePosts(
  sql,
  { kind, sort, q, after, players, mode, family },
) {
  const clips = kind === "highlight";
  const top = sort === "top";
  const old = sort === "old";
  const order = top
    ? "likes DESC, created DESC, id DESC"
    : old
      ? "created ASC, id ASC"
      : "created DESC, id DESC";
  const filters = [],
    args = [];
  if (clips)
    filters.push(
      "json_extract(card,'$.auto')=1 AND json_extract(picks,'$[0].round') IS NOT NULL",
    );
  let families;
  if (kind === "replay") {
    if (players)
      filters.push(
        players === "solo"
          ? "json_extract(card,'$.board.mode') IS NULL"
          : "json_extract(card,'$.board.mode') IS NOT NULL",
      );
    if (mode) {
      filters.push(
        "coalesce(json_extract(card,'$.board.mode'),json_extract(card,'$.goal'))=?",
      );
      args.push(mode);
    }
    if (!after || family) {
      const options = familyOptions(sql, family);
      if (!after) families = options.families;
      if (family) {
        filters.push(`json_extract(card,'$.auto')=1 AND EXISTS (
          SELECT 1 FROM json_each(card,${familyPath}) m
          WHERE m.value IN (SELECT value FROM json_each(?,${familyPath})))`);
        args.push(JSON.stringify(options.matched));
      }
    }
  }
  if (after) {
    filters.push(
      top
        ? "(likes, created, id) < (?, ?, ?)"
        : old
          ? "(created, id) > (?, ?)"
          : "(created, id) < (?, ?)",
    );
    if (top) args.push(after.likes);
    args.push(after.created, after.id);
  }
  if (q) {
    filters.push(
      clips
        ? "(instr(keywords, ?) > 0 OR EXISTS (SELECT 1 FROM json_each(picks) clip, json_each(?) q WHERE instr(lower(json_extract(clip.value,'$.category') || ' ' || json_extract(clip.value,'$.title')),q.value) > 0))"
        : "instr(keywords, ?) > 0",
    );
    args.push(q);
    if (clips) args.push(JSON.stringify(clipSpellings(q)));
  }
  const where = filters.length ? "WHERE " + filters.join(" AND ") : "";
  const source = clips ? "posts JOIN highlights USING(id)" : "posts";
  const rows = sql
    .exec(
      `SELECT id, created, likes, card ${clips ? ",picks" : ""} FROM ${source} ${where} ORDER BY ${order} LIMIT ?`,
      ...args,
      pageSize + 1,
    )
    .toArray();
  const more = rows.length > pageSize;
  if (more) rows.pop();
  const tail = rows.at(-1);
  return {
    ...(families && { families }),
    items: rows.map(({ created, likes, card, picks }) => {
      const item = JSON.parse(card);
      if (item.auto && item.models)
        item.models = item.models.map((family) => modelLabel({ family }));
      return {
        ...item,
        created,
        likes,
        ...(clips && { kind: "highlight", clips: JSON.parse(picks) }),
      };
    }),
    next: more ? [tail.likes, tail.created, tail.id].join("-") : null,
  };
}
