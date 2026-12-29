// Custom chassis in missions: every motion on the real rules, the spider's
// leap, the unlock and what a run with one leaves in a replay.
import test from "node:test";
import assert from "node:assert/strict";
import { context, storage } from "./test-worker.js";
import { cardDetails } from "./card-layout.js";
import { LAYERS, maps } from "./board.js";
import {
  customDeliveries,
  deliveriesFor,
  soloSpecial,
  stats,
  unlockedBot,
} from "./catalog.js";
import { situation, voiceInput } from "./director.js";
import { chassisOf, customBots, motions } from "./drives.js";
import { goals, launch, step } from "./game.js";
import { leap } from "./match-kit.js";
import { overview, publication } from "./publication.js";
import { makeEvent, playEvent, startRun } from "./run.js";
import { soloGear } from "./solo-effects.js";
import { appendCapture, frames, newCapture } from "./tape.js";

const { Room } = await import("./worker.js");
const json = (v) => JSON.parse(JSON.stringify(v));
const map = (changes = {}) => ({
  ...Object.fromEntries(LAYERS.map((k) => [k, []])),
  layout: "Custom",
  theme: "office",
  floors: 2,
  liveAI: false,
  start: [5, 5],
  packageAt: [0, 0],
  dock: [14, 0],
  ramps: [[10, 8]],
  count: 0,
  ...changes,
});
const spider = "Custom:spider:medium:light";
const withMotion = (motion) =>
  customBots.find((bot) => chassisOf(bot).motion === motion);

test("every build starts a mission with its own numbers", () => {
  for (const bot of customBots) {
    const { hp, moves } = chassisOf(bot);
    for (const goal of goals) {
      const s = launch(map({ bot, goal }));
      assert.deepEqual(
        [s.bot, s.maxHP, s.maxMoves],
        [bot, hp, moves - Number(goal === "Rush")],
      );
    }
    // Level 2 is one more HP for all. The extra move is for the starters.
    assert.deepEqual(stats(bot, 3).maxMoves, moves);
    assert.deepEqual(stats(bot, 3).maxHP, hp + 1);
  }
  for (const motion of Object.keys(motions))
    for (const layout of maps)
      assert.equal(
        launch({ bot: withMotion(motion), layout, liveAI: false }).phase,
        "playing",
      );
});

test("each motion takes its own connectors, falls and shoves", () => {
  const climbs = (bot, kind) => {
    const s = launch(map({ bot, [kind]: [[4, 4]] }));
    return step({ ...s, pos: [4, 5] }, "north").connector.allowed;
  };
  const hurt = (bot) => {
    const s = launch(map({ bot, start: [5, 5, 1], voids: [[6, 5, 1]] }));
    return s.maxHP - step(s, "east").integrity;
  };
  const shoved = (bot) => {
    const s = launch(map({ bot, count: 1, spawns: [[14, 10]] }));
    s.patrol[0].tier = 3;
    return step({ ...s, visitors: [[4, 5]] }, "wait").pos;
  };
  for (const motion of Object.keys(motions)) {
    const bot = withMotion(motion);
    const { travel, anchored } = motions[motion];
    for (const kind of ["stairs", "ladders"])
      assert.equal(climbs(bot, kind), travel.climbs.includes(kind), motion);
    assert.equal(hurt(bot), travel.floats ? 0 : 1, motion);
    const x = anchored ? 5 : travel.slide ? 7 : 6;
    assert.deepEqual(shoved(bot), [x, 5], motion);
  }
});

test("a spider leaps over a crate and a gap on its own floor, then recharges", () => {
  const board = {
    bot: spider,
    start: [5, 5, 1],
    crates: [[6, 5, 1]],
    voids: [[5, 6, 1]],
  };
  const s = launch(map(board));
  assert.equal(soloSpecial(spider).title, "Leap");
  const jumper = launch(map({ ...board, bot: "Overhead" }));
  const upstairs = (p) => p[2] === 1;
  assert.ok(s.specialExits.length && s.specialExits.every(upstairs));
  assert.ok(!jumper.specialExits.every(upstairs), "a jump changes floors");
  const next = step(s, "special", [8, 5, 1]);
  assert.deepEqual(next.pos, [8, 5, 1]);
  assert.deepEqual([next.jump.kind, next.jump.path.length], [leap.path, 3]);
  assert.deepEqual([next.actionsLeft, next.jetCharges], [0, 0]);
  assert.deepEqual(next.crates, s.crates);
  assert.throws(() => step(s, "special", [5, 6]), /highlighted/);
  let later = step(next, "wait");
  for (let i = 0; i < leap.cooldown; i++) {
    assert.throws(() => step(later, "special", later.pos), /recharging/);
    later = step(later, "wait");
  }
  assert.ok(later.specialExits.length);
  const quad = launch(map({ bot: withMotion("quad") }));
  assert.throws(() => step(quad, "special"), /no special/);
});

test("a leap is drawn as one, live and in a shared replay", () => {
  const s = startRun(map({ bot: spider }));
  const tape = newCapture(s);
  const next = playEvent(
    s,
    makeEvent(s, "play", { action: "special", target: [7, 5] }, "Human"),
  );
  appendCapture(tape, next);
  const record = publication("replay", { title: "Hop", data: json(tape) });
  const [before, after] = frames(record.data);
  assert.equal(before.bot, spider);
  const [flight] = soloGear(before, after);
  assert.deepEqual([flight.leap, flight.special], [true, true]);
  assert.deepEqual(flight, soloGear(s, next)[0]);
  const jump = startRun(map({ bot: "Overhead" }));
  const flown = playEvent(
    jump,
    makeEvent(jump, "play", { action: "special", target: [7, 5] }, "Human"),
  );
  assert.ok(!("leap" in soloGear(jump, flown)[0]));
  // Titles and cards name the kind of chassis, not the key of the build.
  assert.match(
    overview(record).description,
    /^Custom chassis on a custom map · /,
  );
  const card = cardDetails(record, {});
  assert.deepEqual([card.bot, card.kicker], ["Custom", "Custom  /  Delivery"]);
});

test("the live director hears of a custom chassis without its key", () => {
  const s = launch(
    map({ bot: spider, count: 1, spawns: [[14, 10]], liveAI: true }),
  );
  const moment = situation({ ...s, roundAlarm: true }, "wait");
  const text = JSON.stringify(voiceInput({ ...moment, agentName: undefined }));
  assert.match(text, /Custom is the custom-built courier/);
  assert.doesNotMatch(JSON.stringify(moment.report), /Custom:/);
});

test("a custom chassis opens after four deliveries and an unknown name never", () => {
  assert.equal(customDeliveries, 4);
  for (const bot of customBots) {
    assert.equal(unlockedBot(bot, 3), false);
    assert.equal(unlockedBot(bot, 4), true);
  }
  for (const bot of ["Custom", "Custom:wheels:small:heavy", "toString", null])
    assert.equal(deliveriesFor(bot), Infinity, String(bot));
});

// The room on its real request path, for the host and for a connected agent.
async function room(deliveries, bot) {
  const object = new Room(context("solo", storage()), {});
  const ask = async (path, body) =>
    (
      await object.fetch(
        new Request("http://glhf.test/" + path, {
          method: "POST",
          body: JSON.stringify(body),
        }),
      )
    ).json();
  const post = (name, args = {}) => ask("room/x", { name, ...args });
  const made = await post("create", {
    config: map({ bot }),
    agentSetup: true,
    deliveries,
    unlocked: deliveries > 0,
  });
  const call = async (method, params) =>
    (await ask("mcp/x", { id: 1, method, params })).result;
  const tool = async (name, args) =>
    JSON.parse(
      (await call("tools/call", { name, arguments: args })).content[0].text,
    );
  return { post, made, call, tool };
}

test("a room refuses a custom chassis before its deliveries, with the number", async () => {
  assert.match((await room(3, spider)).made.error, /more deliveries/);
  const { tool, call, post } = await room(3);
  const kit = { revision: 1, weapon: "Glock", utility: "Bubble" };
  const build = { motion: "spider", size: "medium", armor: "light" };
  const locked = await tool("loadout", { ...kit, bot: "Custom", build });
  assert.equal(locked.error, "Unlock Custom with 4 deliveries.");
  assert.ok(!locked.availableBots.includes("Custom"));
  const change = await post("setup", { revision: 1, config: { bot: spider } });
  assert.equal(change.error, "Unlock Custom with 4 deliveries.");
  const { tools } = await call("tools/list");
  const { properties, required } = tools.find(
    ({ name }) => name === "loadout",
  ).inputSchema;
  assert.ok(!required.includes("build"));
  for (const motion of Object.keys(motions))
    assert.match(properties.build.description, new RegExp(`motion ${motion}:`));
  assert.doesNotMatch(properties.build.description, /rubble|belts/);
});

test("an agent builds a chassis by its parts or its key, and plays it", async () => {
  const kit = { weapon: "Glock", utility: "Bubble" };
  const build = { motion: "spider", size: "medium", armor: "light" };
  const { tool } = await room(4);
  const bad = await tool("loadout", {
    ...kit,
    revision: 1,
    bot: "Custom",
    build: { ...build, armor: "heavy" },
  });
  assert.match(bad.error, /cannot take heavy armor/);
  const none = await tool("loadout", { ...kit, revision: 1, bot: "Custom" });
  assert.match(none.error, /Write a custom chassis as/);
  const parts = await tool("loadout", {
    ...kit,
    revision: 1,
    bot: "Custom",
    build,
  });
  assert.deepEqual([parts.error, parts.bot], [undefined, spider]);
  assert.ok(parts.availableBots.includes("Custom"));
  assert.equal(parts.specialMove.title, "Leap");
  const key = await tool("loadout", { ...kit, revision: 2, bot: spider });
  assert.deepEqual([key.error, key.bot], [undefined, spider]);
  const started = await tool("launch", { revision: 3 });
  const leapt = await tool("play", {
    revision: started.revision,
    action: "special",
    target: started.specialExits[0],
  });
  assert.equal(leapt.error, undefined);
  assert.deepEqual(leapt.pos, started.specialExits[0]);
});
