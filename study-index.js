import { studyIdentity } from "./study-models.js";

export const studySchema = `
CREATE INDEX IF NOT EXISTS study_public ON posts(created DESC) WHERE json_extract(card,'$.auto')=1;
CREATE TABLE IF NOT EXISTS study_trials (n INTEGER PRIMARY KEY, id TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS study_skips (id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS studies (
 n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
 report TEXT NOT NULL, shadow TEXT NOT NULL, trial INTEGER UNIQUE
);`;

// A single synchronous reservation before any network access. Repeated
// publication and concurrent reads can never buy a second decision.
export function saveStudy(sql, report, enabled) {
  const first = sql
    .exec("SELECT n FROM studies WHERE id=?", report.id)
    .toArray()[0];
  if (
    first ||
    !sql
      .exec(
        "SELECT id FROM posts WHERE id=? AND json_extract(card,'$.auto')=1",
        report.id,
      )
      .toArray().length
  )
    return false;
  const next = sql
    .exec("SELECT COALESCE(MAX(n),0)+1 AS n FROM study_trials")
    .toArray()[0].n;
  // The sample holds 100 attempts that did not come back unavailable. A
  // failure frees its place for a later broadcast, never a retry of its own,
  // and 200 attempts bound the calls during a long outage. Attempt numbers
  // are never reused. A trial whose study row is gone keeps its place.
  const held = sql
    .exec(
      "SELECT COUNT(*) AS n FROM study_trials t LEFT JOIN studies s ON s.id=t.id WHERE s.id IS NULL OR json_extract(s.shadow,'$.status')<>'unavailable'",
    )
    .toArray()[0].n;
  const trial =
    enabled &&
    !sql.exec("SELECT n FROM study_trials WHERE id=?", report.id).toArray()
      .length &&
    report.source === "live" &&
    report.probe &&
    held < 100 &&
    next <= 200
      ? next
      : null;
  const status =
    report.source === "archive"
      ? "archive"
      : !report.probe
        ? "insufficient"
        : !enabled
          ? "off"
          : trial
            ? "pending"
            : "outside-sample";
  sql.exec(
    "INSERT INTO studies(id, report, shadow, trial) VALUES(?,?,?,?)",
    report.id,
    JSON.stringify(report),
    JSON.stringify({ status }),
    trial,
  );
  if (trial)
    sql.exec("INSERT INTO study_trials(n,id) VALUES(?,?)", trial, report.id);
  return !!trial;
}
export function studyPage(sql, after = 0, id = null) {
  const rows = sql
    .exec(
      "SELECT n,report,shadow,trial FROM studies WHERE n>? AND (? IS NULL OR id=?) ORDER BY n LIMIT 51",
      after,
      id,
      id,
    )
    .toArray();
  const reports = rows.slice(0, 50).map((row) => {
    const report = JSON.parse(row.report);
    if (report.seats)
      report.seats = report.seats.map((s) => studyIdentity(report.id, s));
    // Reports saved before interface versions were recorded are version 1.
    return {
      interface: 1,
      ...report,
      trial: row.trial,
      shadow: JSON.parse(row.shadow),
    };
  });
  const total = sql
    .exec(
      "SELECT COUNT(*) AS count FROM posts WHERE json_extract(card,'$.auto')=1",
    )
    .toArray()[0].count;
  return { total, reports, next: rows.length > 50 ? rows[49].n : null };
}
