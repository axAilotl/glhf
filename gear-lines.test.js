import test from "node:test";
import assert from "node:assert/strict";
import { at, headings, play, stage } from "./arena-stage.js";
import { reactionTo } from "./booth-reactions.js";
import { customBots } from "./drives.js";
import { playActor } from "./feature-clips.js";
import { boothLine } from "./match-booth.js";
import { isMate } from "./side-facts.js";

const leaper = customBots.find((bot) => bot.startsWith("Custom:spider"));
// The line and the reaction to one play of A1, made by the real engine.
function heard(s, action, target, ...rolls) {
  const before = structuredClone({ ...s, seq: 0 });
  const after = play(s, action, target, ...rolls);
  Object.assign(after.lastEvent, { seq: 1, round: s.round });
  after.seq = 1;
  const line = boothLine(after, before);
  for (const text of [line?.text, ...(line?.replies ?? [])])
    assert.ok(!text || (text.length < 160 && !/undefined|null/.test(text)));
  return { text: line?.text, play: reactionTo(before, after)?.play };
}
const kit = (weapon, utility = "Bubble", bot = "Tread") => ({
  A1: { weapon, utility, bot },
});

test("the hosts have a line for each piece of the arena's gear", () => {
  const near = { B1: at(0, -2) };
  const pair = { B1: at(0, -3), B2: at(1, -3) };
  assert.deepEqual(heard(stage(kit("Treadfefer"), pair), "use", at(0, -3)), {
    text: "The rocket from A1 hits 2 at once.",
    play: "Rocket",
  });
  assert.equal(
    heard(stage(kit("Powerfist"), near), "use", at(0, -1)).text,
    "A1 lands the Powerfist.",
  );
  assert.equal(
    heard(stage(kit("Grease Gun")), "use", at(0, -3)).text,
    "A1 greases the floor.",
  );
  assert.equal(
    heard(stage(kit("Glizzy"), near), "use", at(0, -1), 2).text,
    "A1 sprays the Glizzy and hits one target.",
  );
  assert.equal(
    heard(stage(kit("Glock", "Nanoassembler")), "use_utility", at(0, 0)).text,
    "A1 spends the turn on a full reload.",
  );
  assert.equal(
    heard(stage(kit("Glock", "Hyper Capacitor")), "use_utility", at(0, 0)).text,
    "A1 charges up for more moves.",
  );
  assert.equal(
    heard(
      stage(kit("Glock", "Health Pack"), { A2: { pos: at(0, 1), hp: 1 } }),
      "use_utility",
      at(0, 1),
    ).text,
    "A1 patches up A2 with a Health Pack.",
  );
});

test("a miss with the new weapons is no news", () => {
  for (const [weapon, target] of [
    ["Treadfefer", at(0, -3)],
    ["Powerfist", at(0, -1)],
    ["Glizzy", at(0, -1)],
  ])
    assert.equal(heard(stage(kit(weapon)), "use", target).text, undefined);
});

test("a stopped shot and a slip are called for whoever they happen to", () => {
  const guarded = stage(kit("Glock"), {
    B1: { pos: at(0, -2), guard: 2 },
  });
  assert.deepEqual(heard(guarded, "use", at(0, -2)), {
    text: "Point Defense from B1 stops the Glock.",
    play: "Intercept",
  });
  const slick = heard(
    stage(kit("Grease Gun"), { B1: at(0, -3) }),
    "use",
    at(0, -3),
    headings[1],
  );
  assert.equal(slick.text, "B1 slips on the grease.");
  assert.equal(slick.play, "Slip");
});

test("a spider's leap is called, by the name of its robot", () => {
  const s = stage(kit("Glock", "Bubble", leaper));
  assert.equal(heard(s, "jump", at(0, -2)).text, "A1 leaps across the floor.");
});

test("a decoy counts as a rival, for side D as for any other", () => {
  const seats = ["A1", "B1", "D1"].map((id) => ({ id, team: id[0] }));
  assert.ok(isMate(seats, "D1", "D"));
  for (const id of ["DA1", "DD1", "A1"]) assert.ok(!isMate(seats, id, "D"), id);
  assert.ok(!isMate(seats, "DA1", "A"));
  const tape = {
    deltas: [{ seats: Object.fromEntries(Object.entries(seats)) }],
    events: [{ seat: "D1", disabled: ["DA1", "D1", "B1"] }],
  };
  assert.deepEqual(playActor(tape, 1), { team: "D", kos: 2 });
});
