import test from "node:test";
import assert from "node:assert/strict";
import { landsAt } from "./effect-timing.js";
import { moments } from "./fixtures/moments.js";
import { matchStep } from "./match-pace.js";
import { absence, asShown, stateAt, vitals } from "./match-vitals.js";

const seat = (id, pos, more) => ({
  id,
  team: id[0],
  bot: "Otto",
  gear: "Glock",
  pos,
  hp: 5,
  maxHP: 5,
  ...more,
});
const frame = (seq, seats, lastEvent) => ({
  runId: "x",
  seq,
  round: 1,
  phase: "playing",
  mode: "hill",
  board: { width: 12, height: 9, voids: [], walls: [], crates: [] },
  score: { A: 0, B: 0 },
  crates: [],
  crateHP: [],
  marks: [],
  fires: [],
  patrol: [],
  workers: [],
  doubles: [],
  seats,
  lastEvent: lastEvent && { seat: "A1", seq, ...lastEvent },
});
// Lay steps end to end, as the viewport does.
function lay(...frames) {
  let from = 0;
  return frames.slice(1).map((after, i) => {
    const step = { ...matchStep(frames[i], after), from };
    from += step.length;
    return step;
  });
}
const shot = { action: "use", target: [6, 3] };
const me = seat("A1", [3, 3]);

test("health drops when the shot lands, and scrubbing back puts it back", () => {
  const run = lay(
    frame(1, [me, seat("B1", [6, 3])]),
    frame(2, [me, seat("B1", [6, 3], { hp: 3 })], shot),
  );
  const states = vitals(run, "B1");
  const hp = (ms) => stateAt(states, ms).hp;
  const hit = landsAt("Glock");
  assert.ok(hit > 0);
  assert.deepEqual([0, hit - 1, hit, 9999, 0].map(hp), [5, 5, 3, 3, 5]);
  assert.equal(vitals(run, "A1").length, 1);
});

test("the end of a match is not told before the play that ends it lands", () => {
  const before = { ...frame(1, [me]), activeSeat: "A1", score: { A: 0, B: 0 } };
  const after = {
    ...frame(2, [me], { action: "wait" }),
    ...{ phase: "ended", winner: "A", score: { A: 1, B: 0 }, activeSeat: null },
  };
  // This board has no zones to pay anybody out for.
  const run = lay(before, { ...after, score: before.score });
  const early = asShown(after, run, 700, 900);
  assert.deepEqual(asShown(after, run, -5, 900), early);
  assert.equal(early.phase, "playing");
  assert.equal(early.winner, undefined);
  assert.equal(early.activeSeat, "A1");
  assert.deepEqual(early.score, { A: 0, B: 0 });
  assert.equal(early.lastEvent, after.lastEvent);
  for (const s of [asShown(after, run, 900, 900), asShown(after, null)]) {
    assert.equal(s.winner, "A");
    assert.equal(s.score.A, 1);
  }
});

test("two hits in one run each wait for their own shot", () => {
  const run = lay(
    frame(1, [me, seat("B1", [6, 3])]),
    frame(2, [me, seat("B1", [6, 3], { hp: 4 })], shot),
    frame(3, [me, seat("B1", [6, 3], { hp: 2 })], shot),
  );
  const states = vitals(run, "B1");
  assert.deepEqual(
    states.map(({ at, hp }) => [at, hp]),
    [
      [-Infinity, 5],
      [landsAt("Glock"), 4],
      [run[1].from + landsAt("Glock"), 2],
    ],
  );
});

test("a shield keeps its strength until the hit reaches it", () => {
  const up = { shield: 2, shieldHP: 2 };
  const run = lay(
    frame(1, [me, seat("B1", [6, 3], up)]),
    frame(2, [me, seat("B1", [6, 3], { shield: 2, shieldHP: 1 })], {
      ...shot,
      shieldHits: [{ id: "B1", remaining: 1 }],
    }),
  );
  const states = vitals(run, "B1");
  assert.deepEqual(
    [0, landsAt("Glock")].map((ms) => stateAt(states, ms).shieldHP),
    [2, 1],
  );
  // An old recording has a timer and no strength. Do not invent one.
  const old = lay(
    frame(1, [me, seat("B1", [6, 3], { shield: 2 })]),
    frame(2, [me, seat("B1", [6, 3], { shield: 2 })], { action: "wait" }),
  );
  assert.equal(vitals(old, "B1")[0].shieldHP, null);
});

test("a robot that is back in the same step appears only when it is due", () => {
  const run = lay(
    frame(1, [me, seat("B1", [6, 3], { hp: 1 })]),
    frame(2, [me, seat("B1", [10, 1])], {
      ...shot,
      disabled: ["B1"],
      respawn: "B1",
    }),
  );
  const { from, to } = absence(run, "B1");
  assert.equal(from, 0);
  assert.ok(to > landsAt("Glock"));
  assert.equal(absence(run, "A1"), undefined);
});

test("the side panel has the health of the bars, not of the frame", () => {
  const [before, hurtOnce, down] = [
    frame(1, [me, seat("B1", [6, 3])]),
    frame(2, [me, seat("B1", [6, 3], { hp: 2 })], shot),
    frame(3, [me, seat("B1", null, { hp: 0 })], { ...shot, disabled: ["B1"] }),
  ];
  const run = lay(before, hurtOnce, down);
  const hit = landsAt("Glock"),
    last = run[1].from + hit;
  const hp = (ms) => asShown(down, run, ms).seats.map((a) => a.hp);
  assert.deepEqual(
    [0, hit - 1, hit, last - 1, last].map((ms) => hp(ms)[1]),
    [5, 5, 2, 2, 0],
  );
  assert.equal(hp(0)[0], 5);
  // The frame itself is left alone, and is the truth without a play.
  assert.equal(down.seats[1].hp, 0);
  assert.equal(asShown(down, null, 0), down);
});

test("a repair fills the bar when it arrives, not when the turn starts", () => {
  const [before, after] = moments.heal;
  const run = lay(before, after);
  const { id, wait } = run[0].effects.find((e) => e.kind === "heal");
  const hp = (s) => s.seats.find((a) => a.id === id).hp;
  assert.ok(hp(after) > hp(before));
  const states = vitals(run, id);
  const shown = (ms) => stateAt(states, ms).hp;
  assert.equal(shown(wait + 50), hp(before));
  assert.equal(shown(wait + 1000), hp(after));
});
