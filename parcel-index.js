// The SQLite index behind Parcel Center, inside CommunityIndex. Every public
// Arena match leaves one row of facts, the cut of its deciding play and, if it
// had a standout play, a segment. A day's show is composed from those rows
// when it is asked for, without opening a recording or calling a model.
import { validDay } from "./highlight-index.js";
import { FACTS_VERSION, matchFacts } from "./match-facts.js";
import {
  SEGMENT_VERSION,
  draftDecider,
  draftSegment,
} from "./parcel-segment.js";
import { isRumble } from "./modes/scenarios.js";
import { composeShow, rehearse } from "./parcel-show.js";
import { storylines } from "./storylines.js";

const dayMs = 86400000;
// How far back a run, a series or a build's record is read. Beyond this the
// desk stops claiming that something never happened before.
const historyLimit = 600;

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
  CREATE TABLE IF NOT EXISTS match_facts (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    version INTEGER NOT NULL,
    facts TEXT,
    cut TEXT,
    script TEXT
  );
  CREATE INDEX IF NOT EXISTS facts_order ON match_facts(at DESC, id DESC);
`;

// What the daily show keeps of every match, with or without a highlight. Its
// stories, records and score lines are about two sides, so a rumble stays out of
// them. Empty facts are how a row is left out, and nothing else changes for it.
export function showRecord(tape, created) {
  if (isRumble(tape.initial.board.mode)) return { facts: null, cut: null };
  const facts = matchFacts(tape, created);
  return { facts, cut: facts && draftDecider(tape, facts, created) };
}

// The same for a saved recording, with the segment of its best play. `picks` is
// what the highlight index has, with the line an editor chose, so a rebuilt
// segment shows the play its link has always shown. A recording that can't be
// read won't be any better next time. It gets empty facts, which every reader
// leaves out like any other damaged row, and the archive job goes on.
export function archiveRecord(text, { id, created, picks }) {
  try {
    const { auto, data } = JSON.parse(text);
    if (!auto) return { facts: null, cut: null, segment: null };
    return {
      ...showRecord(data, created),
      segment: draftSegment(data, picks, created),
    };
  } catch (e) {
    console.error("Parcel Center can't read recording", id, e.message);
    return { facts: {}, cut: null, segment: null };
  }
}

// Whether a saved segment is due for a rebuild. One with an AI script keeps the
// play it was written for. `checked` marks a row that a rebuild had nothing for.
const due = (table) => {
  const read = (key, or) =>
    `COALESCE(json_extract(${table}.segment, '$.${key}'), ${or})`;
  return `CASE WHEN ${table}.segment IS NULL THEN 0
    WHEN NOT json_valid(${table}.segment) THEN 1
    ELSE MAX(${read("version", 1)}, ${read("checked", 0)}) < ${SEGMENT_VERSION}
      AND ${read("aiScripted", 0)} = 0 END`;
};

// Everything the archive job found out about one match.
export function storeArchive(sql, id, { facts, cut, segment }) {
  storeFacts(sql, id, facts, cut);
  if (segment) return storeSegment(sql, segment, false);
  // The old segment still plays, and its link is out there. A damaged one
  // plays nowhere.
  sql.exec("DELETE FROM segments WHERE id = ? AND NOT json_valid(segment)", id);
  sql.exec(
    `UPDATE segments SET segment = json_set(segment, '$.checked', ${SEGMENT_VERSION})
     WHERE id = ? AND ${due("segments")}`,
    id,
  );
}

export function storeSegment(sql, segment, replace = true) {
  if (!segment?.id || !validDay(segment.day)) return false;
  // Never list a segment whose source post is absent or not an auto Arena replay.
  const conflict = replace
    ? "UPDATE SET day=excluded.day, created=excluded.created, score=excluded.score, category=excluded.category, segment=excluded.segment"
    : `UPDATE SET day=excluded.day, created=excluded.created, score=excluded.score, category=excluded.category, segment=excluded.segment WHERE ${due("segments")}`;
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
  return true;
}

// The post's own publication time dates the match, so a rebuilt row keeps its
// place. A row without facts marks a recording that has no finished match.
export function storeFacts(sql, id, facts, cut) {
  sql.exec(
    `INSERT INTO match_facts(id, at, version, facts, cut)
     SELECT id, created, ?, ?, ?
     FROM posts WHERE id = ? AND json_extract(card, '$.auto') = 1
     ON CONFLICT(id) DO UPDATE SET
       version=excluded.version, facts=excluded.facts, cut=excluded.cut`,
    FACTS_VERSION,
    facts && JSON.stringify(facts),
    cut && JSON.stringify(cut),
    id,
  );
}

export function storeScript(sql, id, script) {
  sql.exec(
    "UPDATE match_facts SET script = ? WHERE id = ?",
    JSON.stringify(script),
    id,
  );
}

export function unbuiltMatches(sql, limit) {
  return sql
    .exec(
      `SELECT p.id, p.created FROM posts p
       LEFT JOIN match_facts f ON f.id = p.id
       LEFT JOIN segments s ON s.id = p.id
       WHERE json_extract(p.card, '$.auto') = 1
         AND (f.version IS NULL OR f.version < ? OR ${due("s")})
       ORDER BY p.created DESC, p.id DESC
       LIMIT ?`,
      FACTS_VERSION,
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
  return row ? readRow(id, () => JSON.parse(row.segment)) : null;
}

// One damaged row must not take a day off the air. It is logged and left out.
function readRow(id, read) {
  try {
    return read();
  } catch (e) {
    console.error("Parcel Center left out match", id, e.message);
    return null;
  }
}

const listed = `FROM match_facts f JOIN posts p ON p.id = f.id
  WHERE f.facts IS NOT NULL AND f.version = ${FACTS_VERSION} AND json_extract(p.card, '$.auto') = 1`;
const readFacts = ({ at, facts }) => ({ ...JSON.parse(facts), at });

export function parcelDays(sql, limit = 30) {
  return sql
    .exec(
      `SELECT date(f.at / 1000, 'unixepoch') AS day, COUNT(*) AS count ${listed}
       GROUP BY day ORDER BY day DESC LIMIT ?`,
      limit,
    )
    .toArray()
    .map(({ day, count }) => ({ day, count: Number(count) }));
}

// Matches before a moment, or null while some of them have no facts yet.
function historyBefore(sql, time) {
  const gap = sql
    .exec(
      `SELECT 1 FROM posts p LEFT JOIN match_facts f ON f.id = p.id
       WHERE json_extract(p.card, '$.auto') = 1 AND p.created < ?
         AND COALESCE(f.version, 0) < ${FACTS_VERSION} LIMIT 1`,
      time,
    )
    .toArray().length;
  if (gap) return { history: null, whole: false };
  const rows = sql
    .exec(
      `SELECT f.id, f.at, f.facts ${listed} AND f.at < ?
       ORDER BY f.at DESC, f.id DESC LIMIT ?`,
      time,
      historyLimit + 1,
    )
    .toArray();
  // A run with a hole in it is not a run, so a match that can't be read is
  // where the record starts.
  const history = [];
  for (const row of rows.slice(0, historyLimit)) {
    const facts = readRow(row.id, () => {
      const played = readFacts(row);
      storylines([played], []);
      return played;
    });
    if (!facts) break;
    history.push(facts);
  }
  return { history, whole: history.length === rows.length };
}

// The matches of a day that a show can be made of, and everything that happened
// before them. With one left out there is no saying who was on a run, so only
// stories that fit inside one match are told.
function dayMatches(sql, day, segments = []) {
  const from = Date.parse(day);
  const rows = sql
    .exec(
      `SELECT f.id, f.at, f.facts, f.cut, f.script ${listed} AND f.at >= ? AND f.at < ?
       ORDER BY f.at, f.id`,
      from,
      from + dayMs,
    )
    .toArray();
  const matches = rows
    .map((row) =>
      readRow(row.id, () => {
        const match = {
          id: row.id,
          facts: readFacts(row),
          cut: JSON.parse(row.cut),
          script: JSON.parse(row.script),
        };
        rehearse(day, {
          ...match,
          segment: segments.find((s) => s.matchId === row.id),
        });
        return match;
      }),
    )
    .filter(Boolean);
  const read = new Set(matches.map((m) => m.id));
  const lost = new Set(rows.map((r) => r.id).filter((id) => !read.has(id)));
  return {
    matches,
    lost,
    past: lost.size
      ? { history: null, whole: false }
      : historyBefore(sql, from),
  };
}

// The best story of the match that just ended, for the scriptwriter.
export function storyOf(sql, id) {
  const row = sql.exec(`SELECT f.at ${listed} AND f.id = ?`, id).toArray()[0];
  if (!row) return null;
  const day = new Date(row.at).toISOString().slice(0, 10);
  const { matches, past } = dayMatches(sql, day);
  const facts = matches.map((m) => m.facts);
  const story = storylines(facts, past.history, past.whole).find(
    (s) => s.match === id,
  );
  return story ? { story, facts: facts.find((f) => f.id === id) } : null;
}

export function parcelDay(sql, day) {
  const days = parcelDays(sql, 24);
  day ??= days[0]?.day;
  if (!day)
    return {
      day: null,
      earlier: null,
      later: null,
      days,
      totalMatches: 0,
      segments: [],
      cuts: [],
      show: null,
    };
  const from = Date.parse(day);
  const nearest = (filter, order, time) =>
    sql
      .exec(
        `SELECT date(f.at / 1000, 'unixepoch') AS day ${listed} AND ${filter}
         ORDER BY f.at ${order} LIMIT 1`,
        time,
      )
      .toArray()[0]?.day ?? null;
  const saved = sql
    .exec(
      `SELECT s.id, s.segment FROM segments s
       JOIN posts p ON p.id = s.id
       WHERE json_extract(p.card, '$.auto') = 1 AND s.day = ?
       ORDER BY s.score DESC, s.created DESC, s.id DESC`,
      day,
    )
    .toArray()
    .map((row) => readRow(row.id, () => JSON.parse(row.segment)))
    .filter(Boolean);
  const { matches, lost, past } = dayMatches(sql, day, saved);
  const segments = saved.filter((s) => !lost.has(s.matchId));
  const cuts = matches.map((m) => m.cut).filter(Boolean);
  const scripts = {};
  for (const { script } of matches)
    if (script) {
      const { key, ...rest } = script;
      scripts[key] = rest;
    }
  // With matches on record and none of them readable, "nobody played" would be
  // a false report.
  const show =
    lost.size && !matches.length
      ? null
      : composeShow({
          day,
          facts: matches.map((m) => m.facts),
          ...past,
          segments,
          cuts,
          scripts,
        });
  const shown = new Set(
    show?.beats.filter((b) => b.cut === "decider").map((b) => b.matchId),
  );
  return {
    day,
    earlier: nearest("f.at < ?", "DESC", from),
    later: nearest("f.at >= ?", "ASC", from + dayMs),
    days,
    totalMatches: matches.length + lost.size,
    segments,
    cuts: cuts.filter((c) => shown.has(c.matchId)),
    show,
  };
}
