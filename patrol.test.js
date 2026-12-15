import test from "node:test";
import assert from "node:assert/strict";
import { launch, setup, step } from "./game.js";
import { maps, has, distance } from "./board.js";
import {
  clearLine,
  vision,
  refresh,
  resolveShove,
  respond,
  seed,
} from "./patrol.js";

function arena(visitors, overrides = {}) {
  const s = launch(setup({ count: 0 }));
  return seed({
    ...s,
    workers: [],
    workerHP: [],
    walls: [],
    voids: [],
    crates: [],
    visitors,
    ...overrides,
  });
}

test("tiers vary in integrity, reach and width; solid terrain clips every sightline", () => {
  const s = arena([
    [5, 1],
    [7, 1],
    [9, 1],
  ]);
  assert.deepEqual(
    s.patrol.map((u) => [u.tier, u.hp, u.maxHP]),
    [
      [1, 2, 2],
      [2, 3, 3],
      [3, 5, 5],
    ],
  );
  const visible = (tier, obstructions = {}) =>
    vision({
      ...s,
      visitors: [[7, 1]],
      patrol: [{ face: 0, tier }],
      ...obstructions,
    });
  assert.deepEqual(visible(1), [
    [7, 2],
    [7, 3],
    [7, 4],
    [7, 5],
  ]);
  assert.equal(visible(2).length, 6);
  const cone = visible(3);
  assert.equal(cone.length, 9);
  assert.ok(has(cone, [5, 4]) && has(cone, [9, 4]) && !has(cone, [7, 5]));
  for (const layer of ["walls", "voids", "crates"]) {
    const blocked = { [layer]: [[7, 3]] };
    assert.deepEqual(visible(2, blocked), [[7, 2]]);
    assert.ok(!has(visible(3, blocked), [7, 4]));
  }
});

test("tool and patrol rays cannot cut diagonally between blocked cells", () => {
  for (const [a, b] of [
    [
      [1, 1],
      [3, 3],
    ],
    [
      [3, 3],
      [1, 1],
    ],
  ]) {
    assert.ok(clearLine(a, b, [b]));
    assert.equal(clearLine(a, b, [[1, 2]]), false);
    assert.equal(clearLine(a, b, [[2, 1]]), false);
    assert.equal(clearLine(a, b, [[2, 2]]), false);
    assert.ok(clearLine(a, b, [[3, 1]]));
  }
});

test("quiet predictions do not advance worker damage, patrol or stun timers", () => {
  const s = arena(
    [
      [3, 3],
      [7, 7],
    ],
    { workers: [[3, 4]], workerHP: [4] },
  );
  s.patrol[1].stun = 2;
  respond(s, false);
  const state = structuredClone(s);
  refresh(s);
  refresh(s);
  assert.deepEqual(s, state);
  assert.deepEqual(s.workerHP, [4]);
  assert.equal(s.patrol[1].stun, 1);
  respond(s, false);
  assert.deepEqual(s.workerHP, [3]);
  assert.deepEqual(s.visitors, state.nextVisitors);
  assert.deepEqual(s.sight, state.nextSight);
  assert.equal(s.patrol[1].stun, 0);
  assert.deepEqual(s.workerEvents, [{ id: 0, at: [3, 4], hp: 3, lost: false }]);
});

test("an alarm draws an aggressor off the worker; unattended workers eventually leave", () => {
  const s = arena([[3, 3]], { workers: [[3, 4]], workerHP: [4] });
  respond(s, false);
  respond(s, true);
  assert.equal(s.patrol[0].mode, "pursue");
  assert.deepEqual(s.workerHP, [4]);
  assert.deepEqual(s.workerEvents, []);
  const unattended = arena([[3, 3]], { workers: [[3, 4]], workerHP: [4] });
  for (let i = 0; i < 8; i++) respond(unattended, false);
  assert.equal(unattended.workerEvents[0].lost, true);
  assert.deepEqual(unattended.workers, []);
  assert.deepEqual(unattended.workerHP, []);
  assert.equal(unattended.workersLost, 1);
  assert.equal(unattended.phase, "playing");
});

test("backup intercepts the objective while the nearest pursuer telegraphs a shove", () => {
  const s = arena(
    [
      [5, 3],
      [9, 7],
    ],
    { pos: [5, 5], parcel: [8, 2] },
  );
  respond(s, true);
  assert.deepEqual(
    s.patrol.map((u) => u.mode),
    ["pursue", "intercept"],
  );
  assert.deepEqual(s.threat, { id: 0, tile: [5, 5], source: [5, 4] });
  assert.equal(distance(s.visitors[1], s.parcel), 5);
  const dodged = structuredClone(s);
  dodged.pos = [6, 5];
  assert.equal(resolveShove(dodged), undefined);
  assert.equal(dodged.integrity, s.integrity);
  const distracted = structuredClone(s);
  distracted.patrol[0].stun = 2;
  assert.equal(resolveShove(distracted), undefined);
  assert.equal(distracted.integrity, s.integrity);
  s.crates = [[5, 6]];
  s.voids = [[4, 5]];
  s.workers = [[6, 5]];
  assert.match(resolveShove(s), /Pinned/);
  assert.deepEqual(s.pos, [5, 5]);
  assert.equal(s.integrity, s.maxHP - 1);
});

test("spawn protection and one-cell non-overlapping patrols on every stage", () => {
  for (const layout of maps) {
    let s = launch(setup({ layout, count: 12 }));
    assert.equal(s.visitors.length, 12);
    assert.ok(!s.sight.some((p) => distance(p, s.pos) <= 2));
    for (let i = 0; i < 20 && s.phase === "playing"; i++) {
      const before = s;
      s = step(s, "wait");
      const blocked = [
        ...s.voids,
        ...s.walls,
        ...s.crates,
        ...s.workers,
        s.pos,
        s.dock,
        s.parcel,
      ];
      assert.equal(new Set(s.visitors.map(String)).size, s.visitors.length);
      s.visitors.forEach((p, i) => {
        assert.ok(!has(blocked, p), layout + " picketer in blocked cell " + p);
        assert.ok(distance(p, before.visitors[i]) <= 1);
      });
    }
  }
});

// Witnesses run through the real engine, one legal input at a time.
// N/E/S/W are movement. A dot ends the round. No disguises, arm use or conversation.
const routes = {
  "Dock 01": [
    "NNNNEN.NE....WWNNNNSESSSEES.EE...EENNNEENNE...EE.EE",
    "NNNNEN...EN.WWNNN.NSSS.ESEE.ESEE.....ESNNNENENNEEEEE",
  ],
  Overflow: [
    "NNNNNENNNWNNEEEEESEENEEESE.EENE",
    "NNNNNENNNWNNEEEE...ESEENEEESEEENE",
  ],
  "Data Center": [
    "NNNNENNWNNNNSSSSEESEEEEEEENEENNNENEE",
    "NNNNENNWNNNNSSSSEESEEEEEE..ENE....ENENN....NEE",
  ],
  "Burger Borough": [
    "NNNNNEE.NNWNNNWEEEEE...SEEN.ESE.....ENEEE.E",
    "NNNNNE.ENNWNNNWESSS..EE..ENN.EN...SE..EN..S.EEEEE.....NE.E",
  ],
  "Dune Shift": [
    "NNNNNE.NE..NNWWNNEEESEE..E.NE..ESEENEEEE",
    "NNNN.N.ENEN..NEWW..WNNE.EE..SEEENE....ES..S.NEESEE....EENN",
  ],
};
const moves = { N: "north", S: "south", E: "east", W: "west", ".": "wait" };
for (const layout of Object.keys(routes))
  for (const count of [7, 12]) {
    test(
      layout + " has a clean Ghost route with " + count + " picketers",
      () => {
        let s = launch(
          setup({ layout, bot: "Dusty", level: 1, goal: "Ghost", count }),
        );
        for (const input of routes[layout][count === 7 ? 0 : 1]) {
          s = step(s, moves[input]);
          assert.ok(!s.alert && !s.suspicion && !s.seenThisRound && !s.threat);
        }
        assert.equal(s.phase, "won");
        assert.equal(s.integrity, s.maxHP);
        assert.equal(s.alarms, 0);
        assert.equal(s.used, 0);
        assert.equal(s.cover, 0);
        assert.equal(s.cleared, 0);
      },
    );
  }

// Tread L1, Biscuit L1 and Biscuit L3 exercise one, three and four moves
// per round at maximum population. Brief suspicion is legal in Ghost mode.
const mobilityRoutes = {
  "Dock 01": [
    "NNNNENEWNNNNNWESSS.SESE..ESNEE..EWENE.NNENNEEEEE",
    "NNNNENNNNNW.NS..SS.S..EESEEEE....ENNEENNNEE....EEE",
    "NNNNENNNNNEWW.NS.S.S.S..EEESEESNEE.N.SNSSNSNSNSNW..ENNNE...ENNEEEEE",
  ],
  Overflow: [
    "NNNNNESWN..ENNNNNWEEEEESEENSNEEESEENEE",
    "NNNNNENNNNW..N.EEEE...E.SEEN.EEESEENEE",
    "NNNNNENNNWNNSE..NEEEESEEN..EEESEENEE",
  ],
  "Data Center": [
    "NNNNENNWNNNNSSSSEENNEENNEEESE.EW..EWWWSSNNEE.WWEE.WN...SEW.E..ENE...EEE..E",
    "NNNNENNWN..NNNSSSSEESEEE.EEE...ENEENNNE..WSENNEE",
    "NNNNENNWNNNNSSSSEENNEENNEWEWEEESEWEWEWE.ESSSE..ENEN.NNEE",
  ],
  "Burger Borough": [
    "N.NNNNEENNWNNN...SN.SW...SNNEEEEEWWEESE.EEE.W.EEEE.NS..NEE",
    "NN.N.E..NNE...NE.NWWNNNWEEEE.W..EESEEE.....E.ENEEE.E",
    "NNNENN.E..N.NWNNNEEEWWWWEEEEESEEEEENEEE..E",
  ],
  "Dune Shift": [
    "NNEE.WEN...NNNN.NEN.N..WW.WEEEW.ESEE.ENEES..SNEEESE..EENN",
    "NNNNNENEEN.NNSWWWNNSSEEEE.EENSS.EWEWE.EWWSSSEEEEESEENNNNENNN",
    "NNNNNENEENNN.SWWWN.NS.SEE.ENEE..E.NE....E.S...N.SEEENEEE",
  ],
};
for (const layout of Object.keys(mobilityRoutes)) {
  test(layout + " supports Ghost runs at every other movement budget", () => {
    for (const [index, [bot, level, budget]] of [
      ["Tread", 1, 1],
      ["Biscuit", 1, 3],
      ["Biscuit", 3, 4],
    ].entries()) {
      let s = launch(setup({ layout, bot, level, goal: "Ghost", count: 12 }));
      assert.equal(s.maxMoves, budget);
      const plan = mobilityRoutes[layout][index];
      for (const input of plan) {
        s = step(s, moves[input]);
        assert.equal(s.integrity, s.maxHP);
        assert.equal(s.alarms, 0);
      }
      assert.equal(s.phase, "won", bot + " L" + level + " on " + layout);
    }
  });
}
