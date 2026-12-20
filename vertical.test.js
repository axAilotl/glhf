import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LAYERS,
  path,
  same,
  has,
  floorOf,
  distance,
  terrain,
} from "./board.js";
import { bots, difficulties, landsSafely, unlockedBot } from "./catalog.js";
import { launch, step } from "./game.js";
import { seed, respond, clearLine } from "./patrol.js";
import { frames, normalizeTape, newCapture, appendCapture } from "./tape.js";
import { makeEvent, playEvent, startRun } from "./run.js";
import { passIfLate, nextDeadline } from "./room-clock.js";
import { publication } from "./publication.js";

function map(changes = {}) {
  return {
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    theme: "office",
    layout: "Custom",
    floors: 2,
    liveAI: false,
    start: [0, 10],
    packageAt: [11, 0, 1],
    dock: [14, 0],
    ramps: [[10, 8]],
    ...changes,
  };
}

test("both floors occupy independent cells and neither sight nor interaction passes through a ceiling", () => {
  const s = launch(map({ walls: [[0, 9, 1]], workers: [[0, 10, 1]] }));
  assert.deepEqual(step(s, "north").pos, [0, 9]);
  assert.throws(() => step(s, "help", [0, 10, 1]), /target/);
  assert.equal(clearLine([0, 10], [0, 10, 1]), false);
  assert.equal(clearLine([0, 10], [0, 8], s.walls), true);
  assert.equal(clearLine([0, 10, 1], [0, 8, 1], s.walls), false);
  assert.ok(!same([0, 0], [0, 0, 1]));
  assert.deepEqual(path([0, 0], [0, 0, 1], []), []);
  assert.deepEqual(path([0, 10], [0, 0, 1], [], map({ ramps: [] })), []);
  const patrol = seed({ ...s, workers: [], visitors: [[0, 10, 1]] });
  respond(patrol, false);
  assert.equal(patrol.threat, null);
  assert.ok(patrol.sight.every((p) => floorOf(p) === 1));
  assert.throws(() => step(patrol, "use", patrol.visitors[0]), /target/);
});

test("a connector takes one move and checks chassis and both landings", () => {
  for (const bot of bots)
    for (const kind of ["ramps", "elevators", "stairs", "ladders"]) {
      const first = launch(map({ bot, [kind]: [[0, 9]] }));
      assert.throws(() => step(first, "climb"), /Stand on/);
      const moved = step(first, "north");
      const s = moved.movesLeft ? moved : step(moved, "wait");
      const can =
        kind === "ladders"
          ? ["Otto", "Reboot"].includes(bot)
          : kind !== "stairs" || !["Dusty", "Overhead"].includes(bot);
      assert.equal(s.connector.allowed, can);
      if (!can) {
        assert.throws(() => step(s, "climb"), /chassis/);
        continue;
      }
      assert.throws(
        () => step({ ...s, visitors: [[0, 9, 1]] }, "climb"),
        /blocked/,
      );
      const top = step(s, "climb");
      assert.deepEqual(top.pos, [0, 9, 1]);
      assert.equal(top.movesLeft, s.movesLeft - 1);
      assert.equal(top.actionsLeft, 1);
      const again = top.movesLeft ? top : step(top, "wait");
      assert.deepEqual(step(again, "climb").pos, s.pos);
      assert.deepEqual(step(again, "east").pos, [1, 9, 1]);
    }
});

test("jetpack spends three charges on valid flights and never extends its three-tile reach", () => {
  let s = launch(
    map({
      utility: "Jetpack",
      gear: "Jetpack",
      crates: [[1, 10]],
      voids: [[2, 10, 1]],
    }),
  );
  for (const target of [
    [4, 10],
    [3, 10, 1],
    [1, 10],
    [0, 10],
    [0, 10, 2],
    [0, 10, 0],
  ])
    assert.throws(() => step(s, "use", target));
  assert.equal(s.jetCharges, 3);
  for (const target of [
    [3, 10],
    [1, 10, 1],
    [2, 10],
  ]) {
    assert.ok(has(s.exits, target));
    s = step(s, "use", target);
    assert.deepEqual(s.pos, target);
    assert.equal(s.jetCharges, 3 - s.turn);
    s = step(step(s, "swap"), "swap");
    s = step(s, "wait");
  }
  assert.deepEqual(s.exits, []);
  assert.throws(() => step(s, "use", [0, 9]), /empty/);
});

test("grapple and Portal travel both ways, respect solid landings, and retain recharge on swap", () => {
  for (const gear of ["Grapple", "Portal"]) {
    let s = launch(
      map({
        utility: gear,
        gear,
        walls: [[0, 9, 1]],
        voids: [[1, 10, 1]],
        crates: [[0, 8]],
      }),
    );
    assert.throws(() => step(s, "use", [0, 9, 1]));
    assert.throws(() => step(s, "use", [0, 8]));
    s = step(s, "use", [0, 10, 1]);
    assert.deepEqual(s.pos, [0, 10, 1]);
    assert.throws(
      () => step(step(step(step(s, "swap"), "swap"), "wait"), "use", [0, 10]),
      /recharging/,
    );
    while (s.cooldown) s = step(s, "wait");
    assert.deepEqual(step(s, "use", [0, 10]).pos, [0, 10]);
    if (gear === "Portal") assert.throws(() => step(s, "use", [1, 10]));
    else assert.deepEqual(step(s, "use", [2, 10]).pos, [2, 10]);
  }
});

test("falls cost one HP, except for tier two and hover. Unsafe landings and empty space are blocked", () => {
  for (const bot of bots) {
    const state = launch(
      map({
        bot,
        start: [3, 10, 1],
        voids: [
          [3, 9, 1],
          [4, 10, 1],
          [4, 10],
        ],
      }),
    );
    assert.throws(() => step(state, "east"), /Blocked/);
    assert.deepEqual(state.drops, [[3, 9]]);
    const landed = step(state, "north");
    assert.equal(landed.integrity, state.maxHP - (landsSafely(bot) ? 0 : 1));
    assert.deepEqual(landed.pos, [3, 9]);
    assert.equal(landed.jump.kind, "drop");
    if (!landsSafely(bot))
      assert.equal(step({ ...state, integrity: 1 }, "north").phase, "lost");
    assert.throws(
      () => step({ ...state, workers: [[3, 9]] }, "north"),
      /Blocked/,
    );
  }
});

test("Stampede flattens a Marshal on foot, from a ledge or by jetpack, without stacking", () => {
  for (const mode of ["walk", "fall", "fly"]) {
    const state = launch(
      map({
        bot: "Stampede",
        start: mode === "walk" ? [0, 10] : [0, 10, 1],
        voids: [[0, 9, 1]],
        gear: "Jetpack",
        utility: "Jetpack",
      }),
    );
    const target = [0, 9];
    const s = seed({ ...state, visitors: [target] });
    Object.assign(s.patrol[0], { tier: 3, hp: 5, maxHP: 5 });
    const landed =
      mode === "walk"
        ? step(s, "special", target)
        : mode === "fall"
          ? step(s, "north")
          : step(s, "use", target);
    assert.deepEqual(landed.pos, target);
    assert.equal(landed.cleared, 1);
    assert.equal(landed.integrity, s.maxHP);
    assert.equal(landed.patrol.length, 0);
    assert.equal(landed.visitors.length, 0);
    if (mode === "walk")
      assert.throws(() => step(step(landed, "wait"), "special"), /recharging/);
  }
});

test("delivery progression, unlimited built-in grapple and one factory reset", () => {
  for (const [i, bot] of ["Faxwell", "Reboot", "Stampede"].entries()) {
    assert.equal(unlockedBot(bot, i), false);
    assert.equal(unlockedBot(bot, i + 1), true);
  }
  let s = launch(
    map({ bot: "Faxwell", utility: "Jetpack", voids: [[1, 10, 1]] }),
  );
  for (let i = 0; i < 8; i++)
    s = step(step(s, "special", i % 2 ? [0, 10] : [0, 10, 1]), "wait");
  assert.equal(s.jetCharges, 3);
  const reboot = step(
    { ...launch(map({ bot: "Reboot" })), integrity: 1 },
    "special",
  );
  assert.equal(reboot.integrity, 4);
  assert.ok(reboot.shield);
  assert.throws(() => step(step(reboot, "wait"), "special"), /once/);
});

test("hard mode has more Marshals. All 24 picketers respect floor limits and route via connectors", () => {
  const populations = [];
  for (const difficulty of difficulties) {
    let s = launch({ layout: "Skywalk", difficulty, count: 24 });
    populations.push(s.patrol.filter((u) => u.tier === 3).length);
    let climbs = 0;
    for (let i = 0; i < 12 && s.phase === "playing"; i++) {
      const before = s;
      s = step(s, "wait", undefined, { order: "cutoff" });
      const blocked = [...terrain(s), ...s.workers, s.pos, s.parcel, s.dock];
      assert.equal(new Set(s.visitors.map(String)).size, 24);
      s.visitors.forEach((tile, j) => {
        assert.ok(!has(blocked, tile));
        const old = before.visitors[j];
        assert.ok(distance(tile, old) <= 1);
        if (floorOf(tile) !== floorOf(old)) climbs++;
      });
    }
    assert.ok(climbs);
  }
  assert.deepEqual(populations, [3, 8, 12]);
});

test("an agent timeout spends leftover moves once. Chat, partial movement and swaps cannot stall the clock", () => {
  const s = { ...startRun(map()), deadline: 16000, revision: 4 };
  const partial = playEvent(
    s,
    makeEvent(s, "play", { action: "east" }, "Agent"),
  );
  for (const [action, args] of [
    ["say", { text: "Just a minute" }],
    ["play", { action: "swap" }],
  ]) {
    const next = playEvent(partial, makeEvent(partial, action, args, "Agent"));
    assert.equal(nextDeadline(partial, next, "Agent", action, 15000), 16000);
  }
  assert.equal(nextDeadline(s, partial, "Agent", "play", 12000), 16000);
  assert.equal(nextDeadline(s, partial, "Human", "play", 12000), null);
  assert.equal(passIfLate(partial, 15999), partial);
  const passed = passIfLate(partial, 16000);
  assert.equal(passed.turn, 2);
  assert.equal(passed.revision, 5);
  assert.equal(passed.deadline, 36000);
  assert.equal(passIfLate(passed, 31000), passed);
  assert.equal(passIfLate(passed, 35999), passed);
  assert.equal(passed.lastEvent.actor, "Clock");
  assert.equal(passed.lastEvent.director, undefined);
  assert.equal(passIfLate(passed, 16000), passed);
});

test("a shared tape retains upper-floor targets, jumps, picketers, charges and clock events", () => {
  let s = startRun(
    map({
      bot: "Faxwell",
      utility: "Jetpack",
      gear: "Jetpack",
      spawns: [[7, 6, 1]],
      voids: [[0, 10, 1]],
    }),
  );
  const tape = newCapture(s);
  for (const [action, target] of [
    ["special", [1, 10, 1]],
    ["wait"],
    ["use", [1, 10]],
  ]) {
    s = playEvent(s, makeEvent(s, "play", { action, target }, "Agent"));
    appendCapture(tape, s);
  }
  s = passIfLate({ ...s, deadline: 1000, revision: 3 }, 1000);
  appendCapture(tape, s);
  const { data } = publication("replay", {
    data: JSON.parse(JSON.stringify(tape)),
    title: "Air mail",
  });
  const states = frames(normalizeTape(data));
  assert.deepEqual(states[1].pos, [1, 10, 1]);
  assert.equal(states[1].jump.kind, "Grapple");
  assert.deepEqual(states[1].jump.path, [
    [0, 10, 1],
    [1, 10, 1],
  ]);
  assert.equal(states[1].actionsLeft, 0);
  assert.equal(states[2].actionsLeft, 1);
  assert.equal(states[3].jump.kind, "Jetpack");
  assert.deepEqual(states[3].jump.path, [
    [0, 10, 1],
    [0, 10],
    [1, 10],
  ]);
  assert.equal(states[3].jetCharges, 2);
  assert.equal(states[4].lastEvent.actor, "Clock");
  assert.deepEqual(states[4].visitors, s.visitors);
});

// Real Ghost deliveries on the two floors, including service bots.
// C takes a connector, B uses a box, period waits.
const runs = [
  [
    "Parcel Heights",
    14,
    "Dusty",
    "ENN.CWS.SEE.NEE.NNN.NWE.SEE.ENS.NNS.NNW.NNN.EBE.E.SE.CEN.EES.SSS.SSW.SS",
  ],
  [
    "Cubicle Farm",
    14,
    "Dusty",
    "NNN.EEE.EEN.NNN.NE.ENS.NE.ESS.SW.SSE.S.WWS.SSE.EEN.NE.ESC.WWNB.NE",
  ],
  [
    "Dune Crossing",
    14,
    "Dusty",
    "EE.ENS.NS.N.E.E.EES.EEN.NEE.ENS.WWW.NWW.WSS.WWW.NN.CNN.NNW.W",
  ],
  [
    "Skywalk",
    14,
    "Dusty",
    "EE.NNS.EE.WWN.CEE.ESS.EEE.ENE.ENN.NN.N.WW.WSS.EWN.NEE.ENN.WN.NSBE..NE.CWW.WWS.SWW.WNN.WWW.WS.SSS.E",
  ],
  [
    "Parcel Heights",
    24,
    "Biscuit",
    "EEEN.NNNN.NNC.SSBE.SEEW.EEN.NSNS.NNEE.NNE.CESS.SSBW.WSS.SEEE",
    3,
  ],
  [
    "Cubicle Farm",
    24,
    "Biscuit",
    "NNNE.EEEW.EENN.NNN.WN.NSNS.SEEE.NS.NEES.CEE.SB.......E.E.SSN.SWSS.W",
    3,
  ],
  [
    "Dune Crossing",
    24,
    "Biscuit",
    "EEEE..NWEW...EE.ENNS.ES.NNS.NEES.EES.NEN.SWWW.SSW.W.N.WEWE.NNE.WWNW.NNNN.CNEE.NSW..WSSS.WE.WE.WWEE.WSBN.WNWW",
    3,
  ],
  [
    "Skywalk",
    24,
    "Biscuit",
    "EENN..SEE.E.NNS.NSNS.NNS.NS.NNS.NEEN.SW.ENS.N.ENE.WN..CEE.ESSW.WWSS..EWNN.NSNS.NSNS.NNCW.W.W.W.BSWWS",
    3,
  ],
  [
    "Timberline",
    14,
    "Dusty",
    "NNNN.NNNN.NEC.NE.SSE.E.EENSBWWS...CEEE.SSEE.NEES.EEES....SSS",
  ],
  [
    "Timberline",
    24,
    "Biscuit",
    "EEEEN.NNNNN.N..CNWWN.NWEEBEE..E.SNWW.SSS.CEEES.SEEN.EESES.SSESE",
    3,
  ],
  [
    "Assembly Line",
    14,
    "Dusty",
    "NNNN.NNE.EEEE.EEE.EEEE.SSSS.SNNW.WWWN.WWSS.SEE.WEEW.WWWW.NNWW.WWNN.SSCN.NNNEB..WNNN",
  ],
  [
    "Assembly Line",
    24,
    "Biscuit",
    "ENEEE.WWWWS.NNNEE.EENEE.EEESE.EENNN.SSSS.SNNNN.NWWWN.NWWWW.WSSWW.WWEWS.SSCNN.NNNNN",
    3,
  ],
  [
    "Terminal B",
    14,
    "Dusty",
    "..EEN.EEEE.WWWN.NNEE.EENN.NWWN.CENE.EENE.WSSBSWSSE.ECSS.SEES",
  ],
  [
    "Terminal B",
    24,
    "Biscuit",
    "EEEN.NNCES.NWNNN.SSSCN.EEWWS.CNNNN.NNEEE.EEENE.WSWWN.WSWW.ESCEN.SSEEE.NNNEE.SSSS.SE.ESBE..SSWWS",
    3,
  ],
];
for (const [layout, count, bot, route, level = 1] of runs)
  test(
    layout + " has a peaceful Ghost route with " + count + " picketers",
    () => {
      let s = launch({
        bot,
        layout,
        count,
        level,
        goal: "Ghost",
        liveAI: false,
      });
      assert.equal(s.drones.length, 3);
      for (const letter of route) {
        s = step(
          s,
          {
            N: "north",
            S: "south",
            E: "east",
            W: "west",
            B: "box",
            C: "climb",
            ".": "wait",
          }[letter],
        );
      }
      assert.equal(s.phase, "won");
      assert.equal(s.alarms, 0);
      assert.equal(s.integrity, s.maxHP);
      assert.equal(s.used + s.cleared, 0);
    },
  );
