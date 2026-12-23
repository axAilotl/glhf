// The Gauss and the reworked Glock, each claim played on the real engine.
import test from "node:test";
import assert from "node:assert/strict";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { CONNECTORS } from "./board.js";
import {
  soloTools,
  soloWeapons,
  tools,
  weapons,
  kitStats as solo,
} from "./catalog.js";
import { kitStats } from "./match-kit.js";
import { weaponProblem, clashes, freeWeapons } from "./crew-rules.js";
import { lengthOf } from "./effect-timing.js";
import { damage } from "./match-world.js";
import { Group } from "three";
import { gear } from "./models.js";

const none = (keys) => Object.fromEntries(keys.map((k) => [k, []]));
function duel(kits, place, map = {}) {
  const board = {
    mode: "hill",
    width: 30,
    height: 17,
    floors: 2,
    size: "large",
    hash: "x",
    ...none([
      "walls",
      "voids",
      "crates",
      "repairs",
      "boosts",
      "ammoAt",
      "boxesAt",
      "spawns",
      "workers",
      "bus",
      ...CONNECTORS,
    ]),
    dock: null,
    packageAt: null,
    pads: {
      A: [0, 1, 2].map((y) => [0, y]),
      B: [16, 15, 14].map((y) => [29, y]),
    },
    zones: [{ name: "Far", tiles: [[29, 0]] }],
    schedule: [{ start: 1, end: 30, notice: 1 }],
    roundCap: 30,
    ...map,
  };
  const s = structuredClone(
    createMatch(
      board,
      ["A1", "B1"].map((id) => ({
        id,
        team: id[0],
        name: id,
        control: "Agent",
        bot: "Stampede",
        weapon: "Gauss",
        utility: "Portal",
        ...kits[id],
      })),
    ),
  );
  for (const [id, pos] of Object.entries(place))
    s.seats.find((a) => a.id === id).pos = pos;
  return s;
}
const a1 = (s) => s.seats[0];
const b1 = (s) => s.seats[1];
const play = (s, action, target) => playMatch(s, { action, target }).at(-1);
const round = (s) => {
  if (s.activeSeat === "A1") s = play(s, "wait");
  return play(s, "wait");
};

test("Gauss reaches ten tiles, needs sight and never fires before a rival has had a turn", () => {
  let s = duel({}, { A1: [5, 8], B1: [15, 8] });
  assert.deepEqual(a1(s).cooldowns, { Gauss: 1 });
  assert.equal(matchOptions(s).targets.use, undefined);
  s = round(s);
  assert.deepEqual(matchOptions(s).targets.use, [[15, 8]]);
  b1(s).pos = [16, 8];
  assert.equal(matchOptions(s).targets.use, undefined, "eleven tiles");
  b1(s).pos = [15, 8];
  s.board = { ...s.board, walls: [[10, 8]] };
  assert.equal(matchOptions(s).targets.use, undefined, "a wall");
});

test("Gauss hits for 3 on turns 2, 6 and 10, then waits for an ammo pack", () => {
  let s = duel({}, { A1: [5, 8], B1: [15, 8] }, { ammoAt: [[4, 8]] });
  const shots = [];
  while (s.round <= 14) {
    if (matchOptions(s).targets.use) {
      const hp = b1(s).hp;
      s = play(s, "use", [15, 8]);
      assert.equal(hp - b1(s).hp, 3);
      shots.push(s.round);
      b1(s).hp = 9;
    }
    s = round(s);
  }
  assert.deepEqual(shots, [2, 6, 10]);
  assert.equal(a1(s).ammo, 0);
  s = play(s, "west");
  assert.equal(a1(s).ammo, 3, "a pack restores the magazine");
});

test("Glock hits for 2 at five tiles and holds four, in matches only", () => {
  let s = duel({ A1: { weapon: "Glock" } }, { A1: [5, 8], B1: [10, 8] });
  assert.equal(a1(s).maxAmmo, 4);
  s = play(s, "use", [10, 8]);
  assert.equal(b1(s).hp, 7);
  s = round(s);
  b1(s).pos = [11, 8];
  assert.equal(matchOptions(s).targets.use, undefined);
  assert.deepEqual(
    [solo.Glock.damage, solo.Glock.range, solo.Glock.ammo],
    [1, 4, 8],
  );
});

test("Solo offers no Gauss, and every weapon has a clock", () => {
  assert.ok(!soloWeapons.includes("Gauss") && !soloTools.includes("Gauss"));
  assert.ok(tools.includes("Gauss"));
  for (const name of weapons) assert.ok(lengthOf(name) > 0, name);
});

test("one Tier 2 weapon a side, whatever the chassis", () => {
  const side = [
    ["Dusty", "Glock"],
    ["Reboot", "Gauss"],
    ["Otto", "Gauss"],
  ].map(([bot, weapon], i) => ({ seat: "A" + (i + 1), bot, weapon }));
  assert.match(
    weaponProblem("Gauss", side.slice(0, 2)),
    /^A2 already has Gauss/,
  );
  assert.match(
    weaponProblem("Gauss", side),
    /Each side fields at most one Tier 2 weapon\.$/,
  );
  assert.equal(weaponProblem("Arc", side), null);
  assert.ok(freeWeapons(side.slice(0, 1)).includes("Gauss"));
  assert.ok(!freeWeapons(side).includes("Gauss"));
  for (const limit of [null, 1])
    assert.deepEqual(
      clashes(side, limit).map((p) => p.seat),
      ["A3"],
    );
});

test("a carrier that shoots and shields whenever it can is open for two rival turns in four", () => {
  let s = duel({ A1: { utility: "Bubble" } }, { A1: [5, 8], B1: [15, 8] });
  s = round(s);
  const open = [];
  for (let i = 0; i < 8; i++) {
    const { use, use_utility } = matchOptions(s).targets;
    if (use) s = play(s, "use", [15, 8]);
    else if (use_utility) s = play(s, "use_utility", [5, 8]);
    b1(s).hp = 9;
    if (s.activeSeat === "A1") s = play(s, "wait");
    open.push(!a1(s).shieldHP);
    s = play(s, "wait");
  }
  assert.deepEqual(open, [true, false, false, true, true, false, false, true]);
});

test("a full shield turns a Gauss knockout into 1 HP, a spent one does not help a robot on 1", () => {
  for (const [hp, left] of [
    [3, 2],
    [2, 1],
    [1, 0],
  ]) {
    const s = duel({}, { A1: [5, 8], B1: [15, 8] });
    Object.assign(b1(s), { hp, shield: 2, shieldHP: 2 });
    s.lastEvent = {};
    damage(s, b1(s), kitStats.Gauss.damage);
    assert.equal(b1(s).hp, left);
    assert.deepEqual(s.lastEvent.shieldHits, [{ id: "B1", remaining: 0 }]);
  }
});

test("every weapon has its own model", () => {
  const shape = (name) => {
    const parts = [];
    gear(new Group(), name).traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.computeBoundingBox();
      const { min, max } = o.geometry.boundingBox;
      parts.push([o.position, o.scale, min, max].map((v) => v.toArray()));
    });
    return JSON.stringify(parts);
  };
  assert.equal(new Set(weapons.map(shape)).size, weapons.length);
});
