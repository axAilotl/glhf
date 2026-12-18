import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { assembleStudy, shadowReview } from "./study-service.js";
import { scoreDecision, evaluateWindow, ravenModel } from "./raven-study.js";
import { studySchema, studyPage, saveStudy } from "./study-index.js";
import { summarize } from "./study-summary.js";
import { countRejectedPlay } from "./turn-report.js";

function sample() {
  const seats = ["A1", "B1", "A2", "B2"].map((id, i) => ({
    id,
    name: "PRIVATE",
    team: id[0],
    hp: 3,
    pos: [i, 0],
    model: { key: "example" },
  }));
  return {
    id: "123",
    created: "2026-12-17",
    initial: {
      broadcast: true,
      board: { mode: "dom", zones: [{ tiles: [[0, 0]] }, { tiles: [[2, 0]] }] },
    },
    deltas: [
      { seats, round: 1, activeSeat: "B1", score: { A: 0, B: 0 } },
      {},
      {},
      { activeSeat: "A2" },
      { phase: "ended", score: { A: 2, B: 0 } },
    ],
    events: [
      { seat: "B1", action: "east" },
      { seat: "A2", action: "ride" },
      { seat: "B1", action: "use", disabled: ["A2"] },
      { seat: "A2", action: "wait", timeout: true },
    ].map((e, i) => ({
      ...e,
      seq: i + 1,
      round: 1,
      turnIndex: i === 3 ? 2 : 1,
      remaining: 2000,
    })),
    public: [
      { seat: "A1", round: 1, seq: 0, channel: "Team", text: "PRIVATE A2 A2" },
      { seat: "A2", round: 1, seq: 1, channel: "Team", text: "ok" },
    ],
  };
}
test("Off-turn calls, rides, knockouts and spread remain distinct and traceable", () => {
  const tape = sample(),
    before = structuredClone(tape);
  const { report, window } = assembleStudy(tape);
  assert.deepEqual(tape, before);
  assert.deepEqual(report.mentions, [
    { line: 0, from: "A1", to: "A2", at: 0, next: 3, outcome: "disabled" },
  ]);
  assert.equal(report.offTurnTeam, 2);
  assert.equal(report.seats[2].rides, 1);
  assert.equal(report.seats[0].rejected, null);
  assert.equal(window.expected, false);
  assert.doesNotMatch(JSON.stringify(window), /PRIVATE|example/);
  const s = summarize([report, report]);
  assert.equal(s.games, 1);
  assert.equal(s.turns, 2);
  assert.equal(s.missed, 1);
  assert.equal(s.split, 1);
  assert.equal(s.domTeamRounds, 2);
  assert.equal(s.models[0].matches, 1);
  assert.equal(s.withExchange, 1);
  tape.initial.broadcast = false;
  assert.equal(summarize([assembleStudy(tape).report]).teamGames, 0);
  tape.deltas.at(-1).phase = "playing";
  assert.throws(() => assembleStudy(tape));
});
test("A partial timeout counts an action. A plain pass does not.", () => {
  const t = sample();
  t.public = [];
  t.events[3].seat = "B1";
  t.events[3].turnIndex = 1;
  const { report, window } = assembleStudy(t);
  assert.equal(report.partial, 1);
  assert.equal(report.missed, 0);
  assert.equal(window.expected, true);
  t.events[3].timeout = false;
  t.events[3].turnIndex = 2;
  assert.equal(assembleStudy(t).window.expected, false);
  t.events[3].action = "unrecognized";
  assert.equal(assembleStudy(t).window, null);
});
test("Only repeated command shapes at the same room revision flag a retry", () => {
  const room = {
    publicMatch: true,
    revision: 4,
    seq: 2,
    state: { seats: [{ id: "A1" }], activeSeat: "A1" },
  };
  for (let i = 0; i < 5; i++)
    countRejectedPlay(room, "A1", {
      action: "use",
      revision: 4,
      quip: "private" + i,
    });
  assert.deepEqual(room.issues.A1.repeat, { count: 5, seq: 2 });
  room.revision++;
  countRejectedPlay(room, "A1", { action: "use", revision: 4 });
  assert.equal(room.issues.A1.last.count, 1);
  assert.doesNotMatch(JSON.stringify(room.issues), /private/);
});
test("Review requires a real event citation at the endpoint, with price and provider checks", async () => {
  const { window } = assembleStudy(sample());
  const span = {
    text: "#3 B1 performed use.",
    sources: [
      {
        message: 0,
        path: ["content"],
        start: window.request.state[0].content.indexOf("#3 "),
        end: window.request.state[0].content.indexOf("#3 ") + 20,
      },
    ],
  };
  const reply = {
    model: "langchain/raven-1-20261208",
    provider: "LangChain",
    usage: { cost: 0, is_byok: false },
    answers: {
      observed: { noul: 0.01, evidence: [span] },
      sufficient: { noul: 0.91 },
    },
  };
  let calls = 0;
  const send = async (url, options) => {
    calls++;
    assert.equal(options.redirect, "manual");
    return Response.json(
      url.endsWith("decisions") && !options.body
        ? { data: [{ id: ravenModel, pricing: { prompt: "0" } }] }
        : reply,
    );
  };
  assert.equal((await evaluateWindow(window, "dummy", send)).decision, "no");
  assert.equal(calls, 2);
  span.sources[0].start = 1;
  assert.equal(scoreDecision(window, reply).decision, "abstain");
  reply.usage.cost = 1;
  assert.throws(() => scoreDecision(window, reply));
  await assert.rejects(
    evaluateWindow(window, "dummy", async () =>
      Response.json({ data: [{ id: ravenModel, pricing: { prompt: "1" } }] }),
    ),
    /Free endpoint/,
  );
});
test("No evaluator when disabled", async () => {
  let saved;
  const index = {
    study: (report, enabled) => {
      saved = { report, enabled };
      return false;
    },
  };
  await shadowReview({ COMMUNITY: { getByName: () => index } }, sample(), {});
  assert.equal(saved.enabled, false);
  assert.equal(saved.report.source, "live");
});
test("Public archive pagination, idempotent live sampling and permanent 100-decision ceiling", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE posts(id TEXT PRIMARY KEY,card TEXT,created INTEGER);" +
      studySchema,
  );
  const sql = {};
  // Run write queries immediately, as in Durable Object SQLite.
  sql.exec = (q, ...args) => {
    const rows = db.prepare(q).all(...args);
    return { toArray: () => rows };
  };
  const insert = (id, auto = true) =>
    sql.exec(
      "INSERT INTO posts(id,card) VALUES(?,?)",
      id,
      JSON.stringify({ auto }),
    );
  const report = { probe: {}, source: "live" };
  insert("manual", false);
  assert.equal(saveStudy(sql, { ...report, id: "manual" }, true), false);
  insert("archive");
  assert.equal(
    saveStudy(sql, { ...report, id: "archive", source: "archive" }, true),
    false,
  );
  for (let i = 1; i <= 101; i++) {
    const id = String(i);
    insert(id);
    assert.equal(saveStudy(sql, { ...report, id }, true), i <= 100);
    assert.equal(saveStudy(sql, { ...report, id }, true), false);
  }
  const page = studyPage(sql);
  assert.equal(page.total, 102);
  assert.equal(page.reports.length, 50);
  assert.equal(studyPage(sql, page.next).reports[0].id, "50");
  assert.equal(studyPage(sql, 0, "100").reports[0].trial, 100);
  sql.exec("DELETE FROM studies WHERE id='100'");
  insert("new");
  assert.equal(saveStudy(sql, { ...report, id: "new" }, true), false);
});
import { reviewCases, compareReviews } from "./study-review.js";
test("Independent packets omit model and result, bind the same evidence and preserve disagreements", () => {
  const t = sample();
  const [{ item }] = reviewCases(t, assembleStudy(t).report);
  assert.doesNotMatch(JSON.stringify(item), /PRIVATE|example|winner|expected/);
  const a = { ...item, label: "unclear" },
    b = { ...item, label: "interrupted" };
  assert.equal(compareReviews([a], [b]).disagreements.length, 1);
  assert.equal(compareReviews([a], [a]).kappa, null);
  assert.throws(() => compareReviews([a], [{ ...b, text: "changed" }]));
  assert.throws(() => compareReviews([a], [item]));
});
test("An unavailable evaluator records a failed attempt, independent of the game verdict", async () => {
  let result;
  const index = {
    study: () => true,
    reviewed: (id, r) => {
      result = { id, ...r };
    },
  };
  const tape = sample(),
    before = structuredClone(tape);
  await shadowReview(
    { RAVEN_API_KEY: "dummy", COMMUNITY: { getByName: () => index } },
    tape,
    {},
    async () => {
      throw Error("sensitive provider error");
    },
  );
  assert.deepEqual(result, { id: tape.id, status: "unavailable" });
  assert.deepEqual(tape, before);
});
