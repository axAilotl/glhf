import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { localBooth } from "./broadcast.js";
import { rankedPlays } from "./highlight-picks.js";
import { landing } from "./landing.js";
import { matchStep, onScreen } from "./match-pace.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { lineId, spokenLine } from "./match-view.js";
import { directReplay, pace } from "./replay-plan.js";
import { lineMs } from "./speech-time.js";

const tapes = [];
(function find(x) {
  if (!x || typeof x !== "object") return;
  if (x.initial?.board && x.events && x.deltas)
    return tapes.push(normalizeMatchTape(x));
  Object.values(x).forEach(find);
})(
  ["pre-3v3", "pre-mortar-blast", "busy"].map((name) =>
    JSON.parse(
      gunzipSync(
        readFileSync(new URL(`fixtures/${name}.json.gz`, import.meta.url)),
      ),
    ),
  ),
);
const all = ["Team", "All", "Picket", "Booth"];
// A 2v2 with 260 frames, played to the last round. Something is always up.
const busy = tapes.at(-1);
function study(tape, options) {
  const frames = [...matchFrames(tape)];
  const log = [...tape.public, ...(tape.booth ?? localBooth(frames))].sort(
    (a, b) => a.seq - b.seq,
  );
  const plays = rankedPlays(tape);
  return { frames, log, ...directReplay(frames, { plays, log, ...options }) };
}

test("a plan has one entry for every frame and leaves the frames alone", () => {
  assert.ok(tapes.length);
  for (const tape of tapes) {
    const copy = structuredClone(tape);
    const { frames, entries, starts, total } = study(tape, { channels: all });
    assert.equal(entries.length, frames.length);
    for (const [i, entry] of entries.entries()) {
      assert.ok(entry.ms > 0, "frame " + i + " is never skipped");
      assert.ok(entry.rate > 0);
      assert.ok(["wide", "follow", "close"].includes(entry.shot.kind));
      const next = starts[i + 1] ?? total;
      const shown = entry.ms + (entry.replay?.ms ?? 0);
      assert.ok(next >= starts[i] + shown - 0.001);
    }
    assert.deepEqual(tape, copy);
  }
});

test("every play gets its whole effect and time to read it", () => {
  for (const tape of tapes)
    for (const channels of [[], all]) {
      const { frames, entries } = study(tape, { channels });
      for (const [i, entry] of entries.entries()) {
        if (!i) continue;
        const { size } = landing(frames[i - 1], frames[i]);
        const { length } = matchStep(frames[i - 1], frames[i]);
        if (!size) continue;
        // A push that changed nothing may have less, late in a quiet spell.
        assert.ok(entry.ms >= (entry.landed ? pace.play : pace.push));
        assert.ok(entry.ms * entry.rate >= length);
        assert.ok(entry.rate <= 1 && !entry.hurry);
      }
    }
});

test("quiet turns are pressed and still show every step", () => {
  let hurried = 0;
  for (const tape of tapes) {
    const { frames, entries } = study(tape);
    for (const [i, { hurry, ms, rate }] of entries.entries()) {
      if (!hurry) continue;
      hurried++;
      const step = matchStep(frames[i - 1], frames[i]);
      assert.ok(ms >= step.length / pace.walkRate - 0.001 || ms >= 60);
      // Only the movement is sped up, and all of it is shown.
      const pause =
        step.after.lastEvent.action === "wait" || step.after.lastEvent.timeout;
      assert.ok(rate * ms <= step.length + 1);
      if (!pause) assert.ok(rate * ms >= step.length - 1);
    }
  }
  assert.ok(hurried > 50);
});

test("a fast stretch goes by one number for as long as its tag is up", () => {
  let numbers = 0;
  for (const tape of tapes)
    for (const calm of [false, true]) {
      const { entries } = study(tape, { calm });
      let up,
        gap = 0;
      for (const { hurry, ms, rate } of entries) {
        if (!hurry) {
          if ((gap += ms) >= pace.tag) up = undefined;
          continue;
        }
        assert.ok(rate >= pace.hurry && hurry >= pace.hurry);
        if (hurry !== up) numbers++;
        assert.ok(up === undefined || hurry === up, "the number jumps");
        up = hurry;
        gap = 0;
      }
    }
  assert.ok(numbers > 5);
});

test("slow motion follows the highlight ranking and reduced motion", () => {
  for (const tape of tapes) {
    const { entries } = study(tape);
    const slow = entries.flatMap((entry, i) => (entry.slow ? [i] : []));
    const plays = rankedPlays(tape);
    assert.ok(slow.length <= pace.slowPlays);
    if (plays.length) assert.ok(slow.includes(plays[0].end));
    for (const i of slow) assert.ok(plays.some((p) => p.end === i));
    for (const [n, i] of slow.entries())
      if (n) assert.ok(i - slow[n - 1] >= pace.slowApart);
    assert.ok(study(tape, { calm: true }).entries.every((e) => e.rate >= 1));
  }
});

test("nothing is said and nothing waits without voices", () => {
  for (const tape of tapes) {
    const { entries, starts, total } = study(tape, { channels: [] });
    assert.ok(entries.every((e) => !e.say.length && !e.gate && !e.key));
    const sum = entries.reduce((n, e) => n + e.ms + (e.replay?.ms ?? 0), 0);
    assert.ok(Math.abs(sum - total) < 0.001);
    assert.equal(starts[0], 0);
  }
});

test("one voice at a time, and only key calls hold the action", () => {
  let opened = 0;
  for (const tape of tapes) {
    const { frames, entries, starts, log } = study(tape, { channels: all });
    const bots = new Map(frames[0].seats.map((a) => [a.id, a.bot]));
    const time = (c) => lineMs(c, bots.get(c.seat));
    let until = 0;
    for (const [i, { say, key }] of entries.entries()) {
      if (key) {
        assert.equal(say[0], key);
        assert.ok(starts[i] >= until - 0.001, "no line runs into a key call");
      }
      for (const line of say) {
        assert.equal(line.seq, i);
        assert.ok(log.includes(line));
        until = Math.max(until, starts[i]) + time(line);
        assert.ok(line.host || time(line) <= pace.playerLine);
      }
    }
    const opener = log.find((c) => c.host === "anchor" && !c.seq);
    assert.equal(entries[0].key, opener);
    if (opener) opened++;
    // The wait never outlasts its limit.
    for (const [i, { ms, replay }] of entries.entries()) {
      const shown = ms + (replay?.ms ?? 0);
      if (starts[i + 1])
        assert.ok(starts[i + 1] - starts[i] - shown <= pace.hold + 0.001);
    }
  }
  assert.ok(opened);
});

test("a muted channel is neither heard nor waited for", () => {
  const { entries } = study(tapes[0], { channels: ["All"] });
  assert.ok(entries.every((e) => !e.key && !e.gate));
  assert.ok(entries.flatMap((e) => e.say).every((c) => c.channel === "All"));
});

test("speed changes what fits, never the timeline", () => {
  // This one has no second look. That is left out above 1×.
  const one = study(tapes[0], { channels: all });
  const four = study(tapes[0], { channels: all, speed: 4 });
  assert.deepEqual(four.starts, one.starts);
  const count = (plan) => plan.entries.flatMap((e) => e.say).length;
  assert.ok(count(four) <= count(one));
});

test("the best play is seen twice, and only by who has the time for it", () => {
  let replays = 0;
  const twice = (plan) => plan.entries.filter((e) => e.replay);
  for (const tape of tapes) {
    const plan = study(tape);
    const { frames, entries, starts, total } = plan;
    const [again, ...more] = twice(plan);
    assert.equal(more.length, 0);
    const clip = { start: 1, end: frames.length - 1 };
    for (const options of [{ calm: true }, { clip }, { speed: 2 }])
      assert.equal(twice(study(tape, options)).length, 0);
    if (!again) continue;
    replays++;
    const i = entries.indexOf(again);
    const { ms, from, to, rate } = again.replay;
    assert.ok(again.landed && ms <= 4000 && rate < pace.slowRate);
    // The hit is in the slow part, and the next step waits for all of it.
    assert.ok(from <= again.at && to > again.at);
    assert.ok(ms > onScreen(again.at, again.replay));
    const next = starts[i + 1] ?? total;
    assert.ok(next >= starts[i] + again.ms + ms - 0.001);
    // No better play had anything to see in it.
    const seen = (seq) =>
      matchStep(frames[seq - 1], frames[seq]).effects.some((e) =>
        ["ko", "deliver"].includes(e.kind),
      );
    assert.equal(rankedPlays(tape).find((p) => seen(p.end)).end, i);
  }
  assert.ok(replays > 1);
  // Not a step on which nothing happened, nor one that only paid out, however
  // high it ranks.
  const { frames, entries } = study(tapes.find((t) => twice(study(t)).length));
  const clean = frames.map((s, i) => (i ? landing(frames[i - 1], s) : {}));
  const nothing = clean.findIndex((l) => l.size === 0 && !l.landed);
  const pickUp = clean.findIndex((l) => l.play === "Flag run");
  const best = entries.findIndex((e) => e.replay);
  const plays = [nothing, pickUp, best].map((end) => ({ end, score: 99 }));
  const plan = directReplay(frames, { plays });
  assert.ok(plan.entries[best].replay && plan.entries[pickUp].slow);
  assert.ok(!plan.entries[pickUp].replay && !plan.entries[nothing].slow);
});

test("a play that settled a close match is seen again before one that ranks higher", () => {
  const frames = [...matchFrames(busy)];
  const [first, last] = frames.flatMap((s, end) => {
    const effects = end ? matchStep(frames[end - 1], s).effects : [];
    return effects.some((e) => e.kind === "ko") ? [{ end, score: 99 }] : [];
  });
  const replayed = (plays) =>
    directReplay(frames, { plays }).entries.findIndex((e) => e.replay);
  assert.equal(replayed([first, last]), first.end);
  const close = { ...last, score: 95, category: "Photo finish" };
  assert.equal(replayed([first, close]), last.end);
});

test("a clip keeps its range and its own pace", () => {
  const [tape] = tapes;
  const { end } = rankedPlays(tape)[0];
  const clip = { start: Math.max(1, end - 4), end };
  const { entries, starts, total } = study(tape, { clip });
  for (const [i, { ms, hurry }] of entries.entries()) {
    assert.equal(ms > 0, i >= clip.start - 1 && i <= end);
    assert.ok(!hurry);
  }
  assert.ok(total > starts[end]);
});

test("every line is voiced or read, and never both, but for a pair nobody could read", () => {
  let climbs = 0;
  for (const base of tapes) {
    // A player can send the same words to Team and to All.
    const words = { seq: 3, seat: "A1", text: "On my way, hold the door." };
    const twins = ["Team", "All"].map((channel) => ({ ...words, channel }));
    const tape = { ...base, public: [...base.public, ...twins] };
    for (const channels of [[], ["Booth"], all]) {
      const { frames, entries, starts, log } = study(tape, { channels });
      const shown = ({ seq }) => {
        const { say, captions } = entries[seq];
        return [...say, ...captions].some((c) => c.host);
      };
      const hosts = log.filter((c) => c.host);
      const left = hosts.filter((c) => !shown(c));
      for (const { seq } of left) {
        const { action } = frames[seq].lastEvent;
        if (action === "climb" && !entries[seq].landed) climbs++;
        else {
          const next = hosts.find((c) => c.seq > seq && shown(c));
          assert.ok(starts[next.seq] - starts[seq] < 1500);
        }
      }
      // What is only for reading stays up long enough.
      for (const { seq } of hosts) {
        if (!entries[seq].captions.some((c) => c.host === "anchor")) continue;
        const next = hosts.find((c) => c.seq > seq && shown(c));
        if (next) assert.ok(starts[next.seq] - starts[seq] >= 1500);
      }
      const lines = log
        .filter((c) => spokenLine(c) && !left.includes(c))
        .map(lineId);
      const told = entries.map(({ say, captions }) =>
        [...say, ...captions].map(lineId),
      );
      for (const [i, ids] of told.entries())
        for (const id of ids) assert.ok(id.startsWith(i + "/"));
      assert.equal(told[3].filter((id) => id.endsWith(words.text)).length, 1);
      assert.deepEqual(told.flat().sort(), [...new Set(lines)].sort());
      if (!channels.length) assert.ok(entries.every(({ say }) => !say.length));
    }
  }
  assert.ok(climbs > 3);
});

// The limits below are numbers on purpose. Taken from `pace`, a test would
// follow any mistake made there.
test("a busy match slows down five times at most, and never twice in a row", () => {
  const frames = [...matchFrames(busy)];
  // As if every play in it ranked.
  const plays = frames.flatMap((s, end) =>
    end && landing(frames[end - 1], s).landed ? [{ end, score: 99 }] : [],
  );
  assert.ok(plays.length > 30);
  const { entries } = directReplay(frames, { plays });
  const slow = entries.flatMap((entry, i) => (entry.slow ? [i] : []));
  assert.equal(slow.length, 5);
  for (const [n, i] of slow.entries()) if (n) assert.ok(i - slow[n - 1] >= 12);
});

// When something lands on the screen, an instant replay included.
const landings = ({ entries, starts }) =>
  entries.flatMap(({ landed, at, slow, ms, replay }, i) => {
    if (!landed) return [];
    const hit = starts[i] + onScreen(at, slow);
    return replay ? [hit, starts[i] + ms + onScreen(at, replay)] : [hit];
  });

test("the next thing to see is never far away", () => {
  for (const tape of tapes) {
    const plan = study(tape);
    let since = plan.starts[1];
    for (const hit of [...landings(plan), plan.total]) {
      assert.ok(hit - since < 9500, `${hit - since} ms without anything`);
      since = hit;
    }
  }
  // One play follows another sooner than the first of a match comes.
  const ctf = tapes.find((t) => t.initial.board.mode === "ctf");
  for (const [tape, limit] of [
    [busy, 8600],
    [ctf, 8000],
  ]) {
    const hits = landings(study(tape));
    for (const [n, hit] of hits.entries())
      if (n) assert.ok(hit - hits[n - 1] < limit, `${hit - hits[n - 1]} ms`);
  }
});

test("the match hurries on after the instant replay, whichever play it shows", () => {
  const frames = [...matchFrames(busy)];
  const ranked = rankedPlays(busy);
  for (const play of ranked) {
    const plays = [play, ...ranked.filter((p) => p !== play)];
    const { entries, starts, total } = directReplay(frames, { plays });
    const i = entries.findIndex((e) => e.replay);
    const hit = (n) => starts[n] + onScreen(entries[n].at, entries[n].slow);
    const next = entries.findIndex((e, n) => n > i && e.landed);
    const wait = (next < 0 ? total : hit(next)) - hit(i);
    assert.ok(wait < 10000, `${wait} ms after step ${i}`);
  }
});

test("a push that changes nothing gets no extra time late in a quiet spell", () => {
  const plan = study(busy);
  const { frames, entries, starts } = plan;
  const hits = landings(plan);
  let late = 0;
  for (const [i, { size, landed, ms }] of entries.entries()) {
    const since = hits.findLast((hit) => hit <= starts[i]);
    if (!size || landed || !(starts[i] - since > 4000)) continue;
    late++;
    const { length } = matchStep(frames[i - 1], frames[i]);
    assert.ok(ms <= Math.max(700, length) + 0.001);
  }
  assert.ok(late > 0);
});

test("reduced motion holds a still picture for at most two seconds", () => {
  for (const tape of tapes)
    for (const { landed, ms } of study(tape, { calm: true }).entries)
      if (landed) assert.ok(ms >= 1200 && ms <= 2000);
});

test("above twice the speed only the opener and the result are spoken", () => {
  let said = 0;
  for (const tape of tapes)
    for (const speed of [2, 4]) {
      const { entries, last } = study(tape, { channels: all, speed });
      const lines = entries.flatMap((e) => e.say);
      if (speed === 2) said += lines.length;
      else
        for (const { host, seq } of lines)
          assert.ok(host === "anchor" && (!seq || seq === last));
    }
  assert.ok(said > 10);
});

const voiced = (log) => {
  const frames = [...matchFrames(busy)];
  const plan = directReplay(frames, {
    ...{ plays: rankedPlays(busy), log, channels: all },
  });
  return { ...plan, said: plan.entries.flatMap((e) => e.say) };
};
const big = study(busy).entries.flatMap(({ size }, i) => (size > 1 ? [i] : []));
const words = (n) => "word ".repeat(n).trim() + ".";
const line = (seq, host, text, more) => ({
  ...{ seq, channel: "Booth", host, text },
  ...more,
});

test("a long speech is for reading, a short one gets a voice", () => {
  for (const [text, spoken] of [
    [words(6), true],
    [words(60), false],
  ]) {
    const talk = { seq: 30, seat: "A1", channel: "All", text };
    assert.equal(lineMs(talk, "Dusty") <= 5200, spoken);
    const { said, entries } = voiced([talk]);
    assert.equal(said.includes(talk), spoken);
    assert.equal(entries[30].captions.includes(talk), !spoken);
  }
});

test("Pip answers Hal, and never a line nobody heard", () => {
  const [seq] = big;
  const call = line(seq, "anchor", words(5));
  const reply = line(seq, "color", words(3));
  assert.deepEqual(voiced([call, reply]).said, [call, reply]);
  const alone = voiced([reply]);
  assert.deepEqual(alone.said, []);
  assert.deepEqual(alone.entries[seq].captions, [reply]);
});

test("a pair of the hosts that the next one replaces at once is not shown", () => {
  const { starts } = voiced([]);
  const pair = (seq, more) => [
    line(seq, "anchor", words(5), more),
    line(seq, "color", words(4), more),
  ];
  const read = (log, options) =>
    directReplay([...matchFrames(busy)], { log, ...options }).entries.flatMap(
      (e) => e.captions,
    );
  // Quiet steps, the second soon after the first and the third long after.
  const from = big[0] + 1;
  const third = starts.findIndex((t) => t > starts[from] + 4000);
  const near = pair(from),
    next = pair(from + 1),
    later = pair(third);
  assert.ok(starts[from + 1] - starts[from] < 1500);
  assert.deepEqual(read([...near, ...later]), [...near, ...later]);
  assert.deepEqual(read([...near, ...next, ...later]), [...next, ...later]);
  // Watched four times as fast, more time has to lie between them.
  assert.ok(starts[third] - starts[from] < 6000);
  assert.deepEqual(read([...near, ...later], { speed: 4 }), later);
  // A short call and what a player says are shown however soon the next comes.
  const call = line(from, "anchor", words(3), { brief: true });
  const talk = { seq: from, seat: "A1", channel: "All", text: words(4) };
  for (const c of [call, talk])
    assert.deepEqual(read([c, ...next]), [c, ...next]);
});

test("a change of floors gets no words on the screen, unless a clip is about it", () => {
  const { frames, entries } = study(busy);
  const seq = entries.findIndex(
    ({ landed }, i) =>
      i &&
      !landed &&
      frames[i].lastEvent.action === "climb" &&
      !entries[i].size,
  );
  assert.ok(seq > 0);
  const log = [
    line(seq, "anchor", words(5)),
    line(seq, "color", words(4)),
    { seq, seat: "A1", channel: "All", text: words(4) },
  ];
  for (const channels of [[], all])
    for (const clip of [undefined, { start: seq - 2, end: seq + 1 }]) {
      const { say, captions } = directReplay(frames, { log, channels, clip })
        .entries[seq];
      const hosts = [...say, ...captions].filter((c) => c.host);
      assert.equal(hosts.length, clip ? 2 : 0);
      assert.equal([...say, ...captions].length - hosts.length, 1);
    }
});

test("the call on a play comes before Pip's answer to an older one", () => {
  let near = 0;
  for (const [n, seq] of big.entries()) {
    const next = big[n + 1];
    if (!next) continue;
    const call = line(next, "anchor", words(4), { brief: true });
    // An answer of any length, up to one that runs far into the next play.
    for (const length of [2, 6, 12, 24]) {
      const older = line(seq, "anchor", words(5));
      const reply = line(seq, "color", words(length));
      const { said } = voiced([older, reply, call]);
      assert.ok(said.includes(call), `no call on ${next}`);
      if (!said.includes(reply)) near++;
    }
  }
  assert.ok(near > 0, "no answer ever got in the way");
});

test("nobody starts on an older frame once the next big play is on", () => {
  // Two players speak at once on the last step before a big play.
  for (const next of big) {
    const talk = ["A1", "B1"].map((seat, i) => ({
      ...{ seq: next - 1, seat, channel: "All", text: words(5 + i) },
    }));
    if (big.includes(next - 1)) continue;
    const { said, entries } = voiced(talk);
    assert.equal(said.length, 1);
    assert.equal(entries[next - 1].captions.length, 1);
  }
});
