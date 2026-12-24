// A whole broadcast replay at once: the director's plan, the camera that
// performs it and the effects it is about, on real recordings. The parts have
// tests of their own. This one watches what comes out of them together.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { floorOf } from "./board.js";
import { localBooth } from "./broadcast.js";
import { inPicture } from "./camera-lens.js";
import { hitsAt } from "./effect-timing.js";
import { rankedPlays } from "./highlight-picks.js";
import { landing } from "./landing.js";
import { inStep, matchStep, onScreen } from "./match-pace.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { playCalls } from "./play-calls.js";
import { createReplayCamera } from "./replay-camera.js";
import { directReplay } from "./replay-plan.js";
import { playMarks } from "./shot-framing.js";

const level = (p) => floorOf(p) * 2.7;
// The picture with the hosts, a caption and the buttons on top of it.
const desk = {
  aspect: 1022 / 620,
  height: 620,
  safe: { left: 0.02, right: 0.02, top: 0.07, bottom: 0.33 },
};
const phone = {
  aspect: 390 / 445,
  height: 445,
  safe: { left: 0.02, right: 0.02, top: 0.26, bottom: 0.42 },
};
const all = ["Team", "All", "Picket", "Booth"];

const matches = [];
(function find(x) {
  if (!x || typeof x !== "object") return;
  if (!x.initial?.board || !x.events || !x.deltas)
    return Object.values(x).forEach(find);
  const tape = normalizeMatchTape(x);
  const frames = [...matchFrames(tape)];
  const booth = tape.booth ?? localBooth(frames);
  const log = [...tape.public, ...booth, ...playCalls(frames, booth)];
  matches.push({
    frames,
    plays: rankedPlays(tape),
    log: log.sort((a, b) => a.seq - b.seq),
  });
})(
  ["pre-3v3", "pre-mortar-blast"].map((name) =>
    JSON.parse(
      gunzipSync(
        readFileSync(new URL(`fixtures/${name}.json.gz`, import.meta.url)),
      ),
    ),
  ),
);
// What a viewer gets with voices and without.
const shows = matches.flatMap(({ frames, plays, log }) =>
  [all, []].map((channels) => ({
    frames,
    ...directReplay(frames, { plays, log, channels }),
  })),
);
const shown = ({ ms, replay }) => ms + (replay?.ms ?? 0);
const finish = (i, frames) => i === frames.length - 1;

// Fly the plan at 30 pictures a second. `see` gets every one of them, with how
// far the step on the board has come.
function watch({ frames, entries, starts }, sight, see) {
  const camera = createReplayCamera(frames, { level });
  let last = 0;
  for (const [i, entry] of entries.entries()) {
    const step = i ? matchStep(frames[i - 1], frames[i]) : null;
    const at = i ? landing(frames[i - 1], frames[i], step).at : 0;
    const run = (from, ms, cue, again) => {
      camera.direct(i, cue, { sight, time: from, jump: !i, again });
      if (!i) camera.roll(ms);
      const ticks = Math.ceil(ms / 33);
      for (let n = 1; n <= ticks; n++) {
        const time = from + (ms * n) / ticks;
        const clock = inStep((time - from) * cue.rate, cue.slow);
        const lens = camera.tick(time - last, { time, sight, clock });
        last = time;
        see({ i, entry, lens, clock, at, again, kind: camera.shot.kind });
      }
    };
    run(starts[i], entry.ms, entry, false);
    if (entry.replay)
      run(
        starts[i] + entry.ms,
        entry.replay.ms,
        { ...entry, slow: entry.replay },
        true,
      );
  }
}

test("every frame has its place, and the match stays in order", () => {
  assert.ok(shows.length > 8);
  for (const { frames, entries, starts, total } of shows) {
    assert.equal(entries.length, frames.length);
    assert.equal(starts.length, frames.length);
    for (const [i, entry] of entries.entries()) {
      assert.ok(entry.ms > 0, "frame " + i);
      const next = starts[i + 1] ?? total;
      assert.ok(next >= starts[i] + shown(entry) - 0.001, "frame " + i);
    }
  }
});

test("a play is short, slow only when something lands, and whole", () => {
  let slow = 0,
    replays = 0;
  for (const { frames, entries } of shows)
    for (const [i, entry] of entries.entries()) {
      if (!i) continue;
      const most = finish(i, frames) ? 5000 : 4000;
      assert.ok(entry.ms <= most + 0.001, `frame ${i} takes ${entry.ms} ms`);
      const step = matchStep(frames[i - 1], frames[i]);
      const { size, landed } = landing(frames[i - 1], frames[i], step);
      for (const window of [entry.slow, entry.replay].filter(Boolean)) {
        assert.ok(landed, `frame ${i} is slow for nothing`);
        assert.ok(window.rate < 1);
      }
      if (entry.slow) slow++;
      if (entry.replay) {
        replays++;
        assert.ok(entry.replay.ms <= 4000);
      }
      if (size < 2) continue;
      // Whatever connects has connected before the next step may start.
      for (const effect of step.effects)
        for (const [ms, window] of [
          [entry.ms, entry.slow],
          [entry.replay?.ms, entry.replay],
        ])
          if (ms)
            assert.ok(
              onScreen(hitsAt(effect), window) < ms,
              `frame ${i} is over before its ${effect.kind}`,
            );
    }
  assert.ok(slow > 2 && replays > 1);
});

test("every big play is in the picture when it lands, clear of what lies on top", () => {
  for (const [name, sight] of Object.entries({ desk, phone })) {
    let seen = 0,
      again = 0;
    for (const show of shows) {
      const told = new Set();
      watch(show, sight, (shot) => {
        const { i, entry, lens, clock, at, kind } = shot;
        const key = i + (shot.again ? " again" : "");
        // A payout is about the letters over the zone, not about whoever ends
        // the turn.
        if (entry.size < 2 || kind === "score" || clock < at || told.has(key))
          return;
        told.add(key);
        seen++;
        if (shot.again) again++;
        const { left, right, top, bottom } = sight.safe;
        const [before, after] = [show.frames[i - 1], show.frames[i]];
        for (const { spot, tile } of playMarks(before, after, level)) {
          if (!spot) continue;
          const [x, y] = inPicture(spot, lens, sight.aspect);
          assert.ok(
            x > left - 0.01 &&
              x < 1.01 - right &&
              y > top - 0.01 &&
              y < 1.01 - bottom,
            `${name}, frame ${key}: ${tile} at ${x.toFixed(2)}, ${y.toFixed(2)}`,
          );
        }
      });
    }
    assert.ok(seen > 20 && again > 1, `${seen} plays, ${again} seen again`);
  }
});

test("the next step never starts before the last play was seen", () => {
  let plays = 0;
  for (const { frames, entries, starts, total } of shows)
    for (const [i, entry] of entries.entries()) {
      if (!entry.size) continue;
      const step = matchStep(frames[i - 1], frames[i]);
      const next = starts[i + 1] ?? total;
      const { at, landed } = landing(frames[i - 1], frames[i], step);
      if (!landed) continue;
      plays++;
      // The step has run its course on the board, at the speed it was shown.
      const ran = inStep((next - starts[i]) * entry.rate, entry.slow);
      assert.ok(ran >= step.length, `frame ${i} is cut short`);
      // Big plays leave a moment to look at the board as well.
      if (entry.size > 1)
        assert.ok(next - starts[i] - onScreen(at, entry.slow) >= 400);
    }
  assert.ok(plays > 30, plays + " plays");
});
