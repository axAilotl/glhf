import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { dailyShow, highlightSchema, validDay } from "./highlight-index.js";

test("daily archive covers the full UTC day across pages, ignoring non-Arena posts", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE posts(id TEXT PRIMARY KEY,created INTEGER,card TEXT);" +
      highlightSchema,
  );
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      rows.toArray = () => rows;
      return rows;
    },
  };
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
