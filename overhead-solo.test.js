import test from "node:test";
import assert from "node:assert/strict";
import { LAYERS, maps } from "./board.js";
import {
  bots,
  chassisTier,
  soloSpecials,
  stats,
  unlockedBot,
} from "./catalog.js";
import { goals, launch, step } from "./game.js";
import { jump } from "./match-kit.js";
import { publication } from "./publication.js";
import { makeEvent, playEvent, startRun } from "./run.js";
import { appendCapture, frames, newCapture, normalizeTape } from "./tape.js";

// An empty custom board, as in vertical.test.js.
const map = (changes = {}) => ({
  ...Object.fromEntries(LAYERS.map((k) => [k, []])),
  theme: "office",
  layout: "Custom",
  floors: 2,
  liveAI: false,
  start: [0, 10],
  packageAt: [11, 0, 1],
  dock: [14, 0],
  ramps: [[10, 8]],
  spawns: [[12, 2]],
  count: 0,
  ...changes,
});

test("Overhead is a solo starter on every map and goal at its catalogue stats", () => {
  assert.ok(bots.includes("Overhead"));
  assert.equal(chassisTier("Overhead"), 1);
  assert.ok(unlockedBot("Overhead", 0));
  for (const layout of maps)
    for (const goal of goals) {
      const s = launch({ bot: "Overhead", layout, goal, liveAI: false });
      assert.equal(s.bot, "Overhead", layout + " " + goal);
      assert.equal(s.phase, "playing");
      assert.equal(s.maxHP, 3);
      assert.equal(s.maxMoves, goal === "Rush" ? 2 : 3);
    }
  // A starter's three-delivery bonus applies to it as well.
  assert.deepEqual(stats("Overhead", 3), {
    maxHP: 4,
    maxMoves: 4,
    maxActions: 1,
  });
});

test("solo boards carry no rubble or belts, so only ledges and pushes test the hover drive", () => {
  const s = launch(
    map({
      bot: "Overhead",
      rubble: [[1, 10]],
      belts: [{ at: [2, 10], dir: "east" }],
    }),
  );
  assert.ok(!("rubble" in s) && !("belts" in s));
});

test("Overhead's jump flies the Jetpack's paths without a charge, then recharges", () => {
  const board = map({ voids: [[0, 10, 1]], utility: "Bubble" });
  const s = launch({ ...board, bot: "Overhead" });
  const jetpack = launch({
    ...board,
    bot: "Otto",
    utility: "Jetpack",
    gear: "Jetpack",
  });
  assert.ok(s.specialExits.length);
  assert.deepEqual(s.specialExits, jetpack.exits);
  const flown = step(s, "special", [1, 10, 1]);
  assert.deepEqual(flown.pos, [1, 10, 1]);
  assert.deepEqual(flown.jump, {
    from: [0, 10],
    to: [1, 10, 1],
    kind: jump.path,
    path: [
      [0, 10, 1],
      [1, 10, 1],
    ],
  });
  assert.equal(flown.jetCharges, 0);
  assert.equal(flown.actionsLeft, 0);
  assert.equal(flown.specialCooldown, jump.cooldown);
  // It recharges like the other solo specials: the round it flew, then the
  // cooldown in full rounds.
  let later = step(flown, "wait");
  for (let round = 0; round < jump.cooldown; round++) {
    assert.deepEqual(later.specialExits, []);
    assert.throws(() => step(later, "special", later.pos), /recharging/);
    later = step(later, "wait");
  }
  assert.equal(later.specialCooldown, 0);
  assert.ok(later.specialExits.length);
  assert.equal(soloSpecials.Overhead.title, "Jump");
  assert.throws(
    () => step(launch({ ...board, bot: "Otto" }), "special"),
    /no special/,
  );
});

test("the jump is a special for Ghost and Pacifist", () => {
  const board = map({ bot: "Overhead", voids: [[0, 10, 1]] });
  for (const [goal, message] of [
    ["Pacifist", /Pacifist run over/],
    ["Ghost", /Ghost run over/],
  ]) {
    const s = step(launch({ ...board, goal }), "special", [1, 10, 1]);
    assert.equal(s.phase, "lost");
    assert.match(s.log[0], message);
  }
  assert.equal(step(launch(board), "special", [1, 10, 1]).phase, "playing");
});

test("a drop through an upper gap costs Overhead nothing", () => {
  const board = map({
    start: [3, 10, 1],
    voids: [[3, 9, 1]],
  });
  for (const [bot, loss] of [
    ["Overhead", 0],
    ["Otto", 1],
  ]) {
    const s = launch({ ...board, bot });
    const landed = step(s, "north");
    assert.deepEqual(landed.pos, [3, 9]);
    assert.equal(landed.integrity, s.maxHP - loss, bot);
  }
});

// A picketer beside the courier hits it on the next patrol.
function shoved(bot, changes = {}, pos = [5, 5]) {
  const s = launch(
    map({
      bot,
      floors: 1,
      packageAt: [12, 0],
      ramps: [],
      count: 1,
      ...changes,
    }),
  );
  return step(
    { ...s, pos, visitors: [[pos[0] - 1, pos[1], ...pos.slice(2)]] },
    "wait",
  );
}

test("a picketer's shove slides Overhead on to a second tile, unless something stops it", () => {
  const otto = shoved("Otto");
  assert.deepEqual(otto.pos, [6, 5]);
  assert.equal(otto.impact.slide, undefined);
  const free = shoved("Overhead");
  assert.deepEqual(free.pos, [7, 5]);
  assert.deepEqual(free.impact.slide, [
    [6, 5],
    [7, 5],
  ]);
  assert.equal(free.integrity, stats("Overhead").maxHP - 1);
  for (const blocked of [
    { crates: [[7, 5]] },
    { walls: [[7, 5]] },
    { workers: [[7, 5]] },
  ]) {
    const s = shoved("Overhead", blocked);
    assert.deepEqual(s.pos, [6, 5], JSON.stringify(blocked));
    assert.equal(s.impact.slide, undefined);
  }
});

test("a slide over a ledge ends on the floor below without fall damage", () => {
  const upstairs = {
    floors: 2,
    ramps: [[10, 8]],
    voids: [[6, 5, 1]],
  };
  const hover = shoved("Overhead", upstairs, [5, 5, 1]);
  assert.deepEqual(hover.pos, [6, 5]);
  assert.equal(hover.integrity, stats("Overhead").maxHP - 1);
  assert.equal(hover.falls.length, 1);
  const otto = shoved("Otto", upstairs, [5, 5, 1]);
  assert.deepEqual(otto.pos, [6, 5]);
  assert.equal(otto.integrity, stats("Otto").maxHP - 2);
});

test("a shared solo replay keeps Overhead and its jump", () => {
  let s = startRun(map({ bot: "Overhead", voids: [[0, 10, 1]] }));
  const tape = newCapture(s);
  for (const [action, target] of [["special", [1, 10, 1]], ["wait"]]) {
    s = playEvent(s, makeEvent(s, "play", { action, target }, "Agent"));
    appendCapture(tape, s);
  }
  const { data } = publication("replay", {
    data: JSON.parse(JSON.stringify(tape)),
    title: "Overhead hop",
  });
  const states = frames(normalizeTape(data));
  assert.ok(states.every((state) => state.bot === "Overhead"));
  assert.deepEqual(states[1].pos, [1, 10, 1]);
  assert.equal(states[1].jump.kind, jump.path);
  assert.equal(states[2].specialCooldown, jump.cooldown);

  // A slide survives the same trip, so a replay can draw it.
  let pushed = startRun(
    map({
      bot: "Overhead",
      floors: 1,
      start: [5, 5],
      packageAt: [12, 0],
      ramps: [],
      count: 1,
    }),
  );
  pushed = { ...pushed, visitors: [[4, 5]] };
  const slideTape = newCapture(pushed);
  pushed = playEvent(
    pushed,
    makeEvent(pushed, "play", { action: "wait" }, "Agent"),
  );
  appendCapture(slideTape, pushed);
  assert.ok(pushed.impact.slide);
  const shared = publication("replay", {
    data: JSON.parse(JSON.stringify(slideTape)),
    title: "Overhead slide",
  }).data;
  assert.deepEqual(frames(normalizeTape(shared))[1].impact.slide, [
    [6, 5],
    [7, 5],
  ]);
});
