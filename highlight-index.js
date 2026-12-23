import { isFeature } from "./highlight-picks.js";
import { topPlays, weighPlay } from "./top-plays.js";

// Only the publication date and numeric clip boundaries are needed to
// schedule a daily show. Dialogue stays in the recording.
const isoDay = (time) => new Date(time).toISOString().slice(0, 10);
export function validDay(day) {
  if (typeof day !== "string" || !/^\d{4}-\d\d-\d\d$/.test(day)) return false;
  const time = Date.parse(day);
  return Number.isFinite(time) && isoDay(time) === day;
}

export const highlightSchema = `
 CREATE INDEX IF NOT EXISTS broadcast_dates ON posts(created DESC,id DESC)
 WHERE json_extract(card,'$.auto')=1;
 CREATE TABLE IF NOT EXISTS highlights(id TEXT PRIMARY KEY, picks TEXT NOT NULL);
`;

export function dailyShow(sql, day) {
  const nearest = (filter, order, ...args) => {
    const row = sql
      .exec(
        `SELECT created FROM posts WHERE json_extract(card,'$.auto')=1 ${filter}
    ORDER BY created ${order} LIMIT 1`,
        ...args,
      )
      .toArray()[0];
    return row ? isoDay(row.created) : null;
  };
  day ??= nearest("", "DESC");
  if (!day) return { day: null, earlier: null, later: null, matches: [] };
  const from = Date.parse(day),
    until = from + 86400000;
  const matches = [];
  for (const { id, picks, facts } of sql.exec(
    `SELECT p.id,h.picks,f.facts FROM posts p LEFT JOIN highlights h ON p.id=h.id
    LEFT JOIN match_facts f ON p.id=f.id
    WHERE json_extract(p.card,'$.auto')=1 AND p.created>=? AND p.created<?
    ORDER BY p.created DESC,p.id DESC`,
    from,
    until,
  )) {
    // null means an older listing with no index yet. [] is a reviewed match.
    const weigh = (clip) => {
      try {
        return weighPlay(clip, JSON.parse(facts));
      } catch {
        // Without readable facts the move is all there is to rate.
        return weighPlay(clip);
      }
    };
    matches.push({
      id,
      picks: picks === null ? null : JSON.parse(picks).map(weigh),
    });
  }
  return {
    day,
    earlier: nearest("AND created<?", "DESC", from),
    later: nearest("AND created>=?", "ASC", until),
    matches,
  };
}

// Some days have broadcasts without any qualifying plays. The newest
// indexed clip determines which day's show to open unless a date was chosen.
function latestFeaturedDay(sql) {
  for (const { created, picks } of sql.exec(
    `SELECT p.created,h.picks FROM posts p JOIN highlights h ON p.id=h.id
    WHERE json_extract(p.card,'$.auto')=1 AND json_extract(h.picks,'$[0].round') IS NOT NULL
    ORDER BY p.created DESC,p.id DESC`,
  ))
    if (JSON.parse(picks).some(isFeature)) return isoDay(created);
  return null;
}

// Use the daily reel's tie order and variety rules across the entire day,
// independent of which 12 matches the viewer sees in the gallery.
export function featuredClips(sql, day) {
  day ??= latestFeaturedDay(sql);
  if (!day) return { day: null, earlier: null, later: null, clips: [] };
  const { earlier, later, matches } = dailyShow(sql, day);
  const pool = [];
  for (const { id, picks } of matches)
    for (const clip of picks ?? [])
      if (clip.round && isFeature(clip)) pool.push({ url: id, clip });
  const clips = topPlays(pool).map(({ url: id, clip }) => ({ id, clip }));
  if (clips.length) {
    const labels = new Map();
    for (const { id, goal, layout } of sql.exec(
      `SELECT id,json_extract(card,'$.goal') AS goal,json_extract(card,'$.layout') AS layout
      FROM posts WHERE id IN (SELECT value FROM json_each(?))`,
      JSON.stringify(clips.map((c) => c.id)),
    ))
      labels.set(id, { goal, layout });
    for (const item of clips) Object.assign(item, labels.get(item.id));
  }
  return { day, earlier, later, clips };
}

// Reuse the listing's visibility, reactions and stable pagination. Older
// listings only have day ranks, so backfill their cards in bounded batches.
export function unindexed(sql, limit) {
  return sql
    .exec(
      `SELECT p.id FROM posts p LEFT JOIN highlights h ON p.id=h.id
    WHERE json_extract(p.card,'$.auto')=1 AND
      (h.picks IS NULL OR (h.picks <> '[]' AND json_extract(h.picks,'$[0].round') IS NULL))
    ORDER BY p.created DESC,p.id DESC LIMIT ?`,
      limit,
    )
    .toArray()
    .map((row) => row.id);
}

// The clips of one match, or null before the index has seen it.
export function savedPicks(sql, id) {
  const [row] = sql
    .exec("SELECT picks FROM highlights WHERE id = ? AND json_valid(picks)", id)
    .toArray();
  return row ? JSON.parse(row.picks) : null;
}

export function storeFeatures(sql, id, clips, replace = true) {
  // An unlisted match can never be re-listed by a delayed model response.
  sql.exec(
    `INSERT INTO highlights(id,picks)
    SELECT id, ? FROM posts WHERE id=? AND json_extract(card,'$.auto')=1
    ON CONFLICT(id) DO UPDATE SET picks=excluded.picks
    ${replace ? "" : "WHERE json_extract(highlights.picks,'$[0].round') IS NULL"}`,
    JSON.stringify(clips),
    id,
  );
}
