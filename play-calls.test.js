import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { makeArena } from "./arenas.js";
import { cues } from "./booth-reactions.js";
import { landing } from "./landing.js";
import { boothLine } from "./match-booth.js";
import { matchStep } from "./match-pace.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { createMatch, playMatch } from "./match.js";
import {
  bothSides,
  callVersions,
  hostLines,
  levelPlayVersions,
  levelVersions,
  outAndLoose,
  playCalls,
  stakeVersions,
} from "./play-calls.js";
import { moments } from "./fixtures/moments.js";

const { ctf, hill } = JSON.parse(
  gunzipSync(
    readFileSync(new URL("fixtures/pre-3v3.json.gz", import.meta.url)),
  ),
);
const tape = normalizeMatchTape(ctf.tape);
const frames = [...matchFrames(tape)];
const big = (c, all = frames) => landing(all[c.seq - 1], all[c.seq]).size > 1;
// How the lines about a score that has just become level differ from the rest.
const nowLevel =
  /^All square, \d|draws level,|^That makes it|^Level again|\d (all|each)!/;
const numbers = (text) => (text.match(/\d+/g) ?? []).map(Number);

test("every big play the booth missed gets one short call, and the tape stays as it was", () => {
  const copy = structuredClone(tape);
  const booth = [{ seq: 5 }];
  const calls = playCalls(frames, booth);
  assert.deepEqual(tape, copy);
  assert.equal(new Set(calls.map((c) => c.seq)).size, calls.length);
  for (const c of calls) {
    assert.notEqual(c.seq, 5);
    assert.equal(c.source, "Local");
    assert.ok(c.text.length <= 70, c.text);
    assert.doesNotMatch(c.text, /undefined|null|NaN|\bflag/i);
  }
  const called = new Set(calls.filter((c) => big(c)).map((c) => c.seq));
  assert.ok(called.size > 4);
  for (const [seq, s] of frames.entries())
    if (seq && callVersions[landing(frames[seq - 1], s).play] && big({ seq }))
      assert.ok(called.has(seq), "frame " + seq);
  for (const play of Object.keys(callVersions)) assert.ok(cues[play], play);
});

test("every kind of line has four versions, and no match hears one twice", () => {
  const facts = {
    ...{ actor: "Rook", by: "Rook", victim: "Nova", cargo: "parcel" },
    banker: "Rook",
    ...{ out: 2, side: "A", zone: "Returns", leader: "A", chaser: "B" },
    ...{ score: "3 to 2", aboard: 2, missing: "2 workers", wave: 2 },
    ...{ left: "3 rounds", gap: "1 point", mate: "Vesper" },
    ...{ news: "Nova is out", each: 3, steps: "4 steps" },
    ...{ scorer: "A", dropper: "Nova", knocker: "Rook", saver: "Rook" },
    ...{ home: "parcel", taker: "Vesper", swapped: "Nova" },
  };
  for (const [kind, versions] of [
    ...Object.entries(callVersions),
    ...Object.entries(stakeVersions),
    ["Both sides", bothSides],
    ["Out and loose", outAndLoose],
    ["Level", levelVersions],
    ["Level by a play", levelPlayVersions],
  ]) {
    // Nobody gets the credit when a robot walks into a picketer.
    const nobody = { by: null, knocker: null, saver: null };
    for (const x of [facts, { ...facts, ...nobody }]) {
      const lines = new Set(versions.map((v) => v(x)).filter(Boolean));
      assert.ok(lines.size >= 4, kind);
      for (const line of lines) {
        assert.match(line, /^[A-Z0-9].*[.!]$/, kind);
        assert.doesNotMatch(line, /undefined|null|NaN|\bflag/i);
      }
    }
  }
  // The same pick-up over and over: still a new sentence for each of them.
  const pickUp = frames.findIndex(
    (s, i) => i && landing(frames[i - 1], s).play === "Flag run",
  );
  const pair = frames.slice(pickUp - 1, pickUp + 1);
  const texts = playCalls([pair, pair, pair].flat(), []).map((c) => c.text);
  assert.ok(texts.length >= 3);
  assert.equal(new Set(texts).size, texts.length);
  // Nor does Hal repeat what the recorded booth has said.
  const [first] = playCalls(frames, []);
  const after = playCalls(frames, [{ seq: 1, text: first.text }]);
  assert.ok(after.length);
  assert.ok(after.every((c) => c.text !== first.text));
});

test("what is at stake is said twice at most, before the play, with the numbers on the board", () => {
  // The fixture is played again as if the match were longer or shorter, to see
  // every way it can stand.
  const kinds = new Set(),
    chasers = new Set();
  let told = 0;
  for (const cap of [20, 21, 22, 24, 28, 0])
    for (const lead of [-5, -2, -1, 0, 1, 2, 5]) {
      // Hal picks his words by the round, so move that as well.
      const later = Math.abs(lead) + cap;
      // Without a cap, everything happens in the last round.
      const all = frames.map((s) => ({
        ...s,
        round: (cap && s.round) + later,
        roundCap: cap + later,
        score: { A: s.score.A + lead + 5, B: s.score.B + 5 },
      }));
      const stakes = playCalls(all, []).filter(
        (c) => !big(c, all) && !nowLevel.test(c.text),
      );
      assert.ok(stakes.length <= 2);
      for (const { seq, text, brief, source } of stakes) {
        told++;
        assert.ok(brief && source === "Local" && text.length <= 70, text);
        const { round, score } = all[seq];
        const left = cap + later - round;
        const gap = Math.abs(score.A - score.B);
        assert.ok(gap <= 2, "nobody is told of a chance in a lost match");
        const true_ = [left, gap, score.A, score.B];
        for (const n of numbers(text)) assert.ok(true_.includes(n), text);
        for (const [, n] of text.matchAll(/(\d+) rounds?\b/g))
          assert.equal(Number(n), left, text);
        for (const [, n] of text.matchAll(/(\d+) points?\b/g))
          assert.equal(Number(n), gap, text);
        assert.equal(/last (?:round|chance)|no rounds/i.test(text), !left);
        if (/all square|level,|between them/i.test(text)) assert.equal(gap, 0);
        const chaser = text.match(/Team ([AB]) (?:needs|is|has)/)?.[1];
        if (chaser) {
          chasers.add(chaser);
          assert.ok(score[chaser] < score[chaser === "A" ? "B" : "A"], text);
        }
        // The score still stands when the chance comes.
        const next = all.findIndex((_, i) => i > seq && big({ seq: i }, all));
        assert.deepEqual(all[next - 1].score, score);
        kinds.add((gap ? "behind" : "level") + (left ? "" : " at the end"));
      }
    }
  assert.ok(told > 8);
  assert.equal(kinds.size, 4, [...kinds].join());
  assert.equal(chasers.size, 2);
  // A match full of late chances still gets only two of them set up.
  const late = frames.slice(240, 278);
  const many = [0, 3, 6, 9].flatMap((n) =>
    late.map((s) => ({
      ...s,
      round: s.round + n,
      roundCap: 26,
      score: { A: s.score.A, B: 0 },
    })),
  );
  const chances = many.filter((s, i) => i && s.score.A > many[i - 1].score.A);
  assert.equal(chances.length, 4);
  const set = playCalls(many, []).filter((c) => !big(c, many));
  assert.equal(set.length, 2);
});

// The step on which the scores become equal, above nothing each.
const drawn = (all, seq) => {
  const [was, now] = [all[seq - 1].score, all[seq].score];
  return now.A > 0 && now.A === now.B && was.A !== was.B;
};
const once = (calls) =>
  assert.equal(new Set(calls.map((c) => c.seq)).size, calls.length);

test("a match that becomes level is called once, on a step of any size", () => {
  const quiet = [...matchFrames(normalizeMatchTape(hill.tape))];
  const end = quiet.length - 1;
  const small = quiet.findIndex(
    (s, i) => i > 9 && !landing(quiet[i - 1], s).size,
  );
  // Team B leads from the start, and Team A draws level on a quiet step.
  const at = (seq, roundCap) =>
    quiet.map((s, i) => ({
      ...s,
      ...(roundCap && { roundCap }),
      score: { A: 2 + Number(i >= seq), B: 3 + Number(i > end - 2) },
    }));
  const all = at(small, 99);
  const calls = playCalls(all, []);
  once(calls);
  const [call, ...more] = calls.filter((c) => /3 to 3/.test(c.text));
  assert.equal(call.seq, small);
  assert.match(call.text, /square|level/i);
  if (/Team/.test(call.text)) assert.match(call.text, /Team A draws/);
  assert.equal(more.length, 0);
  // The recorded booth keeps its step to itself.
  const booth = [{ seq: small }];
  assert.ok(playCalls(all, booth).every((c) => c.seq !== small));
  // Neither nothing each nor a point for both of them is news.
  for (const score of [{ A: 0, B: 0 }, ({ round }) => ({ A: round, B: round })])
    assert.ok(
      playCalls(
        quiet.map((s) => ({
          ...s,
          roundCap: 99,
          score: typeof score === "function" ? score(s) : score,
        })),
        [],
      ).every((c) => !/square|level/i.test(c.text)),
    );
  // Near the end the rounds that are left go with it, still in one line.
  for (let seq = end - 14; seq < end - 3; seq++) {
    const late = playCalls(at(seq), []);
    once(late);
    const said = late.filter((c) =>
      /square|level|3 to 3|between/i.test(c.text),
    );
    assert.equal(said.length, 1, said.map((c) => c.text).join(" / "));
    assert.equal(said[0].seq, seq);
  }
});

test("a play that makes it level is told with the score", () => {
  for (const [moment, news] of [
    ["two out for a teammate", /2 robots are out/],
    ["clears the point and a teammate", /\b2\b|so is|a teammate!|same team/],
  ])
    for (let round = 0; round < 8; round++) {
      const [before, after] = moments[moment].map((s, i) => ({
        ...s,
        round,
        score: { A: 4, B: 3 + i },
      }));
      const [{ text }, ...more] = playCalls([before, after], []);
      assert.equal(more.length, 0);
      assert.match(text, news);
      if (/are out/.test(text)) assert.match(text, /4 (all|each)!/);
    }
  // A round that pays both teams, with a knock-out on its last step.
  const [{ text }] = playCalls(moments["knock-out and point"], []);
  assert.match(text, /^(?=.*Robot A3 is out!).*4 (all|each)!/);
  const banked = frames.findIndex(
    (s, i) => i && drawn(frames, i) && s.mode === "ctf",
  );
  assert.ok(banked > 0);
  const call = playCalls(frames, []).find((c) => c.seq === banked);
  assert.match(call.text, /^(?=.*delivers!).*1 (all|each)!/);
});

test("a level score is the news of the team that was behind", () => {
  const quiet = [...matchFrames(normalizeMatchTape(hill.tape))];
  const seq = quiet.findIndex(
    (s, i) => i > 9 && !landing(quiet[i - 1], s).size,
  );
  const pair = quiet.slice(seq - 1, seq + 1);
  const board = {
    ...pair[0].board,
    zones: ["Arrivals", "Records"].map((name) => ({ name, tiles: [] })),
  };
  // Hal picks his words by the round. Try all of them.
  const heard = (chaser, owners) =>
    Array.from({ length: 8 }, (_, round) => {
      const leader = chaser === "A" ? "B" : "A";
      const [call, ...more] = playCalls(
        pair.map((s, i) => ({
          ...{ ...s, board, round, roundCap: 99 },
          ...(owners && { owners: owners[i] }),
          score: { [leader]: 19, [chaser]: 18 + i },
        })),
        [],
      );
      assert.equal(more.length, 0);
      assert.match(call.text, /19/);
      return call.text;
    });
  for (const chaser of ["A", "B"]) {
    const draws = heard(chaser).filter((text) => /Team/.test(text));
    assert.ok(draws.length);
    for (const text of draws)
      assert.match(text, new RegExp(`Team ${chaser} draws level`));
  }
  // On that step each team takes a branch, in either order on the board.
  for (const owners of [
    [
      ["A", "B"],
      ["B", "A"],
    ],
    [
      ["B", "A"],
      ["A", "B"],
    ],
  ])
    for (const chaser of ["A", "B"]) {
      const zone = board.zones[owners[1].indexOf(chaser)].name;
      for (const text of heard(chaser, owners))
        assert.match(text, new RegExp(`Team ${chaser} takes ${zone}!`));
    }
});

test("no line on what is at stake follows close on a call on a level score", () => {
  // Team B draws level `gone` steps before the end, and scores again there.
  const quiet = [...matchFrames(normalizeMatchTape(hill.tape))];
  const end = quiet.length - 1;
  const stakes = /\bleft\b|to go|after this/;
  const waits = [];
  let alone = 0;
  for (let gone = 28; gone < 60; gone++) {
    const all = quiet.map((s, i) => ({
      ...s,
      score: { A: 3, B: 2 + Number(i >= end - gone) + Number(i === end) },
    }));
    const calls = playCalls(all, []).filter((c) => c.seq >= end - gone);
    const [level, stake] = calls.filter((c) => c.seq < end);
    if (level?.seq !== end - gone || stakes.test(level.text)) continue;
    if (!stake) alone++;
    else {
      assert.match(stake.text, stakes);
      let wait = 0;
      for (let i = level.seq + 1; i < stake.seq; i++)
        wait += matchStep(all[i - 1], all[i]).length;
      waits.push(wait);
    }
  }
  assert.ok(alone && waits.length, "with and without a second line");
  for (const wait of waits) assert.ok(wait > 5000, wait + " ms apart");
});

// A courier waits on its chute with a parcel it was handed. It banks when its
// own turn comes, which is on the last step of a rival's turn.
function bankedByWaiting() {
  const board = makeArena({ mode: "ctf", seed: 7 });
  const names = { A1: "Ana", A2: "Abe", B1: "Bea", B2: "Bob" };
  const seats = Object.entries(names).map(([id, name]) => ({
    ...{ id, team: id[0], name, control: "Agent" },
    ...{ bot: id[1] === "1" ? "Dusty" : "Biscuit", weapon: "Glock" },
    utility: "Bubble",
  }));
  let s = createMatch(board, seats, "A");
  while (s.activeSeat !== "B2" || s.round < 2)
    s = playMatch(s, { action: "wait" }).at(-1);
  s = structuredClone(s);
  s.score = { A: 0, B: 2 };
  const courier = s.seats.find((a) => a.id === "A2");
  Object.assign(courier, { pos: board.chutes.A, flag: "B" });
  Object.assign(s.flags.B, { at: null, carrier: "A2", handoffRound: 1 });
  const after = playMatch(s, { action: "wait" }).at(-1);
  // Two frames in a row, as a recording has them.
  s.seq = 1;
  after.seq = 2;
  assert.equal(after.score.A, 1);
  assert.equal(after.lastEvent.seat, "B2");
  return [s, after];
}

test("a parcel is delivered by whoever stands on the chute, not by a rival on the move", () => {
  const [before, after] = bankedByWaiting();
  assert.match(boothLine(after, before).text, /Abe/);
  const heard = (b) =>
    Array.from({ length: 8 }, (_, round) =>
      playCalls(
        [
          { ...before, round, score: { A: 0, B: b } },
          { ...after, round, score: { A: 1, B: b } },
        ],
        [],
      ).map((c) => c.text),
    ).flat();
  for (const b of [1, 2]) {
    const texts = heard(b);
    assert.ok(texts.length >= 8);
    assert.ok(texts.some((text) => text.includes("Abe")));
    for (const text of texts) assert.doesNotMatch(text, /Bob|Bea/);
  }
  for (const text of heard(1)) assert.match(text, /Abe delivers!/);
});

test("Hal waits for a quiet payout before he says how it stands", () => {
  const quiet = [...matchFrames(normalizeMatchTape(hill.tape))];
  const end = quiet.length - 1;
  // Team A scores without a fuss fourteen steps before the end. Team B draws level.
  const all = quiet.map((s, i) => ({
    ...s,
    score: { A: Number(i >= end - 14), B: Number(i === end) },
  }));
  assert.ok(!big({ seq: end - 14 }, all));
  const [line] = playCalls(all, []);
  assert.ok(line.seq >= end - 14 && line.seq < end);
  assert.match(line.text, /1 to 0|1 point/);
});

test("a call never leaves out that somebody went down, on either side", () => {
  // The recorded round decides which version comes up. Try them all.
  const heard = (moment) =>
    Array.from({ length: 12 }, (_, round) => {
      const [before, after] = moments[moment].map((s) => ({ ...s, round }));
      return playCalls([before, after], []).map((c) => c.text);
    }).flat();
  // Two out, on a play that also saves a teammate.
  const two = heard("two out for a teammate");
  assert.ok(two.length > 8);
  for (const text of two) assert.match(text, /\b2\b/);
  // One rival and one of their own, on a play that also clears the point.
  const both = heard("clears the point and a teammate");
  assert.ok(both.length > 8);
  for (const text of both)
    assert.match(text, /\b2\b.*(teammate|not all)|so is|a teammate!|same team/);
});

test("an older line that leaves somebody out is told again, and no other", () => {
  // B3 and one of A3's own go down on this step.
  const frames = moments["clears the point and a teammate"].map((s, seq) => ({
    ...s,
    seq,
  }));
  const [one, two] = frames[1].lastEvent.disabled.map(
    (id) => frames[1].seats.find((a) => a.id === id).name,
  );
  const line = { seq: 1, host: "anchor", source: "Local", channel: "Booth" };
  const old = { ...line, text: `${one} is down.` };
  const pip = { ...line, host: "color", text: "I felt that." };
  const [call, reply, ...more] = hostLines(frames, [old, pip]);
  assert.deepEqual([reply, more], [pip, []]);
  assert.match(call.text, /teammate|same team|not all|so is/);
  for (const kept of [
    { ...old, text: `${one} and ${two} are down.` },
    { ...old, source: "DeepSeek" },
    { ...old, text: "What a mess." },
  ])
    assert.deepEqual(hostLines(frames, [kept]), [kept]);
});
