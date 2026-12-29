// Treadfefer, Grease Gun, Glizzy and Powerfist, each rule played on the real
// engine. gear-facts.test.js holds the numbers they share with all other gear.
import test from "node:test";
import assert from "node:assert/strict";
import {
  me,
  at,
  stage,
  unit,
  patch,
  play,
  preview,
  hp,
  pos,
  slipsOf,
  guide,
  sorted,
  headings,
} from "./arena-stage.js";
import { has, same } from "./board.js";
import { blastTiles, greaseTiles, shell } from "./blast.js";
import { kitStats } from "./match-kit.js";
import { matchOptions, playMatch } from "./match.js";
import { privateLobby } from "./agent-games.js";
import { anyKit, readySeat } from "./any-kit.js";
import { seatRequest, seatView } from "./match-room.js";
import { applyFrame, frameDelta } from "./match-tape.js";

test("Treadfefer lands at once with the Mortar's blast, and only in sight", () => {
  const s = stage(
    { A1: { weapon: "Treadfefer" } },
    { B1: at(3, 0), A2: at(3, 1), B2: at(4, 1) },
  );
  const target = at(3, 0);
  assert.deepEqual(preview(s, "use", target).hp, { B1: -4, A2: -2, B2: -2 });
  const after = play(s, "use", target);
  assert.deepEqual(hp(after, "A1", "B1", "A2", "B2"), [5, 1, 3, 3]);
  assert.deepEqual(after.marks, [], "nothing is left to land");
  assert.equal(after.lastEvent.blasts, undefined, "that field is for shells");
  assert.equal(unit(after, "A1").ammo, 1);
  assert.equal(unit(after, "A1").cooldowns.Treadfefer, 3);
  const { damage, splash } = kitStats.Treadfefer;
  assert.deepEqual(
    blastTiles(s.board, { at: target, damage, splash }),
    blastTiles(s.board, shell(target)),
  );
  const { area } = matchOptions(s);
  assert.equal(area.use.landsAfterRound, undefined);
  assert.equal(area.use.offsets.length, 9);

  // It can hit whoever fires it, and a wall that stops the aim says so.
  assert.deepEqual(hp(play(s, "use", at(1, 0)), "A1"), [3]);
  const walled = stage(
    { A1: { weapon: "Treadfefer" } },
    {},
    { map: { walls: [at(1, 0)] } },
  );
  assert.throws(() => play(walled, "use", target), /A wall at .* blocks/);
  walled.seats[0].gear = walled.seats[0].weapon = "Mortar";
  assert.ok(has(matchOptions(walled).targets.use, target));
});

test("the four weapons have the numbers the plan gives them", () => {
  const stats = (name) => {
    const { damage, splash, range, ammo, cooldown, tier } = kitStats[name];
    return [damage, splash, range, ammo, cooldown, tier];
  };
  assert.deepEqual(stats("Treadfefer"), [4, 2, 5, 2, 3, 2]);
  assert.deepEqual(stats("Grease Gun"), [
    ...[1, 1, 4, 3, 2],
    kitStats.Glock.tier,
  ]);
  assert.deepEqual(stats("Glizzy").slice(2, 5), [4, 3, undefined]);
  assert.deepEqual(stats("Powerfist"), [4, undefined, 2, undefined, 4, 2]);
});

test("Powerfist is Boinger with more behind it", () => {
  const run = (weapon) => {
    const s = stage(
      { A1: { weapon }, B2: { bot: "Stampede" } },
      { B1: { ...{ pos: at(1, 0) }, shield: 2, shieldHP: 2 }, A2: at(2, 0) },
    );
    const { area, targets } = matchOptions(s);
    const seen = preview(s, "use", at(1, 0));
    return { area, targets, seen, after: play(s, "use", at(1, 0)) };
  };
  const [fist, spring] = [run("Powerfist"), run("Boinger")];
  assert.deepEqual(fist.area, spring.area);
  assert.deepEqual(fist.targets.use, spring.targets.use);
  // The shield takes nothing and holds its wearer, the other one flies on.
  assert.deepEqual(hp(fist.after, "B1", "A2"), [1, 1]);
  assert.deepEqual(hp(spring.after, "B1", "A2"), [3, 3]);
  for (const { after } of [fist, spring])
    assert.deepEqual(pos(after, "B1", "A2"), [at(1, 0), at(3, 0)]);
  assert.equal(unit(fist.after, "B1").shieldHP, 2);
  assert.deepEqual(fist.seen.hp, { B1: -4, A2: -4 });
  assert.equal(unit(fist.after, "A1").cooldowns.Powerfist, 4);
  assert.match(fist.after.lastEvent.message, /Powerfist east/);
});

// Counted out on squared paper, not taken from the code: x and y from the
// shooter, x to the east and y to the south.
const cones = {
  north: [
    [0, -1],
    ...[0, 1].map((x) => [x, -2]),
    ...[-1, 0, 1].map((x) => [x, -3]),
    ...[-1, 0, 1, 2].map((x) => [x, -4]),
  ],
  east: [
    [1, 0],
    ...[0, 1].map((y) => [2, y]),
    ...[-1, 0, 1].map((y) => [3, y]),
    ...[-1, 0, 1, 2].map((y) => [4, y]),
  ],
  south: [
    [0, 1],
    ...[0, -1].map((x) => [x, 2]),
    ...[1, 0, -1].map((x) => [x, 3]),
    ...[1, 0, -1, -2].map((x) => [x, 4]),
  ],
  west: [
    [-1, 0],
    ...[0, -1].map((y) => [-2, y]),
    ...[1, 0, -1].map((y) => [-3, y]),
    ...[1, 0, -1, -2].map((y) => [-4, y]),
  ],
};

test("the Glizzy cone is 1, 2, 3 and 4 tiles, the extra one on the right", () => {
  const s = stage({ A1: { weapon: "Glizzy" } });
  const { area, targets } = matchOptions(s);
  assert.deepEqual(Object.keys(area), headings);
  for (const [dir, tiles] of Object.entries(cones)) {
    assert.equal(tiles.length, 10);
    assert.deepEqual(
      sorted(area[dir]),
      sorted(tiles.map(([x, y]) => at(x, y))),
      dir,
    );
    assert.ok(has(targets.use, at(...tiles[0])), dir);
  }
  assert.equal(targets.use.length, 4);
  // Upstairs it is the same, and it stays there.
  const up = stage(
    { A1: { weapon: "Glizzy" } },
    { A1: at(0, 0, 1), B1: at(2, 0) },
  );
  assert.deepEqual(
    sorted(matchOptions(up).area.east),
    sorted(cones.east.map(([x, y]) => at(x, y, 1))),
  );
  assert.deepEqual(hp(play(up, "use", at(1, 0, 1)), "B1"), [5]);
});

test("walls, crates and gaps hide each tile of the cone on its own", () => {
  const seen = (layer, z, ...tiles) => {
    const s = stage(
      { A1: { weapon: "Glizzy" } },
      { A1: at(0, 0, z) },
      { map: { [layer]: tiles } },
    );
    return sorted(matchOptions(s).area.east ?? []);
  };
  const left = (gone, z) =>
    sorted(
      cones.east
        .filter((p) => !gone.some((q) => same(p, q)))
        .map(([x, y]) => at(x, y, z)),
    );
  for (const [layer, z] of [
    ["walls", 0],
    ["crates", 0],
    ["voids", 1],
  ]) {
    // Straight ahead at two tiles: the middle of the rows behind goes dark.
    const behind = [
      [2, 0],
      [3, 0],
      [4, 0],
    ];
    const shade = seen(layer, z, at(2, 0, z));
    for (const [x, y] of behind)
      assert.ok(!shade.includes(String(at(x, y, z))), `${layer} ${x},${y}`);
    assert.ok(shade.includes(String(at(2, 1, z))), layer);
    assert.ok(shade.includes(String(at(4, 2, z))), layer);
    // In the last row a blocker hides only itself.
    assert.deepEqual(seen(layer, z, at(4, 1, z)), left([[4, 1]], z), layer);
    // Beside the shooter it closes that direction.
    assert.deepEqual(seen(layer, z, at(1, 0, z)), [], layer);
  }
});

test("a Glizzy rolls for each unit in the cone and the event keeps every roll", () => {
  const s = stage(
    { A1: { weapon: "Glizzy" } },
    {
      B1: at(1, 0),
      A2: at(3, -1),
      B2: { pos: at(4, 2), shield: 2, shieldHP: 2 },
    },
  );
  s.doubles.push({
    ...{ id: "DB1", kind: "double", owner: "B1", name: "Echo" },
    ...{ pos: at(2, 1), hp: 1, steps: [[0, 1]], fresh: 1 },
  });
  const range = { B1: [1, 3], DB1: [1, 3], A2: [1, 3], B2: [1, 3] };
  const told = preview(s, "use", at(1, 0));
  assert.deepEqual(told.rolls, range);
  // Only the range, not a single result.
  assert.equal(told.hp, undefined);
  assert.equal(told.shield, undefined);

  const after = play(s, "use", at(1, 0), 1, 2, 3, 3);
  assert.deepEqual(
    after.lastEvent.rolls.map(({ id, damage }) => [id, damage]),
    [
      ["B1", 1],
      ["DB1", 2],
      ["A2", 3],
      ["B2", 3],
    ],
  );
  // The shield takes 2 of the 3 and breaks for 1 HP.
  assert.deepEqual(hp(after, "A1", "B1", "A2", "B2"), [5, 4, 2, 4]);
  assert.equal(unit(after, "DB1").pos, null);
  assert.match(after.lastEvent.message, /Glizzy east · B1 for 1, .*A2 for 3/);
  assert.equal(unit(after, "A1").ammo, 2);
  assert.deepEqual(unit(after, "A1").cooldowns, {});
  const empty = play(s, "use", at(0, 1));
  assert.equal(empty.lastEvent.rolls, undefined);
  const wide = play(
    stage({ A1: { weapon: "Glizzy" } }, { B1: at(1, 0) }),
    "use",
    at(1, 0),
    3,
  );
  assert.deepEqual(hp(wide, "B1"), [2]);
});

test("a patch hits everyone in it at once, and lies through the next round", () => {
  const s = stage({ A1: { weapon: "Grease Gun" } }, { B1: at(4, 0) });
  const told = preview(s, "use", at(3, 0));
  assert.deepEqual([told.hp, told.slips], [{ B1: -1 }, ["B1"]]);
  let after = play(s, "use", at(3, 0), "east");
  assert.deepEqual(hp(after, "B1"), [4]);
  assert.deepEqual(slipsOf(after), [
    { id: "B1", at: at(4, 0), dir: "east", path: [at(5, 0), at(6, 0)] },
  ]);
  assert.match(after.lastEvent.message, /Slipped: B1 to /);
  assert.equal(greaseTiles(after).length, 9);
  // For everyone: the state, the hazards and the map of either side.
  for (const id of ["A1", "B1", "B2"]) {
    const { hazards } = guide(after, id);
    const [slick] = hazards.filter((h) => h.kind === "grease");
    assert.equal(slick.damage, 1);
    assert.equal(slick.slipTiles, 2);
    assert.equal(slick.lastsThroughRound, 2);
    assert.equal(slick.tiles.length, 9);
    assert.ok(JSON.stringify(guide(after, id)).includes("& grease"));
  }
  const round = () => {
    const now = after.round;
    while (after.round === now) after = play(after, "wait");
  };
  round();
  assert.equal(after.grease.length, 1);
  round();
  assert.deepEqual(after.grease, [], "it lay for two rounds");
  assert.equal(
    guide(after).hazards?.some((h) => h.kind === "grease") ?? false,
    false,
  );
  // One that never saw a patch has no such field.
  assert.ok(!("grease" in play(stage(), "wait")));
});

test("nothing but floor is greased, and a wall does not shelter what is behind", () => {
  const s = stage(
    { A1: { weapon: "Grease Gun" } },
    { B1: at(4, 1), B2: at(3, 1, 1) },
    { map: { walls: [at(3, 1)] } },
  );
  const after = play(s, "use", at(3, 0), "south");
  assert.equal(greaseTiles(after).length, 8);
  assert.deepEqual(hp(after, "B1", "B2"), [4, 5]);
});

test("a unit slips once a round, however many patches it meets", () => {
  // It slips over both patches and on to a third tile of grease.
  const s = stage({}, {}, { grease: [patch(at(2, 0)), patch(at(3, 0))] });
  const after = play(s, ["east", "east"], undefined, "east");
  assert.equal(after.lastEvent.stop, "damage");
  assert.deepEqual(pos(after, "A1"), [at(3, 0)]);
  assert.deepEqual(hp(after, "A1"), [4]);
  assert.equal(unit(after, "A1").slipped, 1);
  assert.equal(after.activeSeat, "A1", "the moves that are left stay");
  // It walks on through the grease without another.
  const on = play(after, ["west"]);
  assert.deepEqual(hp(on, "A1"), [4]);
  assert.equal(guide(after).you.greasedThisRound, true);
  // The next round it slips again where it stands.
  let next = on;
  next = play(next, "wait");
  while (next.round === 1) next = play(next, "wait");
  assert.deepEqual(hp(next, "A1"), [4], "not twice in one round");
  while (next.turnIndex % 4) next = play(next, "wait");
  next = play(next, "wait", undefined, "north");
  assert.deepEqual(hp(next, "A1"), [3]);
});

test("a slip stops at walls, crates, units and the edge, and goes over a ledge", () => {
  const slip = (place, map, dir = "north", from = at(0, 0)) => {
    const s = stage(
      {},
      { ...place, A1: from },
      { map, grease: [patch(offset(from, [2, 0]))] },
    );
    const after = play(s, ["east"], undefined, dir);
    return [slipsOf(after)[0].path, ...hp(after, "A1")];
  };
  const offset = ([x, y, ...z], [dx, dy]) => [x + dx, y + dy, ...z];
  assert.deepEqual(slip(), [[at(1, -1), at(1, -2)], 4]);
  for (const map of [{ walls: [at(1, -2)] }, { crates: [at(1, -2)] }])
    assert.deepEqual(slip({}, map), [[at(1, -1)], 4]);
  assert.deepEqual(slip({}, { voids: [at(1, -1)] }), [[], 4], "a ground gap");
  assert.deepEqual(slip({ B1: at(1, -1) }), [[], 4]);
  assert.deepEqual(slip({}, {}, "north", [5, 1]), [[[6, 0]], 4]);
  // Over the ledge it loses 1 more and stops where it lands.
  assert.deepEqual(slip({}, { voids: [at(1, -1, 1)] }, "north", at(0, 0, 1)), [
    [at(1, -1)],
    3,
  ]);
  // Something below keeps it up.
  assert.deepEqual(
    slip({ B1: at(1, -1) }, { voids: [at(1, -1, 1)] }, "north", at(0, 0, 1)),
    [[], 4],
  );
});

test("a hover drive loses the HP and keeps its feet, a held one still slips", () => {
  const walk = (bot, ...rolls) => {
    const s = stage({ A1: { bot } }, {}, { grease: [patch(at(2, 0))] });
    const [route] = matchOptions(s).routes.filter((r) => same(r.to, at(1, 0)));
    const after = play(s, ["east"], undefined, ...rolls);
    const { hp, maxHP, pos } = unit(after, "A1");
    return [route.slip, maxHP - hp, pos];
  };
  assert.deepEqual(walk("Overhead"), [undefined, 1, at(1, 0)]);
  assert.deepEqual(walk("Stampede", "south"), ["unknown", 1, at(1, 2)]);
  assert.deepEqual(walk("Tread", "south"), ["unknown", 1, at(1, 2)]);
});

test("a shield takes the HP and not the slip, and a slip drops cargo", () => {
  const s = stage(
    {},
    { A1: { pos: me, shield: 2, shieldHP: 2, flag: "B" } },
    { mode: "ctf", grease: [patch(at(2, 0))] },
  );
  s.flags.B = { ...s.flags.B, at: null, carrier: "A1" };
  const after = play(s, ["east"], undefined, "south");
  assert.deepEqual([hp(after, "A1"), unit(after, "A1").shieldHP], [[5], 1]);
  assert.deepEqual(pos(after, "A1"), [at(1, 2)]);
  assert.equal(unit(after, "A1").flag, null);
  assert.deepEqual(after.flags.B.at, at(1, 0));
});

test("each tile of a slip is an arrival, with its fire and its supplies", () => {
  const s = stage(
    {},
    {},
    {
      grease: [patch(at(2, 0))],
      fires: [{ at: at(1, 1), remaining: 3, burned: 0 }],
    },
  );
  s.repairs = [at(1, 2)];
  const after = play(s, ["east"], undefined, "south");
  // Grease 1, fire 1, repair 2.
  assert.deepEqual(hp(after, "A1"), [5]);
  assert.deepEqual(after.repairs, []);
  assert.equal(unit(after, "A1").burned, 1);
});

test("every way onto grease slips, after everything planned has landed", () => {
  const slick = { grease: [patch(at(2, 0))] };
  const ways = {
    shove() {
      const s = stage({}, { B1: at(1, 0) }, { grease: [patch(at(3, 0))] });
      return [play(s, "shove", at(1, 0), "south"), "B1", at(2, 2)];
    },
    // Two in a row land first, so neither slips into the other's tile.
    line() {
      const s = stage(
        {},
        { B1: at(1, 0), B2: at(2, 0) },
        { grease: [patch(at(3, 0))] },
      );
      const after = play(s, "shove", at(1, 0), "west", "west");
      // B2 was held by B1 and B1, last to land, had room.
      assert.deepEqual(pos(after, "B2", "B1"), [at(3, 0), at(1, 0)]);
      return [after, "B2", at(3, 0)];
    },
    punch() {
      const s = stage(
        { A1: { weapon: "Powerfist" } },
        { B1: { pos: at(1, 0), hp: 9, maxHP: 9 } },
        { grease: [patch(at(3, 0))] },
      );
      return [play(s, "use", at(1, 0), "south"), "B1", at(2, 2)];
    },
    jump() {
      const s = stage({ A1: { utility: "Jetpack" } }, {}, slick);
      return [play(s, "use_utility", at(2, 0), "south"), "A1", at(2, 2)];
    },
    swap() {
      const s = stage(
        { A1: { utility: "Transpose" } },
        { B1: at(2, 0) },
        slick,
      );
      return [play(s, "use_utility", at(2, 0), "south"), "A1", at(2, 2)];
    },
    stomp() {
      const s = stage(
        { A1: { bot: "Stampede" } },
        { B1: { pos: at(1, 0), hp: 9, maxHP: 9 } },
        { grease: [patch(at(3, 0))] },
      );
      return [play(s, "trample", at(1, 0), "south"), "B1", at(2, 2)];
    },
    belt() {
      const s = stage(
        { B1: { bot: "Dusty" } },
        { B1: at(5, 5) },
        {
          map: { belts: [{ at: at(5, 5), dir: "east" }] },
          grease: [patch(at(7, 5))],
        },
      );
      const after = play(s, "wait", undefined, "south");
      return [after, "B1", at(6, 7)];
    },
  };
  for (const throwIt of [true, false])
    ways[throwIt ? "throw" : "set down"] = () => {
      const s = stage(
        { A1: { utility: "Forklift", bot: "Otto" } },
        {},
        { mode: "escort", grease: [patch(at(2, 0))] },
      );
      const [w] = s.workers;
      w.pos = null;
      w.hp = w.maxHP = 5;
      const { id, name, kind, hp } = w;
      Object.assign(s.seats[0], {
        gear: "Forklift",
        carry: { id, name, kind, hp },
      });
      const after = play(
        s,
        throwIt ? "throw" : "use",
        throwIt ? at(2, 0) : at(1, 0),
        "south",
      );
      return [after, id, throwIt ? at(2, 2) : at(1, 2)];
    };
  for (const [name, way] of Object.entries(ways)) {
    const [after, id, end] = way();
    assert.deepEqual(unit(after, id).pos, end, name);
    const slip = slipsOf(after).find((x) => x.id === id);
    assert.ok(slip?.dir, name);
    assert.deepEqual(slip.path.at(-1) ?? slip.at, end, name);
    const tiles = [...after.seats, ...after.workers]
      .filter((u) => u.pos)
      .map((u) => String(u.pos));
    assert.equal(new Set(tiles).size, tiles.length, name + ": two on a tile");
  }
});

test("a robot that comes back onto grease slips, and can go out again there", () => {
  const back = (hp, dir) => {
    const s = stage(
      {},
      { B1: { pos: null, hp: 0, maxHP: hp } },
      { grease: [patch([22, 15])] },
    );
    return play(s, "wait", undefined, ...(dir ? [dir] : []));
  };
  const after = back(5, "west");
  assert.equal(after.lastEvent.respawn, "B1");
  assert.deepEqual([hp(after, "B1"), pos(after, "B1")], [[4], [[21, 16]]]);
  const out = back(1);
  assert.deepEqual(hp(out, "B1"), [0]);
  assert.equal(out.activeSeat, "A2", "its turn passes");
  assert.equal(out.lastEvent.returned, undefined);
  // The next one can come back on the same step. The event has both.
  const both = play(
    stage(
      {},
      {
        B1: { pos: null, hp: 0, maxHP: 1 },
        A2: { pos: null, hp: 0 },
      },
      { grease: [patch([22, 15])] },
    ),
    "wait",
  );
  const { returned, respawn, disabled } = both.lastEvent;
  assert.deepEqual([returned, respawn, disabled], [["B1"], "A2", ["B1"]]);
  assert.equal(both.activeSeat, "A2");
});

test("an action that slips its own robot stops there, like a walk", () => {
  const s = stage({ A1: { weapon: "Grease Gun" } }, { B1: at(3, 0) });
  const own = play(s, "use", at(1, 0), "north");
  assert.deepEqual(pos(own, "A1"), [at(0, -2)]);
  assert.equal(own.lastEvent.stop, "damage");
  // Somebody else's slip leaves the shooter where it planned to be.
  const other = play(s, "use", at(3, 0), "north");
  assert.equal(other.lastEvent.stop, undefined);
});

test("a picketer slips on its patrol and stops where the slip ends", () => {
  const s = stage({}, {}, { mode: "escort" });
  // It comes for a robot, with grease between them.
  const u = {
    ...{ id: "P9", kind: "picketer", name: "Rookie", tier: 1 },
    ...{ pos: at(5, 0), hp: 2, maxHP: 2, stun: 0, chaser: true },
  };
  s.patrol.push(u);
  s.seats[0].pos = me;
  s.grease = [patch(at(3, 0)), patch(at(3, 3)), patch(at(3, -3))];
  let after = s;
  const rolls = [];
  while (after.round === 1)
    after = playMatch(after, { action: "wait" }, undefined, false, (sides) => {
      rolls.push(sides);
      return 2;
    }).at(-1);
  const [slip] = slipsOf(after).filter(({ id }) => id === u.id);
  assert.deepEqual(rolls, [4]);
  assert.equal(slip.dir, "east");
  assert.equal(slip.at[0], me[0] + 4, "the first greased tile on its way");
  assert.deepEqual(pos(after, u.id), [slip.path.at(-1)]);
  assert.deepEqual(hp(after, u.id), [1]);
});

test("workers in a line and decoys on their steps do not slip", () => {
  // The leader has slipped this round, the worker behind it has not.
  const s = stage({}, {}, { mode: "escort", grease: [patch(at(2, 0))] });
  const [w] = s.workers;
  Object.assign(s.seats[0], { pos: at(1, 0), slipped: 1 });
  Object.assign(w, { pos: at(0, 0), leader: "A1" });
  const trail = play(s, ["east"]);
  assert.deepEqual(pos(trail, "A1", w.id), [at(2, 0), at(1, 0)]);
  assert.deepEqual(hp(trail, w.id), [w.hp]);
  assert.equal(slipsOf(trail), undefined);
  // Standing in it as the round closes, it is hit.
  s.workers[0].hp = s.workers[0].maxHP = 3;
  Object.assign(s.workers[0], { pos: at(1, 1), leader: null });
  const still = play(play(s, "wait"), "wait", undefined, "south");
  assert.deepEqual(pos(still, w.id), [at(1, 3)]);
  assert.deepEqual(hp(still, w.id), [2]);

  const echo = stage({}, {}, { grease: [patch(at(2, 0))] });
  echo.doubles.push({
    ...{ id: "DB1", kind: "double", owner: "B1", name: "Echo" },
    ...{
      pos: at(0, 1),
      hp: 1,
      steps: [
        [1, 0],
        [1, 0],
        [1, 0],
      ],
      fresh: 0,
    },
  });
  let after = echo;
  after.seats[0].pos = [3, 3];
  while (after.round === 1) after = play(after, "wait");
  assert.deepEqual(pos(after, "DB1"), [at(1, 1)]);
  assert.deepEqual(hp(after, "DB1"), [1]);
});

test("a play that meets grease needs a roller, a preview says only that it is unknown", () => {
  const s = stage({}, { B1: at(1, 1) }, { grease: [patch(at(2, 0))] });
  assert.throws(
    () => playMatch(s, { action: "move_path", steps: ["east"] }),
    /needs a roll/,
  );
  const before = structuredClone(s);
  const { routes } = matchOptions(s);
  assert.deepEqual(s, before);
  const [onto] = routes.filter((r) => same(r.to, at(1, 0)));
  assert.equal(onto.slip, "unknown");
  assert.equal(onto.foes, undefined);
  assert.ok(routes.some((r) => r.foes && !r.slip));
  assert.ok(
    !routes.some((r) => same(r.to, at(3, 0)) && !r.slip && r.steps.length < 5),
  );
});

test("gear aimed by direction says so, and says when every way is closed", () => {
  for (const [weapon, shape] of [
    ["Glizzy", "cone"],
    ["Powerfist", "line"],
  ]) {
    const kit = { A1: { weapon } };
    const sides = [at(0, -1), at(1, 0), at(0, 1), at(-1, 0)];
    const refused = (s, target, message) =>
      assert.throws(() => playMatch(s, { action: "use", target }), message);
    const said = (list) => ({
      message:
        `${weapon} is aimed by direction. Name the tile beside you: ` +
        `${list.map((p) => JSON.stringify(p)).join(", ")}. ` +
        `options.area lists each ${shape}.`,
    });
    const open = stage(kit, { B1: at(2, 0) });
    refused(open, at(2, 0), said(sides));
    const walled = stage(kit, {}, { map: { walls: [at(1, 0)] } });
    const { area, targets } = matchOptions(walled);
    const left = sides.filter((p) => !same(p, at(1, 0)));
    assert.deepEqual(Object.keys(area), ["north", "south", "west"]);
    assert.deepEqual(sorted(targets.use), sorted(left));
    refused(walled, at(1, 0), said(left));
    const shut = stage(kit, {}, { map: { walls: sides } });
    const { use } = matchOptions(shut).unavailable;
    assert.ok(use, weapon);
    assert.equal(matchOptions(shut).targets.use, undefined);
    refused(shut, at(1, 0), (e) => e.message.includes(use));
  }
});

test("a stomp that puts its victim on grease says so and names no foes", () => {
  const s = stage(
    { A1: { bot: "Stampede" }, B1: { bot: "Tread" } },
    { A1: at(0, 0, 1), B1: at(1, 0) },
    { map: { voids: [at(1, 0, 1)] }, grease: [patch(at(3, 0))] },
  );
  const [route] = matchOptions(s).routes.filter((r) => r.stomp);
  assert.deepEqual(route.stomp.knockback, at(2, 0));
  assert.equal(route.stomp.slip, "unknown");
  assert.equal(route.slip, undefined);
  assert.equal(route.foes, undefined);
  s.grease = [patch([3, 3])];
  const [dry] = matchOptions(s).routes.filter((r) => r.stomp);
  assert.equal(dry.stomp.slip, undefined);
  assert.ok(dry.foes.includes("B1"));
});

test("everybody in a room and everybody watching sees the patch", () => {
  const room = privateLobby({
    ...anyKit,
    ...{ name: "Ada", mode: "hill", teamSize: 2, seed: 3 },
    weapon: "Grease Gun",
  });
  for (const { id } of room.state.seats.slice(1)) readySeat(room, id, true);
  const { activeSeat, seats } = room.state;
  assert.equal(activeSeat, "A1");
  assert.equal(seatView(room, "B1", { full: true }).grease, undefined);
  seatRequest(room, "A1", true, "play", {
    revision: room.revision,
    action: "use",
    target: matchOptions(room.state).targets.use[0],
  });
  for (const { id } of seats)
    for (const compact of [true, false]) {
      const { field } = seatView(room, id, { full: true, compact });
      const [slick] = field.hazards.filter((h) => h.kind === "grease");
      assert.equal(slick.damage, 1, id);
      assert.ok(JSON.stringify(field).includes("& grease"), id);
    }
  for (const id of ["B1", null]) {
    const view = seatView(room, id, { full: true, compact: false });
    assert.equal(view.grease.length, 1, id);
  }
});

test("a room without the new gear never gets its fields, a tape keeps them all", () => {
  const s = stage(
    { A1: { weapon: "Grease Gun" }, B1: { weapon: "Glizzy" } },
    { B1: at(4, 0), B2: at(6, 8) },
  );
  const states = [s];
  const step = (action, target, ...rolls) =>
    states.push(play(states.at(-1), action, target, ...rolls));
  step("use", at(3, 0), "north");
  step("wait");
  const shooter = unit(states.at(-1), "B1").pos;
  unit(states.at(-1), "A2").pos = [shooter[0], shooter[1] + 1];
  step("use", [shooter[0], shooter[1] + 1], 2);
  const patches = states.slice(1).map((now, i) => frameDelta(states[i], now));
  let copy = structuredClone(s);
  for (const [i, delta] of patches.entries()) {
    copy = applyFrame(copy, JSON.parse(JSON.stringify(delta)));
    assert.deepEqual(copy.grease ?? null, states[i + 1].grease ?? null);
    assert.deepEqual(copy.seats, states[i + 1].seats);
  }
  assert.equal(copy.seats[0].cooldowns["Grease Gun"] > 0, true);

  const plain = play(stage({}, { B1: at(2, 0) }), "use", at(2, 0));
  const text = JSON.stringify(plain);
  for (const key of ["grease", "slipped", "slips", "rolls"])
    assert.ok(!text.includes(`"${key}"`), key);
});
