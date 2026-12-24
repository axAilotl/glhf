import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { deepseek } from "./broadcast-ai.js";
import { inkling } from "./director.js";
import { featureIndex } from "./feature-clips.js";
import {
  applySegmentScript,
  scriptParcelSegment,
  segmentCueCard,
} from "./parcel-ai.js";
import {
  archiveRecord,
  parcelDay,
  parcelDays,
  parcelSchema,
  parcelSegmentById,
  storeArchive,
  storeFacts,
  storeScript,
  storeSegment,
  storyOf,
  unbuiltMatches,
} from "./parcel-index.js";
import { FACTS_VERSION, matchFacts } from "./match-facts.js";
import {
  SEGMENT_VERSION,
  draftDecider,
  draftSegment,
} from "./parcel-segment.js";

function makeTape(id, { mode = "hill", count = 16 } = {}) {
  const seats = Object.fromEntries(
    ["A1", "B1", "A2", "B2"].map((seatId, i) => [
      i,
      {
        id: seatId,
        team: seatId[0],
        name: "Runner " + seatId,
        bot: i % 2 ? "Biscuit" : "Dusty",
        model: {
          family: i % 2 ? "Claude" : "Gemini",
          version: "5",
          tier: "standard",
        },
        pos: [4 + i * 2, 4],
        hp: 3,
      },
    ]),
  );
  const first = {
    seats,
    activeSeat: "A1",
    phase: "playing",
    score: { A: 2, B: 2 },
    aboard: 0,
    owners: [null],
    zoneIndex: 0,
    patrol: [],
    workers: [],
    doubles: [],
    crates: [],
    marks: [],
    fires: [],
  };
  return {
    version: 4,
    id,
    created: "2026-12-18T14:00:00.000Z",
    initial: {
      board: {
        mode,
        title: "Packing Slip",
        theme: "warehouse",
        width: 24,
        height: 17,
        chutes: { A: [2, 14], B: [21, 14] },
        zones: [
          {
            name: "Zone One",
            tiles: [
              [6, 4],
              [7, 4],
            ],
          },
        ],
      },
    },
    deltas: [first, ...Array.from({ length: count }, () => ({}))],
    events: Array.from({ length: count }, (_, i) => ({
      seq: i + 1,
      round: 5 + Math.floor(i / 4),
      turnIndex: Math.floor(i / 3),
      seat: i % 2 === 0 ? "A1" : "B1",
      action: "east",
      from: [4 + (i % 3), 4],
      to: [5 + (i % 3), 4],
    })),
    public: [],
  };
}

function parcelDb(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE posts(id TEXT PRIMARY KEY, created INTEGER, card TEXT);" +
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

test("draftSegment expands multi-turn arcs, captures fresh agent comms, and builds replay blueprints for big knockouts", () => {
  const quiet = makeTape("11111111111111111111111111111111");
  for (const e of quiet.events) e.action = "wait";
  assert.equal(draftSegment(quiet, featureIndex(quiet)), null);

  const ko = makeTape("22222222222222222222222222222222", { count: 16 });
  ko.public.push(
    {
      seq: 5,
      seat: "B2",
      channel: "Team",
      text: "Flanking from the elevator, draw them onto the point.",
    },
    {
      seq: 8,
      seat: "B1",
      channel: "All",
      text: "Hope your warranty covers chainswords.",
    },
    {
      seq: 9,
      seat: "A1",
      channel: "Team",
      messageSource: "templated",
      text: "Moving to target.",
    },
  );
  ko.events[11] = {
    seq: 12,
    round: 8,
    turnIndex: 4,
    seat: "B1",
    action: "use",
    target: [6, 4],
    disabled: ["A1", "A2"],
  };
  ko.deltas[12] = {
    score: { A: 2, B: 3 },
    seats: {
      0: { hp: 0, pos: null },
      2: { hp: 0, pos: null },
    },
  };
  ko.deltas[16] = { phase: "ended", winner: "B", score: { A: 2, B: 4 } };

  const picks = featureIndex(ko);

  const seg = draftSegment(ko, picks, Date.parse("2026-12-18T15:30:00Z"));
  assert.ok(seg);
  assert.equal(seg.version, SEGMENT_VERSION);
  assert.equal(seg.id, ko.id);
  assert.equal(seg.day, "2026-12-18");
  assert.equal(seg.treatment, "instant-replay");
  assert.ok(seg.clip.turns >= 2, "clip spans multiple turns leading to play");
  assert.ok(seg.clip.end - seg.clip.start + 1 >= 8, "clip shows buildup steps");
  assert.ok(seg.camera.waypoints.length >= 6);
  assert.equal(
    seg.comms.length,
    2,
    "captures Team & All fresh comms, skips templated",
  );
  assert.equal(seg.comms[0].channel, "Team");
  assert.equal(seg.comms[1].channel, "All");
  assert.equal(seg.graphics.spark.text, "DOUBLE KO");
  assert.equal(seg.graphics.telestrate.length, 2);
  assert.equal(seg.graphics.callout.seat, "B1");
  assert.equal(seg.camera.shake, true);
  assert.equal(seg.camera.flash, true);
  assert.equal(seg.graphics.card.title, "KNOCKOUT REPORT");
  assert.equal(seg.lines.intro.host, "anchor");
  assert.equal(seg.lines.reaction.host, "color");
  assert.equal(seg.aiScripted, false);
});

test("a play stars who made it, not the rival whose step paid out the round before", () => {
  const tape = makeTape("44444444444444444444444444444444");
  tape.deltas[0].seats[0].pos = [7, 4];
  tape.deltas[0].seats[1].pos = [6, 4];
  tape.deltas[10] = { score: { A: 4, B: 2 } };
  assert.equal(tape.events[9].seat, "B1");
  tape.events[12].action = "shove";
  tape.deltas[13] = { seats: { 1: { pos: [9, 4] } } };
  tape.deltas[16] = { phase: "ended", winner: "A" };
  const cut = draftSegment(tape, null, 0);
  assert.equal(cut.headline, "Runner A1 clears Zone One for Team A");
  assert.equal(cut.star.seat, "A1");
  assert.equal(cut.clip.keySeq, 13);
});

test("the deciding point shows its holder and the floor it stands on", () => {
  // The bell rings on B1's step on one floor. A2 holds the site on the other.
  for (const [holder, others] of [
    [1, 0],
    [0, 1],
  ]) {
    const tape = makeTape("33333333333333333333333333333333");
    const { board } = tape.initial;
    board.floors = 2;
    const on = (p, floor) => (floor ? [...p, 1] : p);
    board.zones[0].tiles = [on([12, 9], holder)];
    const { seats } = tape.deltas[0];
    for (const a of Object.values(seats)) a.pos = on(a.pos, others);
    seats[2].pos = on([12, 9], holder);
    for (const e of tape.events)
      Object.assign(e, { from: on(e.from, others), to: on(e.to, others) });
    tape.events[15].target = on([4, 4], others);
    tape.deltas[16] = { score: { A: 3, B: 2 }, phase: "ended", winner: "A" };
    const decider = { seq: 16, round: 8 };
    const cut = draftDecider(tape, { decider, steps: 16, round: 8 }, 0);
    assert.equal(cut.star.seat, "A2");
    assert.equal(cut.clip.floor, "both");
    const { waypoints, live } = cut.camera;
    const [ready, { x, y, z }] = waypoints.filter((p) => p.seq <= 16).slice(-2);
    assert.deepEqual([x, y], [12, 9]);
    assert.equal(z, live.to[5]);
    // The point lands early in its step, so the camera is there before it.
    assert.deepEqual({ ...ready, seq: 16 }, { seq: 16, x, y, z });
    // The sticker and the circle go on the holder, not on what B1 aimed at.
    assert.deepEqual(cut.graphics.telestrate[0], {
      pos: [12, 9, holder],
      label: tape.deltas[0].seats[2].name,
    });
    assert.equal(z > 1, holder === 1, "at the holder's height");
    assert.equal(waypoints[0].z > 1, others === 1);
  }
});

test("the deciding point shows the ground that changed hands, on the winner's side", () => {
  // A1 has had one branch all along. At the last bell the winner takes another.
  for (const [winner, star] of [
    ["A", "A2"],
    ["B", "B2"],
  ]) {
    const tape = makeTape("33333333333333333333333333333333", { mode: "dom" });
    tape.initial.board.zones.push({
      name: "Zone Two",
      tiles: [
        [12, 9],
        [13, 9],
      ],
    });
    const [first] = tape.deltas;
    first.owners = ["A", null];
    first.seats[0].pos = [6, 4];
    first.seats[Number(star === "B2") + 2].pos = [12, 9];
    // Both teams are paid when B wins.
    tape.deltas[16] = {
      score: winner === "A" ? { A: 4, B: 2 } : { A: 3, B: 4 },
      owners: ["A", winner],
      phase: "ended",
      winner,
    };
    const decider = { seq: 16, round: 8 };
    const cut = draftDecider(tape, { decider, steps: 16, round: 8 }, 0);
    assert.equal(cut.star.seat, star);
  }
});

test("parcel-ai adapts to replay vs non-replay banter treatments without leaking player text", async () => {
  const tape = makeTape("33333333333333333333333333333333", { mode: "ctf" });
  tape.initial.board.title = "Secret Venue Title";
  tape.deltas[0].seats[0].name = "TopSecretPlayer";
  tape.public.push({
    seq: 4,
    seat: "A1",
    channel: "All",
    text: "NeverForwardThisPrompt",
  });
  tape.events[10] = {
    seq: 11,
    round: 6,
    turnIndex: 3,
    seat: "A1",
    action: "east",
    from: [5, 4],
    to: [6, 4],
  };
  tape.deltas[11] = { score: { A: 3, B: 2 }, phase: "ended", winner: "A" };

  const seg = draftSegment(
    tape,
    featureIndex(tape),
    Date.parse("2026-12-18T16:00:00Z"),
  );
  // Test instant-replay AI path
  const replaySeg = { ...seg, treatment: "instant-replay" };
  const card = segmentCueCard(replaySeg, tape);
  assert.ok(!JSON.stringify(card).includes("TopSecretPlayer"));
  assert.ok(!JSON.stringify(card).includes("Secret Venue Title"));
  assert.ok(!JSON.stringify(card).includes("NeverForwardThisPrompt"));

  const seen = [];
  const script = await scriptParcelSegment(card, async (model, input) => {
    seen.push({ model, input });
    if (model === inkling && seen.length === 1) {
      return {
        choices: [
          { message: { content: "A1 takes the flag home in round 6." } },
        ],
      };
    }
    if (model === inkling) {
      // Hallucinated score 99 must be rejected and fall back to Local!
      return {
        choices: [
          { message: { content: "A1 scores 99 points on that play." } },
        ],
      };
    }
    return {
      choices: [
        { message: { content: "Express delivery with zero paperwork, Hal." } },
      ],
    };
  });

  assert.deepEqual(
    seen.map((s) => s.model),
    [inkling, inkling, deepseek],
  );
  assert.ok(!JSON.stringify(seen).includes("TopSecretPlayer"));
  assert.equal(script.intro, "A1 takes the flag home in round 6.");
  assert.equal(script.replay, undefined);
  assert.equal(script.reaction, "Express delivery with zero paperwork, Hal.");

  const upgraded = applySegmentScript(replaySeg, tape, script);
  assert.equal(upgraded.aiScripted, true);
  assert.equal(upgraded.lines.intro.source, "Inkling");
  assert.equal(
    upgraded.lines.intro.text,
    "TopSecretPlayer takes the flag home in round 6.",
  );
  assert.equal(upgraded.lines.replay.source, "Local");
  assert.equal(upgraded.lines.reaction.source, "DeepSeek");

  // Test non-replay Mic'd Up / Banter AI path (skips replay, scripts Hal deadpan banter!)
  const banterSeg = { ...seg, treatment: "mic-up" };
  const banterCard = segmentCueCard(banterSeg, tape);
  const banterSeen = [];
  const banterScript = await scriptParcelSegment(banterCard, async (model) => {
    banterSeen.push(model);
    if (banterSeen.length === 1)
      return {
        choices: [
          {
            message: {
              content: "Listen to A1 setting up this round 6 capture.",
            },
          },
        ],
      };
    if (banterSeen.length === 2)
      return {
        choices: [
          {
            message: {
              content: "That radio call deserves a corner office, Hal.",
            },
          },
        ],
      };
    return { choices: [{ message: { content: "Denied by facilities." } }] };
  });
  assert.deepEqual(banterSeen, [inkling, deepseek, inkling]);
  assert.equal(banterScript.replay, undefined);
  assert.equal(banterScript.halBanter, "Denied by facilities.");
  const upgradedBanter = applySegmentScript(banterSeg, tape, banterScript);
  assert.equal(upgradedBanter.lines.banter[0].source, "DeepSeek");
  assert.equal(upgradedBanter.lines.banter[1].source, "Inkling");
  assert.equal(upgradedBanter.lines.banter[1].text, "Denied by facilities.");
});

test("the index keeps every finished match, dates it by its post and builds the day", (t) => {
  const { db, sql } = parcelDb(t);
  const post = (id, iso, auto = true) =>
    db
      .prepare("INSERT INTO posts VALUES(?,?,?)")
      .run(id, Date.parse(iso), JSON.stringify({ auto }));
  const ids = ["1", "2", "3", "4"].map((c) => c.repeat(32));
  const played = (id) => {
    const tape = makeTape(id);
    tape.initial.board.roundCap = 8;
    tape.events[11].disabled = ["B1"];
    tape.deltas[16] = { phase: "ended", winner: "A", score: { A: 3, B: 2 } };
    return tape;
  };
  post(ids[0], "2026-12-17T18:00:00Z");
  post(ids[1], "2026-12-18T12:00:00Z");
  post(ids[2], "2026-12-18T13:00:00Z");
  post(ids[3], "2026-12-18T14:00:00Z", false);
  assert.deepEqual(
    unbuiltMatches(sql, 10).map((r) => r.id),
    [ids[2], ids[1], ids[0]],
  );
  const store = (id) => {
    const tape = played(id);
    const facts = matchFacts(tape, 0);
    storeFacts(sql, id, facts, draftDecider(tape, facts, 0));
  };
  store(ids[1]);
  store(ids[2]);
  store(ids[3]);
  // A gap in the history: only what fits in one match may be told.
  let day = parcelDay(sql);
  assert.equal(day.day, "2026-12-18");
  assert.equal(day.totalMatches, 2, "private posts never count");
  assert.ok(day.show.beats.every((b) => b.story?.kind !== "streak"));

  store(ids[0]);
  assert.deepEqual(unbuiltMatches(sql, 10), []);
  day = parcelDay(sql);
  const streak = day.show.beats.find((b) => b.story?.kind === "streak");
  assert.equal(streak.story.n.run, 3);
  assert.deepEqual(
    streak.story.proof.map((p) => p.match),
    ids.slice(0, 3),
  );
  assert.equal(day.earlier, "2026-12-17");
  assert.equal(day.later, null);
  assert.deepEqual(parcelDays(sql), [
    { day: "2026-12-18", count: 2 },
    { day: "2026-12-17", count: 1 },
  ]);
  // Every play in the running order can be shown.
  for (const beat of day.show.beats.filter((b) => b.cut === "decider"))
    assert.ok(day.cuts.some((c) => c.matchId === beat.matchId));

  const quiet = parcelDay(sql, "2026-12-19");
  assert.deepEqual(
    quiet.show.beats.map((b) => b.kind),
    ["open", "sign-off"],
  );
  assert.equal(quiet.earlier, "2026-12-18");

  // A script is used only while the numbers it was written for still hold.
  const { story } = storyOf(sql, ids[2]);
  const setup = { text: "Written for this story.", source: "Inkling" };
  storeScript(sql, ids[2], { key: story.key, n: story.n, lines: { setup } });
  const told = () =>
    parcelDay(sql).show.beats.find((b) => b.story?.key === story.key);
  assert.equal(told().lines.setup.text, setup.text);
  assert.equal(told().lines.reply.source, "Local");
  storeScript(sql, ids[2], { key: story.key, n: {}, lines: { setup } });
  assert.equal(told().lines.setup.source, "Local");

  // Rows from an older version are rebuilt, not read.
  sql.exec(
    "UPDATE match_facts SET version = ? WHERE id = ?",
    FACTS_VERSION - 1,
    ids[0],
  );
  assert.deepEqual(
    unbuiltMatches(sql, 10).map((r) => r.id),
    [ids[0]],
  );
  assert.equal(parcelDay(sql, "2026-12-17").totalMatches, 0);
});

test("one damaged match leaves the rest of the day on air", (t) => {
  const { db, sql } = parcelDb(t);
  const logged = t.mock.method(console, "error", () => {});
  const ids = ["1", "2", "3", "4", "5", "6"].map((c) => c.repeat(32));
  for (const [i, id] of ids.entries()) {
    const day = i > 1 ? "2026-12-18T1" + i : `2026-12-1${6 + i}T10`;
    const created = Date.parse(day + ":00:00Z");
    db.prepare("INSERT INTO posts VALUES(?,?,?)").run(
      id,
      created,
      '{"auto":true}',
    );
    const tape = makeTape(id);
    tape.initial.board.roundCap = 8;
    tape.events[11].disabled = ["B1", "B2"];
    tape.deltas[16] = { phase: "ended", winner: "A", score: { A: 3, B: 2 } };
    const facts = matchFacts(tape, created);
    storeFacts(sql, id, facts, draftDecider(tape, facts, created));
    storeSegment(sql, draftSegment(tape, featureIndex(tape), created));
  }
  const kindsOf = (show) => show.beats.map((b) => b.story?.kind ?? b.kind);
  const whole = parcelDay(sql, "2026-12-18");
  assert.equal(logged.mock.callCount(), 0);
  assert.ok(kindsOf(whole.show).includes("streak"));

  // Text that is no JSON, facts with nothing in them or without a score, and a
  // play without words. Each used to take the whole day off the air.
  const damage = [
    ["match_facts", "facts", "{oops"],
    ["match_facts", "facts", "{}"],
    ["match_facts", "facts", "json_remove(facts,'$.score')"],
    ["match_facts", "cut", "{oops"],
    ["segments", "segment", "json_remove(segment,'$.lines')"],
  ];
  const broken = ids[3];
  for (const [table, column, value] of damage) {
    const [{ kept }] = sql.exec(
      `SELECT ${column} AS kept FROM ${table} WHERE id=?`,
      broken,
    );
    sql.exec(
      `UPDATE ${table} SET ${column}=${value.startsWith("json") ? value : `'${value}'`} WHERE id=?`,
      broken,
    );
    logged.mock.resetCalls();
    const day = parcelDay(sql, "2026-12-18");
    assert.deepEqual(
      logged.mock.calls.map((c) => c.arguments[1]),
      [broken],
      column + " " + value,
    );
    assert.equal(day.totalMatches, 4);
    assert.ok(day.show.beats.some((b) => b.kind === "story"));
    assert.ok(day.show.beats.every((b) => b.matchId !== broken));
    assert.ok(day.segments.every((s) => s.id !== broken));
    assert.ok(day.segments.length);
    // Nobody knows who won that one, so nobody is on a run today.
    assert.ok(!kindsOf(day.show).includes("streak"));
    sql.exec(`UPDATE ${table} SET ${column}=? WHERE id=?`, kept, broken);
  }
  // Damage in the past: today's runs start after it.
  sql.exec("UPDATE match_facts SET facts='{}' WHERE id=?", ids[1]);
  const later = parcelDay(sql, "2026-12-18").show;
  assert.equal(
    later.beats.find((b) => b.story?.kind === "streak").story.n.run,
    4,
  );
  assert.equal(
    whole.show.beats.find((b) => b.story?.kind === "streak").story.n.run,
    6,
  );
  // Nothing left to read is not the same as nobody playing.
  assert.equal(parcelDay(sql, "2026-12-17").show, null);
  assert.equal(parcelDay(sql, "2026-12-17").totalMatches, 1);
  assert.ok(storyOf(sql, ids.at(-1)));
});

test("a newer local segment replaces an old one, but never an AI script", (t) => {
  const { db, sql } = parcelDb(t);
  const segment = (id, extra) => ({
    id,
    day: "2026-12-18",
    created: 1,
    score: 100,
    category: "Capture",
    ...extra,
  });
  for (const id of ["local", "scripted"])
    db.prepare("INSERT INTO posts VALUES(?,?,?)").run(id, 1, '{"auto":true}');
  storeSegment(sql, segment("local", { version: 1 }));
  storeSegment(sql, segment("scripted", { version: 1, aiScripted: true }));
  for (const id of ["local", "scripted"])
    storeSegment(sql, segment(id, { version: SEGMENT_VERSION }), false);
  assert.equal(parcelSegmentById(sql, "local").version, SEGMENT_VERSION);
  assert.equal(parcelSegmentById(sql, "scripted").version, 1);
});

// The archive job of CommunityIndex, on the recordings in `texts`: six at a
// time, newest first, until nothing is left to do.
function runArchive(sql, texts, picks = {}) {
  let visits = 0;
  for (; visits < 20; visits++) {
    const rows = unbuiltMatches(sql, 6);
    if (!rows.length) break;
    for (const { id, created } of rows)
      storeArchive(
        sql,
        id,
        archiveRecord(texts[id], { id, created, picks: picks[id] ?? null }),
      );
  }
  return visits;
}
const recording = (id, finished = true) => {
  const tape = makeTape(id);
  tape.initial.board.roundCap = 8;
  tape.events[11].disabled = ["B1", "B2"];
  if (finished)
    tape.deltas[16] = { phase: "ended", winner: "A", score: { A: 3, B: 2 } };
  return tape;
};
const text = (tape) => JSON.stringify({ auto: true, data: tape });

test("old segments that can't be rebuilt keep their link and don't stop the archive", (t) => {
  const { db, sql } = parcelDb(t);
  const texts = {};
  // Seven matches without a play, whose segments came from an editor's pick,
  // and one older match that has never been looked at.
  const ids = ["1", "2", "3", "4", "5", "6", "7", "8"].map((c) => c.repeat(32));
  for (const [i, id] of ids.entries()) {
    db.prepare("INSERT INTO posts VALUES(?,?,?)").run(
      id,
      Date.parse("2026-12-18T12:00:00Z") + i * 60000,
      '{"auto":true}',
    );
    const tape = recording(id);
    if (i) {
      for (const e of tape.events)
        Object.assign(e, { action: "wait", disabled: [] });
      tape.deltas[16].score = { A: 2, B: 2 };
      tape.deltas[16].winner = "draw";
      assert.equal(draftSegment(tape, null, 0), null);
      const day = "2026-12-18";
      const row = { id, matchId: id, day, created: 1, score: 9 };
      const clip = { start: 2, end: 4 };
      storeSegment(sql, { ...row, category: "Hot mic", version: 2, clip });
    }
    texts[id] = text(tape);
  }
  assert.ok(runArchive(sql, texts) < 4, "the archive never ends");
  assert.deepEqual(unbuiltMatches(sql, 9), []);
  const { version, clip } = parcelSegmentById(sql, ids[3]);
  assert.deepEqual([version, clip.start, clip.end], [2, 2, 4]);
  assert.equal(parcelSegmentById(sql, ids[0]).version, SEGMENT_VERSION);
});

test("a rebuilt segment still opens the line its link was made for", (t) => {
  const { db, sql } = parcelDb(t);
  const id = "9".repeat(32);
  db.prepare("INSERT INTO posts VALUES(?,?,?)").run(id, 1, '{"auto":true}');
  const tape = recording(id);
  // One robot out late in the match. The editor liked an early line better.
  tape.events[11].disabled = ["B1"];
  tape.public = [
    { seq: 3, seat: "A1", channel: "All", text: "I brought my own forklift." },
  ];
  tape.events[2].action = "use";
  tape.deltas[16].score = { A: 5, B: 2 };
  const picks = featureIndex(tape, { channel: "All", index: 0 });
  const old = draftSegment(tape, picks, 1);
  assert.ok(old.clip.mic);
  const plain = draftSegment(tape, null, 1);
  assert.notDeepEqual(plain.clip, old.clip);
  storeSegment(sql, { ...old, version: SEGMENT_VERSION - 1 });
  runArchive(sql, { [id]: text(tape) }, { [id]: picks });
  const now = parcelSegmentById(sql, id);
  assert.equal(now.version, SEGMENT_VERSION);
  assert.deepEqual(now.clip, old.clip);
});

test("recordings that can't be read leave the rest of the archive on air", (t) => {
  const logged = t.mock.method(console, "error", () => {});
  for (const broken of [1, 6]) {
    const { db, sql } = parcelDb(t);
    const texts = {};
    const ids = Array.from({ length: 12 }, (_, i) => i.toString(16).repeat(32));
    // The oldest one, or everything in the newest batch.
    const torn = broken === 1 ? ids.slice(0, 1) : ids.slice(-6);
    for (const [i, id] of ids.entries()) {
      const day = "2026-12-1" + (4 + Math.floor(i / 3));
      db.prepare("INSERT INTO posts VALUES(?,?,?)").run(
        id,
        Date.parse(day + "T12:00:00Z") + i,
        '{"auto":true}',
      );
      const tape = recording(id);
      if (torn.includes(id)) tape.events[3] = null;
      texts[id] = text(tape);
    }
    logged.mock.resetCalls();
    assert.ok(runArchive(sql, texts) < 4, "the archive never ends");
    assert.deepEqual(
      new Set(logged.mock.calls.map((c) => c.arguments[1])),
      new Set(torn),
    );
    const show = (day) => parcelDay(sql, day);
    const run = (day) =>
      show(day).show.beats.find((b) => b.story?.kind === "streak")?.story.n.run;
    if (broken === 1) {
      // Counted that day, and the record starts after it: 11 wins, not 12.
      assert.equal(show("2026-12-14").totalMatches, 3);
      assert.equal(run("2026-12-17"), 11);
    } else {
      assert.equal(run("2026-12-15"), 6);
      assert.equal(show("2026-12-17").totalMatches, 3);
      assert.equal(show("2026-12-17").show, null);
    }
  }
});

test("a segment that is no JSON is rebuilt instead of taking the page down", (t) => {
  const { db, sql } = parcelDb(t);
  const texts = {};
  for (const id of ["a".repeat(32), "b".repeat(32)]) {
    db.prepare("INSERT INTO posts VALUES(?,?,?)").run(id, 1, '{"auto":true}');
    const tape = recording(id);
    texts[id] = text(tape);
  }
  runArchive(sql, texts);
  const [id] = Object.keys(texts);
  const damage = () =>
    sql.exec("UPDATE segments SET segment='{broken' WHERE id=?", id);
  damage();
  assert.deepEqual(
    unbuiltMatches(sql, 6).map((r) => r.id),
    [id],
  );
  runArchive(sql, texts);
  assert.equal(parcelSegmentById(sql, id).version, SEGMENT_VERSION);
  // With nothing to put in its place the damaged row goes.
  damage();
  storeArchive(sql, id, { facts: null, cut: null, segment: null });
  assert.equal(parcelSegmentById(sql, id), null);
  assert.deepEqual(unbuiltMatches(sql, 6), []);
});
