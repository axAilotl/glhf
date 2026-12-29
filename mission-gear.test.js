// The Season 3 gear of missions on the real rules, and the rolls that go with
// it: whoever plays an event first rolls, and every copy of the run agrees.
import test from "node:test";
import assert from "node:assert/strict";
import { context, storage } from "./test-worker.js";
import { LAYERS, same } from "./board.js";
import { deliveryWeapons, kits, kitStats } from "./catalog.js";
import { launch, step } from "./game.js";
import { soloTargets } from "./interactions.js";
import { kitStats as arena } from "./match-kit.js";
import { movePath } from "./move-path.js";
import { seed } from "./patrol.js";
import { passIfLate } from "./room-clock.js";
import { publication } from "./publication.js";
import { makeEvent, playEvent, restoreRun, startRun } from "./run.js";
import { soloGear } from "./solo-effects.js";
import { appendCapture, frames, newCapture, normalizeTape } from "./tape.js";

// The aiming panel looks for its page as it loads.
globalThis.document ??= { querySelector: () => null };
const { aimedArea, soloChoices } = await import("./solo-aim.js");
const { Room } = await import("./worker.js");
const json = (v) => JSON.parse(JSON.stringify(v));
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
  weapon: "Glizzy",
  utility: "Bubble",
  ...changes,
});
// Rookies with 2 HP that stay where they are put for a round.
function mission(changes, visitors = []) {
  const s = startRun(plain(changes));
  s.visitors = visitors;
  seed(s);
  for (const unit of s.patrol)
    Object.assign(unit, { tier: 1, hp: 2, maxHP: 2, stun: 2 });
  return s;
}
const give = (s, action, target, roll, actor = "Human") =>
  playEvent(
    s,
    makeEvent(s, "play", { action, ...(target && { target }) }, actor),
    undefined,
    roll,
  );
// Returns these in turn and fails when asked for more.
const loaded =
  (...rolls) =>
  () => {
    assert.ok(rolls.length, "one roll too many");
    return rolls.shift();
  };
const hp = (s) => s.patrol.map((u) => u.hp);

test("Gauss is not ready in round 1, then recharges for four rounds", () => {
  let s = mission({ weapon: "Gauss", start: [0, 5] }, [[10, 5]]);
  const wall = mission({ weapon: "Gauss", start: [0, 5], walls: [[4, 5]] }, [
    [10, 5],
  ]);
  assert.deepEqual([s.cooldown, s.cooldowns.Gauss], [1, 1]);
  assert.throws(() => give(s, "use", [10, 5]), /recharging/);
  const again = [];
  s.patrol[0].hp = s.patrol[0].maxHP = 5;
  for (let round = 1; round < 9; round++) {
    for (const unit of s.patrol) unit.stun = 2;
    if (!s.cooldown) {
      again.push(s.turn);
      s = give(s, "use", s.visitors[0]);
      if (again.length === 1) assert.deepEqual(hp(s), [2]);
    }
    s = give(s, "wait");
  }
  assert.deepEqual(again, [2, 7]);
  assert.equal(s.ammo, 1);
  wall.cooldown = wall.cooldowns.Gauss = 0;
  assert.throws(() => give(wall, "use", [10, 5]), /No clear target/);
  // Starting with the utility in hand changes nothing about the weapon.
  const swapped = launch(plain({ weapon: "Gauss", gear: "Bubble" }));
  assert.equal(swapped.cooldown, 0);
  assert.equal(step(swapped, "swap").cooldown, 1);
});

test("a Treadfefer lands at once on nine tiles, on you and workers too, and needs sight", () => {
  const s = mission(
    {
      weapon: "Treadfefer",
      workers: [[7, 6]],
      crates: [[8, 5]],
      walls: [[5, 3]],
    },
    [
      [7, 5],
      [8, 4],
    ],
  );
  s.patrol[0].hp = s.patrol[0].maxHP = 5;
  const near = give(s, "use", [6, 5]);
  assert.equal(near.integrity, s.integrity - kitStats.Treadfefer.splash);
  const next = give(s, "use", [7, 5]);
  assert.deepEqual(hp(next), [1]);
  assert.equal(next.cleared, 1);
  assert.deepEqual([next.workerHP, next.crateHP], [[2], [1]]);
  assert.equal(next.integrity, s.integrity);
  assert.deepEqual([next.marks, next.blasts.length], [[], 9]);
  assert.deepEqual([next.ammo, next.cooldown], [1, 3]);
  assert.ok(!s.targets.some((p) => same(p, [5, 2])), "behind the wall");
  assert.throws(() => give(s, "use", [5, 2]), /highlighted/);
  // A crate can be named, since sight reaches it.
  assert.ok(s.targets.some((p) => same(p, [8, 5])));
  const lethal = { ...s, integrity: 1 };
  assert.equal(give(lethal, "use", [6, 5]).phase, "lost");
});

test("a Powerfist hits two in line, then pushes the far one first", () => {
  const kit = { weapon: "Powerfist" };
  const strong = (s) => {
    for (const u of s.patrol) u.hp = u.maxHP = 5;
    return s;
  };
  const line = [
    [6, 5],
    [7, 5],
  ];
  const free = give(strong(mission(kit, line)), "use", [6, 5]);
  assert.deepEqual(hp(free), [1, 1]);
  assert.deepEqual(free.visitors, [
    [7, 5],
    [8, 5],
  ]);
  assert.deepEqual(free.heading, [1, 0]);
  assert.equal(free.cooldown, 4);
  // A wall holds the far one, and it holds the near one.
  const held = strong(mission({ ...kit, walls: [[8, 5]] }, line));
  assert.deepEqual(give(held, "use", [6, 5]).visitors, line);
  // Two units and a third behind them: only the two are hit.
  const three = strong(mission(kit, [...line, [8, 5]]));
  assert.deepEqual(hp(give(three, "use", [6, 5])), [1, 1, 5]);
  // Someone sent home makes room. Workers are hit as well.
  const mixed = mission({ ...kit, workers: [[6, 5]] }, [[7, 5]]);
  const after = give(mixed, "use", [6, 5]);
  assert.deepEqual([after.workers, after.workersLost], [[], 1]);
  assert.equal(after.cleared, 1);
  // The way north is shut right beside the courier.
  const shut = mission({ ...kit, walls: [[5, 4]] }, []);
  assert.equal(shut.targets.length, 3);
  assert.throws(() => give(shut, "use", [5, 4]), /highlighted/);
  // Boinger keeps its one target and its own damage.
  const spring = mission({ weapon: "Boinger" }, line);
  assert.deepEqual(hp(give(strong(spring), "use", [6, 5])), [1, 5]);
});

test("a Powerfist can knock a unit off a ledge, and the replay shows the same", () => {
  const s = mission(
    {
      weapon: "Powerfist",
      start: [5, 5, 1],
      ramps: [[10, 9]],
      voids: [[7, 5, 1]],
    },
    [[6, 5, 1]],
  );
  s.patrol[0].hp = s.patrol[0].maxHP = 8;
  const tape = newCapture(s);
  const next = give(s, "use", [6, 5, 1]);
  assert.deepEqual(next.visitors, [[7, 5]]);
  assert.deepEqual(hp(next), [3]);
  appendCapture(tape, next);
  const [before, after] = frames(normalizeTape(json(tape)));
  assert.deepEqual(soloGear(before, after), soloGear(s, next));
  assert.ok(soloGear(s, next).some((e) => e.kind === "fall"));
});

// Row 1 to 4 east of [5, 5]. One wall hides what is behind it.
const crowd = [
  [6, 5],
  [7, 5],
  [7, 6],
  [8, 5],
  [9, 6],
];
test("a Glizzy rolls for each unit in the cone and keeps the rolls on its event", () => {
  const s = mission({ workers: [[8, 6]] }, crowd);
  for (const u of s.patrol) u.hp = u.maxHP = 5;
  const next = give(s, "use", [6, 5], loaded(1, 2, 3, 1, 2, 3));
  assert.equal(next.lastEvent.rolls.length, 6);
  const lost = 5 * 5 - hp(next).reduce((a, b) => a + b) + 4 - next.workerHP[0];
  assert.equal(
    lost,
    next.lastEvent.rolls.reduce((a, b) => a + b),
  );
  assert.equal(next.integrity, s.integrity);
  assert.match(next.log[0], /^Glizzy · picketer −1, .*worker −/);
  // Nobody there needs no dice, and nobody stands behind the wall.
  const empty = give(mission({}, []), "use", [6, 5]);
  assert.ok(!("rolls" in empty.lastEvent));
  const hidden = mission({ walls: [[7, 5]] }, [[8, 5]]);
  assert.deepEqual(hp(give(hidden, "use", [6, 5])), [2]);
});

test("a full cone fits in a replay file", () => {
  const s = mission({}, [
    [6, 5],
    [7, 5],
    [7, 6],
    [8, 4],
    [8, 5],
    [8, 6],
    [9, 4],
    [9, 5],
    [9, 6],
    [9, 7],
  ]);
  for (const u of s.patrol) u.hp = u.maxHP = 5;
  const tape = newCapture(s);
  const next = give(s, "use", [6, 5], () => 2);
  appendCapture(tape, next);
  assert.equal(next.lastEvent.rolls.length, 10);
  const { data } = publication("replay", { title: "Ten", data: json(tape) });
  const [before, after] = frames(data);
  assert.deepEqual(after.lastEvent, next.lastEvent);
  const [shot] = soloGear(before, after);
  assert.deepEqual(shot, soloGear(s, next)[0]);
  assert.deepEqual([shot.tiles.length, shot.hits.length], [10, 10]);
  for (const [i, mutate] of [
    (e) => (e.rolls = [...e.rolls, 1]),
    (e) => (e.rolls = [4]),
    (e) => (e.rolls = [0]),
    (e) => (e.rolls = [1.5]),
    (e) => (e.rolls = ["2"]),
    (e) => (e.rolls = []),
    (e) => (e.rolls = "22"),
    (e) => ((e.action = "wait"), delete e.target),
  ].entries()) {
    const bad = json(tape);
    mutate(bad.events[0]);
    assert.throws(() => normalizeTape(bad), /Invalid replay/, "edit " + i);
  }
  const glock = json(tape);
  glock.deltas[0].gear = "Bubble";
  assert.throws(() => normalizeTape(glock), /Invalid replay/);
});

test("no caller can bring rolls, and a play cannot pass without them", () => {
  const s = mission({}, [[6, 5]]);
  const args = { action: "use", target: [6, 5], rolls: [3] };
  const event = makeEvent(s, "play", args, "Agent");
  assert.ok(!("rolls" in event));
  assert.throws(() => playEvent(s, event), /needs a roll/);
  assert.throws(() => step(s, "use", [6, 5]), /needs a roll/);
  // An event with its rolls is never rolled again, and has to fit the play.
  const three = playEvent(s, { ...event, rolls: [1] }, undefined, () => 3);
  assert.deepEqual([hp(three), three.lastEvent.rolls], [[1], [1]]);
  for (const rolls of [[], [4], [0], [1, 1]])
    assert.throws(() => playEvent(s, { ...event, rolls }), Error, rolls);
  const wait = makeEvent(s, "play", { action: "wait" }, "Human");
  assert.throws(() => playEvent(s, { ...wait, rolls: [1] }), /nothing used/);
});

test("nothing a player can read before a shot tells or takes a roll", () => {
  const s = mission({}, [[6, 5]]);
  const before = json(s);
  assert.deepEqual(soloTargets(s).use.length, 4);
  const area = aimedArea(s, [6, 5]);
  assert.equal(area.text, "1–3 damage each");
  assert.deepEqual(new Set(area.tiles.map((t) => t.damage)), new Set(["1–3"]));
  assert.deepEqual(json(s), before);
  assert.match(kits.Glizzy, /^1–3 DMG/);
});

test("a unit deep in the area is picked on its own tile and aimed at through the first", () => {
  const s = mission({}, [[8, 6]]);
  const pick = { action: "use", at: [8, 6], target: [6, 5] };
  assert.deepEqual(soloChoices(s), [pick]);
  assert.equal(soloChoices(s, "use").length, 5);
  assert.deepEqual(hp(give(s, "use", pick.target, () => 1)), [1]);
  // A plain weapon still aims at the unit.
  const plainShot = mission({ weapon: "Boinger" }, [[7, 5]]);
  assert.deepEqual(soloChoices(plainShot)[0].target, [7, 5]);
  assert.equal(aimedArea(plainShot, [7, 5]), null);
  const rocket = mission({ weapon: "Treadfefer" }, [[7, 5]]);
  assert.deepEqual(aimedArea(rocket, [7, 5]).tiles.length, 9);
});

test("Hyper Capacitor adds three moves this round and has solo's recharge", () => {
  const kit = { utility: "Hyper Capacitor", gear: "Hyper Capacitor" };
  let s = mission(kit);
  s = give(s, "use");
  assert.equal(s.movesLeft, s.maxMoves + 3);
  assert.deepEqual([s.actionsLeft, s.cooldown], [0, 3]);
  s = give(s, "wait");
  assert.equal(s.movesLeft, s.maxMoves);
  assert.throws(() => give(s, "use"), /recharging/);
  s = give(give(give(s, "wait"), "wait"), "wait");
  assert.equal(s.turn, 5);
  assert.equal(give(s, "use").movesLeft, s.maxMoves + 3);
  // It works once the round's own moves are spent.
  let spent = mission({ ...kit, bot: "Tread" });
  while (spent.movesLeft) spent = give(spent, "east");
  assert.equal(give(spent, "use").movesLeft, 3);
  assert.equal(arena["Hyper Capacitor"].range, 2);
});

test("Nanoassembler refills the weapon, ends the round, and refuses when it would do nothing", () => {
  const kit = { weapon: "Glock", utility: "Nanoassembler" };
  let s = mission(kit, [[7, 5]]);
  const full = give(s, "swap");
  assert.throws(() => give(full, "use"), /fully loaded/);
  s = give(give(give(s, "use", [7, 5]), "wait"), "swap");
  for (const unit of s.patrol) unit.stun = 2;
  assert.throws(() => give(give(s, "north"), "use"), /whole round/);
  assert.equal(s.ammo, 7);
  const next = give(s, "use");
  assert.deepEqual([next.ammo, next.turn], [8, s.turn + 1]);
  assert.equal(next.actionsLeft, next.maxActions);
  const melee = mission({ ...kit, weapon: "Chainsword", gear: kit.utility });
  assert.throws(() => give(melee, "use"), /uses no ammo/);
});

test("gear without a mission rule fails instead of firing a plain shot", () => {
  for (const name of ["Hotfix", "Health Pack", "Point Defense"]) {
    const s = mission({}, [[6, 5]]);
    Object.assign(s, { gear: name, weapon: name, ammo: 3, maxAmmo: 3 });
    assert.throws(() => step(s, "use", [6, 5]), /does nothing in a mission/);
    assert.notEqual(launch(plain({ weapon: name, utility: name })).gear, name);
  }
});

test("the clock and a route play through with rolls in the run", async () => {
  const s = mission({}, [[9, 9]]);
  const late = passIfLate({ ...s, deadline: 1, revision: 4 });
  assert.deepEqual([late.turn, late.lastEvent.actor], [2, "Clock"]);
  const dice = (state, event) => playEvent(state, event, undefined, () => 1);
  const { frames: walked } = await movePath(
    s,
    { steps: ["east", "east"] },
    "Human",
    dice,
  );
  assert.deepEqual(walked.at(-1).pos, [7, 5]);
});

// A room on the real request path. The browser half is what main.js does with
// each reply: run every event again from the start of the run.
async function room(changes) {
  let asked = 0;
  const env = {
    DIRECTOR_LIMIT: { limit: async () => ({ success: true }) },
    DIRECTOR: {
      getByName: () => ({
        choose: async () => (asked++, { order: "guard", line: "Hold it!" }),
      }),
    },
  };
  const db = storage();
  const object = new Room(context("solo", db), env);
  const post = async (name, args = {}, after = 0) => {
    const response = await object.fetch(
      new Request("http://glhf.test/room/x?run=&after=" + after, {
        method: "POST",
        body: JSON.stringify({ name, ...args }),
      }),
    );
    return response.json();
  };
  const made = await post("create", {
    deliveries: 1,
    unlocked: true,
    ...changes,
  });
  return { post, db, made, asked: () => asked };
}

test("the room rolls once, and the browser's own copy of the run agrees", async (t) => {
  const { post, db, asked } = await room({
    config: plain({
      liveAI: true,
      spawns: [[13, 9]],
      workers: [
        [6, 5],
        [7, 5],
        [8, 5],
        [8, 6],
      ],
    }),
  });
  const start = await post("launch", { revision: 1 });
  assert.equal(start.error, undefined);
  assert.equal(start.phase, "playing");
  // Walk on the spot until the shot is all that is left of the round, so that
  // it ends there. A director is asked, and the shot is played twice.
  let now = start;
  for (let i = 0; i < start.maxMoves; i++)
    now = await post("play", {
      revision: now.revision,
      action: i % 2 ? "east" : "west",
    });
  const dice = t.mock.method(crypto, "getRandomValues");
  const done = await post("play", {
    revision: now.revision,
    action: "use",
    target: [now.pos[0] + 1, 5],
    rolls: [1, 1, 1, 1],
  });
  assert.equal(done.error, undefined);
  assert.equal(done.turn, 2);
  assert.equal(asked(), 1);
  const { rolls, director } = done.events.at(-1);
  assert.equal(dice.mock.callCount(), 4);
  assert.equal(rolls.length, 4);
  assert.equal(director.order, "guard");
  assert.deepEqual(done.lastEvent, done.events.at(-1));
  let mine = restoreRun(done.initial, done.runId);
  for (const event of done.events) mine = playEvent(mine, event);
  const stored = json(await db.get("game"));
  for (const [key, value] of Object.entries(json(mine)))
    if (key !== "actor") assert.deepEqual(stored[key], value, key);
});

test("a room keeps the delivery weapons shut until one is made", async () => {
  assert.deepEqual(deliveryWeapons, [
    "Boinger",
    "Gauss",
    "Treadfefer",
    "Powerfist",
  ]);
  for (const weapon of [...deliveryWeapons, "Glizzy"]) {
    const config = plain({ weapon });
    const locked = await room({ config, deliveries: 0, unlocked: false });
    const { error } = await locked.post("launch", { revision: 1 });
    if (weapon === "Glizzy") assert.equal(error, undefined);
    else assert.equal(error, `Finish a delivery to unlock ${weapon}.`);
    const open = await room({ config });
    assert.equal((await open.post("launch", { revision: 1 })).phase, "playing");
  }
});
