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
  parcelDay,
  parcelDays,
  parcelSchema,
  parcelSegmentById,
  skipSegment,
  storeSegment,
  unbuiltSegments,
} from "./parcel-index.js";
import {
  draftSegment,
  isParcelWorthy,
  selectShow,
  showOpenerLines,
} from "./parcel-segment.js";

function makeTape(id, { mode = "hill", count = 10 } = {}) {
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

test("draftSegment ignores quiet matches and builds rich ESPN blueprints for standout plays", () => {
  const quiet = makeTape("11111111111111111111111111111111");
  for (const e of quiet.events) e.action = "wait";
  assert.equal(isParcelWorthy(featureIndex(quiet)), false);
  assert.equal(draftSegment(quiet, featureIndex(quiet)), null);

  const ko = makeTape("22222222222222222222222222222222");
  ko.events[5] = {
    seq: 6,
    round: 7,
    seat: "B1",
    action: "use",
    target: [6, 4],
    disabled: ["A1", "A2"],
  };
  ko.deltas[6] = {
    score: { A: 2, B: 3 },
    seats: {
      0: { hp: 0, pos: null },
      2: { hp: 0, pos: null },
    },
  };
  ko.deltas[10] = { phase: "ended", winner: "B", score: { A: 2, B: 4 } };

  const picks = featureIndex(ko);
  assert.equal(isParcelWorthy(picks), true);

  const seg = draftSegment(ko, picks, Date.parse("2026-12-18T15:30:00Z"));
  assert.ok(seg);
  assert.equal(seg.id, ko.id);
  assert.equal(seg.day, "2026-12-18");
  assert.equal(seg.graphics.spark.text, "DOUBLE KO");
  assert.equal(seg.graphics.telestrate.length, 2);
  assert.equal(seg.graphics.callout.seat, "B1");
  assert.equal(seg.camera.live.from.length, 6);
  assert.equal(seg.camera.replay.to.length, 6);
  assert.equal(seg.camera.shake, true);
  assert.equal(seg.camera.flash, true);
  assert.equal(seg.graphics.card.title, "KNOCKOUT REPORT");
  assert.equal(seg.lines.intro.host, "anchor");
  assert.equal(seg.lines.reaction.host, "color");
  assert.equal(seg.aiScripted, false);
});

test("parcel-ai keeps player/venue names out of prompts and localizes validated lines", async () => {
  const tape = makeTape("33333333333333333333333333333333", { mode: "ctf" });
  tape.initial.board.title = "Secret Venue Title";
  tape.deltas[0].seats[0].name = "TopSecretPlayer";
  tape.public.push({
    seq: 4,
    seat: "A1",
    channel: "All",
    text: "NeverForwardThisPrompt",
  });
  tape.events[6] = {
    seq: 7,
    round: 6,
    seat: "A1",
    action: "east",
    from: [5, 4],
    to: [6, 4],
  };
  tape.deltas[7] = { score: { A: 3, B: 2 }, phase: "ended", winner: "A" };

  const seg = draftSegment(
    tape,
    featureIndex(tape),
    Date.parse("2026-12-18T16:00:00Z"),
  );
  const card = segmentCueCard(seg, tape);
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

  const upgraded = applySegmentScript(seg, tape, script);
  assert.equal(upgraded.aiScripted, true);
  assert.equal(upgraded.lines.intro.source, "Inkling");
  assert.equal(
    upgraded.lines.intro.text,
    "TopSecretPlayer takes the flag home in round 6.",
  );
  assert.equal(upgraded.lines.replay.source, "Local");
  assert.equal(upgraded.lines.reaction.source, "DeepSeek");
  assert.equal(
    upgraded.lines.reaction.text,
    "Express delivery with zero paperwork, Hal.",
  );
});

test("parcel-index persists daily segments, skips quiet matches, and builds varied 5-play shows", (t) => {
  const { db, sql } = parcelDb(t);
  const addPost = (id, iso, auto = true) =>
    db
      .prepare("INSERT INTO posts VALUES(?,?,?)")
      .run(id, Date.parse(iso), JSON.stringify({ auto }));

  const seg = (id, day, score, category, mode = "hill") => ({
    version: 1,
    id,
    matchId: id,
    day,
    created: Date.parse(day + "T12:00:00Z"),
    score,
    category,
    mode,
    headline: category + " " + id,
  });

  addPost("manual", "2026-12-18T10:00:00Z", false);
  addPost("quiet", "2026-12-18T11:00:00Z", true);
  addPost("a1", "2026-12-18T12:00:00Z", true);
  addPost("a2", "2026-12-18T13:00:00Z", true);
  addPost("prev", "2026-12-17T18:00:00Z", true);

  storeSegment(sql, seg("manual", "2026-12-18", 120, "Upset"));
  storeSegment(sql, seg("a1", "2026-12-18", 115, "Capture", "ctf"));
  storeSegment(sql, seg("a2", "2026-12-18", 105, "Assist", "hill"));
  storeSegment(sql, seg("prev", "2026-12-17", 110, "Last stand", "dom"));
  skipSegment(sql, "quiet");

  assert.equal(parcelSegmentById(sql, "manual"), null);
  assert.equal(parcelSegmentById(sql, "a1").category, "Capture");
  assert.deepEqual(unbuiltSegments(sql, 10), []);

  const latest = parcelDay(sql);
  assert.equal(latest.day, "2026-12-18");
  assert.equal(latest.earlier, "2026-12-17");
  assert.equal(latest.later, null);
  assert.equal(latest.totalMatches, 3);
  assert.deepEqual(latest.showIds, ["a1", "a2"]);
  assert.deepEqual(parcelDays(sql), [
    { day: "2026-12-18", count: 2 },
    { day: "2026-12-17", count: 1 },
  ]);

  const yesterday = parcelDay(sql, "2026-12-17");
  assert.equal(yesterday.later, "2026-12-18");
  assert.equal(yesterday.segments.length, 1);

  const many = [
    seg("s1", "2026-12-18", 120, "Capture", "ctf"),
    seg("s2", "2026-12-18", 118, "Capture", "ctf"),
    seg("s3", "2026-12-18", 110, "Assist", "hill"),
    seg("s4", "2026-12-18", 108, "Last stand", "dom"),
    seg("s5", "2026-12-18", 105, "Rescue", "escort"),
    seg("s6", "2026-12-18", 102, "Upset", "hill"),
  ];
  const show = selectShow(many, 5);
  assert.equal(show.length, 5);
  assert.ok(
    !show.some((x) => x.id === "s2"),
    "varied categories outrank duplicate Capture",
  );

  const open = showOpenerLines("2026-12-18", 5);
  assert.match(open.anchor, /Parcel Center/);
  assert.match(open.color, /5 standout plays/);
});
