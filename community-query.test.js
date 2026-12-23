import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { browsePosts, communityQuery } from "./community-query.js";
import { highlightSchema } from "./highlight-index.js";

const parse = (options) => communityQuery(new URLSearchParams(options));
const id = (i) => i.toString(16).padStart(32, "0");

function gallery(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`CREATE TABLE posts(id TEXT PRIMARY KEY, created INTEGER, likes INTEGER, keywords TEXT, card TEXT);
    ${highlightSchema}`);
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      rows.toArray = () => rows;
      return rows;
    },
  };
  function add(i, card, keywords = "match", created = i, likes = 0) {
    db.prepare("INSERT INTO posts VALUES(?,?,?,?,?)").run(
      id(i),
      created,
      likes,
      keywords,
      JSON.stringify({ id: id(i), ...card }),
    );
  }
  const feed = (options) => browsePosts(sql, parse(options));
  const ids = (options) => feed(options).items.map((item) => item.id);
  return { db, add, feed, ids };
}

test("query accepts valid filters and keeps unrelated tabs independent", () => {
  for (const options of [
    { mode: "other" },
    { mode: "constructor" },
    { players: "no" },
    { family: "x".repeat(121) },
    { sort: "older" },
    { cursor: "bad" },
    { kind: "highlight", day: "2026-02-29" },
  ])
    assert.equal(parse(options), null);
  assert.deepEqual(
    parse({
      kind: "highlight",
      day: "2026-02-28",
      mode: "bogus",
      players: "solo",
      family: "Gemini",
    }),
    { kind: "highlight", day: "2026-02-28", q: "", sort: "new" },
  );
  assert.deepEqual(
    parse({
      kind: "map",
      players: "multi",
      family: "GPT",
      day: "bad",
      sort: "old",
    }),
    { kind: "map", q: "", sort: "old" },
  );
});

test("filter mode independently of player count and family across the whole replay index", (t) => {
  const { add, feed, ids, db } = gallery(t);
  add(1, { goal: "Ghost", board: {} });
  add(2, { goal: "Rush", board: {} });
  add(3, { board: { mode: "ctf" }, models: ["Private 1"] });
  add(4, {
    auto: true,
    board: { mode: "ctf" },
    models: ["openai/gpt-6.3-astra-bot", "Claude 5.5 Haiku", "Amazon Ergo 1.0"],
  });
  add(5, {
    auto: true,
    board: { mode: "dom" },
    models: ["GPT 6.2", "anthropic/claude-opus-5.5", "Qwen 4-35b-a3b"],
  });
  add(6, {
    auto: true,
    board: { mode: "escort" },
    models: [
      "Thinking Machines Inkling 2 Mini",
      "Thinking Machines Inkling 2 Small",
    ],
  });
  add(7, {
    auto: true,
    board: { mode: "hill" },
    models: ["Fable 8"],
    families: ["Withdrawn"],
  });
  db.prepare("DELETE FROM posts WHERE id=?").run(id(7));
  const names = ["Amazon", "Claude", "GPT", "Qwen", "Thinking Machines"];
  assert.deepEqual(feed({ q: "missing", family: "GPT" }).families, names);
  assert.deepEqual(feed({ mode: "Ghost" }).families, names);
  assert.deepEqual(ids({ mode: "Ghost" }), [id(1)]);
  assert.deepEqual(ids({ players: "solo", sort: "old" }), [id(1), id(2)]);
  assert.deepEqual(ids({ players: "multi", mode: "Rush" }), []);
  assert.deepEqual(ids({ mode: "ctf" }), [id(4), id(3)]);
  assert.deepEqual(ids({ family: "Thinking Machines" }), [id(6)]);
  assert.deepEqual(ids({ family: "gpt" }), [id(5), id(4)]);
  assert.deepEqual(ids({ family: "Claude", mode: "dom" }), [id(5)]);
  assert.deepEqual(ids({ family: "Private" }), []);
});

test("raw family matches keep punctuation and siblings separate", (t) => {
  const { add, ids } = gallery(t);
  for (const [i, name] of [
    "Lab+A_V2",
    "Lab+A V2",
    "Lab+A_V20",
    "Lab+A",
    "@cf/org/Δ:1",
  ].entries())
    add(i, {
      auto: true,
      board: { mode: "hill" },
      families: [name],
      models: [name + " 1"],
    });
  assert.deepEqual(ids({ family: "Lab+A_V2" }), [id(0)]);
  assert.deepEqual(ids({ family: "LAB+A" }), [id(3)]);
  assert.deepEqual(ids({ family: "@cf/org/δ:1" }), [id(4)]);
  assert.deepEqual(ids({ family: "%" }), []);
  assert.deepEqual(ids({ family: "' OR 1=1 --" }), []);
});

test("compound filters precede paging and cursors break ties in both directions", (t) => {
  const { add, feed } = gallery(t);
  const targets = [];
  for (let i = 1; i <= 58; i++) {
    const keep = i % 2 === 0;
    const models = keep ? ["GPT 6.2"] : ["GLM 5"];
    const families = i % 4 === 0 ? ["GPT"] : undefined;
    add(
      i,
      { auto: true, board: { mode: "hill" }, models, families },
      "spotlight",
      Math.floor(i / 10),
      1,
    );
    if (keep) targets.push(id(i));
  }
  for (const sort of ["new", "old", "top"]) {
    const params = {
      players: "multi",
      mode: "hill",
      family: "GPT",
      q: "SPOT",
      sort,
    };
    const all = [];
    let page = feed(params);
    assert.deepEqual(page.families, ["GLM", "GPT"]);
    assert.equal(page.items.length, 12);
    for (let i = 0; i < 3; i++) {
      all.push(...page.items.map((item) => item.id));
      if (!page.next) break;
      page = feed({ ...params, cursor: page.next });
      assert.equal(page.families, undefined);
    }
    assert.equal(page.next, null);
    assert.deepEqual(all, sort === "old" ? targets : targets.toReversed());
  }
});

test("a clip search finds CTF titles from before and after the parcel", (t) => {
  const { add, ids, db } = gallery(t);
  for (const [i, title] of [
    [1, "Rivet drops the flag"],
    [2, "Rivet drops the parcel"],
    [3, "Everyone made the bus"],
  ]) {
    add(i, { auto: true });
    db.prepare("INSERT INTO highlights VALUES(?,?)").run(
      id(i),
      JSON.stringify([{ round: 2, title, category: "Carrier down" }]),
    );
  }
  for (const q of ["the parcel", "the flag", "Rivet"])
    assert.deepEqual(ids({ kind: "highlight", q }), [id(2), id(1)], q);
});

test("map and highlight searches keep their own sort and metadata", (t) => {
  const { add, feed, ids, db } = gallery(t);
  add(1, { auto: true }, "first");
  add(2, { auto: true }, "second");
  for (const i of [1, 2])
    db.prepare("INSERT INTO highlights VALUES(?,?)").run(
      id(i),
      JSON.stringify([{ round: 2, title: "Rescue", category: "Assist" }]),
    );
  assert.equal(feed({ kind: "map" }).families, undefined);
  assert.deepEqual(ids({ kind: "map", q: "first", players: "multi" }), [id(1)]);
  assert.deepEqual(
    ids({ kind: "highlight", sort: "old", q: "Rescue", family: "no" }),
    [id(1), id(2)],
  );
});
