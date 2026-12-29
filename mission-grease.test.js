// The Grease Gun in missions. Slips are rolled by whoever plays an event first
// and settle at the same moments as fire.
import test from "node:test";
import assert from "node:assert/strict";
import { context, storage } from "./test-worker.js";
import { LAYERS } from "./board.js";
import { greaseTiles } from "./blast.js";
import { movementRoutes, movePath } from "./move-path.js";
import { seed } from "./patrol.js";
import { passIfLate } from "./room-clock.js";
import { publication } from "./publication.js";
import { makeEvent, playEvent, restoreRun, startRun } from "./run.js";
import { soloGear } from "./solo-effects.js";
import { appendCapture, frames, newCapture, normalizeTape } from "./tape.js";

const { Room } = await import("./worker.js");
const json = (v) => JSON.parse(JSON.stringify(v));
const [north, east, south, west] = [1, 2, 3, 4];
const plain = (changes = {}) => ({
  ...Object.fromEntries(LAYERS.map((k) => [k, []])),
  layout: "Custom",
  theme: "warehouse",
  floors: 2,
  ramps: [[10, 9]],
  liveAI: false,
  start: [5, 5],
  packageAt: [0, 0],
  dock: [14, 0],
  bot: "Tread",
  weapon: "Grease Gun",
  utility: "Bubble",
  ...changes,
});
// Marshals with 5 HP that stay where they are put for a round.
function mission(changes, visitors = []) {
  const s = startRun(plain(changes));
  s.visitors = visitors;
  seed(s);
  for (const unit of s.patrol)
    Object.assign(unit, { tier: 3, hp: 5, maxHP: 5, stun: 2 });
  return s;
}
const give = (s, action, target, roll, actor = "Human") =>
  playEvent(
    s,
    makeEvent(s, "play", { action, ...(target && { target }) }, actor),
    undefined,
    roll,
  );
const loaded =
  (...rolls) =>
  () => {
    assert.ok(rolls.length, "one roll too many");
    return rolls.shift();
  };
const hp = (s) => s.patrol.map((u) => u.hp);

test("the shot hurts everyone in nine tiles, then each slips its own way", () => {
  const s = mission({ workers: [[9, 6]] }, [
    [8, 5],
    [9, 4],
    [12, 5],
  ]);
  const next = give(s, "use", [8, 5], loaded(south, north, east));
  assert.deepEqual(next.visitors, [
    [8, 7],
    [9, 2],
    [12, 5],
  ]);
  assert.deepEqual(hp(next), [4, 4, 5]);
  assert.deepEqual([next.workers, next.workerHP], [[[11, 6]], [3]]);
  assert.deepEqual(next.lastEvent.rolls, [south, north, east]);
  assert.deepEqual([next.ammo, next.cooldown], [2, 2]);
  assert.equal(next.integrity, s.integrity);
  assert.match(next.log[0], /Grease hit 3\. 3 slipped\./);
  // A picketer that slid misses its next patrol phase, as after a shove.
  assert.deepEqual(
    next.patrol.map((u) => u.stun),
    [2, 2, 2],
  );
  assert.equal(greaseTiles({ board: next, grease: next.grease }).length, 9);
  // It needs sight, and a wall or a gap is no target.
  const shut = mission({ walls: [[7, 5]] });
  assert.throws(() => give(shut, "use", [8, 5]), /highlighted/);
  assert.throws(() => give(shut, "use", [7, 5]), /highlighted/);
});

test("a slip ends at a wall, a crate, a unit or the floor below a ledge", () => {
  const slip = (changes, others = [], start = [8, 5]) =>
    give(
      mission(changes, [start, ...others]),
      "use",
      [8, 4, ...start.slice(2)],
      loaded(east),
    );
  for (const [stop, x] of [
    [{ walls: [[9, 5]] }, 8],
    [{ crates: [[10, 5]] }, 9],
    [{ workers: [[10, 5]] }, 9],
    [{}, 10],
  ])
    assert.deepEqual(slip(stop).visitors[0], [x, 5], JSON.stringify(stop));
  const blocked = slip({ walls: [[9, 5]] });
  assert.deepEqual([hp(blocked), blocked.patrol[0].stun], [[4], 2]);
  const upstairs = { start: [5, 5, 1], voids: [[9, 5, 1]] };
  const fell = slip(upstairs, [], [8, 5, 1]);
  assert.deepEqual([fell.visitors, hp(fell)], [[[9, 5]], [3]]);
  assert.deepEqual(fell.slips[0].path, [[9, 5]]);
  // Fire on the way burns whoever slides through it.
  const lit = mission({}, [[8, 5]]);
  lit.fires = [{ at: [9, 5], remaining: 3 }];
  assert.deepEqual(hp(give(lit, "use", [8, 4], loaded(east))), [3]);
});

test("grease reaches a unit once a round and is gone after two", () => {
  let s = mission({}, [[8, 5]]);
  s = give(s, "use", [8, 5], loaded(north));
  // One tile is not enough to leave a patch that a wall holds you in.
  s.visitors[0] = [8, 5];
  s = give(s, "north", null, loaded());
  assert.deepEqual([hp(s), s.grease[0].remaining], [[4], 2]);
  for (const unit of s.patrol) unit.stun = 2;
  s = give(s, "wait", null, loaded());
  assert.deepEqual([s.turn, hp(s), s.grease[0].remaining], [2, [4], 1]);
  for (const unit of s.patrol) unit.stun = 2;
  s = give(s, "wait", null, loaded(west));
  assert.deepEqual([s.turn, hp(s), s.grease], [3, [3], []]);
  s.visitors[0] = [8, 5];
  for (const unit of s.patrol) unit.stun = 2;
  s = give(s, "wait", null, loaded());
  assert.deepEqual([hp(s), s.slips], [[3], []]);
  // A worker has no id, and the round still knows it.
  let crew = mission({ workers: [[8, 5]], walls: [[8, 2]] });
  crew = give(crew, "use", [8, 4], loaded(north));
  assert.deepEqual([crew.workers, crew.workerHP], [[[8, 3]], [3]]);
  crew = give(crew, "wait", null, loaded());
  assert.deepEqual(crew.workerHP, [3]);
});

test("you slip as well, drop the parcel and take what you land on", () => {
  const s = mission({ start: [7, 5], repairs: [[4, 5]] });
  Object.assign(s, { parcel: null, integrity: 3 });
  const greased = give(s, "use", [4, 5]);
  const next = give(greased, "west", null, loaded(west));
  assert.deepEqual(next.pos, [6, 5]);
  const slid = give(give(next, "wait"), "west", null, loaded(west));
  assert.deepEqual(
    [slid.pos, slid.parcel],
    [
      [3, 5],
      [5, 5],
    ],
  );
  assert.equal(slid.integrity, 2);
  assert.match(slid.log[0], /You slipped\./);
  const onto = mission({ start: [7, 5], repairs: [[3, 5]] });
  onto.integrity = 3;
  const kit = give(give(give(onto, "use", [4, 5]), "west"), "wait");
  const mended = give(kit, "west", null, loaded(west));
  assert.deepEqual([mended.pos, mended.integrity], [[3, 5], 4]);
  assert.deepEqual(mended.repairs, []);
});

test("a hover drive keeps its footing, and a delivery counts before the slip", () => {
  for (const bot of ["Overhead", "Custom:hover:medium:none"]) {
    const s = mission({ bot });
    const next = give(s, "use", [6, 5]);
    assert.deepEqual([next.pos, next.integrity], [[5, 5], s.integrity - 1]);
    assert.ok(!("rolls" in next.lastEvent));
  }
  const s = mission({ start: [6, 5], dock: [7, 5] });
  s.parcel = null;
  s.grease = [{ at: [8, 5], remaining: 2 }];
  assert.equal(give(s, "east").phase, "won");
  assert.equal(give({ ...s, integrity: 1 }, "east").phase, "lost");
});

test("no forecast rolls, tells a slip or changes the run", () => {
  const s = mission({}, [[11, 5]]);
  s.grease = [{ at: [9, 5], remaining: 2 }];
  for (const unit of s.patrol) unit.stun = 0;
  s.alert = 6;
  s.lastSeen = s.pos;
  // Nobody has slipped yet, so the action passes without dice.
  const next = give(s, "north");
  assert.deepEqual(next.nextVisitors, [[10, 5]]);
  assert.deepEqual(next.slips, []);
  const routes = movementRoutes(
    mission({ bot: "Dusty", start: [5, 5] }, []),
  ).filter(({ to }) => to[1] === 5);
  assert.ok(routes.some(({ stop }) => !stop));
  const slick = mission({ bot: "Dusty" });
  slick.grease = [{ at: [7, 5], remaining: 2 }];
  assert.equal(
    movementRoutes(slick).find(({ to }) => String(to) === "6,5").stop,
    "hazard",
  );
  // The patrol walks into it. Afterwards sight and forecast fit the new tile.
  const after = give(next, "wait", null, loaded(north));
  assert.deepEqual(after.visitors, [[10, 3]]);
  assert.ok(after.sight.every(([x, y]) => x === 10 || y <= 6));
  assert.notDeepEqual(after.sight, next.sight);
});

test("a route stops where a slip took you", async () => {
  const s = mission({ bot: "Dusty" });
  s.grease = [{ at: [7, 5], remaining: 2 }];
  s.integrity = s.maxHP = 5;
  const { frames: walked, stop } = await movePath(
    s,
    { steps: ["east", "east", "east"] },
    "Human",
    (state, event) => playEvent(state, event, undefined, () => south),
  );
  assert.equal(stop, "damage");
  assert.deepEqual([walked.length, walked.at(-1).pos], [1, [6, 7]]);
});

test("a crowd over a ledge fits in a shared replay, and a forged list does not", () => {
  const voids = [4, 5, 6].map((y) => [10, y, 1]);
  const crowd = [4, 5, 6].flatMap((y) => [
    [9, y, 1],
    [8, y, 1],
  ]);
  const s = mission({ start: [5, 5, 1], voids }, crowd);
  const tape = newCapture(s);
  const next = give(s, "use", [8, 5, 1], () => east);
  assert.ok(next.falls.length === 3 && next.slips.length === 6);
  appendCapture(tape, next);
  // One more, to see the lists emptied again.
  for (const unit of next.patrol) unit.stun = 2;
  let last = next;
  for (let i = 0; i < 2; i++) {
    last = give(last, "wait", null, () => west);
    appendCapture(tape, last);
  }
  const { data } = publication("replay", { title: "Slip", data: json(tape) });
  const states = frames(data);
  assert.deepEqual(states[1].slips, next.slips);
  assert.deepEqual(states[1].grease, next.grease);
  assert.deepEqual([states[3].grease, last.grease], [[], []]);
  assert.deepEqual(soloGear(states[0], states[1]), soloGear(s, next));
  const drawn = soloGear(s, next);
  assert.equal(drawn[0].kind, "Grease Gun");
  assert.equal(drawn[0].tiles.length, 9);
  assert.equal(drawn.filter((e) => e.kind === "slip").length, 6);
  for (const [i, mutate] of [
    (t) => (t.events[0].rolls = [5]),
    (t) => (t.events[0].rolls = [0]),
    (t) => (t.events[0].rolls = Array(37).fill(1)),
    (t) => (t.events[0].action = "swap"),
    (t) => (t.initial.weapon = "Glock"),
    (t) => (t.deltas[1].grease[0].remaining = 9),
    (t) => (t.deltas[1].grease = "all"),
    (t) => (t.deltas[1].slips[0].kind = "dock"),
    (t) => t.deltas[1].slips[0].path.push([1, 1], [2, 1]),
  ].entries()) {
    const bad = json(tape);
    mutate(bad);
    assert.throws(() => normalizeTape(bad), /Invalid replay/, "edit " + i);
  }
});

test("a run that never greased the floor has nothing new in its replay", () => {
  const s = mission({ weapon: "Glock" }, [[7, 5]]);
  const tape = newCapture(s);
  appendCapture(tape, give(s, "use", [7, 5]));
  for (const delta of tape.deltas)
    assert.ok(!("grease" in delta) && !("slips" in delta));
  assert.ok(!["grease", "slips", "slipped"].some((key) => key in s));
});

test("the clock passes a round with grease down and rolls for it", () => {
  const s = mission({}, [[8, 5]]);
  s.grease = [{ at: [8, 5], remaining: 2 }];
  const late = passIfLate({ ...s, deadline: 1, revision: 4 });
  assert.equal(late.lastEvent.actor, "Clock");
  assert.equal(late.lastEvent.rolls.length, 1);
  const again = playEvent(s, late.lastEvent);
  assert.deepEqual(again.visitors, late.visitors);
});

test("a room with a live director and the browser agree on every slip", async () => {
  const env = {
    DIRECTOR_LIMIT: { limit: async () => ({ success: true }) },
    DIRECTOR: {
      getByName: () => ({ choose: async () => ({ order: "guard" }) }),
    },
  };
  const db = storage();
  const object = new Room(context("solo", db), env);
  const post = async (name, args = {}) =>
    (
      await object.fetch(
        new Request("http://glhf.test/room/x?run=&after=0", {
          method: "POST",
          body: JSON.stringify({ name, ...args }),
        }),
      )
    ).json();
  await post("create", {
    config: plain({
      liveAI: true,
      spawns: [[13, 5]],
      workers: [
        [7, 5],
        [7, 6],
      ],
    }),
  });
  const start = await post("launch", { revision: 1 });
  assert.equal(start.error, undefined);
  let now = await post("play", {
    revision: start.revision,
    action: "use",
    target: [7, 5],
    rolls: [1, 1],
  });
  assert.equal(now.error, undefined);
  assert.equal(now.lastEvent.rolls.length, 2);
  for (let i = 0; i < 5; i++)
    now = await post("play", { revision: now.revision, action: "wait" });
  assert.ok(now.events.some((event) => event.director));
  let mine = restoreRun(now.initial, now.runId);
  for (const event of now.events) mine = playEvent(mine, event);
  const stored = json(await db.get("game"));
  for (const [key, value] of Object.entries(json(mine)))
    if (key !== "actor") assert.deepEqual(stored[key], value, key);
});
