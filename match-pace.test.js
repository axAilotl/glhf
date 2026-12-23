import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { crossing, follows, legsOf, matchStep, onFoot } from "./match-pace.js";
import { lengthOf } from "./effect-timing.js";
import { distressLevel } from "./distress.js";
import { robot } from "./models.js";
import { chassis } from "./catalog.js";
import { floorOf } from "./board.js";
import { Group } from "three";

const fixture = JSON.parse(
  gunzipSync(
    readFileSync(new URL("fixtures/pre-3v3.json.gz", import.meta.url)),
  ),
);
const tapes = [];
(function find(x) {
  if (!x || typeof x !== "object") return;
  if (x.initial?.board && x.events) return tapes.push(x);
  Object.values(x).forEach(find);
})(fixture);

test("every recorded step lasts as long as its walk and its effects", () => {
  assert.ok(tapes.length);
  let walked = 0;
  for (const tape of tapes) {
    const frames = Array.from(matchFrames(normalizeMatchTape(tape)));
    frames.slice(1).forEach((after, i) => {
      const before = frames[i];
      assert.ok(follows(before, after));
      const step = matchStep(before, after);
      assert.ok(step.end >= step.length);
      for (const e of step.effects)
        assert.ok(step.end >= e.wait + lengthOf(e.kind), e.kind);
      for (const u of [...after.seats, ...after.patrol]) {
        const legs = legsOf(step, u.id);
        if (legs.length) assert.deepEqual(legs.at(-1).b ?? null, u.pos);
        for (const leg of legs) {
          assert.ok(leg.to > leg.from && leg.to <= step.length);
          walked += onFoot(leg);
        }
      }
    });
  }
  assert.ok(walked > 20, walked + " tiles walked");
});

test("distress follows the share of health left on every chassis", () => {
  const level = (hp, maxHP) => distressLevel({ hp, maxHP });
  assert.deepEqual(
    [2, 1, 0].map((hp) => level(hp, 2)),
    [0, 2, 2],
  );
  assert.deepEqual(
    [9, 5, 4, 3, 1].map((hp) => level(hp, 9)),
    [0, 0, 1, 2, 2],
  );
});

const colors = (node, gear = false, out = []) => {
  gear ||= !!node.userData.gear;
  if (node.isMesh) out.push([gear, node.material.color.getHex()]);
  node.children.forEach((c) => colors(c, gear, out));
  return out;
};
test("team paint covers each chassis, spares its gear and leaves solo alone", () => {
  for (const bot of Object.keys(chassis)) {
    const paint = (team) => colors(robot(new Group(), bot, "Jetpack", team));
    const plain = paint();
    const [a, b] = [paint("A"), paint("B")];
    const changed = plain.filter((c, i) => c[1] !== a[i][1]);
    assert.ok(changed.length >= 2, bot + " is barely painted");
    plain.forEach(([gear, hex], i) => {
      if (gear) assert.deepEqual([a[i][1], b[i][1]], [hex, hex]);
      assert.equal(a[i][1] !== hex, b[i][1] !== hex);
      if (a[i][1] !== hex) assert.notEqual(a[i][1], b[i][1]);
    });
    assert.deepEqual(paint(), plain);
  }
});

test("the camera has a moment to change decks for every floor change", () => {
  let crossed = 0;
  for (const tape of tapes) {
    const frames = Array.from(matchFrames(normalizeMatchTape(tape)));
    frames.slice(1).forEach((after, i) => {
      const step = matchStep(frames[i], after);
      for (const a of after.seats) {
        const from = frames[i].seats.find((b) => b.id === a.id).pos;
        const cut = crossing(step, a.id);
        const changed = from && a.pos && floorOf(from) !== floorOf(a.pos);
        assert.equal(!!cut, !!changed);
        if (!cut) continue;
        crossed++;
        assert.equal(cut.up, floorOf(a.pos) ? 1 : -1);
        assert.ok(cut.at > 0 && cut.at < step.length);
      }
    });
  }
  assert.ok(crossed, "no floor changes in the recordings");
});

test("gaining health glows, coming back from zero does not", () => {
  const tape = normalizeMatchTape(tapes[0]);
  const [before] = matchFrames(tape);
  const a = before.seats[0];
  const gain = (from, to) => {
    const set = (hp, extra) => ({
      ...before,
      ...extra,
      seats: before.seats.map((s) => (s.id === a.id ? { ...s, hp } : s)),
    });
    return matchStep(
      set(from),
      set(to, {
        seq: before.seq + 1,
        lastEvent: { seat: a.id, action: "wait" },
      }),
    ).effects.filter((e) => e.kind === "heal").length;
  };
  assert.deepEqual(
    [gain(1, 2), gain(2, 2), gain(2, 1), gain(0, 2)],
    [1, 0, 0, 0],
  );
});
