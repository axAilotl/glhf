import test from "node:test";
import assert from "node:assert/strict";
import { launch, setup, step } from "./game.js";
import { maps, has, distance } from "./board.js";
import { clearLine, vision, refresh, respond, seed } from "./patrol.js";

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

test("a pursuer can move and hit immediately while backup intercepts the objective", () => {
  const s = arena(
    [
      [5, 3],
      [9, 7],
    ],
    { pos: [5, 5], parcel: [8, 2] },
  );
  const pinned = structuredClone(s);
  Object.assign(pinned, {
    crates: [[5, 6]],
    voids: [[4, 5]],
    workers: [[6, 5]],
    workerHP: [4],
  });
  respond(s, true);
  assert.deepEqual(
    s.patrol.map((u) => u.mode),
    ["pursue", "intercept"],
  );
  assert.equal(s.threat, null);
  assert.deepEqual(s.impact, {
    id: 0,
    from: [5, 5],
    source: [5, 4],
    dropped: false,
  });
  assert.equal(s.integrity, s.maxHP - 1);
  assert.deepEqual(s.pos, [5, 6]);
  assert.equal(distance(s.visitors[1], s.parcel), 5);
  assert.match(respond(pinned, true), /Pinned/);
  assert.deepEqual(pinned.pos, [5, 5]);
  assert.equal(pinned.integrity, pinned.maxHP - 1);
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
// A dot passes the rest of the round, B spends a collected box and H rescues a worker.
// Each map has two quiet Dusty runs and four full-population movement budgets.
const routes = {
  "Dock 01": [
    "ENN.NNN.NNN.NEE.N.WWW.SEE.EE.E.WSS.SSE.EES.SEE.EEW.WW.SNE.EES.EE..NNE.NN.WN.NWNNW.EEE",
    "ENN.NNN.NN.NNE.NE.WWW.EEE.WW.EW.EEW.E.SN.WWW.EEW.SSS.SSS.SSE.SSE.EEE.EEN.NNW.NNN.ENE.NNN.EEE.WW.EW.E.WW.EEW.EEW.EEE",
    "N..N.N.N..E.W.E...W.E.N.N.N.NB.W.N.N.S.S.S.S.E.S.S.S.S.S.S.E.E.E.E.E.E.E.N.NB.......N.E..W.N..W..E..W..N.N.E..N.E..N..N.S.S.E.E.E.NNN.E.E",
    "EN.NN.NN.NN.W.NNB..NE.E.E.S.N.SE.SS.SS.S.E.NS.NE.EN.EN.EN.NN.E.W.E.E.EE.E",
    "ENN.NNN.NWN.NN.NB.EE.ESN.SE.SS.SSE.EES.SES.NEEB.ESE.ENN.NNE.WNW.NENEN",
    "ENNN.NNNW.NN.NNSB.S.SS.EEES.EE.EES.NNE.NENN.NEE.EWW.EEW.EEE",
  ],
  Overflow: [
    "NNN.NEN.NNE.EEE.NNN.WW.WWW.EEE.EES.EEN.EE.ESS.NN.SN.SN.SEW.EEN.EE",
    "NNN.NEN.NNW.NS.EE.E.WE.WE.WE.WWW.NNN.EEE.EE.WW.EW.EW.EW.EW.EEW.ESE.EN.EEE.SEE.EEN",
    "N.N.N.N.E.N..W.E.N.S..N.N.N.N.N..W.E.E.E.EBE.S..E...E.N...E.E.E.S.E.E.E.E.N",
    "NN.NN.EN.NNBN.W.NN.EE.E.EW.E.E.SE.EN.EE.ES.EW.EW.E.EN.EE",
    "NNN.NEN.NNW.NNNBSE.NEE.EE.SEE.NEE.E.SEW.EEN.EE",
    "NNNN.ENN.NWN.NNS.EB.NEEE.ESEE.N.EEES.EW.EEEE.N",
  ],
  "Data Center": [
    "NNN.NEN.ENN.NEE.NN.EW.E.ESE.E.EN.S.N.EES.NWW.SWW.WNW.WSS.WWS.SWW.E.WNN",
    "EEN.NNN.NWE.EW.EEEBEE....EEN.EE.SSN.NNNSS.NN.NNWB..W.SW.WWN.WWS.SWW.SSW.WNN",
    "E.E.N.N.N.N.N.W.E.N.N.N.E.E.N.N.E...E.S.E.EB.......E.S.N.N.S.N.E......E.S.N.W..W.S.W.W.W.N.W.W.S.S.W.W.S.S.W.W.N.N",
    "EE.NN.NN.NW.E.EW.EEBE.E.EE.EN.EE.NS.NNNS.N.NW.WE.WS.SN.SN.WW.WN.WW.SS.WW.SS.WW.NN",
    "NNN.NEN.ENN.NEE.NN.E.EEB..SEE.NEW.EEW..ESN.WWS.WWN.WWW.SSW.WSS.W.WNN",
    "EENN.NNNN.NNEE.NNEE.ESEW.EWN.SEEN.EES.NW.WSWW.WSSS.WSWW.WWNWBNN",
  ],
  "Burger Borough": [
    "EEE.EN.NEE.EEW.EEW.EEN.E.WSN.NN.NEN.EESS.ESS.WSS.WWW.NWW.WWW.EE.W.EE.WE.WE.WWE.WWE.WWS.WW.NW.NNN.E.NNW",
    "NN.NN.N.EE.NE.NW.WN.NNE.EEE.SEE.EEE.EE.SN.SN.SSESS.ESS.WSS.WE.NN.ENN.WNN.WNN.WN.SN.S.WWE.E.WW.WWW.WWN.WWW.SSS",
    "E.E.N.E..S......N.S.N.W.NHN.N.N.N.S...N.E.E.S.EN..E.E.N.S.E..E.E.EB...N.E....EBS..S.E.S.S.W.E.N..N.N.N..N.N.N.W.W.S.W.W.S.N.W.W.W.W.W.N.W.W.W.W.S.S.S",
    "EE.N.EW.EE.NE.W.EE.E.WW.E.ES.NW.EE.E.EW.EN.SS.E.SW.E.NE.EW.EW.E.NN.EN.NW.W.EN.N.WWNN.W.WW.WS.N.W.WE.W.W.S.SW.WW",
    "EE.ENS.WNS.EEN.NEN.NNNEE.NSEBEE.SSS.SSE.EEN.NSS.WWW.NNN.NSS.S.WWW.WWN.NN.NWE.EE.WWE.WWN.WWW",
    "EEEE.N.NNEN..SSEE.EEEW.ESEE.ENNS.SWWW.NWWW.WWNN.NNWWW.NW",
  ],
  "Dune Shift": [
    "EEN.NNE.ESEEW.EES.EEE.NEN.EEN.NN.NSS.SSW.WWS.SWW.WN",
    "EEN.NN.EESE.ENS.NNS.ESS.EEE.NEN.EEN.SW.WN.WNN.ENNEE.SS.SE.S.WSN.SWE.NE..WSW.WWS.SWW.WN",
    "N.N.N..N..S.N.E.N.N.E.E.SBS.S.ES..E.E.E.S.E.E....E.N.E.N.E.E.N.N.N.N.S.S.S.S.W..W.W.S.S.W.W.W.N",
    "EE.NN.N.EESE.EN.NSBNE.EE.EN.NE.NNEE..SS.S.S.S.W.WE..WE.WS.WS.WW.WN",
    "EEN.NN.EESE.ENS.N.NSBNEEE.ENN.ENNEW.EEW.ESN.WWS.S.WS.SWW.WSS",
    "EENN.NEESEE.NNSSBENNE.EEN.NENS.W.ENS.NNEESN.WWSS.WSSW.WWSS",
  ],
};
const moves = {
  N: "north",
  S: "south",
  E: "east",
  W: "west",
  ".": "wait",
  B: "box",
  H: "help",
};
const cases = [
  ["Dusty", 1, 7, 3],
  ["Dusty", 1, 12, 3],
  ["Tread", 1, 12, 1],
  ["Otto", 1, 12, 2],
  ["Biscuit", 1, 12, 3],
  ["Biscuit", 3, 12, 4],
];
for (const [layout, plans] of Object.entries(routes)) {
  for (const [i, [bot, level, count, budget]] of cases.entries()) {
    test(`${layout} · Ghost · ${bot} L${level} vs ${count} picketers`, () => {
      let s = launch({
        layout,
        bot,
        level,
        goal: "Ghost",
        count,
        liveAI: false,
      });
      assert.equal(s.maxMoves, budget);
      for (const input of plans[i]) {
        s = step(s, moves[input]);
        assert.equal(s.integrity, s.maxHP);
        assert.equal(s.alarms, 0);
        if (bot === "Dusty")
          assert.ok(!s.alert && !s.suspicion && !s.seenThisRound);
      }
      assert.equal(s.phase, "won");
      assert.equal(s.used, 0);
      assert.equal(s.cleared, 0);
    });
  }
}
