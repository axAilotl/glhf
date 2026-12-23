import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { assembleStudy, shadowReview } from "./study-service.js";
import { scoreDecision, evaluateWindow, ravenModel } from "./raven-study.js";
import { studySchema, studyPage, saveStudy } from "./study-index.js";
import { summarize } from "./study-summary.js";
import { countRejectedPlay } from "./turn-report.js";
import { callsigns } from "./match-study.js";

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
    {
      line: 0,
      from: "A1",
      to: "A2",
      at: 0,
      next: 3,
      outcome: "disabled",
      via: "seat",
    },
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
test("Teammates addressed by callsign count as mentions. Rivals, shared words and plain words do not", () => {
  const t = sample();
  const names = {
    A1: "Carbon Crane",
    B1: "Neon Relay",
    A2: "Quartz Finch",
    B2: "Quartz Switch",
  };
  for (const a of t.deltas[0].seats) a.name = names[a.id];
  const line = (seat, text) => ({
    seat,
    round: 1,
    seq: 1,
    channel: "Team",
    text,
  });
  // Lines from saved evaluation replays, with the callsigns of this roster.
  t.public = [
    line("A2", "Crane, dispatch the parcel when you reach the dock."),
    line(
      "A1",
      "Finch, chase it. B2 is far west so I'm running for their flag now.",
    ),
    line("B1", "Nice switch! We have great synergy."),
    line("B2", "Hotfix on Neon Relay at 19,15, healing you now."),
    line("B1", "Tagging Crane, then dropping clear. Quartz is mine."),
    line("A1", "Stay alive, Quartz — don't over-extend before I arrive."),
    line("A1", "A2: you hold (8,3)."),
    line("A2", "On it, crane's plan: I'm taking Mo to the bus now."),
  ];
  const { report } = assembleStudy(t);
  assert.equal(report.protocol, "glhf-coordination-2");
  assert.deepEqual(
    report.mentions.map((m) => [m.line, m.from, m.to, m.via]),
    [
      [0, "A2", "A1", "name"],
      [1, "A1", "A2", "name"],
      [3, "B2", "B1", "name"],
      [6, "A1", "A2", "seat"],
      [7, "A2", "A1", "name"],
    ],
  );
  assert.doesNotMatch(JSON.stringify(report), /Crane|Finch|Quartz|Neon/);
  const signs = callsigns(t.deltas[0].seats);
  assert.deepEqual(signs.find((c) => c.seat === "B2").terms, ["quartz switch"]);
  assert.deepEqual(signs.find((c) => c.seat === "A1").terms, [
    "carbon crane",
    "carbon",
    "crane",
  ]);
  // Independent packets scrub the same callsigns.
  const packets = reviewCases(t, report);
  assert.equal(
    packets[0].item.text,
    "A1, dispatch the parcel when you reach the dock.",
  );
  assert.doesNotMatch(JSON.stringify(packets), /Crane|Finch|Neon Relay/i);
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
const raven = (observed, sufficiency = 0.91) => ({
  model: "langchain/raven-1-20261208",
  provider: "LangChain",
  usage: { cost: 0, is_byok: false },
  answers: { observed, sufficient: { noul: sufficiency } },
});
const quote = (window, seq, length = 12) => {
  const content = window.request.state[0].content;
  const start = content.indexOf("#" + seq + " ");
  return {
    text: content.slice(start, start + length),
    sources: [{ message: 0, path: ["content"], start, end: start + length }],
  };
};
function yesWindow() {
  const t = sample();
  t.public = [];
  t.events[3].seat = "B1";
  t.events[3].turnIndex = 1;
  return assembleStudy(t).window;
}
test("A yes needs a verified citation of the asked seat. A no stands on its scores, whatever the reference", () => {
  const no = assembleStudy(sample()).window;
  assert.equal(no.expected, false);
  // A2's belt ride and the closing knockout. Neither is gameplay by A2.
  assert.deepEqual(no.evidenceSeqs, [2, 3]);
  // No citation is needed for a no.
  let r = scoreDecision(no, raven({ noul: 0.03, evidence: [] }));
  assert.equal(r.decision, "no");
  assert.equal(r.basis, "score");
  // A false yes that quotes the log is decided, and so counted as wrong.
  r = scoreDecision(no, raven({ noul: 0.9, evidence: [quote(no, 3)] }));
  assert.equal(r.decision, "yes");
  assert.deepEqual(r.citations, [3]);
  // Citing another seat's event only does not ground a yes.
  r = scoreDecision(no, raven({ noul: 0.9, evidence: [quote(no, 1)] }));
  assert.equal(r.basis, "uncited");
  const yes = yesWindow();
  assert.equal(yes.expected, true);
  assert.deepEqual(yes.evidenceSeqs, [1, 3, 4]);
  r = scoreDecision(yes, raven({ noul: 0.97, evidence: [quote(yes, 3)] }));
  assert.equal(r.decision, "yes");
  assert.equal(r.basis, "citation");
  // A confident no against a recorded action is a counted disagreement.
  r = scoreDecision(yes, raven({ noul: 0.02, evidence: [quote(yes, 1)] }));
  assert.equal(r.decision, "no");
  // Continuity and the uncertain band still abstain.
  assert.equal(
    scoreDecision(yes, raven({ noul: 0.02 }, 0.4)).basis,
    "insufficient",
  );
  assert.equal(scoreDecision(yes, raven({ noul: 0.5 })).basis, "uncertain");
  assert.equal(scoreDecision(yes, raven({ noul: 0.4 })).decision, "no");
});
test("Raven's cited spans are kept bounded, including the ones that fail verification", () => {
  const yes = yesWindow();
  const good = quote(yes, 3);
  const shifted = quote(yes, 1);
  shifted.sources[0].start += 1;
  const long = { text: "x".repeat(500), sources: [{ message: 7 }] };
  const r = scoreDecision(
    yes,
    raven({
      noul: 0.98,
      evidence: [shifted, good, long, ...Array(10).fill(long)],
    }),
  );
  assert.equal(r.decision, "yes");
  assert.equal(r.spanCount, 13);
  assert.equal(r.spans.length, 6);
  assert.equal(r.spans[0].sources[0].verified, false);
  assert.equal(r.spans[0].text, shifted.text);
  assert.equal(r.spans[1].sources[0].verified, true);
  assert.equal(r.spans[2].text.length, 80);
  assert.deepEqual(r.spans[2].sources[0], {
    message: 7,
    path: null,
    start: null,
    end: null,
    verified: false,
  });
  // Uncited yes: the record shows Raven offered no span at all.
  const bare = scoreDecision(yes, raven({ noul: 0.98 }));
  assert.equal(bare.basis, "uncited");
  assert.equal(bare.spanCount, 0);
});
test("Evaluator failures carry a short reason code at the endpoint, with price and provider checks", async () => {
  const window = yesWindow();
  const reply = raven({ noul: 0.97, evidence: [quote(window, 1)] });
  const list = { data: [{ id: ravenModel, pricing: { prompt: "0" } }] };
  const via = (decisions, models = () => Response.json(list)) => {
    let calls = 0;
    const send = async (url, options) => {
      calls++;
      assert.equal(options.redirect, "manual");
      return options.method === "POST" ? decisions() : models();
    };
    return { send, calls: () => calls };
  };
  const ok = via(() => Response.json(reply));
  assert.equal(
    (await evaluateWindow(window, "dummy", ok.send)).decision,
    "yes",
  );
  assert.equal(ok.calls(), 2);
  const reason = async (decisions, models) => {
    try {
      await evaluateWindow(window, "dummy", via(decisions, models).send);
    } catch (e) {
      return e.reason;
    }
  };
  const status = (code) => () =>
    Response.json({ error: { message: "User not found." } }, { status: code });
  assert.equal(await reason(status(401)), "http-4xx");
  const blocked = await evaluateWindow(
    window,
    "dummy",
    via(status(404)).send,
  ).catch((e) => e);
  assert.equal(blocked.status, 404);
  assert.equal(await reason(status(404)), "http-4xx");
  assert.equal(await reason(status(503)), "http-5xx");
  assert.equal(
    await reason(null, () => new Response(null, { status: 302 })),
    "http-3xx",
  );
  assert.equal(
    await reason(() => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }),
    "timeout",
  );
  assert.equal(
    await reason(() => {
      throw new TypeError("fetch failed");
    }),
    "network",
  );
  assert.equal(await reason(() => new Response("<html>")), "parse");
  assert.equal(
    await reason(null, () =>
      Response.json({ data: [{ id: ravenModel, pricing: { prompt: "1" } }] }),
    ),
    "not-free",
  );
  assert.equal(
    await reason(() => Response.json({ ...reply, usage: { cost: 1 } })),
    "identity",
  );
  assert.equal(
    await reason(() => Response.json(raven({ noul: "high" }))),
    "score",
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
test("Public archive pagination, idempotent live sampling and a 100-review ceiling that failures do not consume", (t) => {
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
  // A record saved before versions were kept reads as the first one.
  sql.exec(
    "UPDATE studies SET report=json_remove(report,'$.interface') WHERE id=?",
    "50",
  );
  assert.equal(studyPage(sql, 0, "50").reports[0].interface, 1);
  assert.equal(page.total, 102);
  assert.equal(page.reports.length, 50);
  assert.equal(studyPage(sql, page.next).reports[0].id, "50");
  assert.equal(studyPage(sql, 0, "100").reports[0].trial, 100);
  sql.exec("DELETE FROM studies WHERE id='100'");
  insert("new");
  assert.equal(saveStudy(sql, { ...report, id: "new" }, true), false);
  // A failure frees its place for the next broadcast, not for itself, and
  // its reason is what the research page serves.
  const failed = { status: "unavailable", reason: "http-4xx", httpStatus: 401 };
  sql.exec("UPDATE studies SET shadow=? WHERE id='7'", JSON.stringify(failed));
  assert.deepEqual(studyPage(sql, 0, "7").reports[0].shadow, failed);
  assert.equal(saveStudy(sql, { ...report, id: "7" }, true), false);
  insert("next");
  assert.equal(saveStudy(sql, { ...report, id: "next" }, true), true);
  assert.equal(studyPage(sql, 0, "next").reports[0].trial, 101);
  assert.equal(studyPage(sql, 0, "next").reports[0].shadow.status, "pending");
  insert("later");
  assert.equal(saveStudy(sql, { ...report, id: "later" }, true), false);
  // A long outage stops at 200 attempts.
  for (let i = 1; i <= 120; i++) {
    const id = "outage" + i;
    insert(id);
    sql.exec(
      "UPDATE studies SET shadow=? WHERE trial IS NOT NULL",
      '{"status":"unavailable"}',
    );
    assert.equal(saveStudy(sql, { ...report, id }, true), i <= 99);
  }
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
test("An unavailable evaluator records its reason code only, independent of the game verdict", async (t) => {
  t.mock.method(console, "warn", () => {});
  let result;
  const index = {
    study: () => true,
    reviewed: (id, r) => {
      result = { id, ...r };
    },
  };
  const env = { RAVEN_API_KEY: "dummy", COMMUNITY: { getByName: () => index } };
  const tape = sample(),
    before = structuredClone(tape);
  // The real evaluator, against the reply a disabled key receives.
  await shadowReview(env, tape, {}, (window, key) =>
    evaluateWindow(window, key, async () =>
      Response.json(
        { error: { message: "sensitive provider error" } },
        { status: 401 },
      ),
    ),
  );
  assert.deepEqual(result, {
    id: tape.id,
    status: "unavailable",
    reason: "http-4xx",
    httpStatus: 401,
  });
  assert.deepEqual(tape, before);
  await shadowReview(env, tape, {}, async () => {
    throw Error("sensitive provider error");
  });
  assert.deepEqual(result, {
    id: tape.id,
    status: "unavailable",
    reason: "error",
  });
});

import { studyIdentity } from "./study-models.js";
test("match lab uses confirmed launch identities only for the affected seats", () => {
  const id = "95e55a212b014f90b2340f759052da30";
  for (const [seat, model, key] of [
    ["A2", "nemotron|3", "nemotron|3-ultra-550b-a55b"],
    ["B1", "minimax|m3.1", "minimax|m3.1-flash"],
    ["B2", "glm|5.3", "glm|5.3-flash"],
  ]) {
    assert.deepEqual(studyIdentity(id, { seat, model }), {
      seat,
      model: key,
      declaredModel: model,
    });
    assert.equal(studyIdentity("other", { seat, model }).model, model);
  }
  assert.equal(
    studyIdentity(id, { seat: "A1", model: "gpt|6.1-terra-bot" }).model,
    "gpt|6.1-terra-bot",
  );
});
