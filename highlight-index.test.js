import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { parcelSchema } from "./parcel-index.js";
import {
  dailyShow,
  featuredClips,
  highlightSchema,
  validDay,
  storeFeatures,
  unindexed,
} from "./highlight-index.js";

function archiveDb(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE posts(id TEXT PRIMARY KEY,created INTEGER,card TEXT);" +
      highlightSchema +
      parcelSchema,
  );
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      rows.toArray = () => rows;
      return rows;
    },
  };
  return { db, sql };
}

test("daily archive covers the full UTC day across pages, ignoring non-Arena posts", (t) => {
  const { db, sql } = archiveDb(t);
  const show = (day) => dailyShow(sql, day);
  assert.deepEqual(show().matches, []);
  const insert = (id, date, auto = true) =>
    db
      .prepare("INSERT INTO posts VALUES(?,?,?)")
      .run(
        id,
        Date.parse(date),
        JSON.stringify({ auto, title: "Private text" }),
      );
  insert("first", "2026-11-08T23:59:59.999Z");
  insert("next", "2026-12-16T00:00:00Z");
  insert("skip", "2026-12-21", false);
  insert("also-skip", "2026-12-13", false);
  for (let i = 0; i < 37; i++) insert("p" + i, "2026-12-13T23:59:59.999Z");
  db.prepare("INSERT INTO highlights VALUES (?,?)").run("p5", "[]");
  assert.equal(show().day, "2026-12-16");
  const archive = show("2026-12-13");
  assert.equal(archive.earlier, "2026-11-08");
  assert.equal(archive.later, "2026-12-16");
  assert.equal(archive.matches.length, 37);
  assert.deepEqual(archive.matches.find((m) => m.id === "p5").picks, []);
  assert.equal(archive.matches.find((m) => m.id === "p2").picks, null);
  assert.doesNotMatch(JSON.stringify(archive), /Private text/);
  db.exec("DELETE FROM posts WHERE id='p5'");
  assert.equal(show("2026-12-13").matches.length, 36);
  assert.deepEqual(show("2026-12-15").matches, []);
  assert.ok(validDay("2024-02-29"));
  for (const date of [
    "2026-02-29",
    "x",
    "2026-12-30T00:00:00Z",
    null,
    "2026-13-01",
    "",
  ])
    assert.equal(validDay(date), false);
});

test("damaged match facts leave the plays of the day in the reel", (t) => {
  const { db, sql } = archiveDb(t);
  const pick = { category: "Assist", round: 2, start: 2, end: 5, score: 120 };
  for (const [i, facts] of ["{}", "{broken", null].entries()) {
    const id = "m" + i;
    db.prepare("INSERT INTO posts VALUES(?,?,?)").run(id, 5, '{"auto":true}');
    storeFeatures(sql, id, [pick]);
    db.prepare(
      "INSERT INTO match_facts(id, at, version, facts) VALUES(?,?,?,?)",
    ).run(id, 5, 1, facts);
  }
  const { matches } = dailyShow(sql, "1970-01-01");
  assert.deepEqual(
    matches.map((m) => m.picks),
    [[pick], [pick], [pick]],
  );
});

test("archive picks only update listed Arena recordings and cannot overwrite a newer review", (t) => {
  const { db, sql } = archiveDb(t);
  for (const [id, auto, created] of [
    ["manual", false, 1],
    ["older", true, 2],
    ["rank", true, 3],
    ["quiet", true, 4],
  ])
    db.prepare("INSERT INTO posts VALUES(?,?,?)").run(
      id,
      created,
      JSON.stringify({ auto }),
    );
  db.exec(`INSERT INTO highlights VALUES ('rank','[{"score":98}]')`);
  const pick = { category: "Assist", round: 12, start: 2, end: 5, score: 120 };
  storeFeatures(sql, "manual", [pick]);
  storeFeatures(sql, "quiet", []);
  assert.deepEqual(unindexed(sql, 1), ["rank"]);
  assert.deepEqual(unindexed(sql, 10), ["rank", "older"]);
  storeFeatures(sql, "rank", [pick], false);
  storeFeatures(sql, "rank", [], false);
  assert.deepEqual(unindexed(sql, 10), ["older"]);
  db.exec("DELETE FROM posts WHERE id='older'");
  storeFeatures(sql, "older", [pick]);
  assert.deepEqual(unindexed(sql, 10), []);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM highlights").get().n, 2);
  assert.deepEqual(dailyShow(sql).matches, [
    { id: "quiet", picks: [] },
    { id: "rank", picks: [pick] },
  ]);
});

test("the Community top five use the latest playable day and daily reel tie order", (t) => {
  const { db, sql } = archiveDb(t);
  const labels = { goal: "Last Bus", layout: "Bus stop" };
  function add(id, date, picks, auto = true) {
    db.prepare("INSERT INTO posts VALUES(?,?,?)").run(
      id,
      Date.parse(date),
      JSON.stringify({ auto, ...labels, title: "Not in the teaser" }),
    );
    db.prepare("INSERT INTO highlights VALUES(?,?)").run(
      id,
      JSON.stringify(picks),
    );
  }
  const assist = {
    start: 1,
    end: 6,
    round: 2,
    score: 120,
    category: "Assist",
    title: "Clear",
    bot: "Biscuit",
    mic: { channel: "Booth", index: 3 },
  };
  const finish = { ...assist, category: "Photo finish", score: 95 };
  const relay = { ...assist, category: "Relay", score: 95 };
  const boarding = { ...assist, category: "Boarding", score: 78 };
  add("manual", "2026-12-21", [assist], false);
  add("unlisted", "2026-12-20", [assist]);
  db.exec("DELETE FROM posts WHERE id='unlisted'");
  add("quiet", "2026-12-18", []);
  add("unqualified", "2026-12-17", [{ ...assist, score: 48 }]);
  add("legacy", "2026-12-16", [{ score: 120 }]);
  assert.deepEqual(featuredClips(sql), {
    day: null,
    earlier: null,
    later: null,
    clips: [],
  });
  add("prior", "2026-12-14T23:59:59.999Z", [assist]);
  add("first", "2026-12-15", [assist, { ...relay, score: 119 }]);
  add("b", "2026-12-15T12:00Z", [finish]);
  add("c", "2026-12-15T12:00Z", [relay]);
  const another = { ...assist, score: 118 };
  for (let i = 0; i < 14; i++)
    add("repeat" + i, "2026-12-15T23:59:59.999Z", [another]);
  assert.deepEqual(featuredClips(sql), {
    day: "2026-12-15",
    earlier: "2026-12-14",
    later: "2026-12-16",
    clips: [
      { id: "first", clip: assist, ...labels },
      { id: "c", clip: relay, ...labels },
      { id: "b", clip: finish, ...labels },
      { id: "repeat9", clip: another, ...labels },
      { id: "repeat8", clip: another, ...labels },
    ],
  });
  storeFeatures(sql, "quiet", [boarding]);
  assert.deepEqual(featuredClips(sql), {
    day: "2026-12-18",
    earlier: "2026-12-17",
    later: null,
    clips: [{ id: "quiet", clip: boarding, ...labels }],
  });
  assert.deepEqual(featuredClips(sql, "2026-12-14"), {
    day: "2026-12-14",
    earlier: null,
    later: "2026-12-15",
    clips: [{ id: "prior", clip: assist, ...labels }],
  });
  assert.deepEqual(featuredClips(sql, "2026-12-17"), {
    day: "2026-12-17",
    earlier: "2026-12-16",
    later: "2026-12-18",
    clips: [],
  });
});
