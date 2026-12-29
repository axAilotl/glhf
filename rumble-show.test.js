// What the booth, the replay and the archive make of a Royal Rumble. Every match
// here is played by the real engine and read back from its recording.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { makeArena } from "./arenas.js";
import { cues, reactionTo } from "./booth-reactions.js";
import { highlight, localBooth } from "./broadcast.js";
import { BroadcastDesk } from "./broadcast-desk.js";
import { castName, cueCard } from "./broadcast-ai.js";
import { dailyReel } from "./daily-reel.js";
import { customBots } from "./drives.js";
import { featureIndex, playActor } from "./feature-clips.js";
import { isFeature, openClipTitle, rankedPlays } from "./highlight-picks.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { boothLine } from "./match-booth.js";
import { matchGear } from "./match-effects.js";
import { studyMatch } from "./match-study.js";
import {
  frameDelta,
  matchFrames,
  matchTape,
  normalizeMatchTape,
} from "./match-tape.js";
import { spotsIn } from "./modes/rumble.js";
import {
  archiveRecord,
  parcelDay,
  parcelSchema,
  showRecord,
  storeArchive,
  storyOf,
  unbuiltMatches,
} from "./parcel-index.js";
import { draftSegment } from "./parcel-segment.js";
import { playCalls } from "./play-calls.js";
import { evidenceWindow } from "./raven-study.js";
import { createReplayCamera } from "./replay-camera.js";
import { replayMoments } from "./replay-moments.js";
import { directReplay } from "./replay-plan.js";
import { footprintFor, rosterFor } from "./roster.js";
import { rumbleKnockOut, rumbleResult } from "./rumble-booth.js";
import {
  bothOut,
  rumbleStakes,
  rumbleStanding,
  rumbleVersions,
} from "./rumble-calls.js";
import { castOf, payoutMarks, teamAxis } from "./shot-framing.js";
import { recorded } from "./test-carry.js";

const names = Object.fromEntries(
  [..."ABCDEFGHIJKL"].map((side, i) => [side, "Robot " + (i + 1)]),
);
function start(n, change = {}) {
  const s = structuredClone(
    createMatch(
      makeArena({ mode: "rumble", size: footprintFor("rumble", n), seed: 4 }),
      rosterFor("rumble", n).map((id) => ({
        id,
        team: id[0],
        name: names[id[0]],
        bot: "Dusty",
        weapon: "Glock",
        utility: "Bubble",
        control: "Agent",
      })),
      "A",
    ),
  );
  s.seq = 0;
  for (const a of s.seats) Object.assign(a, change.all, change[a.id]);
  return s;
}
// Plays until the end. Without an action from `next` a turn runs out.
function play(s, next = () => null) {
  const states = [s];
  while (states.at(-1).phase === "playing" && states.length < 400) {
    const now = states.at(-1);
    const cmd = next(now);
    for (const f of playMatch(
      now,
      cmd ?? { action: "wait" },
      undefined,
      false,
      () => 1,
    )) {
      const { seq, round, turnIndex } = states.at(-1);
      Object.assign(f.lastEvent, { seq: seq + 1, round, turnIndex });
      Object.assign(f.lastEvent, { remaining: 0, ...(!cmd && timeout) });
      f.seq = seq + 1;
      states.push(f);
    }
  }
  return states;
}
const timeout = { timeout: true };
function record(states) {
  const entries = states.map((s, i) => ({
    delta: frameDelta(states[i - 1] ?? null, s),
    ...(i && { event: s.lastEvent }),
  }));
  const room = {
    state: states.at(-1),
    runId: "c".repeat(32),
    created: 0,
    brief: "",
    opener: "A",
    comms: [],
    broadcast: true,
  };
  const tape = JSON.parse(JSON.stringify(matchTape(room, entries)));
  return normalizeMatchTape(tape);
}
const framesOf = (states) => [...matchFrames(record(states))];
const pass = () => ({ action: "wait" });
const spot = (s, i = 0) => s.board.zones[i].tiles;
const said = (frames, from) =>
  localBooth(frames).filter((c) => c.host === from);
const wrong = /Team [A-L]\b|undefined|null|NaN| vs /;

// A1 shoots everybody else, one after the other, on the last spot.
function shootout(n) {
  const s = start(n, { all: { hp: 1, redeploys: 0, knockouts: 3 } });
  s.seats[0].pos = spot(s)[0];
  return play(s, (now) => {
    const [a, ...rest] = now.seats;
    if (now.activeSeat !== "A1") return pass();
    if (now.lastEvent?.seat === "A1") return pass();
    const target = rest.find((b) => b.hp);
    // Put the next one right beside the gun.
    target.pos = spot(now)[1];
    a.ammo = a.maxAmmo;
    return { action: "use", target: target.pos };
  });
}

test("a rumble down to one robot is called, clipped and signed off by name", () => {
  const states = shootout(4);
  const tape = record(states);
  const frames = [...matchFrames(tape)];
  const last = frames.at(-1);
  assert.equal(last.reason, "Last robot standing.");
  const hal = said(frames, "anchor").map((c) => c.text);
  assert.match(hal.at(-1), /^Robot 1 is the last robot standing, with \d+ /);
  const plays = rankedPlays(tape);
  assert.equal(plays[0].category, "Last robot standing");
  assert.equal(plays[0].side, "A");
  assert.ok(plays[0].won && isFeature(plays[0]));
  // The kind of ending is no secret. Who it was is.
  assert.doesNotMatch(openClipTitle(plays[0]), /Robot \d/);
  assert.match(plays.map((p) => p.title).join(), /Robot 2 out for good/);
  const reactions = frames
    .slice(1)
    .flatMap((s, i) => reactionTo(frames[i], s)?.play ?? []);
  assert.equal(reactions.at(-1), "Last robot standing");
  assert.equal(reactions.filter((p) => p === "Elimination").length, 2);
  // What the booth had no room for gets a short call.
  const calls = playCalls(frames, []);
  assert.match(calls.map((c) => c.text).join(), /Robot 2/);
  for (const text of [...hal, ...calls.map((c) => c.text)])
    assert.doesNotMatch(text, wrong);
  const moments = replayMoments(frames);
  assert.ok(moments.some((m) => m.label === "B1 out"));
  assert.ok(moments.every((m) => !/\b[A-L]1 out/.test(m.blind)));
});

test("a clip in the index belongs to its star, whoever had the turn", () => {
  // The others run out of redeploys as the floor closes, and one stays inside.
  const s = start(4, {
    all: { redeploys: 0, knockouts: 3 },
    A1: { bot: "Biscuit" },
    C1: { bot: customBots[0] },
  });
  const states = play(s, (now) => {
    const [last] = spotsIn(now.board, now.board.schedule.at(-1));
    now.seats[2].pos = spot(now, last)[0];
    // A clip needs a play, so somebody takes a step before the floor closes.
    const route = matchOptions(now).routes.find((r) => !r.sprint);
    if (now.activeSeat !== "D1" || !route) return pass();
    return { action: "move_path", steps: route.steps };
  });
  const tape = record(states);
  const star = featureIndex(tape)[0];
  const end = tape.events[star.end - 1];
  assert.equal(states.at(-1).winner, "C");
  assert.notEqual(end.seat, "C1");
  assert.deepEqual(
    [star.category, star.team, star.bot, star.kos],
    ["Last robot standing", "C", customBots[0], undefined],
  );
});

test("a robot that puts itself out is not named twice, and long names fit", () => {
  const lines = (facts) =>
    rumbleVersions.Elimination.map((v) => v({ left: "3 robots", ...facts }));
  const alone = lines({ by: "Rook", gone: "Rook", itself: true });
  assert.equal(alone.filter(Boolean).length, 4);
  const s = start(8);
  for (const a of s.seats) a.name = "W".repeat(24);
  const after = structuredClone(s);
  for (const a of after.seats.slice(0, 5))
    Object.assign(a, { hp: 0, out: true });
  after.lastEvent = { disabled: ["A1", "B1"], closed: ["C1", "D1", "E1"] };
  for (const area of [undefined, "The floor closes in as round 11 ends."]) {
    const text = rumbleKnockOut(after, s, area);
    assert.match(text, / down\. The closing floor takes 3 robots\./);
    assert.ok(text.length <= 160, text);
  }
  for (const a of after.seats) Object.assign(a, { hp: 0, out: true, place: 2 });
  Object.assign(after, { phase: "ended", winner: "A" });
  after.seats[0].place = 1;
  for (const a of after.seats.slice(4)) a.place = 5;
  assert.ok(rumbleResult(after).length <= 160, rumbleResult(after));
});

test("the closing area is announced and called, on turns that ran out as well", () => {
  for (const next of [pass, undefined]) {
    const states = play(start(4), next);
    const frames = framesOf(states);
    const bells = frames.filter((s) => s.lastEvent?.closed);
    assert.ok(bells.length);
    const news = frames.filter((s) => s.lastEvent?.announcement);
    assert.equal(news.length, 2);
    const track = said(frames, "anchor");
    const at = (s) => track.find((c) => c.seq === s.lastEvent.seq)?.text;
    assert.equal(
      at(news[0]),
      "The floor closes in as round 6 ends. 3 spots stay open.",
    );
    // The hosts read the schedule as it is, or they would get it wrong.
    const bell = frames[news[0].lastEvent.seq - 1];
    assert.equal(highlight(news[0], bell, []).exact, true);
    assert.match(at(news[1]), /as round 11 ends\. One spot stays open\.$/);
    for (const s of bells) assert.match(at(s), /The closing floor takes /);
    // It is nobody's play: no clip, no credit and no knockout in the study.
    const tape = record(states);
    assert.deepEqual(
      rankedPlays(tape).filter((p) => /out/.test(p.title)),
      [],
    );
    for (const s of bells) {
      const gear = matchGear(frames[s.lastEvent.seq - 1], s);
      assert.ok(gear.some((e) => e.kind === "closed"));
      assert.ok(!gear.some((e) => e.kind === "ko"));
      assert.deepEqual(playActor(tape, s.lastEvent.seq).kos, undefined);
      const before = frames[s.lastEvent.seq - 1];
      assert.equal(reactionTo(before, s).play, "Floor closes");
      assert.deepEqual(
        castOf(before, s).others.filter((id) => s.lastEvent.closed.includes(id))
          .length,
        s.lastEvent.closed.filter((id) => id !== s.lastEvent.seat).length,
      );
    }
    const kinds = studyMatch(tape).moments.map((m) => m.kind);
    assert.ok(kinds.includes("closed") && !kinds.includes("knockout"));
  }
});

test("every way a rumble can end has its own sign-off", () => {
  const board = { zones: [], seed: 0 };
  const seat = (id, place, out) => ({
    ...{ id, team: id[0], place, out, name: "x".repeat(24) },
  });
  const heard = (seats, score, winner) => {
    const s = {
      ...{ mode: "rumble", phase: "ended", board, seats, score, winner },
      lastEvent: { seq: 9, round: 15, seat: "A1", timeout: true },
    };
    const { anchor } = highlight(s, s, [{ seq: 0, round: 1 }]);
    assert.ok(anchor.length + 3 * 22 <= 160, anchor);
    return anchor;
  };
  const [a, b, c] = [seat("A1", 1), seat("B1", 2), seat("C1", 3)];
  assert.equal(
    heard([a, b, c], { A: 4, B: 3, C: 0 }, "A"),
    "Time is up. A1 wins with 4 points.",
  );
  assert.equal(
    heard([a, b, c], { A: 1, B: 1, C: 0 }, "A"),
    "A1 wins. B1 has 1 point too, but went down more often.",
  );
  assert.equal(
    heard([a, seat("B1", 1), c], { A: 1, B: 1, C: 0 }, "draw"),
    "It ends in a draw between A1 and B1, on 1 point each.",
  );
  const gone = [seat("A1", 1, true), seat("B1", 2, true), seat("C1", 3, true)];
  assert.equal(
    heard(gone, { A: 2, B: 1, C: 7 }, "A"),
    "The last robots go out together. A1 wins with 2 points.",
  );
  const many = [..."ABCDEFGH"].map((t) => seat(t + 1, 1));
  assert.equal(
    heard(many, Object.fromEntries([..."ABCDEFGH"].map((t) => [t, 0])), "draw"),
    "It ends in a draw between 8 robots, on 0 points each.",
  );
});

test("a spot is taken, shared and cleared by robots, not by teams", () => {
  const s = start(3);
  const [here, beside] = spot(s);
  s.seats[0].pos = here;
  const before = { ...s, lastEvent: null };
  const after = structuredClone(s);
  after.lastEvent = { seat: "C1", action: "east", seq: 3, round: 1 };
  after.seats[2].pos = beside;
  assert.match(boothLine(after, before).text, /^Watercooler (is|has) /);
  assert.doesNotMatch(boothLine(after, before).text, wrong);
  after.lastEvent = { seat: "C1", action: "east", seq: 3, round: 1 };
  after.seats[0].pos = [0, 0];
  assert.equal(
    boothLine(after, before).text,
    "Robot 3 takes the floor at Watercooler, all alone.",
  );
  // A spot pays at the bell, and the replay shows the robot that got it.
  const paid = start(3);
  paid.seats[1].pos = here;
  const frames = framesOf(play(paid, pass));
  const [bell] = replayMoments(frames).filter((m) => m.blind === "Score");
  assert.equal(bell.label, "+1 B1");
  const marks = payoutMarks(
    frames[bell.index - 1],
    frames[bell.index],
    () => 0,
  );
  assert.ok(marks.some((m) => String(m.tile) === String(here)));
  assert.equal(
    reactionTo(frames[bell.index - 1], frames[bell.index]).play,
    "Point",
  );
});

test("the leader is the best robot that can still win", () => {
  const s = start(3);
  s.score = { A: 5, B: 2, C: 1 };
  s.round = 15;
  assert.equal(rumbleStanding(s).leader, "Robot 1");
  s.seats[0].out = true;
  const now = rumbleStanding(s);
  assert.deepEqual(
    [now.leader, now.chaser, now.gap, now.kind],
    ["Robot 2", "Robot 3", "1 point", "behind at the end"],
  );
  s.score.C = 2;
  assert.equal(rumbleStanding(s).kind, "level at the end");
});

test("every kind of rumble line has four versions and a reaction", () => {
  const facts = {
    ...{ actor: "Rook", by: "Rook", victim: "Nova", leader: "Rook" },
    ...{ chaser: "Nova", points: "3 points", gap: "1 point", tied: 3 },
    ...{ gone: "Nova", lost: "Nova and Vesper", left: "3 rounds", out: 2 },
    winner: "Rook",
  };
  for (const play of Object.keys(rumbleVersions)) assert.ok(cues[play], play);
  for (const [kind, versions] of [
    ...Object.entries(rumbleVersions),
    ...Object.entries(rumbleStakes),
    ["Both out", bothOut],
  ])
    for (const by of ["Rook", null]) {
      const lines = versions.map((v) => v({ ...facts, by })).filter(Boolean);
      assert.ok(new Set(lines).size >= 4, kind);
      for (const line of lines) {
        assert.match(line, /^[A-Z0-9].*[.!]$/, kind);
        assert.doesNotMatch(line, wrong);
        assert.ok(line.length <= 70, line);
      }
    }
});

test("the camera flies a rumble of any size and shows whom the floor takes", () => {
  for (const n of [2, 12]) {
    const states = play(start(n), pass);
    const tape = record(states);
    const frames = [...matchFrames(tape)];
    assert.equal(teamAxis(frames[0]).level, null);
    const { entries } = directReplay(frames, { plays: rankedPlays(tape) });
    const camera = createReplayCamera(frames, { level: () => 0 });
    const safe = { left: 0, right: 0, top: 0, bottom: 0 };
    const sight = { aspect: 1.6, height: 700, safe };
    const keys = entries.map((entry, i) => {
      camera.direct(i, entry, { sight, time: i * 4000, jump: true });
      assert.ok([...camera.shot.goal].every(Number.isFinite));
      return camera.shot.key;
    });
    const closed = frames.findIndex(
      (s) => s.lastEvent?.closed && s.phase !== "ended",
    );
    assert.ok(keys.some((key) => key === "closed:" + closed));
  }
});

test("a custom chassis has a name and a short description, never its key", () => {
  for (const bot of customBots)
    assert.match(
      castName(bot),
      /^Custom \((small|medium|large) build, [a-z ]+\)$/,
    );
  assert.equal(castName("Overhead"), "Overhead (Hovering middle manager)");
  const s = start(2, { A1: { bot: customBots[0] } });
  assert.doesNotMatch(JSON.stringify(cueCard(s, { anchor: "" })), /:[a-z]+:/);
});

test("a stored rumble leaves the show of its day as it was", (t) => {
  const day = (withRumble) => {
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
    const store = (id, tape, created) => {
      const data = { ...tape, id };
      db.prepare("INSERT INTO posts VALUES(?,?,?)").run(
        ...[id, created, '{"auto":true}'],
      );
      const text = JSON.stringify({ auto: true, data });
      storeArchive(sql, id, archiveRecord(text, { created }));
    };
    const noon = Date.parse("2026-12-18T12:00:00Z");
    store("a".repeat(32), normalizeMatchTape(recorded().end()), noon);
    if (withRumble) store("c".repeat(32), record(shootout(4)), noon + 1000);
    assert.deepEqual(unbuiltMatches(sql, 10), []);
    assert.equal(storyOf(sql, "c".repeat(32)), null);
    return parcelDay(sql, "2026-12-18");
  };
  const alone = day(false);
  assert.equal(alone.totalMatches, 1);
  assert.ok(alone.show);
  assert.deepEqual(day(true), alone);
});

test("the archive leaves a rumble out and keeps every other match", async () => {
  const rumble = record(shootout(4));
  const other = normalizeMatchTape(recorded().end());
  assert.deepEqual(showRecord(rumble, 0), { facts: null, cut: null });
  assert.equal(draftSegment(rumble, null, 0), null);
  // It is a row like that of any match without a show, not a damaged one.
  assert.deepEqual(
    archiveRecord(JSON.stringify({ auto: true, data: rumble }), { created: 0 }),
    { facts: null, cut: null, segment: null },
  );
  assert.ok(showRecord(other, 0).facts);
  const tapes = { rumble, other };
  const rows = (ids) => ids.map((id) => ({ id, picks: null }));
  const read = async (id) => tapes[id];
  const alone = await dailyReel(rows(["other"]), read);
  const both = await dailyReel(rows(["rumble", "other"]), read);
  assert.equal(both.missing, 0);
  const of = ({ reel }, id) =>
    reel.filter((r) => r.url === "/replay/" + id).map((r) => r.clip);
  assert.ok(of(both, "rumble").length);
  assert.deepEqual(of(both, "other"), of(alone, "other"));
  // The study counts it as a rumble, and Raven's sample is about teammates.
  const report = studyMatch(rumble);
  assert.equal(report.coverage, "rumble");
  assert.equal(evidenceWindow(rumble, report), null);
});

test("the live booth calls the area and the end on turns that ran out", async () => {
  const states = play(start(4));
  const room = { runId: "r", booth: [], comms: [] };
  const desk = new BroadcastDesk();
  for (const [i, after] of states.slice(1).entries()) {
    const before = states[i];
    Object.assign(room, { state: after, seq: after.seq });
    const jobs = [];
    const deltas = [
      { delta: frameDelta(before, after), event: after.lastEvent },
    ];
    // Nobody answers, so the local lines air.
    const silent = () => Promise.reject(Error("offline"));
    await desk.play(room, before, deltas, silent, (job) => jobs.push(job));
    await Promise.all(jobs);
    desk.drain(room);
  }
  const hal = room.booth.filter((c) => c.host === "anchor");
  const heard = (s) => hal.some((c) => c.seq === s.seq);
  const news = states.filter(
    ({ lastEvent: e, phase }) =>
      phase === "ended" || e?.closed || e?.announcement,
  );
  assert.ok(news.length >= 4);
  assert.ok(news.every(heard));
  // Any other turn that ran out is still no news.
  assert.equal(hal.length, news.length);
});

test("news of the closing area airs while the hosts still work on another call", async () => {
  const states = play(start(4), pass);
  const bells = states.filter((s) => s.lastEvent?.announcement);
  assert.equal(bells.length, 2);
  const never = () => new Promise(() => {});
  for (const bell of bells) {
    const room = { runId: "r", booth: [], comms: [] };
    const desk = new BroadcastDesk();
    const step = (after) => {
      const before = states[states.indexOf(after) - 1];
      Object.assign(room, { state: after, seq: after.seq });
      const event = after.lastEvent;
      const deltas = [{ delta: frameDelta(before, after), event }];
      return desk.play(room, before, deltas, never, () => {});
    };
    // The opener is out with the models and nobody has answered yet.
    await step(states[1]);
    assert.equal(desk.drain(room), false);
    const { anchor } = room.pendingCall;
    await step(bell);
    assert.equal(room.booth[0].text, anchor);
    assert.match(room.pendingCall.anchor, /^The floor closes in as round /);
  }
});
