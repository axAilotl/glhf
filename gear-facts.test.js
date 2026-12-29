// The guide, the schemas and the errors all speak from gear-facts.js. Every
// claim there is played on the engine here, for every chassis and item in the
// catalogue, so new gear fails this file by name until its facts are written
// and true.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeArena } from "./arenas.js";
import { CONNECTORS, atFloor, distance, floorOf, has, same } from "./board.js";
import {
  bots,
  chassisTier,
  drives,
  driveOf,
  utilities,
  weapons,
} from "./catalog.js";
import { BELT_RIDE } from "./ground.js";
import {
  actionFacts,
  connectorsFor,
  crateFact,
  crateHP,
  fallLoss,
  gearFacts,
  guideTables,
  kitChoices,
  kitDetails,
  pushedBy,
  readyText,
  requireKit,
  specials,
  spendsAction,
} from "./gear-facts.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { kitStats, shieldUp, stopsAtShield } from "./match-kit.js";
import { courier } from "./match-movement.js";
import { matchTools } from "./match-protocol.js";
import { longestPath, matchPathSteps, paceFact } from "./movement-budget.js";
import { pushPlan } from "./match-world.js";
import { actionEffects } from "./action-effects.js";
import { legsOf, matchStep } from "./match-pace.js";
import { landsAt } from "./effect-timing.js";

const gear = [...weapons, ...utilities];
// Named by the tile beside you, and landing a round later.
const directed = ["Boinger", "Powerfist", "Glizzy"];
const shells = ["Mortar"];
const me = [10, 8];
const east = (n, z) => atFloor([me[0] + n, me[1]], z);
const south = (n) => [me[0], me[1] + n];

// A bare two-floor board with everything that scores far from the middle.
function board(mode, extra) {
  return {
    mode,
    width: 24,
    height: 17,
    floors: 2,
    size: "compact",
    hash: "facts",
    ...Object.fromEntries(
      ["walls", "voids", "crates", ...CONNECTORS].map((k) => [k, []]),
    ),
    repairs: [],
    boosts: [],
    ammoAt: [],
    boxesAt: [],
    spawns: [],
    workers: [],
    bus: [],
    dock: null,
    packageAt: null,
    pads: {
      A: [0, 1, 2].map((y) => [0, y]),
      B: [16, 15, 14].map((y) => [23, y]),
    },
    flags: { A: [1, 1], B: [22, 15] },
    chutes: { A: [2, 1], B: [21, 15] },
    zones: [{ name: "Far", tiles: [[23, 0]] }],
    schedule: [{ start: 1, end: 15, notice: 1 }],
    roundCap: 15,
    ...(mode === "escort" && {
      workers: [0, 1, 2, 3].map((x) => [x, 16]),
      bus: [[23, 1]],
      dock: [20, 1],
      packageAt: [20, 3],
    }),
    ...extra,
  };
}
// A1 stands in the middle with the first action. Everyone else starts far off.
function stage(
  { bot = "Tread", weapon = "Glock", utility = "Bubble" } = {},
  { mode = "hill", map = {}, place = {}, others = {} } = {},
) {
  const ids = mode === "escort" ? ["A1", "A2"] : ["A1", "B1", "A2", "B2"];
  const s = structuredClone(
    createMatch(
      board(mode, map),
      ids.map((id) => ({
        id,
        team: id[0],
        name: id,
        control: "Agent",
        bot: "Tread",
        weapon: "Glock",
        utility: "Bubble",
        ...(id === "A1" ? { bot, weapon, utility } : others[id]),
      })),
    ),
  );
  const a = courier(s, "A1");
  a.pos = me;
  a.cooldowns = {};
  if (a.utility === "Double") a.trail = [[1, 0]];
  for (const [id, patch] of Object.entries(place))
    Object.assign(
      [...s.seats, ...s.workers].find((u) => u.id === id),
      Array.isArray(patch) ? { pos: patch } : patch,
    );
  return s;
}
// Every roll comes up with its highest number.
const highest = (sides) => sides;
const play = (s, action, extra) =>
  playMatch(s, { action, ...extra }, undefined, false, highest).at(-1);
// End turns until one seat is active again.
function back(s, id = "A1") {
  do s = play(s, "wait");
  while (s.phase === "playing" && s.activeSeat !== id);
  return s;
}
const until = (s, round) => {
  while (s.round < round) s = play(s, "wait");
  return s;
};
const hp = (s, id) => courier(s, id).hp;
const holder = (name) =>
  weapons.includes(name) ? { weapon: name } : { utility: name };
const verb = (name) => (weapons.includes(name) ? "use" : "use_utility");
const aims = (s, name) => matchOptions(s).targets[verb(name)] ?? [];
const picketer = (pos, extra) => ({
  id: "P9",
  kind: "picketer",
  name: "Rookie",
  tier: 1,
  hp: 2,
  maxHP: 2,
  stun: 0,
  pos,
  ...extra,
});
const decoy = (pos) => ({
  id: "DB1",
  kind: "double",
  owner: "B1",
  name: "Echo",
  pos,
  hp: 1,
  steps: [[0, 1]],
  fresh: 1,
});
// Put one kind of target on a tile, in a mode that has it.
function facing(name, kind, pos, map) {
  const coop = ["worker", "picketer"].includes(kind);
  const mode = coop ? "escort" : kind === "cargo" ? "ctf" : "hill";
  const s = stage(holder(name), { mode, map });
  if (kind === "rival") courier(s, "B1").pos = pos;
  // Damaged, so an item that only helps a hurt ally has its target.
  if (kind === "ally") Object.assign(courier(s, "A2"), { pos, hp: 1 });
  if (kind === "worker") s.workers[0].pos = pos;
  if (kind === "picketer") s.patrol.push(picketer(pos));
  if (kind === "decoy") s.doubles.push(decoy(pos));
  if (kind === "cargo") s.flags.B.at = pos;
  return s;
}
const kinds = ["rival", "ally", "worker", "picketer", "decoy", "cargo"];

test("every chassis, item and action in the game has facts", () => {
  const without = (names, facts) => names.filter((name) => !facts[name]);
  assert.deepEqual(without(gear, gearFacts), [], "add to gearFacts");
  assert.deepEqual(without(Object.keys(gearFacts), kitStats), []);
  assert.deepEqual(
    bots.filter((bot) => specials[bot] === undefined),
    [],
    "add to specials",
  );
  for (const bot of Object.keys(specials)) assert.ok(bots.includes(bot), bot);
  // Anything the engine can offer, found in its source.
  const offered = ["match-actions.js", "escort.js"].flatMap((file) =>
    [
      ...readFileSync(new URL(file, import.meta.url), "utf8").matchAll(
        /\badd\(\s*"(\w+)"/g,
      ),
    ].map(([, name]) => name),
  );
  assert.ok(offered.length > 15);
  assert.deepEqual(without(offered, actionFacts), [], "add to actionFacts");
  const { action, steps } = matchTools.find((t) => t.name === "play")
    .inputSchema.properties;
  assert.deepEqual(action.enum, Object.keys(actionFacts));
  assert.ok(actionFacts.move_path.includes(`1–${matchPathSteps()} steps`));
  assert.equal(steps.maxItems, longestPath);
  assert.ok(paceFact.includes(`${longestPath} steps`));
});

test("a new number on an item or a drive has to be put into words", () => {
  const worded = [
    "damage",
    "range",
    "ammo",
    "cooldown",
    "breakage",
    "splash",
    "stun",
    "heal",
    "tier",
    "warmup",
    "melee",
  ];
  for (const name of gear)
    for (const key of Object.keys(kitStats[name]))
      assert.ok(worded.includes(key), `${name}.${key} is not in the guide`);
  for (const bot of bots)
    for (const key of Object.keys(drives[driveOf[bot]]))
      assert.ok(
        ["rubble", "belts", "climbs", "floats", "slide"].includes(key),
        `${bot}: ${driveOf[bot]}.${key} is not in the guide`,
      );
});

test("each item's legal targets, modes and floors are the ones stated", () => {
  for (const name of gear) {
    const facts = gearFacts[name];
    // Lines and blasts are aimed at tiles, whoever stands there. Other tile
    // gear needs the tile empty.
    const over = [
      "Flamer",
      "Mortar",
      "Boinger",
      "Treadfefer",
      "Grease Gun",
      "Glizzy",
      "Powerfist",
    ].includes(name);
    for (const kind of kinds) {
      if (kind === "cargo" && facts.target.includes("tile")) continue;
      const s = facing(name, kind, east(1));
      assert.equal(
        has(aims(s, name), east(1)),
        over || facts.target.includes(kind),
        `${name} on ${kind}`,
      );
    }
    for (const mode of ["hill", "dom", "ctf", "escort"]) {
      const s = stage(holder(name), { mode, map: { voids: [east(1, 1)] } });
      if (mode !== "escort") courier(s, "B1").pos = east(1);
      else s.workers[0].pos = east(1);
      Object.assign(courier(s, "A2"), { pos: [me[0], me[1] - 1], hp: 1 });
      if (mode === "ctf") s.flags.B.at = south(2);
      if (mode === "escort") {
        s.patrol.push(picketer([me[0] - 1, me[1]]));
        s.parcel = south(2);
      }
      assert.equal(
        aims(s, name).length > 0,
        !facts.modes || facts.modes.includes(mode),
        `${name} in ${mode}`,
      );
    }
    const open = stage(holder(name), { map: { voids: [east(1, 1)] } });
    const floors = new Set(aims(open, name).map(floorOf));
    if (facts.target.includes("tile"))
      assert.deepEqual(
        [...floors].sort(),
        { same: [0], other: [1], either: [0, 1] }[facts.floor],
        name + " floors",
      );
    else {
      const above = facing(name, facts.target[0], east(1, 1));
      assert.ok(!has(aims(above, name), east(1, 1)), name + " upstairs");
      assert.equal(facts.floor, "same", name);
    }
  }
});

test("range and sight hold for every item", () => {
  for (const name of gear) {
    const facts = gearFacts[name],
      { range } = kitStats[name];
    if (facts.target.includes("self")) continue;
    const tile = facts.target.includes("tile");
    // Some gear names the tile beside you. Its line or cone reaches the rest.
    const covers = (s) =>
      directed.includes(name)
        ? Object.values(matchOptions(s).area ?? {}).flat()
        : aims(s, name);
    const reach = (n, map) => {
      const s = tile
        ? stage(holder(name), { map })
        : facing(name, facts.target[0], east(n), map);
      return has(covers(s), east(n));
    };
    if (facts.floor !== "other") {
      assert.ok(reach(range), `${name} reaches ${range}`);
      assert.ok(!reach(range + 1), `${name} stops at ${range}`);
    }
    for (const at of aims(stage(holder(name)), name))
      assert.ok(distance(at, me) <= range || floorOf(at), name);
    if (range < 2) continue;
    const behind = (map) =>
      tile
        ? reach(2, map)
        : has(covers(facing(name, facts.target[0], east(2), map)), east(2));
    if (facts.floor === "other") continue;
    // Only Portal and Mortar ignore a wall. A Jetpack goes round one.
    for (const cover of ["walls", "crates"])
      assert.equal(
        behind({ [cover]: [east(1), [11, 7], [11, 9]] }),
        !facts.sight && !(name === "Jetpack" && cover === "walls"),
        `${name} past ${cover}`,
      );
  }
  // Upper-floor gaps block sight. A unit in between never does.
  const up = stage({}, { map: { voids: [east(1, 1)] } });
  courier(up, "A1").pos = east(0, 1);
  courier(up, "B1").pos = east(2, 1);
  assert.equal(matchOptions(up).targets.use, undefined);
  const crowd = stage({}, { place: { B1: east(1), B2: east(2) } });
  assert.equal(matchOptions(crowd).targets.use.length, 2);
});

test("damage, who else it hurts and what a shield stops", () => {
  for (const name of weapons) {
    const { damage, splash, stun } = kitStats[name];
    const aimed = gearFacts[name].target.includes("tile");
    // Rival south of A1. A1's partner beside the rival, or two tiles south
    // for gear aimed at tiles.
    let s = stage(holder(name), {
      place: aimed ? { A2: south(2) } : { A2: [11, 9], B1: south(1) },
    });
    Object.assign(courier(s, "B1"), shieldUp);
    // What lands at once is aimed beside A1, a shell a tile further on, and
    // A1 walks up to it.
    const now = splash && !shells.includes(name);
    const target = !now && has(aims(s, name), south(2)) ? south(2) : south(1);
    s = play(s, "use", { target });
    if (!aimed) {
      const lost = stopsAtShield(name) ? Number(damage > 2) : damage;
      assert.equal(hp(s, "B1"), 5 - lost, name);
      assert.equal(courier(s, "B1").stun, lost ? (stun ?? 0) : 0, name);
      assert.deepEqual(courier(s, "B1").pos, south(1), name + " never pushes");
    } else if (!now) s = play(s, "south");
    if (shells.includes(name)) s = until(s, 3);
    const hurt = (id) => hp(s, id) < 5;
    assert.deepEqual(
      [hurt("A2") && "ally", hurt("A1") && "self"].filter(Boolean),
      gearFacts[name].hurts,
      name,
    );
  }
});

test("which weapons hit more than the tile they name", () => {
  const all = ["Chainsword", "Bass", "Arc"];
  for (const name of weapons) {
    if (gearFacts[name].target.includes("tile")) continue;
    const s = play(
      stage(holder(name), { place: { B1: east(1), B2: south(1) } }),
      "use",
      { target: east(1) },
    );
    assert.equal(hp(s, "B2") < 5, all.includes(name), name);
  }
  // Arc never jumps on to a picketer or a worker.
  let s = stage({ weapon: "Arc" }, { mode: "escort" });
  s.patrol.push(picketer(east(1)), picketer(east(2), { id: "P8" }));
  s = play(s, "use", { target: east(1) });
  assert.equal(s.patrol[1].hp, 2);
  assert.equal(hp(s, "A1"), 3);
});

test("ready again counts the owner's turns", () => {
  for (const name of gear) {
    const pick = (s) => {
      if (name === "Forklift") s.workers[0].pos = east(1);
      // A unit on the flag blocks the pull, so it lies on the other side.
      if (name === "Magnet")
        s.flags.B = { ...s.flags.B, at: [me[0] - 1, me[1]], carrier: null };
      return s;
    };
    const mode =
      name === "Forklift" ? "escort" : name === "Magnet" ? "ctf" : "hill";
    let s = pick(
      stage(holder(name), {
        mode,
        map: { voids: [east(1, 1)] },
        place: {
          ...(mode !== "escort" && {
            B1: { pos: east(1), hp: 99, maxHP: 99 },
          }),
          A2: { pos: south(1), hp: 1, maxHP: 99 },
        },
      }),
    );
    s = play(s, verb(name), { target: aims(s, name)[0] });
    let turns = 0;
    do {
      s = back(s);
      turns++;
    } while (courier(s).cooldowns[name]);
    assert.equal(
      turns === 1 ? "next turn" : readyText({ cooldown: turns }),
      readyText(kitStats[name]),
      name,
    );
  }
});

test("a crate has the stated HP, breaks as stated and leaves an open tile", () => {
  assert.match(crateFact, new RegExp(`has ${crateHP} HP`));
  const at = east(1);
  for (const weapon of weapons) {
    const { breakage } = kitStats[weapon];
    const s = stage(
      { weapon },
      { map: { crates: [at] }, place: { B1: south(1) } },
    );
    assert.deepEqual(s.crateHP, [crateHP]);
    assert.equal(has(matchOptions(s).targets.break ?? [], at), breakage > 0);
    if (breakage) {
      const hit = play(s, "break", { target: at });
      assert.equal(hit.crateHP[0] ?? 0, Math.max(0, crateHP - breakage));
      assert.equal(
        courier(hit).ammo,
        s.seats[0].maxAmmo && courier(s).ammo - 1,
      );
      assert.equal(
        courier(hit, "A1").cooldowns[weapon],
        kitStats[weapon].cooldown,
      );
      if (breakage >= crateHP) {
        assert.ok(
          matchOptions(hit).routes.some((r) => same(r.to, at)),
          "walkable",
        );
        courier(hit, "B2").pos = east(2);
        assert.ok(!hit.crates.length);
      }
    }
    // Using a weapon beside a crate leaves it alone, except fire and blasts.
    let used = play(s, "use", {
      target: has(aims(s, weapon), at) ? at : south(1),
    });
    const worn = [used.crateHP[0] ?? 0];
    for (const round of [2, 3, 4]) {
      used = until(used, round);
      worn.push(used.crateHP[0] ?? 0);
    }
    const expected = {
      Flamer: [2, 2, 1, 0],
      Mortar: [3, 3, 0, 0],
      Treadfefer: [0, 0, 0, 0],
    };
    assert.deepEqual(worn, expected[weapon] ?? [3, 3, 3, 3], weapon);
  }
  // Beside the marked tile a crate takes the smaller blast.
  let s = stage({ weapon: "Mortar" }, { map: { crates: [at] } });
  s = until(play(s, "use", { target: east(2) }), 3);
  assert.deepEqual(s.crateHP, [crateHP - kitStats.Mortar.splash]);
  // Nobody can shove into one, and break needs the weapon in hand and loaded.
  const blocked = stage(
    {},
    { map: { crates: [east(2)] }, place: { B1: east(1) } },
  );
  assert.equal(matchOptions(blocked).targets.shove, undefined);
  const ready = stage({}, { map: { crates: [at] } });
  assert.equal(matchOptions(play(ready, "swap")).targets.break, undefined);
  courier(ready).ammo = 0;
  assert.equal(matchOptions(ready).targets.break, undefined);
});

test("each chassis walks, rides, climbs, falls and gets pushed as stated", () => {
  for (const bot of bots) {
    const [head, , ...rows] = guideTables
      .chassis()
      .split("\n")
      .map((line) => line.slice(2, -2).split(" | "));
    const row = rows.find(([name]) => name === bot);
    const stated = Object.fromEntries(head.map((key, i) => [key, row[i]]));
    const { Tier: tier, HP: hull, Walk: walk, Drive: drive } = stated;
    const rubble = stated["Rubble cost"],
      belts = stated["Belts carry it"],
      links = stated.Connectors,
      fall = stated["Fall damage"],
      pushed = stated["Ordinary shove by"];
    assert.equal(+tier, chassisTier(bot));
    assert.equal(drive, driveOf[bot]);
    const a = courier(stage({ bot }));
    assert.deepEqual([a.maxHP, a.movesLeft], [+hull, +walk], bot);

    const rough = stage({ bot }, { map: { rubble: [east(1)] } });
    const onto = matchOptions(rough).routes.find((r) => same(r.to, east(1)));
    assert.equal(onto.cost, +rubble, bot + " on rubble");

    const belt = [0, 1, 2].map((n) => ({ at: south(n), dir: "south" }));
    let s = back(stage({ bot }, { map: { belts: belt } }));
    assert.deepEqual(
      courier(s, "A1").pos,
      south(belts === "yes" ? BELT_RIDE : 0),
      bot + " on a belt",
    );

    const usable = CONNECTORS.filter((kind) =>
      matchOptions(stage({ bot }, { map: { [kind]: [me] } })).routes.some(
        (r) => r.steps[0] === "climb",
      ),
    );
    assert.equal(usable.join(", "), links, bot + " connectors");
    assert.deepEqual(usable, connectorsFor(bot));

    s = stage({ bot }, { map: { voids: [east(1, 1)] } });
    courier(s).pos = east(0, 1);
    s = play(s, "east");
    assert.deepEqual(courier(s, "A1").pos, east(1));
    assert.equal(+hull - hp(s, "A1"), +fall, bot + " falling");
    assert.equal(+fall, fallLoss(bot));
    if (hp(s, "A1")) assert.equal(courier(s, "A1").movesLeft, walk - 1);

    // A rival or an ally pushes like a Marshal. Lower ranks may not.
    const crowd = stage(
      {},
      { place: { B1: east(1) }, others: { B1: { bot } } },
    );
    const movers = [1, 2, 3].filter((rank) =>
      pushPlan(crowd, east(1), [1, 0], rank),
    );
    assert.equal(pushed, pushedBy(bot));
    assert.deepEqual(
      movers,
      { anyone: [1, 2, 3], "players and Marshals": [3], nobody: [] }[pushed],
      bot + " pushed",
    );
    if (movers.length) {
      const shoved = play(crowd, "shove", { target: east(1) });
      assert.deepEqual(
        courier(shoved, "B1").pos,
        east(1 + (drives[drive].slide ?? 1)),
        bot + " slides",
      );
    } else assert.equal(matchOptions(crowd).targets.shove, undefined);
  }
});

const big = { bot: "Stampede", utility: "Jetpack" };
const stompHP = {
  Dusty: 0,
  Biscuit: 0,
  Overhead: 0,
  Otto: 1,
  Faxwell: 2,
  Reboot: 2,
  Tread: 3,
  Stampede: 5,
};
test("all three stomp paths use chassis size, including allies and anchored targets", () => {
  assert.deepEqual(Object.keys(stompHP).sort(), [...bots].sort());
  for (const [bot, left] of Object.entries(stompHP)) {
    for (const action of ["trample", "use", "use_utility", "east"]) {
      const drop = action === "east";
      const at = east(1);
      const id = action === "use" ? "A2" : "B1";
      let s = stage(big, {
        others: { [id]: { bot } },
        place: { [id]: at },
        map: drop ? { voids: [east(1, 1)] } : {},
      });
      if (drop) courier(s).pos = east(0, 1);
      if (action === "use") s = play(s, "swap");
      const initial = structuredClone(s);
      const opts = matchOptions(s);
      const damage = hp(s, id) - left;
      const row = guideTables
        .chassis()
        .split("\n")
        .find((line) => line.startsWith("| " + bot + " |"));
      assert.equal(Number(row.split("|")[5]), damage);
      if (drop) {
        const route = opts.routes.find((r) => same(r.to, at));
        assert.equal(route.fallDamage, 1);
        assert.deepEqual(route.stomp, {
          id,
          damage,
          knockback: left ? east(2) : null,
        });
      } else {
        const view = actionEffects(s, courier(s), opts.targets)[action];
        const effect = view.results.find((r) => same(r.at, at));
        assert.equal(effect.hp[id], -damage);
        assert.equal(
          view.spends.cooldown,
          action === "trample" ? 2 : undefined,
        );
        if (left) assert.deepEqual(effect.moved[id], east(2));
        else assert.deepEqual(effect.out, [id]);
      }
      const after = play(s, action, drop ? {} : { target: at });
      assert.deepEqual(s, initial);
      assert.equal(hp(after, id), left, bot + " " + action);
      assert.deepEqual(courier(after, id).pos, left ? east(2) : null);
      assert.deepEqual(courier(after, "A1").pos, at);
      assert.equal(hp(after, "A1"), drop ? 8 : 9);
      assert.equal(
        courier(after, "A1").jetCharges,
        action.startsWith("use") ? 2 : 3,
      );
      assert.equal(
        courier(after, "A1").cooldowns.trample,
        action === "trample" ? 2 : undefined,
      );
      if (left) {
        const step = matchStep(s, after);
        const [leg] = legsOf(step, id);
        assert.equal(leg.slide, true);
        assert.equal(
          leg.from,
          landsAt(drop ? "fall" : action === "trample" ? "trample" : "Jetpack"),
        );
        assert.ok(leg.to <= step.length);
      }
    }
  }
});

test("only adjacent Trample recharges, with ledge and Jetpack combos still legal", () => {
  const s = stage(big, {
    map: { voids: [east(2, 1)] },
    place: { B1: east(1, 1), B2: east(2), A2: east(4) },
    others: {
      B1: { bot: "Dusty" },
      B2: { bot: "Stampede" },
      A2: { bot: "Biscuit" },
    },
  });
  courier(s).pos = east(0, 1);
  const first = play(s, "trample", { target: east(1, 1) });
  assert.equal(hp(first, "B1"), 0);
  assert.equal(courier(first).actionsLeft, 0);
  const drop = play(first, "move_path", { steps: ["east"] });
  assert.equal(hp(drop, "B2"), 5);
  assert.equal(hp(drop, "A1"), 8);
  assert.equal(courier(drop).cooldowns.trample, 2);
  assert.deepEqual(courier(drop, "B2").pos, east(3));
  const next = back(drop);
  assert.equal(courier(next).cooldowns.trample, 1);
  assert.equal(matchOptions(next).targets.trample, undefined);
  assert.throws(
    () => play(next, "trample", { target: east(3) }),
    /No trample target\. Trample cooldown 1\./,
  );
  const fly = play(next, "use_utility", { target: east(4) });
  assert.equal(hp(fly, "A2"), 0);
  assert.equal(courier(fly).cooldowns.trample, 1);
  assert.equal(hp(fly, "A1"), 8);
  const ready = back(fly);
  assert.equal(courier(ready).cooldowns.trample, undefined);
  assert.ok(has(matchOptions(ready).targets.trample, east(3)));
});

test("a last-HP ledge stomp resolves first, and an empty drop is still safe", () => {
  for (const bot of ["Biscuit", "Stampede"]) {
    const s = stage(big, {
      map: { voids: [east(1, 1)] },
      place: { A1: { pos: east(0, 1), hp: 1 }, B1: east(1) },
      others: { B1: { bot } },
    });
    const route = matchOptions(s).routes.find((r) => same(r.to, east(1)));
    assert.equal(route.wouldDisable, true);
    const result = play(s, "east");
    const step = matchStep(s, result);
    const falls = step.effects.filter((e) => e.kind === "fall");
    assert.equal(falls.length, 1);
    assert.deepEqual(falls[0].hits, [
      { id: "B1", at: east(1), out: bot === "Biscuit" },
    ]);
    if (bot === "Biscuit") {
      // B1 acts next and respawns immediately after the double knockout.
      assert.deepEqual(result.lastEvent.disabled, ["B1", "A1"]);
      assert.equal(result.lastEvent.respawn, "B1");
      assert.equal(hp(result, "B1"), 3);
    } else {
      assert.deepEqual(result.lastEvent.disabled, ["A1"]);
      assert.equal(hp(result, "B1"), 5);
      assert.deepEqual(courier(result, "B1").pos, east(2));
    }
    assert.equal(hp(result, "A1"), 0);
    assert.match(result.lastEvent.message, /1 fall damage/);
    courier(s, "B1").pos = east(3);
    assert.equal(hp(play(s, "east"), "A1"), 1);
  }
});

test("a blocked survivor goes sideways or prevents landing, while a wounded one can be finished", () => {
  const s = stage(big, {
    place: { B1: east(1) },
    others: { B1: { bot: "Stampede" } },
    map: { walls: [east(2)], crates: [[11, 7]] },
  });
  const hit = play(s, "trample", { target: east(1) });
  assert.deepEqual(courier(hit, "B1").pos, [11, 9]);
  s.board.walls.push([11, 9]);
  assert.equal(matchOptions(s).targets.trample, undefined);
  assert.ok(!has(matchOptions(s).targets.use_utility, east(1)));
  assert.throws(
    () => play(s, "use_utility", { target: east(1) }),
    /options\.targets\.use_utility lists the legal tiles/,
  );
  assert.equal(courier(s).jetCharges, 3);
  courier(s, "B1").hp = 4;
  assert.equal(hp(play(s, "trample", { target: east(1) }), "B1"), 0);
});

test("Jetpack knockback follows the last horizontal step, dropping cargo before arrival", () => {
  const s = stage(big, {
    mode: "ctf",
    place: { B1: { pos: [11, 7], flag: "A" } },
    others: { B1: { bot: "Stampede" } },
  });
  Object.assign(s.flags.A, { at: null, carrier: "B1" });
  const after = play(s, "use_utility", { target: [11, 7] });
  assert.deepEqual(courier(after, "B1").pos, [12, 7]);
  assert.equal(courier(after, "B1").flag, null);
  assert.deepEqual(after.flags.A.at, after.board.flags.A);
  assert.equal(hp(after, "B1"), 5);
  assert.equal(courier(after).cooldowns.trample, undefined);
});

test("Last Bus partners are protected and ordinary shoves and Transpose keep their rules", () => {
  const coop = stage(big, { mode: "escort", place: { A2: east(1) } });
  assert.equal(matchOptions(coop).targets.trample, undefined);
  assert.ok(!has(matchOptions(coop).targets.use_utility, east(1)));
  coop.workers[0].pos = south(1);
  assert.equal(
    play(coop, "trample", { target: south(1) }).workers[0].hp,
    0,
    "workers are not spared",
  );
  const fixed = stage(
    { utility: "Transpose" },
    {
      place: { B1: east(1), B2: east(2) },
      others: { B1: { bot: "Stampede" } },
    },
  );
  assert.deepEqual(matchOptions(fixed).targets.use_utility, [east(2)]);
});

test("Faxwell grapples every turn and Reboot repairs once per match", () => {
  const fax = stage({ bot: "Faxwell" }, { map: { voids: [east(1, 1)] } });
  const up = play(fax, "grapple", {
    target: matchOptions(fax).targets.grapple[0],
  });
  assert.equal(floorOf(courier(up, "A1").pos), 1);
  assert.deepEqual(courier(up, "A1").cooldowns, {});
  let s = stage({ bot: "Reboot" });
  assert.ok(matchOptions(s).targets.special, "legal at full HP");
  courier(s).hp = 2;
  s = play(s, "special", { target: me });
  assert.equal(hp(s, "A1"), 5);
  assert.equal(courier(s, "A1").shield, 2);
  courier(s, "A1").hp = 0;
  s = back(back(s));
  assert.equal(hp(s, "A1"), 7);
  assert.equal(matchOptions(s).targets.special, undefined);
});

test("Overhead jumps between floors and waits for the 3rd turn after", () => {
  const hover = (place = {}, extra = {}) =>
    stage(
      { bot: "Overhead", utility: "Bubble" },
      { map: { voids: [east(1, 1)], crates: [east(1)], ...extra }, place },
    );
  // Up past a crate, through the gap above it, and back down for nothing.
  let s = hover();
  s = play(s, "jump", { target: east(2, 1) });
  assert.deepEqual(courier(s, "A1").pos, east(2, 1));
  assert.equal(courier(s, "A1").actionsLeft, 0);
  assert.equal(courier(s, "A1").cooldowns.Bubble, undefined);
  for (const ready of [false, false, true]) {
    s = back(s);
    assert.equal(!!matchOptions(s).targets.jump, ready);
  }
  const { maxHP } = courier(s, "A1");
  s = play(s, "jump", { target: me });
  assert.equal(hp(s, "A1"), maxHP, "no fall damage");
  // Walls, a taken landing and three steps are the limits.
  const lands = (state, p) =>
    !!matchOptions(state).targets.jump?.some((q) => same(p, q));
  assert.ok(lands(hover(), east(3)));
  assert.ok(!lands(hover(), east(4)));
  assert.ok(!lands(hover({ B1: east(3) }), east(3)));
  assert.ok(!lands(hover({}, { walls: [east(1)] }), east(3)));
  assert.equal(matchOptions(stage({ bot: "Otto" })).targets.jump, undefined);
});

test("slime, shields, decoys and Transpose last and act as stated", () => {
  let s = stage(
    { weapon: "Slime" },
    { place: { B1: east(1) }, others: { B1: { utility: "Portal" } } },
  );
  s = play(play(s, "use", { target: east(1) }), "wait");
  assert.equal(s.activeSeat, "B1");
  assert.deepEqual(matchOptions(s).routes, []);
  assert.equal(matchOptions(s).canSprint, false);
  assert.ok(matchOptions(s).targets.use_utility.length);
  s = back(s, "B1");
  assert.ok(matchOptions(s).routes.length);

  s = play(stage(), "use_utility", { target: me });
  const shield = [courier(s, "A1").shield];
  for (let i = 0; i < 2; i++) shield.push(courier((s = back(s)), "A1").shield);
  assert.deepEqual(shield, [2, 1, 0]);

  s = stage({ utility: "Double" });
  courier(s).trail = [];
  assert.equal(matchOptions(s).targets.use_utility, undefined);
  s = play(play(s, "east"), "use_utility", { target: south(1) });
  assert.equal(s.doubles[0].hp, 1);
  assert.deepEqual(until(s, 2).doubles[0].pos, south(1));
  assert.equal(until(s, 3).doubles.length, 0);

  s = stage(
    { utility: "Transpose" },
    { mode: "ctf", place: { B1: { pos: east(2), ...shieldUp } } },
  );
  courier(s, "B1").flag = "A";
  s.flags.A = { ...s.flags.A, at: null, carrier: "B1" };
  s.fires.push({ at: me, remaining: 3, burned: 0 });
  s = play(s, "use_utility", { target: east(2) });
  assert.deepEqual([courier(s, "A1").pos, courier(s, "B1").pos], [east(2), me]);
  assert.equal(courier(s, "B1").flag, "A");
  // Its shield takes the fire on the new tile.
  assert.deepEqual([hp(s, "B1"), courier(s, "B1").shieldHP], [5, 1]);
});

test("fire burns a unit once a round through the close two rounds on", () => {
  let s = stage(
    { weapon: "Flamer" },
    { place: { B1: { pos: east(1), hp: 9 }, B2: east(2) } },
  );
  s = play(s, "use", { target: east(3) });
  assert.equal(s.fires.length, 3);
  const left = [hp(s, "B1")];
  for (const round of [2, 3, 4, 5]) left.push(hp((s = until(s, round)), "B1"));
  assert.deepEqual(left, [8, 8, 7, 6, 6]);
  assert.equal(s.fires.length, 0);
});

test("a respawn and the supplies give exactly what is stated", () => {
  let s = stage(
    { bot: "Dusty", utility: "Jetpack" },
    { place: { A1: { ammo: 3, jetCharges: 1 } } },
  );
  courier(s).cooldowns = { Grapple: 3 };
  courier(s).stun = 1;
  s = play(s, "wait");
  Object.assign(courier(s, "A1"), { hp: 0, stun: 0 });
  s = back(s);
  const a = courier(s);
  assert.deepEqual(a.pos, s.board.pads.A[0]);
  assert.deepEqual(
    [a.hp, a.movesLeft, a.actionsLeft],
    [a.maxHP, a.maxMoves, 0],
  );
  assert.deepEqual([a.ammo, a.jetCharges, a.cooldowns.Grapple], [3, 1, 2]);

  const step = (key, patch) => {
    const s = stage({}, { place: { A1: { pos: me, ...patch } } });
    s[key].push(east(1));
    const next = play(s, "east");
    return [courier(next, "A1"), next[key].length];
  };
  assert.equal(step("boosts")[0].movesLeft, 3);
  assert.equal(step("repairs", { hp: 2 })[0].hp, 4);
  assert.equal(step("repairs")[1], 1, "left at full HP");
  assert.equal(step("ammoPacks", { ammo: 1 })[0].ammo, kitStats.Glock.ammo);
  assert.equal(step("ammoPacks")[1], 1, "left at full ammo");
  assert.equal(step("pickups")[0].boxes, 1);
  assert.equal(step("pickups", { boxes: 2 })[1], 1);
});

test("every action does what it says and spends the action only where stated", () => {
  const acts = {
    scan: () => {
      const s = stage(
        {},
        {
          mode: "flights",
          map: {
            depots: { A: east(2), B: east(5) },
            gates: [{}, {}, {}],
            displays: [east(0, 1)],
            customs: [],
          },
          place: { A1: east(0, 1) },
        },
      );
      s.round = 2;
      s.mission.candidates = [0, 1];
      return s;
    },
    wait: () => stage(),
    swap: () => stage(),
    use: () => stage({}, { place: { B1: east(1) } }),
    use_utility: () => stage(),
    shove: () => stage({}, { place: { B1: east(1) } }),
    special: () => stage({ bot: "Reboot" }),
    grapple: () => stage({ bot: "Faxwell" }, { map: { voids: [east(1, 1)] } }),
    trample: () => stage({ bot: "Stampede" }, { place: { B1: east(1) } }),
    jump: () => stage({ bot: "Overhead" }),
    break: () => stage({}, { map: { crates: [east(1)] } }),
    box: () => stage({}, { place: { A1: { pos: me, boxes: 1 } } }),
    drop: () => {
      const s = stage({}, { mode: "escort" });
      s.parcel = null;
      courier(s).parcel = true;
      return s;
    },
    throw: () => {
      const s = stage({ utility: "Forklift" }, { mode: "escort" });
      s.workers[0].pos = east(1);
      const s2 = play(s, "use_utility", { target: east(1) });
      s2.seats[0].actionsLeft = 1;
      return s2;
    },
    handoff: () => {
      const s = stage(
        {},
        { mode: "ctf", place: { A2: { pos: east(1), accept: true } } },
      );
      courier(s).flag = "B";
      s.flags.B = { ...s.flags.B, at: null, carrier: "A1" };
      return s;
    },
    help: () => stage({}, { mode: "escort", place: { W1: east(1) } }),
    stay: () =>
      stage(
        {},
        {
          mode: "escort",
          place: { W1: { pos: east(1), leader: "A1", order: 1 } },
        },
      ),
    follow: () =>
      stage(
        {},
        { mode: "escort", place: { W1: { pos: east(1), group: "W1" } } },
      ),
    dispatch: () =>
      stage(
        {},
        { mode: "escort", place: { A1: { pos: [20, 1], parcel: true } } },
      ),
    ask: () => {
      const s = stage({}, { mode: "escort" });
      s.patrol.push(picketer(east(1)));
      return s;
    },
    restart: () =>
      stage({}, { mode: "escort", place: { A2: { pos: east(1), hp: 0 } } }),
  };
  const after = {};
  const walks = ["north", "south", "east", "west", "climb", "move_path"];
  for (const name of Object.keys(actionFacts)) {
    if (walks.includes(name)) {
      assert.equal(spendsAction(name), false);
      continue;
    }
    if (name === "accept") continue;
    assert.ok(acts[name], `${name} needs a scene here`);
    const s = acts[name]();
    const target = matchOptions(s).targets[name]?.[0];
    assert.ok(target, name + " is legal");
    after[name] = play(s, name, { target });
    const mine = courier(after[name], "A1");
    if (name !== "wait")
      assert.equal(mine.actionsLeft, spendsAction(name) ? 0 : 1, name);
  }
  assert.notEqual(after.wait.activeSeat, "A1");
  assert.equal(after.swap.seats[0].gear, "Bubble");
  assert.equal(after.box.seats[0].cover, 3);
  assert.deepEqual(after.drop.parcel, me);
  assert.equal(after.drop.seats[0].parcel, false);
  assert.equal(after.ask.patrol.at(-1).stun, 2);
  assert.deepEqual(after.scan.mission.read, ["A"]);
  assert.equal(after.dispatch.departure, 3);
  assert.equal(hp(after.restart, "A2"), 1);
  courier(after.restart, "A2").hp = 0;
  courier(after.restart, "A1").actionsLeft = 1;
  assert.equal(matchOptions(after.restart).targets.restart, undefined);
  assert.equal(after.handoff.flags.B.carrier, "A2");
  assert.equal(after.help.workers[0].leader, "A1");
  assert.equal(after.stay.workers[0].leader, null);
  assert.equal(after.follow.workers[0].leader, "A1");
});

test("Forklift previews the two impact hits and pushes the rest of the line unharmed", () => {
  const start = stage(
    { utility: "Forklift" },
    { mode: "escort", place: { W1: east(1), W2: east(2), W3: east(3) } },
  );
  const s = back(play(start, "use_utility", { target: east(1) }));
  const drop = play(s, "use_utility", { target: east(1) });
  assert.equal(drop.workers[0].hp, 2);
  const toss = play(s, "throw", { target: east(1) });
  assert.equal(toss.workers[0].hp, 1);
  const at = east(2);
  const effects = actionEffects(s, courier(s), { throw: [at] });
  assert.deepEqual(effects.throw.results, [
    { at, hp: { W1: -1, W2: -1 }, moved: { W2: east(3), W3: east(4) } },
  ]);
  const hit = play(s, "throw", { target: at });
  assert.deepEqual(
    hit.workers.map((w) => w.hp),
    [1, 1, 2, 2],
  );
  assert.deepEqual(hit.workers[0].pos, at);
  assert.deepEqual(hit.workers[1].pos, east(3));
  assert.deepEqual(hit.workers[2].pos, east(4));
});

test("an adjacent throw stacks with fall damage before the pushed worker can board", () => {
  const start = stage(
    { utility: "Forklift" },
    {
      mode: "escort",
      map: { bus: [east(2)], voids: [east(2, 1)] },
      place: {
        A1: east(0, 1),
        W1: { pos: [10, 9, 1], hp: 1 },
        W2: east(1, 1),
      },
    },
  );
  const s = back(play(start, "use_utility", { target: [10, 9, 1] }));
  const hit = play(s, "throw", { target: east(1, 1) });
  assert.deepEqual(
    hit.workers.map((w) => w.hp),
    [0, 0, 2, 2],
  );
  assert.equal(hit.aboard, 0);
  assert.deepEqual(hit.lastEvent.disabled, ["W1", "W2"]);
});

test("a shove moves a line, drops cargo and can send a unit over a ledge", () => {
  let s = stage({}, { mode: "ctf", place: { B1: east(1), A2: east(2) } });
  courier(s, "B1").flag = "A";
  s.flags.A = { ...s.flags.A, at: null, carrier: "B1" };
  const done = play(s, "shove", { target: east(1) });
  assert.deepEqual(courier(done, "B1").pos, east(2));
  assert.deepEqual(courier(done, "A2").pos, east(3));
  assert.deepEqual(done.flags.A.at, east(1));
  Object.assign(courier(s, "A2"), shieldUp);
  assert.equal(matchOptions(s).targets.shove, undefined);
  s = stage({}, { map: { voids: [east(2, 1)] }, place: { B1: east(1, 1) } });
  courier(s).pos = east(0, 1);
  s = play(s, "shove", { target: east(1, 1) });
  assert.deepEqual(courier(s, "B1").pos, east(2));
  assert.equal(hp(s, "B1"), 4);
});

test("a refused shove names what stands in the way", () => {
  const refused = (s, target, reason) => {
    assert.ok(!has(matchOptions(s).targets.shove ?? [], target ?? me), reason);
    const at = target ? ` at ${JSON.stringify(target)}` : "";
    assert.throws(() => playMatch(s, { action: "shove", target }), {
      message: `No shove target${at}. ${reason}`,
    });
  };
  const beside = (setup) => stage({}, { place: { B1: east(1) }, ...setup });
  for (const [layer, what] of [
    ["walls", "wall"],
    ["voids", "gap"],
    ["crates", "crate"],
  ]) {
    const s = beside({ map: { [layer]: [east(2)] } });
    refused(s, east(1), `There is a ${what} behind B1.`);
    // The only unit around needs no target.
    refused(s, undefined, `There is a ${what} behind B1.`);
  }
  let s = beside();
  Object.assign(courier(s, "B1"), shieldUp);
  refused(s, east(1), "B1 has its shield up.");
  refused(
    beside({ others: { B1: { bot: "Stampede" } } }),
    east(1),
    "B1 is Stampede and holds its ground.",
  );
  // Further down the line the unit that is stuck is the one named, also when
  // another unit can be shoved.
  s = stage(
    {},
    {
      map: { walls: [east(3)] },
      place: { B1: east(1), A2: east(2), B2: south(1) },
    },
  );
  refused(s, east(1), "There is a wall behind A2.");
  assert.deepEqual(matchOptions(s).targets.shove, [south(1)]);
  s = stage({}, { place: { A1: [22, 8], B1: [23, 8] } });
  refused(s, [23, 8], "There is a map edge behind B1.");
  // Over a ledge the tile below decides.
  const ledge = (extra) => {
    const up = stage(
      {},
      {
        map: { voids: [east(2, 1)], ...extra },
        place: { B1: east(1, 1) },
      },
    );
    courier(up).pos = east(0, 1);
    return up;
  };
  refused(
    ledge({ crates: [east(2)] }),
    east(1, 1),
    "There is a crate below the gap behind B1.",
  );
  s = ledge();
  courier(s, "B2").pos = east(2);
  refused(s, east(1, 1), "B2 is below the gap behind B1.");
  // A downed Last Bus partner stays on its tile.
  s = stage({}, { mode: "escort", place: { A2: { pos: east(1), hp: 0 } } });
  refused(s, east(1), "A2 is knocked out.");
  // Diagonal neighbours and empty tiles are not beside you.
  s = stage({}, { place: { B1: [me[0] + 1, me[1] + 1] } });
  for (const target of [courier(s, "B1").pos, east(1)])
    refused(s, target, "No unit beside you stands there.");
  refused(s, undefined, "No unit is beside you.");
  // A name is no tile, so nothing is said about the unit.
  assert.throws(() => playMatch(s, { action: "shove", target: "B1" }), {
    message: "Choose an available action and highlighted target.",
  });
});

test("a refused aim says what keeps the weapon from the tile it names", () => {
  const refused = (weapon, setup, target, reason) => {
    const s = stage({ weapon }, setup);
    courier(s).cooldowns = {};
    assert.ok(!has(matchOptions(s).targets.use, target), weapon + reason);
    assert.throws(() => playMatch(s, { action: "use", target }), {
      message: `No use target at ${JSON.stringify(target)}. ${reason}.`,
    });
  };
  const north = [me[0], me[1] - 1];
  for (const weapon of weapons) {
    // Gear that names a direction has its own refusal.
    if (directed.includes(weapon)) continue;
    const { range } = kitStats[weapon];
    const { sight, shape, target } = gearFacts[weapon];
    const near = { place: { B1: east(1) } };
    refused(weapon, near, [me[0], 17], "It is not a tile of this map");
    if (target[0] === "self") {
      const reason = `${weapon} is used from your own tile. Leave target out`;
      refused(weapon, {}, east(9), reason);
      continue;
    }
    // Somebody is always in reach, so the action itself is open.
    const open = { place: { B1: east(-1) } };
    const cover = (layer, at) => ({ ...open, map: { [layer]: [at] } });
    refused(weapon, open, me, "It is your own tile");
    refused(
      weapon,
      open,
      east(range + 1),
      `It is ${range + 1} away. ${weapon} reaches ${range}`,
    );
    refused(weapon, cover("walls", east(2)), east(2), "There is a wall");
    refused(weapon, cover("voids", east(2)), east(2), "There is a gap");
    if (sight)
      for (const [layer, what] of [
        ["walls", "wall"],
        ["voids", "gap"],
        ["crates", "crate"],
      ])
        refused(
          weapon,
          cover(layer, east(1)),
          east(2),
          `A ${what} at ${JSON.stringify(east(1))} blocks the line`,
        );
    if (shape === "line")
      refused(
        weapon,
        open,
        [me[0] + 1, me[1] + 1],
        `${weapon} reaches only straight north, east, south or west`,
      );
    if (!target.includes("rival")) continue;
    refused(weapon, open, north, "Nobody stands there");
    const mate = { place: { ...open.place, A2: north } };
    refused(weapon, mate, north, `A2 is no target for ${weapon}`);
    refused(
      weapon,
      open,
      atFloor(north, 1),
      `It is on L1. You are on L0, and ${weapon} stays on your floor`,
    );
  }
  const mortar = stage({ weapon: "Mortar" });
  assert.throws(() => playMatch(mortar, { action: "use" }), {
    message: "Name one tile as target. options.targets.use lists them.",
  });
});

test("a loaded Forklift is told what is below the gap, not that there is one", () => {
  const upstairs = (extra, place) => {
    const s = stage(
      { utility: "Forklift" },
      { mode: "escort", map: { voids: [east(1, 1)], ...extra }, place },
    );
    const a = courier(s);
    const { id, name, kind, hp } = s.workers[0];
    Object.assign(a, { pos: east(0, 1), carry: { id, name, kind, hp } });
    s.workers[0].pos = null;
    return s;
  };
  const target = east(1, 1);
  const down = play(upstairs(), "use_utility", { target });
  assert.deepEqual(down.workers[0].pos, east(1));
  for (const [s, reason] of [
    [upstairs({}, { A2: east(1) }), "A2 is below the gap"],
    [upstairs({ crates: [east(1)] }), "There is a crate below the gap"],
  ])
    assert.throws(() => play(s, "use_utility", { target }), {
      message: `No use_utility target at ${JSON.stringify(target)}. ${reason}.`,
    });
});

test("a rival in range behind cover is named with the cover, before and after a refused shot", () => {
  const s = stage(
    { weapon: "Gauss" },
    { map: { crates: [east(2)], walls: [south(1)] }, place: { B1: east(4) } },
  );
  courier(s).cooldowns = {};
  const said = () => matchOptions(s).unavailable.use;
  const none = "No foe in sight within 10";
  const crate = `${none}. A crate at ${JSON.stringify(east(2))} blocks the line to B1`;
  assert.equal(said(), crate);
  assert.throws(() => playMatch(s, { action: "use", target: east(4) }), {
    message: `No use target. ${crate}.`,
  });
  courier(s, "B2").pos = south(3);
  assert.equal(
    said(),
    `${crate}. A wall at ${JSON.stringify(south(1))} blocks the line to B2`,
  );
  // Out of range, on the other floor or while recharging, cover is no reason.
  courier(s, "B1").pos = east(13);
  courier(s, "B2").pos = atFloor(south(3), 1);
  assert.equal(said(), none);
  courier(s, "B1").pos = east(4);
  courier(s).cooldowns = { Gauss: 2 };
  assert.equal(said(), "Gauss cooldown 2");
  // Of two on one line, the nearer. With the utility in hand, the utility.
  courier(s).cooldowns = {};
  for (const [near, far] of [
    ["walls", "crates"],
    ["crates", "walls"],
  ]) {
    const both = stage(
      { weapon: "Gauss", utility: "Magnet" },
      {
        map: { [near]: [east(1)], [far]: [east(2)] },
        place: { B1: east(4) },
      },
    );
    courier(both).cooldowns = {};
    const what = { walls: "wall", crates: "crate" }[near];
    assert.equal(
      matchOptions(both).unavailable.use,
      `${none}. A ${what} at ${JSON.stringify(east(1))} blocks the line to B1`,
    );
    courier(both).gear = "Magnet";
    assert.doesNotMatch(matchOptions(both).unavailable.use, /blocks the line/);
  }
});

test("Sprint sent as an action is answered with how to Sprint", () => {
  assert.throws(() => playMatch(stage({}), { action: "sprint" }), {
    message:
      "Sprint is not an action. Send move_path with steps and allowSprint:true.",
  });
});

test("a ground tile with its floor written out is refused with the way to write it", () => {
  const s = stage({}, { place: { B1: east(1) } });
  const { targets } = matchOptions(s);
  assert.deepEqual(targets.shove, [east(1)]);
  const others = Object.keys(targets).filter(
    (action) => action !== "shove" && targets[action].some((p) => !p[2]),
  );
  assert.ok(others.length);
  for (const action of ["shove", ...others]) {
    const [x, y] = targets[action].find((p) => !p[2]);
    assert.throws(() => playMatch(s, { action, target: [x, y, 0] }), {
      message: `No ${action} target at [${x},${y},0]. Ground tiles are written [x,y], here [${x},${y}].`,
    });
  }
});

test("the kit check names what is missing with facts and fills nothing in", () => {
  assert.throws(
    () => requireKit({ bot: "Dusty", weapon: "Laser" }),
    ({ message }) => {
      assert.match(message, /Missing or unknown: weapon, utility/);
      for (const name of gear) assert.ok(message.includes(kitDetails(name)));
      assert.ok(!message.includes("Values for bot"));
      return true;
    },
  );
  const map = makeArena();
  for (const { values, facts } of Object.values(kitChoices))
    assert.equal(facts(map).split("\n").length, values.length);
  // Without a board the walk is the usual one, so the exception is named.
  assert.equal(
    kitChoices.bot.facts(),
    kitChoices.bot.facts(map) + "\n" + paceFact,
  );
  const kit = { bot: "Otto", weapon: "Arc", utility: "Portal" };
  assert.deepEqual(requireKit({ ...kit, name: "x" }), kit);
});

const boinger = (extra = {}) => ({ weapon: "Boinger", ...extra });
const preview = (s, at, action = "use") =>
  actionEffects(s, courier(s), matchOptions(s).targets)[action].results?.find(
    (r) => same(r.at, at),
  );

test("Boinger punches every unit on its two tiles and pushes the far one first", () => {
  const s = stage(boinger(), { place: { B1: east(1), A2: east(2) } });
  const { targets, area } = matchOptions(s);
  assert.deepEqual(targets.use, [
    [me[0], me[1] - 1],
    east(1),
    south(1),
    [me[0] - 1, me[1]],
  ]);
  assert.deepEqual(area.east, [east(1), east(2)]);
  // The preview names both hits, the damage and where each ends up.
  assert.deepEqual(preview(s, east(1)), {
    at: east(1),
    hp: { B1: -2, A2: -2 },
    moved: { B1: east(2), A2: east(3) },
  });
  const after = play(s, "use", { target: east(1) });
  assert.deepEqual([hp(after, "B1"), hp(after, "A2")], [3, 3]);
  assert.deepEqual(courier(after, "B1").pos, east(2));
  assert.deepEqual(courier(after, "A2").pos, east(3));
  assert.equal(courier(after, "A1").cooldowns.Boinger, 2);
  assert.match(
    after.lastEvent.message,
    /Boinger east · B1 lost 2 HP and was pushed to 12,8\. A2 lost 2 HP and was pushed to 13,8\./,
  );
  // Playback hits both and slides each survivor once the glove lands.
  const step = matchStep(s, after);
  const [punch] = step.effects;
  assert.equal(punch.kind, "Boinger");
  assert.deepEqual(punch.to, east(2));
  assert.deepEqual(
    punch.hits.map((h) => h.id),
    ["B1", "A2"],
  );
  for (const id of ["B1", "A2"]) {
    const [leg] = legsOf(step, id);
    assert.equal(leg.slide, true);
    assert.equal(leg.from, landsAt("Boinger"));
  }
  // Nobody there is still a legal punch, and the line is all it reaches.
  const empty = play(stage(boinger()), "use", { target: south(1) });
  assert.equal(courier(empty, "A1").actionsLeft, 0);
  assert.match(empty.lastEvent.message, /Boinger south · Nobody there\./);
  const far = stage(boinger(), { place: { B1: east(3) } });
  assert.equal(preview(far, east(1)), undefined);
  // A diagonal or a far tile is no target. The refusal says how to aim.
  assert.throws(
    () =>
      play(stage(boinger(), { place: { B1: east(2) } }), "use", {
        target: east(2),
      }),
    /Boinger is aimed by direction\. Name the tile beside you/,
  );
});

test("a Boinger push over a ledge drops with fall damage and can knock out", () => {
  const s = stage(boinger(), {
    map: { voids: [east(2, 1)] },
    place: { B1: { pos: east(1, 1), hp: 3 }, B2: east(4) },
  });
  courier(s).pos = east(0, 1);
  // 2 from the punch and 1 from the fall, from 3 HP.
  assert.deepEqual(preview(s, east(1, 1)), {
    at: east(1, 1),
    hp: { B1: -3 },
    out: ["B1"],
  });
  const out = play(s, "use", { target: east(1, 1) });
  assert.equal(hp(out, "B1"), 0);
  assert.ok(out.lastEvent.disabled.includes("B1"));
  assert.match(
    out.lastEvent.message,
    /B1 lost 3 HP and was knocked out by the fall\./,
  );
  // A survivor lands below, and playback shows the fall.
  courier(s, "B1").hp = 5;
  const down = play(s, "use", { target: east(1, 1) });
  assert.equal(hp(down, "B1"), 2);
  assert.deepEqual(courier(down, "B1").pos, east(2));
  assert.match(down.lastEvent.message, /B1 lost 3 HP and fell to 12,8\./);
  assert.ok(
    matchStep(s, down).effects.some((e) => e.kind === "fall" && e.id === "B1"),
  );
  // One HP is left after the fall, and fire on the landing tile takes it.
  courier(s, "B1").hp = 4;
  s.fires = [{ at: east(2), remaining: 2, burned: 0 }];
  const burnt = play(s, "use", { target: east(1, 1) });
  assert.match(burnt.lastEvent.message, /B1 lost 4 HP and was knocked out\./);
  s.fires = [];
  courier(s, "B1").hp = 5;
  // The tile below is taken, so the push is held. The damage still lands.
  courier(s, "B2").pos = east(2);
  const held = play(s, "use", { target: east(1, 1) });
  assert.deepEqual([hp(held, "B1"), courier(held, "B1").pos], [3, east(1, 1)]);
});

test("a Boinger push is held by what is behind, a shield or Stampede, never the damage", () => {
  // A unit just beyond the line holds the far one, which holds the near one.
  let s = stage(boinger(), {
    place: { B1: east(1), A2: east(2), B2: east(3) },
  });
  let after = play(s, "use", { target: east(1) });
  assert.deepEqual(
    ["B1", "A2", "B2"].map((id) => [hp(after, id), courier(after, id).pos]),
    [
      [3, east(1)],
      [3, east(2)],
      [5, east(3)],
    ],
  );
  assert.match(after.lastEvent.message, /B1 lost 2 HP and held its ground\./);
  // A crate or wall ends the line and holds a unit beside it.
  for (const cover of ["crates", "walls"]) {
    s = stage(boinger(), {
      map: { [cover]: [east(2)] },
      place: { B1: east(1) },
    });
    assert.deepEqual(matchOptions(s).area.east, [east(1)]);
    after = play(s, "use", { target: east(1) });
    assert.deepEqual([hp(after, "B1"), courier(after, "B1").pos], [3, east(1)]);
    assert.deepEqual(after.crates.length, cover === "crates" ? 1 : 0);
  }
  // A wall beside you leaves no line that way.
  s = stage(boinger(), { map: { walls: [east(1)] } });
  assert.equal(matchOptions(s).area.east, undefined);
  assert.ok(!has(matchOptions(s).targets.use, east(1)));
  // A shield and Stampede stand firm and still lose HP.
  s = stage(boinger(), {
    place: { B1: { pos: east(1), ...shieldUp }, B2: south(1) },
    others: { B2: { bot: "Stampede" } },
  });
  assert.deepEqual(preview(s, east(1)), { at: east(1), hp: { B1: -2 } });
  after = play(s, "use", { target: east(1) });
  assert.deepEqual([hp(after, "B1"), courier(after, "B1").pos], [3, east(1)]);
  after = play(s, "use", { target: south(1) });
  assert.deepEqual([hp(after, "B2"), courier(after, "B2").pos], [7, south(1)]);
});

test("a Boinger push drops cargo, lets Overhead slide and hits workers and picketers", () => {
  let s = stage(boinger(), { mode: "ctf", place: { B1: east(1) } });
  courier(s, "B1").flag = "A";
  s.flags.A = { ...s.flags.A, at: null, carrier: "B1" };
  let after = play(s, "use", { target: east(1) });
  assert.deepEqual(after.flags.A.at, east(1));
  assert.equal(courier(after, "B1").flag, null);
  // Overhead, pushed on its own, slides on to a second tile.
  s = stage(boinger(), {
    place: { B1: east(2) },
    others: { B1: { bot: "Overhead" } },
  });
  after = play(s, "use", { target: east(1) });
  assert.deepEqual(courier(after, "B1").pos, east(4));
  // Workers, picketers and your own partner are all on the line.
  s = stage(boinger(), { mode: "escort", place: { A2: south(2) } });
  s.workers[0].pos = east(1);
  s.patrol.push(picketer(east(2), { hp: 3, maxHP: 3 }));
  after = play(s, "use", { target: east(1) });
  assert.equal(after.workers[0].hp, 0);
  assert.equal(after.patrol.at(-1).hp, 1);
  assert.deepEqual(after.patrol.at(-1).pos, east(3));
  after = play(s, "use", { target: south(1) });
  assert.equal(hp(after, "A2"), 3);
  assert.deepEqual(courier(after, "A2").pos, south(3));
});

test("Chainsword hits allies and workers around it, and its preview shows them", () => {
  const s = stage(
    { weapon: "Chainsword" },
    { mode: "escort", place: { A2: [11, 9] } },
  );
  s.workers[0].pos = east(1);
  s.patrol.push(picketer(south(1)));
  assert.deepEqual(preview(s, me), {
    at: me,
    hp: { A2: -3, P9: -2, W1: -2 },
    out: ["P9", "W1"],
  });
  const after = play(s, "use");
  assert.equal(hp(after, "A2"), 2);
  assert.equal(after.workers[0].hp, 0);
  assert.equal(hp(after, "A1"), 5, "never you");
});

test("Magnet pulls the flag along a line free of units, and never from a carrier", () => {
  const s = stage({ utility: "Magnet" }, { mode: "ctf" });
  s.flags.B.at = east(3);
  assert.deepEqual(matchOptions(s).targets.use_utility, [east(3)]);
  // A unit of either side between you, or on the flag, blocks the pull.
  for (const [id, at] of [
    ["B1", east(1)],
    ["A2", east(2)],
    ["B1", east(3)],
  ]) {
    const blocked = structuredClone(s);
    courier(blocked, id).pos = at;
    assert.equal(matchOptions(blocked).targets.use_utility, undefined, id + at);
  }
  // Beside the line is not on it.
  const beside = structuredClone(s);
  courier(beside, "B1").pos = south(1);
  const pulled = play(beside, "use_utility", { target: east(3) });
  assert.equal(courier(pulled, "A1").flag, "B");
  assert.equal(pulled.flags.B.carrier, "A1");
  // Walls, crates and gaps block it as they block sight.
  const walled = structuredClone(s);
  walled.board = { ...walled.board, crates: [] };
  walled.crates.push(east(2));
  assert.equal(matchOptions(walled).targets.use_utility, undefined);
  // A carried flag is no target.
  const carried = structuredClone(s);
  Object.assign(carried.flags.B, { at: null, carrier: "B1" });
  courier(carried, "B1").flag = "B";
  courier(carried, "B1").pos = east(3);
  assert.equal(matchOptions(carried).targets.use_utility, undefined);
});

test("belts carry neither tracks nor hover", () => {
  const belt = [0, 1, 2].map((n) => ({ at: south(n), dir: "south" }));
  for (const [bot, ride] of [
    ["Tread", 0],
    ["Faxwell", 0],
    ["Overhead", 0],
    ["Biscuit", BELT_RIDE],
  ]) {
    const s = back(stage({ bot }, { map: { belts: belt } }));
    assert.deepEqual(courier(s, "A1").pos, south(ride), bot);
  }
});

test("a shield stops every Stampede stomp and nothing is spent", () => {
  for (const action of ["trample", "use_utility", "east"]) {
    const drop = action === "east";
    let s = stage(big, {
      place: { B1: { pos: east(1), ...shieldUp } },
      others: { B1: { bot: "Dusty" } },
      map: drop ? { voids: [east(1, 1)] } : {},
    });
    if (drop) courier(s).pos = east(0, 1);
    const opts = matchOptions(s);
    assert.ok(!has(opts.targets[action] ?? [], east(1)), action);
    assert.ok(!opts.routes.some((r) => same(r.to, east(1))), action);
    const before = structuredClone(courier(s));
    assert.throws(() => play(s, action, drop ? {} : { target: east(1) }));
    assert.deepEqual(courier(s), before);
    assert.deepEqual(courier(s, "B1").pos, east(1));
    // The same unit without its shield is stomped all three ways.
    Object.assign(courier(s, "B1"), { shield: 0, shieldHP: 0 });
    s = play(s, action, drop ? {} : { target: east(1) });
    assert.equal(hp(s, "B1"), 0, action);
  }
  // A shot meets the shield instead.
  let s = stage(
    { weapon: "Glock" },
    { place: { B1: { pos: east(1), ...shieldUp } } },
  );
  s = play(s, "use", { target: east(1) });
  assert.deepEqual([hp(s, "B1"), courier(s, "B1").shieldHP], [5, 0]);
});

test("a wait in turns is worded for any number", () => {
  const texts = [0, 1, 2, 3, 4, 5].map((cooldown) => readyText({ cooldown }));
  assert.deepEqual(texts, [
    "next turn",
    "1st turn",
    "2nd turn",
    "3rd turn",
    "4th turn",
    "5th turn",
  ]);
  assert.match(
    gearFacts.Gauss.effect,
    new RegExp(readyText({ cooldown: kitStats.Gauss.warmup })),
  );
});
