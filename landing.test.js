import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { reactionTo } from "./booth-reactions.js";
import { hitsAt } from "./effect-timing.js";
import { moments } from "./fixtures/moments.js";
import { landing } from "./landing.js";
import { inStep, matchStep, onScreen } from "./match-pace.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";

const { ctf } = JSON.parse(
  gunzipSync(
    readFileSync(new URL("fixtures/pre-3v3.json.gz", import.meta.url)),
  ),
);
const tape = normalizeMatchTape(ctf.tape);
const frames = [...matchFrames(tape)];

test("slow motion maps the time of a step to the screen and back", () => {
  const slow = { from: 100, to: 700, rate: 0.5 };
  assert.equal(onScreen(50, slow), 50);
  assert.equal(onScreen(700, slow), 1300);
  assert.equal(onScreen(1000, slow), 1600);
  assert.equal(onScreen(1000), 1000);
  for (const ms of [0, 60, 100, 333, 700, 701, 2000])
    assert.ok(Math.abs(inStep(onScreen(ms, slow), slow) - ms) < 1e-9);
});

test("a score, a hit and a change of cargo land, a walk does not", () => {
  const read = frames.slice(1).map((s, i) => [s, landing(frames[i], s)]);
  const scores = read.filter(([, l]) => l.play === "Capture");
  assert.equal(scores.length, 3);
  for (const [, l] of scores) assert.ok(l.landed && l.size === 3 && l.at >= 0);
  const walks = read.filter(([s]) => s.lastEvent.message?.match(/moved/));
  assert.ok(walks.some(([, l]) => !l.landed && !l.size));
});

test("any change viewers can see in a mission lands", () => {
  const before = { ...frames[4], mission: { candidates: [], gate: null } };
  const after = { ...frames[5], mission: { candidates: [0, 2], gate: null } };
  assert.equal(
    landing(before, before && { ...frames[5], mission: before.mission }).landed,
    landing(frames[4], frames[5]).landed,
  );
  assert.ok(landing(before, after).landed);
  assert.ok(landing(before, after).size >= 1);
});

test("one reason is enough for a step to have landed", () => {
  // In each of these recorded steps exactly one thing changed.
  const undo = {
    "only hurt": (a, b) => ({
      ...a,
      seats: a.seats.map((u, i) => ({ ...u, hp: b.seats[i].hp })),
      patrol: a.patrol.map((u, i) => ({ ...u, hp: b.patrol[i].hp })),
      doubles: a.doubles.map((u, i) => ({
        ...u,
        hp: b.doubles[i]?.hp ?? u.hp,
      })),
    }),
    "only score": (a, b) => ({ ...a, score: b.score }),
    "only cargo": (a, b) => ({
      ...a,
      seats: a.seats.map((u, i) => ({
        ...u,
        flag: b.seats[i].flag,
        parcel: b.seats[i].parcel,
      })),
    }),
    "only out": (a) => ({ ...a, lastEvent: { ...a.lastEvent, disabled: [] } }),
  };
  for (const [name, without] of Object.entries(undo)) {
    const [before, after] = moments[name];
    assert.ok(landing(before, after).landed, name);
    const same = landing(before, without(after, before));
    assert.equal(same.landed, false, name + ", taken back");
  }
});

test("a flight lands when it comes down, not when a walk would have ended", () => {
  for (const name of ["jetpack stomp", "jetpack pick-up"]) {
    const step = matchStep(...moments[name]);
    const [flight] = step.effects;
    assert.equal(flight.kind, "Jetpack");
    assert.ok(hitsAt(flight) > step.walk);
    assert.equal(landing(...moments[name]).at, hitsAt(flight), name);
  }
});

test("a knock-out lands with its blow, not with the hosts' reaction", () => {
  for (const name of ["two out for a teammate", "knock-out and point"]) {
    const blow = matchStep(...moments[name]).effects.find(
      (x) => x.kind === "ko",
    );
    const { at } = landing(...moments[name]);
    assert.equal(at, hitsAt(blow), name);
    assert.notEqual(at, reactionTo(...moments[name]).at, name);
  }
});

test("a knock-out is a big play, even while a clock runs out", () => {
  const [before, after] = moments["knocked out by the clock"];
  assert.ok(after.lastEvent.timeout && after.lastEvent.disabled.length);
  const found = landing(before, after);
  assert.ok(found.size > 1 && found.landed && found.play !== "Timeout");
  const alone = { ...after, lastEvent: { ...after.lastEvent, disabled: [] } };
  assert.ok(landing(before, alone).size < 2);
});
