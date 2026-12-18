// Persistent SQLite index of generated Parcel Center segments inside
// CommunityIndex. Segments are generated once per qualifying match and read
// without model calls on playback.
import { validDay } from "./highlight-index.js";
import {
  MAX_SHOW_SEGMENTS,
  SEGMENT_VERSION,
  selectShow,
} from "./parcel-segment.js";

export const parcelSchema = `
  CREATE TABLE IF NOT EXISTS segments (
    id TEXT PRIMARY KEY,
    day TEXT NOT NULL,
    created INTEGER NOT NULL,
    score INTEGER NOT NULL,
    category TEXT NOT NULL,
    segment TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS segment_days
    ON segments(day DESC, score DESC, created DESC, id DESC);
  CREATE TABLE IF NOT EXISTS segment_skips (id TEXT PRIMARY KEY);
`;

export function storeSegment(sql, segment, replace = true) {
  if (!segment?.id || !validDay(segment.day)) return false;
  // Never list a segment whose source post is absent or not an auto Arena replay.
  const conflict = replace
    ? "UPDATE SET day=excluded.day, created=excluded.created, score=excluded.score, category=excluded.category, segment=excluded.segment"
    : `UPDATE SET day=excluded.day, created=excluded.created, score=excluded.score, category=excluded.category, segment=excluded.segment WHERE COALESCE(json_extract(segments.segment, '$.version'), 1) < ${SEGMENT_VERSION} AND COALESCE(json_extract(segments.segment, '$.aiScripted'), 0) = 0`;
  sql.exec(
    `INSERT INTO segments(id, day, created, score, category, segment)
     SELECT id, ?, ?, ?, ?, ?
     FROM posts WHERE id = ? AND json_extract(card, '$.auto') = 1
     ON CONFLICT(id) DO ${conflict}`,
    segment.day,
    segment.created,
    segment.score,
    segment.category,
    JSON.stringify(segment),
    segment.id,
  );
  sql.exec("DELETE FROM segment_skips WHERE id = ?", segment.id);
  return true;
}

export function skipSegment(sql, id) {
  sql.exec("INSERT OR IGNORE INTO segment_skips(id) VALUES (?)", id);
}

export function unbuiltSegments(sql, limit) {
  return sql
    .exec(
      `SELECT p.id, p.created FROM posts p
       LEFT JOIN segments s ON s.id = p.id
       LEFT JOIN segment_skips k ON k.id = p.id
       WHERE json_extract(p.card, '$.auto') = 1
         AND k.id IS NULL
         AND (
           s.id IS NULL OR (
             COALESCE(json_extract(s.segment, '$.version'), 1) < ?
             AND COALESCE(json_extract(s.segment, '$.aiScripted'), 0) = 0
           )
         )
       ORDER BY p.created DESC, p.id DESC
       LIMIT ?`,
      SEGMENT_VERSION,
      limit,
    )
    .toArray()
    .map(({ id, created }) => ({ id, created }));
}

export function parcelSegmentById(sql, id) {
  const row = sql
    .exec(
      `SELECT s.segment FROM segments s
       JOIN posts p ON p.id = s.id
       WHERE s.id = ? AND json_extract(p.card, '$.auto') = 1`,
      id,
    )
    .toArray()[0];
  return row ? JSON.parse(row.segment) : null;
}

export function parcelDays(sql, limit = 30) {
  return sql
    .exec(
      `SELECT s.day, COUNT(*) AS count
       FROM segments s
       JOIN posts p ON p.id = s.id
       WHERE json_extract(p.card, '$.auto') = 1
       GROUP BY s.day
       ORDER BY s.day DESC
       LIMIT ?`,
      limit,
    )
    .toArray()
    .map(({ day, count }) => ({ day, count: Number(count) }));
}

export function parcelDay(sql, day) {
  const nearest = (filter, order, ...args) => {
    const row = sql
      .exec(
        `SELECT s.day FROM segments s
         JOIN posts p ON p.id = s.id
         WHERE json_extract(p.card, '$.auto') = 1 ${filter}
         ORDER BY s.day ${order}
         LIMIT 1`,
        ...args,
      )
      .toArray()[0];
    return row ? row.day : null;
  };

  day ??= nearest("", "DESC");
  const days = parcelDays(sql, 24);
  if (!day) {
    return {
      day: null,
      earlier: null,
      later: null,
      days,
      totalMatches: 0,
      segments: [],
      showIds: [],
    };
  }

  const from = Date.parse(day + "T00:00:00Z");
  const until = from + 86400000;
  const totalMatches = Number(
    sql
      .exec(
        `SELECT COUNT(*) AS n FROM posts
         WHERE json_extract(card, '$.auto') = 1
           AND created >= ? AND created < ?`,
        from,
        until,
      )
      .toArray()[0]?.n ?? 0,
  );

  const segments = sql
    .exec(
      `SELECT s.segment FROM segments s
       JOIN posts p ON p.id = s.id
       WHERE json_extract(p.card, '$.auto') = 1 AND s.day = ?
       ORDER BY s.score DESC, s.created DESC, s.id DESC`,
      day,
    )
    .toArray()
    .map((row) => JSON.parse(row.segment));

  const showIds = selectShow(segments, MAX_SHOW_SEGMENTS).map((s) => s.id);
  return {
    day,
    earlier: nearest("AND s.day < ?", "DESC", day),
    later: nearest("AND s.day > ?", "ASC", day),
    days,
    totalMatches,
    segments,
    showIds,
  };
}
