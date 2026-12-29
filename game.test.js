import test from "node:test";
import assert from "node:assert/strict";
import { launch, step, dirs, distance } from "./game.js";
import { soloWeapons as weapons, kitStats, stats } from "./catalog.js";
import { makeEvent, playEvent, startRun, restoreRun } from "./run.js";
import { seed } from "./patrol.js";
import { maps } from "./board.js";
import { walkable } from "./interactions.js";

const testMap = (options) => ({
  layout: "Custom",
  theme: "warehouse",
  start: [0, 10],
  packageAt: [0, 0],
  dock: [14, 0],
  workers: [],
  spawns: [],
  walls: [],
  voids: [],
  crates: [],
  boxesAt: [],
  ammoAt: [],
  repairs: [],
  boosts: [],
  ...options,
});
const game = (options) => launch(testMap(options));
test("every move is a single adjacent floor tile and follows the chassis budget", () => {
  for (const [bot, hp, moves] of [
    ["Dusty", 2, 4],
    ["Biscuit", 3, 4],
    ["Otto", 4, 3],
    ["Tread", 5, 2],
    ["Faxwell", 6, 3],
    ["Reboot", 7, 3],
    ["Stampede", 9, 2],
  ]) {
    assert.equal(stats(bot, 1, true).maxMoves, moves - 1);
    assert.equal(stats(bot, 3, true).maxMoves, moves - 1 + Number(hp <= 5));
    for (const level of [1, 2, 3]) {
      const speed = stats(bot, level).maxMoves;
      assert.ok(speed >= 2 && speed <= 5);
    }
    let s = game({ bot });
    assert.equal(s.integrity, hp);
    for (let i = 0; i < moves; i++) {
      assert.equal(s.movesLeft, moves - i);
      const next = step(s, "north");
      assert.equal(distance(s.pos, next.pos), 1);
      assert.equal(next.turn, 1);
      assert.equal(next.actionsLeft, 1);
      s = next;
    }
    assert.throws(() => step(s, "north"), /No moves/);
    assert.equal(step(s, "wait").turn, 2);
    s = game({ bot, level: 3 });
    assert.equal(s.movesLeft, moves + Number(hp <= 5));
    assert.equal(s.maxHP, hp + 1);
  }
});
test("adjacent wall, void, crate, worker, enemy and board edge cannot be traversed even under disguise", () => {
  for (const layer of ["walls", "voids", "crates", "workers", "visitors"]) {
    const s = game();
    s[layer] = [[0, 9]];
    s.cover = 3;
    assert.throws(() => step(s, "north"), /Blocked/);
    assert.throws(() => step(s, "west"), /Blocked/);
    assert.throws(() => step(s, "east", [1, 9]), /target/);
    assert.deepEqual(s.pos, [0, 10]);
  }
});
test("end-of-round forecast doesn't touch live patrols or advance for a free swap", () => {
  for (const layout of maps) {
    const s = launch({ layout, count: 12 });
    assert.ok(s.maxHP === 2 && s.width === 15 && s.height === 11);
    const next = step(s, "swap");
    assert.equal(next.turn, s.turn);
    assert.equal(next.tick, s.tick);
    assert.deepEqual(next.visitors, s.visitors);
    const move = Object.keys(dirs).find((k) =>
      walkable(
        s,
        dirs[k].map((v, i) => v + s.pos[i]),
      ),
    );
    const single = step(next, move);
    assert.deepEqual(single.visitors, s.visitors);
    assert.equal(single.movesLeft, 3);
    assert.deepEqual(step(single, "wait").visitors, s.nextVisitors);
  }
});
test("two boxes each hide three moves without refreshing active cover", () => {
  let s = game({
    boxesAt: [
      [6, 10],
      [7, 10],
    ],
  });
  assert.throws(() => step(s, "box"));
  for (const a of "EEE.EEE.E") s = step(s, a === "E" ? "east" : "wait");
  assert.equal(s.boxes, 2);
  assert.deepEqual(s.pickups, []);
  assert.throws(() => step({ ...s, sight: [s.pos] }, "box"));
  for (const direction of ["west", "east"]) {
    const count = s.boxes;
    s = step(s, "box");
    assert.equal(s.cover, 3);
    assert.equal(s.boxes, count - 1);
    assert.throws(() => step(s, "box"));
    s = step(s, "swap");
    assert.equal(s.cover, 3);
    for (const remaining of [2, 1, 0]) {
      const tile = s.pos.map((v, i) => v + dirs[direction][i]);
      s = step({ ...s, sight: [tile] }, direction);
      assert.equal(s.cover, remaining);
      assert.equal(s.suspicion, 0);
    }
  }
  assert.equal(s.boxes, 0);
  assert.throws(() => step(s, "box"));
  assert.equal(step({ ...s, sight: [[8, 10]] }, "east").suspicion, 1);
});
test("earlier replays keep their original pickups and two-step disguise", () => {
  const old = startRun({ layout: "Dock 01", count: 0 }).initial;
  delete old.turnRules;
  old.maxMoves = 2;
  delete old.boxSteps;
  delete old.boxCapacity;
  old.boxesAt = [[8, 8]];
  let s = restoreRun(old, "old");
  assert.deepEqual(s.pickups, [[8, 8]]);
  for (const action of [...Array(8).fill("east"), "north", "north", "box"])
    s = step(s, action);
  assert.equal(s.cover, 2);
  assert.equal(s.turn, 7);
  const fresh = startRun(old);
  assert.equal(fresh.pickups.length, 2);
  assert.equal(fresh.boxSteps, 3);
});
test("Portal spends one action, skips intervening geometry and requires an open landing", () => {
  const thin = game({ utility: "Portal", gear: "Portal", walls: [[1, 10]] });
  const crossed = step(thin, "use", [2, 10]);
  assert.deepEqual(crossed.pos, [2, 10]);
  assert.equal(crossed.turn, 1);
  assert.equal(crossed.actionsLeft, 0);
  assert.equal(crossed.movesLeft, thin.maxMoves);
  assert.deepEqual(crossed.jump, {
    from: [0, 10],
    to: [2, 10],
    kind: "Portal",
  });
  assert.equal(crossed.cooldown, 3);
  assert.throws(
    () => step(step(step(step(crossed, "swap"), "swap"), "wait"), "use"),
    /recharging/,
  );
  assert.throws(() => step(thin, "break"));
  for (const patch of [
    {},
    { voids: [[1, 10]] },
    { crates: [[1, 10]] },
    { workers: [[1, 10]] },
  ]) {
    const s = game({ utility: "Portal", gear: "Portal", ...patch });
    assert.deepEqual(step(s, "use", [2, 10]).pos, [2, 10]);
  }
  for (const patch of [
    {
      walls: [
        [1, 10],
        [2, 10],
      ],
    },
    { walls: [[1, 10]], voids: [[2, 10]] },
    { crates: [[2, 10]] },
    { walls: [[1, 10]], workers: [[2, 10]] },
  ]) {
    const s = game({ utility: "Portal", gear: "Portal", ...patch });
    assert.throws(() => step(s, "use", [2, 10]));
    assert.throws(() => step(s, "use", [2, 9]));
  }
});
test("ranged ammo is finite, saved across swaps and refills once, melee needs no ammo", () => {
  let s = game({ ammoAt: [[0, 7]], weapon: "Glock", crates: [[1, 10]] });
  s = step(s, "break");
  assert.equal(s.crateHP[0], 1);
  assert.throws(() => step(s, "break"), /No actions/);
  s = step(s, "wait");
  s = step(s, "break");
  assert.equal(s.ammo, 6);
  assert.equal(s.crates.length, 0);
  s = step(step(s, "swap"), "swap");
  assert.equal(s.ammo, 6);
  s = step(step(step(s, "north"), "north"), "north");
  assert.equal(s.ammo, s.maxAmmo);
  assert.equal(s.ammoPacks.length, 0);
  const melee = step(
    game({ weapon: "Chainsword", ammoAt: [[0, 7]], crates: [[1, 10]] }),
    "break",
  );
  assert.equal(melee.ammo, null);
  assert.equal(melee.crates.length, 0);
  assert.equal(melee.ammoPacks.length, 0);
  s = step(s, "wait");
  assert.throws(() => step({ ...s, ammo: 0 }, "use"), /ammo/);
});
test("gear scales by damage, does not erase a full-strength Marshal, and walls occlude ranged tools", () => {
  for (const weapon of weapons) {
    const s = game({ weapon });
    s.visitors = [
      [8, 6],
      [6, 8],
      [1, 10],
    ];
    seed(s);
    // Gauss is not ready in round 1.
    s.cooldown = s.cooldowns[weapon] = 0;
    const top = (sides) => sides;
    const next = step(s, "use", [1, 10], undefined, undefined, false, top);
    const unit = next.patrol.find((u) => u.tier === 3);
    assert.equal(
      unit.hp,
      5 - (weapon === "Mortar" ? 0 : kitStats[weapon].damage),
    );
    assert.equal(next.ammo, s.maxAmmo ? s.maxAmmo - 1 : null);
  }
  const s = game({ walls: [[0, 9]] });
  s.visitors = [[0, 8]];
  seed(s);
  assert.throws(() => step(s, "use"), /target/);
  const m = game({
    gear: "Magnet",
    utility: "Magnet",
    walls: [[0, 9]],
    packageAt: [0, 8],
  });
  assert.throws(() => step(m, "use"), /clear path/);
});
test("boost grants two extra moves exactly once, repairs cap at max, help evacuates workers", () => {
  let s = game({ boosts: [[0, 7]], repairs: [[0, 6]], workers: [[1, 6]] });
  s.integrity = 1;
  for (let i = 0; i < 3; i++) s = step(s, "north");
  assert.equal(s.movesLeft, 3);
  s = step(s, "north");
  assert.equal(s.integrity, 2);
  s = step(s, "help");
  assert.equal(s.workers.length, 0);
  assert.equal(s.rescued, 1);
  assert.equal(s.movesLeft, 2);
  s = step(s, "south");
  s = step(s, "south");
  assert.equal(s.movesLeft, s.maxMoves);
});
test("delivery needs pickup first, and loud actions only fail explicit challenge rules", () => {
  let s = game({ dock: [1, 10], packageAt: [2, 10] });
  s = step(s, "east");
  assert.equal(s.phase, "playing");
  s = step(s, "east");
  assert.equal(s.parcel, null);
  assert.equal(step(s, "west").phase, "won");
  for (const goal of ["Delivery", "Ghost", "Pacifist"]) {
    const state = step(game({ goal, gear: "Bubble" }), "use");
    assert.equal(state.phase, goal === "Delivery" ? "playing" : "lost");
  }
});
test("full public event sequence reconstructs identical frames including free speech and actor notes", () => {
  const initial = startRun({
    layout: "Burger Borough",
    weapon: "Slime",
    utility: "Portal",
    brief: "Take the side aisle.",
  });
  let s = initial;
  const events = [];
  for (const [name, args] of [
    ["say", { text: "I am here for a burger." }],
    ["play", { action: "north", note: "Head to the thin wall." }],
    ["play", { action: "swap" }],
    ["play", { action: "use", target: [2, 9] }],
  ]) {
    const e = makeEvent(s, name, args, "Agent");
    events.push(e);
    s = playEvent(s, e);
  }
  assert.equal(s.tick, 2);
  assert.equal(s.seq, 4);
  assert.deepEqual(events.reduce(playEvent, initial), s);
  assert.throws(() => playEvent(s, events[0]), /order/);
});
test("a Portal landing collects items and cannot chain a second free jump", () => {
  const s = game({
    gear: "Portal",
    utility: "Portal",
    walls: [[3, 10]],
    boosts: [[4, 10]],
  });
  const result = step(step(step(s, "east"), "east"), "use", [4, 10]);
  assert.deepEqual(result.pos, [4, 10]);
  assert.equal(result.boosts.length, 0);
  assert.equal(result.movesLeft, 4);
  assert.throws(() => step(result, "use"), /No actions/);
  assert.throws(() => step(step(result, "wait"), "use"), /recharging/);
});
test("returning to contact before the patrol drops the parcel on the first hit", () => {
  const s = game();
  s.visitors = [[0, 9]];
  seed(s);
  s.parcel = null;
  const moved = step(s, "east");
  const back = step(step(moved, "west"), "wait");
  assert.equal(back.integrity, 1);
  assert.deepEqual(back.parcel, s.pos);
  assert.deepEqual(back.pos, [1, 10]);
  assert.equal(step(back, "west").parcel, null);
});
