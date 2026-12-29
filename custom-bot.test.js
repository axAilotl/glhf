// Tier 3: a custom chassis, kept as Custom:<motion>:<size>:<armor>.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generator, makeArena, recipes } from "./arenas.js";
import { CONNECTORS, canRide, floorOf, has, same } from "./board.js";
import { arenaGraph } from "./board-size.js";
import {
  bots,
  chassis,
  chassisTier,
  landsSafely,
  resistsPush,
  shoveRule,
  soloTools,
  stats,
  utilities,
  weapons,
} from "./catalog.js";
import {
  chassisProblem,
  clashes,
  requireFree,
  tierLimit,
} from "./crew-rules.js";
import {
  armors,
  buildProblem,
  chassisLabel,
  chassisOf,
  chassisSizes,
  customBots,
  customKey,
  customProblem,
  driveOf,
  isCustom,
  motions,
  sizeOf,
} from "./drives.js";
import { setup } from "./game.js";
import { botDetails, kitChoices, requireKit } from "./gear-facts.js";
import { drive } from "./ground.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { routes } from "./match-movement.js";
import { matchGear } from "./match-effects.js";
import { courierStats, specialAction, stompDamage } from "./match-kit.js";
import { returnTiles } from "./match-return.js";
import {
  applyFrame,
  frameDelta,
  matchFrames,
  matchTape,
  normalizeMatchTape,
} from "./match-tape.js";
import { pushPlan } from "./match-world.js";
import { grandPace } from "./movement-budget.js";
import { rosterFor, turnOrder } from "./roster.js";
import { kindOf, priceArena } from "./route-budget.js";
import { match } from "./test-room.js";

// The plan's table, written out: HP and walk of every legal build.
const table = `
wheels:small:none 3 6
wheels:small:light 5 5
wheels:medium:none 5 5
wheels:medium:light 7 4
wheels:medium:heavy 9 3
wheels:large:none 7 4
wheels:large:light 9 3
rover:small:none 2 6
rover:small:light 4 5
rover:medium:none 4 5
rover:medium:light 6 4
rover:medium:heavy 8 3
rover:large:none 6 4
rover:large:light 8 3
rover:large:heavy 10 2
quad:small:none 4 5
quad:small:light 6 4
quad:medium:none 6 4
quad:medium:light 8 3
quad:medium:heavy 10 2
quad:large:none 8 3
quad:large:light 10 2
spider:small:light 2 5
spider:medium:none 2 5
spider:medium:light 4 4
spider:large:none 4 4
spider:large:light 6 3
biped:small:none 4 5
biped:small:light 6 4
biped:medium:none 6 4
biped:medium:light 8 3
biped:medium:heavy 10 2
biped:large:none 8 3
biped:large:light 10 2
treads:small:none 5 4
treads:small:light 7 3
treads:medium:none 7 3
treads:medium:light 9 2
treads:large:none 9 2
hover:small:none 2 5
hover:small:light 4 4
hover:medium:none 4 4
hover:medium:light 6 3
hover:medium:heavy 8 2
hover:large:none 6 3
hover:large:light 8 2
heavy-biped:medium:none 7 3
heavy-biped:medium:light 9 2
heavy-biped:large:none 9 2`
  .trim()
  .split("\n")
  .map((row) => row.split(" "));
const every = Object.keys(motions).flatMap((motion) =>
  Object.keys(chassisSizes).flatMap((size) =>
    Object.keys(armors).map((armor) => ({ motion, size, armor })),
  ),
);
// Rubble cost, whether belts carry it, connectors and the stock chassis that
// can cross the same ground.
const lifts = ["elevators", "ramps"];
const travel = {
  wheels: [2, true, lifts, "Dusty"],
  rover: [1, false, lifts, "Overhead"],
  quad: [1, true, [...lifts, "stairs"], "Biscuit"],
  spider: [1, false, [...lifts, "stairs"], "Biscuit"],
  biped: [2, true, CONNECTORS, "Otto"],
  treads: [1, false, [...lifts, "stairs"], "Biscuit"],
  hover: [1, false, lifts, "Overhead"],
  "heavy-biped": [1, true, [...lifts, "stairs"], "Biscuit"],
};
const player = (id, i, more) => ({
  id,
  team: id[0],
  bot: bots[i % bots.length],
  name: "Player " + id,
  weapon: weapons[i % weapons.length],
  utility: utilities[i % utilities.length],
  control: "Agent",
  ...more,
});
const courier = (s, id) => s.seats.find((a) => a.id === id);

test("the option ids and their order are frozen, and 49 builds are legal", () => {
  assert.deepEqual(Object.keys(motions), [
    "wheels",
    "rover",
    "quad",
    "spider",
    "biped",
    "treads",
    "hover",
    "heavy-biped",
  ]);
  assert.deepEqual(Object.keys(chassisSizes), ["small", "medium", "large"]);
  assert.deepEqual(Object.keys(armors), ["none", "light", "heavy"]);
  assert.deepEqual(
    customBots,
    table.map(([key]) => "Custom:" + key),
  );
  assert.equal(customBots.length, 49);
});

test("every legal build has the numbers and traits of its parts", () => {
  for (const [key, hp, walk] of table) {
    const bot = "Custom:" + key;
    const [motion, size, armor] = key.split(":");
    assert.equal(customKey({ motion, size, armor }), bot);
    assert.equal(customProblem(bot), null);
    assert.deepEqual(courierStats(bot), { maxHP: +hp, maxMoves: +walk }, bot);
    assert.equal(
      courierStats(bot, { movementVersion: 2 }).maxMoves,
      +walk + grandPace,
    );
    assert.equal(stats(bot).maxMoves, +walk);
    assert.equal(chassisTier(bot), 3);
    assert.equal(chassisLabel(bot), "Custom");
    assert.equal(chassisOf(bot).size, size);
    const share = { small: 1, medium: 0.75, large: 0.5 }[size];
    assert.equal(stompDamage(bot), Math.floor(hp * share));

    const [rubble, belts, links, kind] = travel[motion];
    assert.equal(drive(bot).rubble, rubble, bot);
    assert.equal(drive(bot).belts, belts, bot);
    assert.equal(drive(bot).slide ?? 1, motion === "hover" ? 2 : 1);
    assert.deepEqual(
      CONNECTORS.filter((k) => canRide(bot, k)),
      links,
    );
    assert.equal(kindOf(bot), kind);
    assert.equal(landsSafely(bot), motion === "hover", bot);
    const heavy = motion === "heavy-biped";
    for (const rank of [1, 2, 3]) assert.equal(resistsPush(bot, rank), heavy);
    assert.equal(!!shoveRule(bot), heavy);
    assert.equal(specialAction(bot), motion === "spider" ? "jump" : undefined);
    assert.match(
      botDetails(bot),
      new RegExp(`^Tier 3, ${hp} HP, walk ${walk}`),
    );
    assert.doesNotMatch(botDetails(bot), /undefined|NaN/);
    const kit = { bot, weapon: "Glock", utility: "Bubble" };
    assert.deepEqual(requireKit(kit), kit);
  }
});

test("every other build is refused with its reasons", () => {
  const refused = every.filter(buildProblem);
  assert.equal(refused.length, every.length - 49);
  const why = (motion, size, armor) => buildProblem({ motion, size, armor });
  for (const { motion, size, armor } of refused) {
    const reason = why(motion, size, armor);
    assert.throws(() => customKey({ motion, size, armor }), {
      message: reason,
    });
    const bot = `Custom:${motion}:${size}:${armor}`;
    assert.equal(chassisOf(bot), undefined);
    assert.equal(customProblem(bot), reason);
    assert.throws(
      () => requireKit({ bot, weapon: "Glock", utility: "Bubble" }),
      ({ message }) => message.includes(reason),
    );
  }
  for (const { motion } of every)
    assert.match(
      why(motion, "small", "heavy"),
      /A small chassis cannot take heavy armor\./,
    );
  assert.equal(
    why("spider", "large", "heavy"),
    "Spider motion cannot take heavy armor.",
  );
  assert.equal(
    why("heavy-biped", "small", "none"),
    "Heavy biped motion does not fit a small chassis.",
  );
  assert.equal(
    why("spider", "small", "none"),
    "A small chassis with spider motion and no armor has 0 HP. The least is 2.",
  );
  assert.match(why("quad", "large", "heavy"), /has 12 HP\. The most is 10\./);
  assert.equal(
    why("hover", "large", "heavy"),
    "A large chassis with hover motion and heavy armor has a walk of 1. The least is 2.",
  );
  assert.equal(
    why("jet", "tiny", "gold"),
    `Choose motion from ${Object.keys(motions).join(", ")}. Choose size from small, medium, large. Choose armor from none, light, heavy.`,
  );
  assert.throws(() => customKey(), /Choose motion from/);
});

test("a match seats a legal build and no other", () => {
  const board = makeArena({ mode: "hill", seed: 3 });
  const seats = (bot) => [player("A1", 0, { bot }), player("B1", 1)];
  for (const bot of customBots)
    assert.equal(createMatch(board, seats(bot)).seats[0].bot, bot);
  for (const bot of [
    "Custom",
    "Custom:wheels:small:heavy",
    "custom:wheels:small:none",
    "constructor",
  ])
    assert.throws(() => createMatch(board, seats(bot)), {
      message: "Invalid courier kit.",
    });
});

test("only the canonical spelling is a chassis", () => {
  const good = customBots[0];
  for (const bot of [
    "Custom",
    "Custom:",
    "Custom:wheels",
    "Custom:wheels:small",
    "Custom:small:wheels:none",
    "Custom:wheels:small:none:",
    "Custom:wheels:small:none:none",
    "Custom:Wheels:small:none",
    "Custom:wheels:small:None",
    "Custom:heavy biped:large:none",
    "Custom:toString:small:none",
    "custom:wheels:small:none",
    " " + good,
    good + " ",
    "constructor",
    "__proto__",
    "toString",
    "",
    null,
    undefined,
    3,
    ["Dusty"],
    [good],
  ]) {
    assert.equal(chassisOf(bot), undefined, String(bot));
    assert.throws(
      () => requireKit({ bot, weapon: "Glock", utility: "Bubble" }),
      /Missing or unknown: bot\./,
    );
    if (typeof bot === "string" && /^custom/i.test(bot))
      assert.ok(customProblem(bot), bot);
    else assert.equal(customProblem(bot), null);
  }
  assert.match(
    customProblem("Custom"),
    /^Write a custom chassis as Custom:<motion>:<size>:<armor>, such as Custom:wheels:small:none\. Choose motion/,
  );
});

test("custom chassis stay out of every list of stock names, and a mission takes them by key", () => {
  for (const list of [
    bots,
    Object.keys(chassis),
    Object.keys(sizeOf),
    Object.keys(driveOf),
    kitChoices.bot.values,
    soloTools,
  ])
    assert.ok(!list.some((name) => /custom/i.test(name)));
  for (const bot of bots) {
    assert.ok(!isCustom(bot));
    assert.equal(chassisLabel(bot), bot);
  }
  assert.equal(setup({ bot: customBots[0] }).bot, customBots[0]);
  assert.equal(setup({ bot: "Custom:wheels:small:heavy" }).bot, "Dusty");
});

test("a custom chassis walks the graph of a stock one that maps already prove", () => {
  const seen = { rubble: 0, stairs: 0, ladders: 0, teamRamps: 0 };
  for (const mode of ["hill", "dom", "ctf"])
    for (const recipe of Object.keys(recipes).filter((name) =>
      recipes[name].modes.includes(mode),
    )) {
      const board = makeArena({
        mode,
        recipe,
        seed: 1,
        size: "grand",
        generatorVersion: generator,
      });
      for (const key of Object.keys(seen))
        seen[key] += Number(!!Object.values(board[key] ?? {}).length);
      const graphs = new Map();
      const graph = (bot, team) => {
        const key = bot + team;
        if (!graphs.has(key)) graphs.set(key, arenaGraph(board, bot, [], team));
        return graphs.get(key);
      };
      for (const bot of customBots)
        for (const team of ["A", "B"]) {
          const { edges, closed, cost } = arenaGraph(board, bot, [], team);
          const stock = graph(kindOf(bot), team);
          assert.deepEqual(
            { edges, closed, cost },
            { edges: stock.edges, closed: stock.closed, cost: stock.cost },
            [recipe, bot].join(" "),
          );
        }
      assert.deepEqual(Object.keys(priceArena(board).byBot), bots);
    }
  assert.ok(Object.values(seen).every(Boolean), JSON.stringify(seen));
});

test("a side has one custom chassis, which counts towards the Tier 2 limit", () => {
  const [one, two] = [customBots[0], customBots[20]];
  const mates = [{ seat: "A1", bot: one, weapon: "Glock" }];
  for (const limit of [null, 1, 2])
    for (const bot of [one, two])
      assert.equal(
        chassisProblem(bot, mates, limit),
        "A1 already has a custom chassis. Each side fields at most one Tier 3 chassis.",
      );
  assert.equal(chassisProblem("Reboot", mates, null), null);
  assert.equal(chassisProblem("Reboot", mates, 2), null);
  assert.equal(chassisProblem("Otto", mates, 1), null);
  assert.equal(
    chassisProblem("Reboot", mates, 1),
    "Each side fields at most 1 Tier 2 chassis in this format. A1 has Custom. A custom chassis counts as one.",
  );
  const tier2 = [{ seat: "A2", bot: "Reboot", weapon: "Arc" }];
  assert.equal(
    chassisProblem(one, tier2, 1),
    "Each side fields at most 1 Tier 2 chassis in this format. A2 has Reboot. A custom chassis counts as one.",
  );
  assert.equal(chassisProblem(one, tier2, 2), null);
  assert.throws(
    () => requireFree({ bot: two, weapon: "Arc" }, mates),
    /at most one Tier 3 chassis\. You can take Dusty/,
  );
  const side = [one, two, "Reboot"].map((bot, i) => ({
    seat: "A" + (i + 1),
    bot,
    weapon: weapons[i],
  }));
  assert.deepEqual(
    clashes(side, 1).map((p) => p.seat),
    ["A2", "A3"],
  );
  // Everyone in a rumble is alone on their side.
  for (let n = 2; n <= 12; n++) assert.equal(tierLimit("rumble", n), null);
  assert.equal(aloneProblem({ bot: one, weapon: "Gauss" }), null);
  assert.deepEqual(
    [1, 2, 3].map((n) => tierLimit("hill", n)),
    [1, 1, 2],
  );
});
const aloneProblem = ({ bot }) =>
  chassisProblem(bot, [], tierLimit("rumble", 12));

// A room on an empty floor whose A1 brings the kit through the lobby.
const arena = (kit, stage, mode = "hill") =>
  match(mode, kit, (s, seats) => {
    seats.A1.pos = [5, 5];
    seats.B1.pos = [9, 9];
    for (const [id, a] of Object.entries(seats))
      if (id[1] !== "1") a.pos = id[0] === "A" ? [1, 1] : [1, 9];
    stage?.(s, seats);
  });

test("a spider leaps over what a Jetpack clears, on its own floor only", () => {
  const spider = "Custom:spider:medium:light";
  const m = arena({ bot: spider }, (s) => {
    s.crates = [[6, 5]];
    s.crateHP = [3];
    s.board = {
      ...s.board,
      walls: [[5, 4]],
      voids: [
        [4, 5],
        [5, 5, 1],
        [6, 5, 1],
      ],
    };
  });
  const { targets } = matchOptions(m.room.state);
  assert.ok(has(targets.jump, [7, 5]), "over a crate");
  assert.ok(has(targets.jump, [3, 5]), "over a gap");
  assert.ok(has(targets.jump, [8, 5]), "three tiles");
  assert.ok(!has(targets.jump, [9, 5]), "not four");
  assert.ok(!has(targets.jump, [6, 5]), "not onto a crate");
  assert.ok(!has(targets.jump, [4, 5]), "not into a gap");
  assert.ok(!has(targets.jump, [5, 3]), "not through a wall");
  assert.ok(targets.jump.every((p) => floorOf(p) === 0));
  // Overhead takes the opening above from the same tile.
  const o = arena({ bot: "Overhead" }, (s) => {
    s.board = { ...s.board, voids: m.room.state.board.voids };
  });
  assert.ok(matchOptions(o.room.state).targets.jump.some(floorOf));

  const [before, after] = m.play("jump", [7, 5]);
  const a = courier(after, "A1");
  assert.deepEqual(a.pos, [7, 5]);
  assert.deepEqual(a.cooldowns, { leap: 3 });
  assert.equal(a.actionsLeft, 0);
  assert.equal(a.movesLeft, a.maxMoves, "the walk is still there");
  const [flight] = matchGear(before, after);
  assert.deepEqual([flight.kind, flight.special], ["Jetpack", true]);
  assert.equal(flight.path.length, 2);
  // The same recharge as Overhead's jump.
  const ready = [];
  for (let turn = 0; turn < 4; turn++) {
    do m.play("wait");
    while (m.last.activeSeat !== "A1");
    const { targets, unavailable } = matchOptions(m.room.state);
    ready.push(!!targets.jump);
    if (!targets.jump) assert.match(unavailable.jump, /^Leap cooldown \d$/);
  }
  assert.deepEqual(ready, [false, false, true, true]);
});

test("a spider upstairs stays upstairs and never lands on a unit", () => {
  const m = arena({ bot: "Custom:spider:large:none" }, (s, { A1, B1 }) => {
    s.board = { ...s.board, voids: [[6, 5, 1]] };
    A1.pos = [5, 5, 1];
    B1.pos = [5, 7, 1];
  });
  const { jump } = matchOptions(m.room.state).targets;
  assert.ok(jump.length && jump.every((p) => floorOf(p) === 1));
  assert.ok(has(jump, [7, 5, 1]), "over the opening");
  assert.ok(!has(jump, [5, 7, 1]));
});

test("a heavy biped cannot be shoved, but can be swapped and stomped", () => {
  const bot = "Custom:heavy-biped:large:none";
  const m = arena({ utility: "Transpose" }, (s, { A1, B1 }) => {
    A1.bot = "Stampede";
    Object.assign(B1, { bot, pos: [6, 5], hp: 9, maxHP: 9 });
  });
  const s = m.room.state;
  assert.equal(pushPlan(s, [6, 5], [1, 0]), undefined);
  const { targets } = matchOptions(s);
  assert.equal(targets.shove, undefined);
  assert.ok(has(targets.use_utility, [6, 5]));
  assert.ok(has(targets.trample, [6, 5]));
  const [, after] = m.play("trample", [6, 5]);
  assert.equal(courier(after, "B1").hp, 9 - stompDamage(bot));
  // Any other custom chassis moves, and a hovering one slides on.
  for (const [motion, x] of [
    ["quad", 7],
    ["hover", 8],
  ]) {
    const n = arena({}, (s, { B1 }) => {
      Object.assign(B1, { bot: `Custom:${motion}:small:light`, pos: [6, 5] });
    });
    const [, shoved] = n.play("shove", [6, 5]);
    assert.deepEqual(courier(shoved, "B1").pos, [x, 5], motion);
  }
});

test("a custom chassis comes back at the pace its return tiles were placed for", () => {
  // The quickest build of each motion, one more move on these boards.
  const quickest = Object.keys(motions).map((motion) =>
    customBots
      .filter((bot) => chassisOf(bot).motion === motion)
      .reduce((a, b) => (chassisOf(b).moves > chassisOf(a).moves ? b : a)),
  );
  const pace = { wheels: 6, biped: 3 };
  const boards = ["hill", "dom"].flatMap((mode) =>
    Object.keys(recipes)
      .filter((name) => recipes[name].modes.includes(mode))
      .map((recipe) =>
        makeArena({
          mode,
          recipe,
          seed: 3,
          size: "grand",
          generatorVersion: generator,
        }),
      ),
  );
  let checked = 0,
    capped = 0;
  for (const board of boards) {
    const start = createMatch(board, rosterFor("hill", 3).map(player), "A");
    const windows =
      board.mode === "hill" ? board.schedule.map((w) => w.start) : [1];
    for (const [set, round] of windows.entries())
      for (const [i, bot] of quickest.flatMap((bot) =>
        [1, 2, 3, 4, 5].map((i) => [i, bot]),
      )) {
        const s = structuredClone(start);
        const order = turnOrder(board.mode, 6, "A", round);
        const next = order[i];
        Object.assign(s, {
          round,
          activeSeat: order[i - 1],
          turnIndex: (round - 1) * 6 + i,
        });
        if (board.mode === "hill") s.zoneIndex = set;
        const { maxHP, maxMoves } = courierStats(bot, board);
        Object.assign(courier(s, next), { bot, maxHP, maxMoves, hp: 0 });
        courier(s, next).pos = null;
        const back = playMatch(s, { action: "wait" }).at(-1);
        const a = courier(back, next);
        assert.equal(back.activeSeat, next);
        assert.equal(back.lastEvent.respawn, next);
        assert.deepEqual(a.pos, returnTiles(back, next[0])[next[1] - 1]);
        const { motion, moves } = chassisOf(bot);
        const limit = Math.min(moves, pace[motion] ?? 4) + grandPace;
        assert.equal(a.movesLeft, limit, bot);
        assert.equal(a.maxMoves, moves + grandPace);
        capped += a.movesLeft < a.maxMoves;
        if (same(a.pos, board.pads[next[0]][next[1] - 1])) continue;
        const paying =
          board.mode === "hill"
            ? board.zones.slice(Math.max(0, set - 1), set + 1)
            : board.zones;
        assert.ok(
          !routes(back).some((r) => paying.some((z) => has(z.tiles, r.to))),
          [board.recipe, board.mode, set, bot].join(" "),
        );
        checked++;
      }
  }
  assert.ok(
    checked > 500 && capped > 400,
    `${checked} returns, ${capped} capped`,
  );
  // Its next turn is a full one, and a board without return tiles has no cap.
  const plain = makeArena({ mode: "hill", seed: 3, size: "large" });
  const s = structuredClone(
    createMatch(plain, rosterFor("hill", 1).map(player), "A"),
  );
  Object.assign(courier(s, "B1"), {
    bot: "Custom:biped:small:none",
    maxHP: 4,
    maxMoves: 5,
    hp: 0,
    pos: null,
  });
  const back = playMatch(s, { action: "wait" }).at(-1);
  assert.equal(courier(back, "B1").movesLeft, 5);
});

test("all 49 builds play, record, normalize and replay", () => {
  const played = new Set();
  let x = 7;
  const random = () => (x = (x * 48271) % 2147483647) / 2147483647;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const leaps = new Set();
  for (let n = 0; n < customBots.length; n += 6) {
    const board = makeArena({ mode: "hill", seed: 3 + n, size: "large" });
    const seats = rosterFor("hill", 3).map((id, i) =>
      player(id, i + n, { bot: customBots[(n + i) % customBots.length] }),
    );
    let s = { ...createMatch(board, seats, "A"), seq: 0 };
    const states = [s],
      entries = [{ delta: frameDelta(null, s) }];
    while (s.phase === "playing") {
      const { targets, routes: walks } = matchOptions(s);
      const acts = Object.keys(targets).filter((k) => k !== "swap");
      // Enough of a game, then wait for its end.
      const over = states.length > 60;
      const action = over ? "wait" : targets.jump ? "jump" : pick(acts);
      const route = !over && random() < 0.5 && walks.length && pick(walks);
      const frames = playMatch(
        s,
        route
          ? {
              action: "move_path",
              steps: route.steps,
              allowSprint: route.allowSprint,
            }
          : { action, target: pick(targets[action]) },
        undefined,
        false,
        (sides) => 1 + Math.floor(random() * sides),
      );
      for (const next of frames) {
        const { round, turnIndex } = s;
        const seq = s.seq + 1;
        Object.assign(next.lastEvent, { seq, round, turnIndex, remaining: 0 });
        next.seq = seq;
        if (next.lastEvent.action === "jump")
          leaps.add(courier(s, s.activeSeat).bot);
        const delta = frameDelta(s, next);
        assert.deepEqual(
          applyFrame(s, delta, next.lastEvent).seats,
          next.seats,
        );
        entries.push({ delta, event: next.lastEvent });
        states.push((s = next));
      }
    }
    const tape = matchTape(
      {
        state: s,
        runId: "0".repeat(32),
        created: 0,
        brief: "",
        opener: "A",
        comms: [],
      },
      entries,
    );
    const saved = normalizeMatchTape(JSON.parse(JSON.stringify(tape)));
    const frames = [...matchFrames(saved)];
    assert.equal(frames.length, states.length);
    for (const [i, frame] of frames.entries())
      assert.deepEqual(
        frame.seats.map(({ bot, pos, hp, cooldowns }) => [
          bot,
          pos,
          hp,
          cooldowns,
        ]),
        states[i].seats.map(({ bot, pos, hp, cooldowns }) => [
          bot,
          pos,
          hp,
          cooldowns,
        ]),
      );
    for (const { bot } of seats) played.add(bot);
    const forged = JSON.parse(JSON.stringify(tape));
    forged.deltas[0].seats[0].bot = "Custom:wheels:large:heavy";
    assert.throws(() => normalizeMatchTape(forged));
  }
  assert.equal(played.size, 49);
  assert.ok(leaps.size > 1);
});

test("rules read a chassis through its facts, not its name", () => {
  // Texts and lists of names are fine. A comparison with one name is not.
  for (const file of [
    "match-actions.js",
    "match-stomp.js",
    "match-movement.js",
    "match-effects.js",
    "match-world.js",
    "match.js",
    "match-screen.js",
    "field-guide.js",
  ]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const bot of bots)
      assert.ok(!text.includes(`== "${bot}"`), `${file} asks for ${bot}`);
  }
});
