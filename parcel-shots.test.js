// The running order as shots, made from real recordings.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { featureIndex } from "./feature-clips.js";
import { moments } from "./fixtures/moments.js";
import { landing } from "./landing.js";
import { matchFacts } from "./match-facts.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { draftDecider, draftSegment } from "./parcel-segment.js";
import { liveCues, showShots, stepSchedule } from "./parcel-shots.js";
import { composeShow } from "./parcel-show.js";
import { lineMs } from "./speech-time.js";

const at = Date.parse("2026-12-18T12:00:00Z");
const { hill, duel, ctf, escort } = JSON.parse(
  gunzipSync(
    readFileSync(new URL("fixtures/pre-3v3.json.gz", import.meta.url)),
  ),
);
const played = [hill, duel, ctf, escort].map(({ tape: raw }, i) => {
  const tape = normalizeMatchTape(raw);
  const facts = matchFacts(tape, at + i);
  const cut = draftDecider(tape, facts, at + i);
  return {
    facts,
    frames: [...matchFrames(tape)],
    // Somebody with a slow voice has a lot to say on the way to the play.
    cut: {
      ...cut,
      comms: [
        {
          seq: cut.clip.start,
          bot: "Stampede",
          channel: "Team",
          text: "Everybody out of my way, this one is going home with me.",
        },
      ],
    },
    segment: draftSegment(tape, featureIndex(tape), at + i),
  };
});

// One day with these matches, as the page would play it.
function onAir(matches, day = "2026-12-18") {
  const [cuts, segments] = ["cut", "segment"].map((k) =>
    matches.map((m) => m[k]).filter(Boolean),
  );
  const facts = matches.map((m) => m.facts);
  const show = composeShow({ day, facts, history: [], segments, cuts });
  const shots = showShots(day, show.beats, {
    segmentOf: (beat) =>
      (beat.cut === "decider" ? cuts : segments).find(
        (s) => s.matchId === beat.matchId,
      ),
    factsOf: (id) => show.facts[id],
  });
  let time = 0;
  for (const shot of shots) {
    if (shot.kind === "live-play") {
      const { frames } = matches.find(
        (m) => m.facts.id === shot.segment.matchId,
      );
      const { start, end } = shot.segment.clip;
      shot.plain = shot.schedule = stepSchedule(frames, start, end, shot);
      Object.assign(shot, liveCues(shot));
    }
    shot.from = time;
    time += shot.duration;
  }
  return { beats: show.beats, shots };
}
const plays = (shots) => shots.filter((s) => s.kind === "live-play");
const text = (beat) => Object.values(beat.lines).map((l) => l.text);

test("every show is on its first play within 10 seconds, whatever the date", () => {
  for (let i = 0; i < 6; i++)
    for (const matches of [played, ...played.map((m) => [m])]) {
      const { beats, shots } = onAir(matches, "2026-12-" + (18 + i));
      const [first] = plays(shots);
      assert.equal(shots[0].kind, "opener");
      assert.ok(shots[1] === first && first.beat === beats[0]);
      assert.equal(beats[0].kind, "story");
      assert.equal(beats[1].kind, "open");
      // Hal's introduction is heard over the picture, and the play itself
      // lands inside the 10 seconds as well.
      assert.equal(first.cues[0].text, beats[0].lines.setup.text);
      assert.ok(first.cues.every((c) => !c.comm));
      const { keySeq } = first.segment.clip;
      const lands = first.schedule.steps.find((s) => s.seq === keySeq).start;
      assert.ok(first.from + lands < 10, `lands at ${first.from + lands}`);
    }
});

test("a play is shown once, and the desk talks about it afterwards", () => {
  const { beats, shots } = onAir(played);
  const shown = plays(shots).map((s) => s.segment);
  for (const a of shown)
    for (const b of shown)
      if (a !== b && a.matchId === b.matchId)
        assert.ok(a.clip.end < b.clip.start || b.clip.end < a.clip.start);
  const said = shots
    .filter((s) => s.beat === beats[0])
    .flatMap((s) => s.cues.map((c) => [s.kind, c.text]));
  const { setup, reply, call, close } = beats[0].lines;
  assert.deepEqual(said, [
    ["live-play", setup.text],
    ["live-play", call.text],
    ["desk", reply.text],
    ["desk", close.text],
  ]);
});

test("without a play for the best story, number 1 opens the show", () => {
  const bare = played.map((m) => ({ ...m, cut: null, segment: null }));
  const withPlay = (i, more) => ({
    ...bare[0],
    facts: {
      ...played[2].facts,
      id: String(i).repeat(32),
      at: at + 10 + i,
      ...more,
    },
    segment: {
      ...played[2].segment,
      id: String(i).repeat(32),
      matchId: String(i).repeat(32),
    },
    frames: played[2].frames,
  });
  const lead = {
    ...bare[0],
    facts: {
      ...bare[0].facts,
      finish: "distance",
      hole: { by: 9, A: 0, B: 9, round: bare[0].facts.cap - 2 },
    },
  };
  const day = [lead, ...[1, 2, 3].map((i) => withPlay(i))];
  const { beats, shots } = onAir(day);
  assert.deepEqual(
    beats.map((b) => b.label ?? b.kind),
    [
      "Number 1",
      "open",
      "Comeback",
      "Top 3",
      "Number 3",
      "Number 2",
      ...(beats.at(-2).kind === "courier" ? ["Courier of the day"] : []),
      "sign-off",
    ],
  );
  assert.equal(shots[1].kind, "live-play");
  assert.ok(shots[1].beat === beats[0]);
  assert.match(text(beats[3])[0], /You have seen number 1/);
  // A single play is no list.
  const one = onAir([lead, withPlay(1)]).beats;
  assert.equal(one[0].label, "Play of the day");
  assert.equal(one.filter((b) => b.kind === "play").length, 1);
  assert.ok(!shots.some((s) => s.kind === "instant-replay"));
  // With no play at all the desk opens, and says what it is about to tell.
  const none = onAir([lead]);
  assert.deepEqual(
    none.beats.slice(0, 2).map((b) => b.kind),
    ["open", "story"],
  );
  assert.equal(none.shots[1].kind, "desk");
});

test("nobody talks over anybody, and Hal's call lands on the play", () => {
  // Three long radio lines, one of them on the play itself, in slow voices.
  const { frames, segment } = played[2];
  const { start, keySeq } = segment.clip;
  const comms = [start, keySeq - 1, keySeq].map((seq) => ({
    seq,
    bot: "Stampede",
    channel: "Team",
    text: "I have the parcel and I am coming home, so keep that door open.",
  }));
  const plain = stepSchedule(frames, start, segment.clip.end, { comms });
  const line = (words) => ({ host: "anchor", text: words });
  const { cues, schedule, duration } = liveCues({
    segment,
    schedule: plain,
    lines: {
      setup: line("They were two down with four rounds left. Watch this."),
      call: line("And the parcel is home!"),
      cue: { host: "color", text: "I would like that on a mug, Hal." },
    },
  });
  assert.equal(cues.length, 6);
  for (const [i, cue] of cues.entries()) {
    const ends = cue.at + lineMs(cue, cue.bot) / 1000;
    assert.ok(ends <= (cues[i + 1]?.at ?? duration), `line ${i} is cut off`);
    // A radio line is heard as its own step begins. The play waits for the call.
    if (cue.comm && cue.comm.seq !== keySeq)
      assert.equal(
        cue.at,
        schedule.steps.find((s) => s.seq === cue.comm.seq).start,
      );
  }
  const lands = schedule.steps.find((s) => s.seq === keySeq).start;
  const call = cues.find((c) => c.text === "And the parcel is home!").at;
  assert.ok(Math.abs(lands - call) <= 0.351, `${lands} and ${call}`);
  // Waiting never drops, shortens or reorders a step.
  assert.deepEqual(
    schedule.steps.map((s) => [s.seq, s.duration]),
    plain.steps.map((s) => [s.seq, s.duration]),
  );
  for (const [i, step] of schedule.steps.entries())
    if (i) {
      const before = schedule.steps[i - 1];
      assert.ok(step.start >= before.start + before.duration - 1e-9);
    }
});

test("a step says when it lands in its own time on screen", () => {
  const frames = moments["jetpack stomp"];
  const { at } = landing(...frames);
  for (const options of [{}, { speed: 0.44 }]) {
    const [step] = stepSchedule(frames, 1, 1, options).steps;
    // The board shows this much of the step at that moment.
    const shown = (step.stepMs * step.hit) / step.duration;
    assert.ok(Math.abs(shown - at) < 1e-6, `${shown} and ${at}`);
  }
});
