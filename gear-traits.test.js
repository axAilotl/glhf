// What an item is, kept apart from its numbers.
import test from "node:test";
import assert from "node:assert/strict";
import { areaText, blastTiles, shell, targetArea } from "./blast.js";
import {
  isFullTurn,
  isProjectile,
  isShell,
  kitStats,
  notInMissions,
  soloTools,
  soloUtilities,
  soloWeapons,
  tools,
  utilities,
  weapons,
} from "./catalog.js";
import { kitStats as arena } from "./match-kit.js";
import { blast, worldEffects } from "./match-world.js";

test("each trait names its items, and no kit row shows one", () => {
  assert.deepEqual(tools.filter(isShell), ["Mortar"]);
  assert.deepEqual(tools.filter(isProjectile), [
    "Glock",
    "Boomer",
    "Slime",
    "Mortar",
    "Gauss",
    "Treadfefer",
    "Grease Gun",
    "Glizzy",
  ]);
  assert.deepEqual(tools.filter(isFullTurn), ["Nanoassembler"]);
  for (const is of [isShell, isProjectile, isFullTurn])
    assert.deepEqual(
      [is(undefined), is("Nope"), is("toString")],
      [false, false, false],
    );
  const missing = (all, solo) => all.filter((name) => !solo.includes(name));
  const arenaUtilities = ["Hotfix", "Health Pack", "Point Defense"];
  assert.deepEqual(missing(weapons, soloWeapons), []);
  assert.deepEqual(missing(utilities, soloUtilities), arenaUtilities);
  assert.deepEqual(missing(tools, soloTools), arenaUtilities);
  for (const name of missing(tools, soloTools))
    assert.match(notInMissions[name], /\w\.$/, name);
  for (const table of [kitStats, arena])
    for (const row of Object.values(table)) assert.ok(!("traits" in row));
});

test("a mark can bring its own damage, and one without has the Mortar's", () => {
  const board = { width: 9, height: 9, floors: 2, walls: [], voids: [] };
  const own = { at: [4, 4], damage: 7, splash: 3 };
  assert.deepEqual(
    blastTiles(board, own).map((t) => t.damage),
    [7, ...Array(8).fill(3)],
  );
  assert.equal(areaText(own), "7 damage, 3 around it");
  assert.equal(areaText(shell([4, 4])), "4 damage, 2 around it");
  assert.equal(blastTiles(board, { at: [4, 4] })[0].damage, 4);
  const now = targetArea(3, own);
  assert.ok(!("landsAfterRound" in now), "it lands at once");
  assert.deepEqual(
    now.offsets.map((o) => o.damage),
    [7, ...Array(8).fill(3)],
  );
  assert.equal(targetArea(3).landsAfterRound, 4);
});

test("a blast now and a shell landing hit the same units, and only a shell is recorded", () => {
  const unit = (id, pos, more) => ({ id, pos, hp: 5, team: id[0], ...more });
  const state = () => ({
    mode: "hill",
    round: 2,
    board: { width: 9, height: 9, floors: 2, walls: [], voids: [], zones: [] },
    seats: [
      unit("A1", [4, 4]),
      unit("B1", [4, 5], { shield: 2, shieldHP: 1 }),
      unit("B2", [3, 3], { hp: 2 }),
      unit("A2", [4, 6]),
    ],
    patrol: [],
    workers: [],
    doubles: [],
    fires: [],
    marks: [],
    crates: [[5, 5]],
    crateHP: [3],
    lastEvent: {},
  });
  const at = [4, 4];
  const now = state(),
    later = state();
  const hits = blast(now, { at, damage: 4, splash: 2 });
  later.marks = [{ ...shell(at), remaining: 1 }];
  worldEffects(later);
  assert.deepEqual(
    now.seats.map((a) => a.hp),
    [1, 4, 0, 5],
  );
  assert.deepEqual(now.crateHP, [1]);
  assert.deepEqual(hits, [
    { id: "A1", at, damage: 4 },
    { id: "B2", at: [3, 3], damage: 2 },
    { id: "B1", at: [4, 5], damage: 2 },
  ]);
  const { blasts, ...event } = later.lastEvent;
  assert.deepEqual(blasts, [{ at, splash: 2, hits }]);
  assert.deepEqual(now, { ...later, lastEvent: event });
});
