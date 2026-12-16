import test from "node:test";
import assert from "node:assert/strict";
import { launch, step } from "./game.js";
import { refresh, seed, respond } from "./patrol.js";
import { atFloor, CONNECTORS, LAYERS } from "./board.js";

// Use the real turn engine with pieces already inside the spawn buffer.
function arena(visitors, changes = {}) {
  const s = launch({
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    theme: "warehouse",
    layout: "Custom",
    floors: 2,
    ramps: [[11, 8]],
    start: [0, 10],
    packageAt: [0, 0],
    dock: [14, 0],
    liveAI: false,
    bot: "Otto",
  });
  return seed({ ...s, pos: [5, 4], visitors, ...changes });
}

test("a picketer can approach and shove during the same patrol phase, even under a guard order", () => {
  const s = arena([[5, 2]]);
  s.patrol[0].face = 0;
  refresh(s);
  const before = structuredClone(s);
  refresh(s);
  assert.deepEqual(s, before);
  const next = step(s, "wait", null, { order: "guard" });
  assert.equal(next.turn, 2);
  assert.deepEqual(next.visitors, [[5, 3]]);
  assert.deepEqual(next.pos, [5, 5]);
  assert.equal(next.integrity, s.maxHP - 1);
  assert.deepEqual(next.impacts, [
    { id: 0, from: [5, 4], source: [5, 3], dropped: false },
  ]);
  assert.deepEqual(next.impact, next.impacts[0]);
  assert.equal(next.threat, null);
  assert.match(next.log[0], /Shoved/);
  const escaped = step(next, "east");
  assert.deepEqual(escaped.impacts, []);
  assert.equal(escaped.impact, null);
});

test("a ready picketer acts once, remains adjacent when pinned, and cannot also hit a worker", () => {
  const s = arena([[5, 3]], {
    workers: [[4, 3]],
    workerHP: [4],
    walls: [
      [4, 4],
      [6, 4],
      [5, 5],
    ],
  });
  s.patrol[0].pressure = 1;
  const next = step(s, "wait");
  assert.deepEqual(next.visitors, s.visitors);
  assert.deepEqual(next.pos, s.pos);
  assert.equal(next.integrity, s.maxHP - 1);
  assert.equal(next.impacts.length, 1);
  assert.deepEqual(next.workerHP, [4]);
  assert.match(next.log[0], /Pinned/);
});

test("separate attacks resolve against the new position, with only the first dislodging the parcel", () => {
  const s = arena(
    [
      [5, 3],
      [4, 4],
      [3, 5],
    ],
    { parcel: null },
  );
  s.patrol[2].face = 3;
  const next = step(s, "wait");
  assert.deepEqual(next.visitors, [
    [5, 3],
    [4, 4],
    [4, 5],
  ]);
  assert.equal(next.integrity, s.maxHP - 2);
  assert.deepEqual(
    next.impacts.map((h) => h.id),
    [0, 2],
  );
  assert.deepEqual(
    next.impacts.map((h) => h.dropped),
    [true, false],
  );
  assert.deepEqual(next.parcel, s.pos);
  assert.deepEqual(next.pos, [6, 5]);
});

test("a lethal hit immediately ends play and no further picketer gets a swing", () => {
  const s = arena(
    [
      [5, 3],
      [4, 4],
    ],
    {
      integrity: 1,
      walls: [
        [5, 5],
        [6, 4],
      ],
    },
  );
  const next = step(s, "wait");
  assert.equal(next.phase, "lost");
  assert.equal(next.integrity, 0);
  assert.equal(next.impacts.length, 1);
});

test("a decoy, disguise, shield and remaining stun each protect through the action phase", () => {
  for (const patch of [
    { cover: 1 },
    { shield: 1 },
    { double: { pos: [6, 3], hp: 1, remaining: 1, fresh: true } },
  ]) {
    const s = arena([[5, 3]], patch);
    const next = step(s, "wait");
    assert.deepEqual(next.pos, s.pos);
    assert.equal(next.integrity, s.maxHP);
    assert.deepEqual(next.impacts, []);
  }
  const s = arena([[5, 3]]);
  s.patrol[0].stun = 1;
  const next = step(s, "wait");
  assert.equal(next.patrol[0].stun, 0);
  assert.equal(next.integrity, s.maxHP);
  assert.equal(step(next, "wait").integrity, s.maxHP - 1);
});

test("pursuit uses every connector in both directions and can act on arrival", () => {
  for (const kind of CONNECTORS)
    for (const floor of [0, 1]) {
      const here = atFloor([5, 3], floor);
      const there = atFloor([5, 3], 1 - floor);
      const s = arena([here], {
        [kind]: [[5, 3]],
        pos: atFloor([5, 4], 1 - floor),
      });
      respond(s, true);
      assert.deepEqual(s.visitors, [there], kind);
      assert.equal(s.integrity, s.maxHP - 1);
      assert.deepEqual(s.impact.source, there);
      assert.deepEqual(s.pos, atFloor([5, 5], 1 - floor));
    }
});

test("an idle patrol can use a clear connector once and leave the landing without bouncing", () => {
  const s = arena([[2, 2]], { ladders: [[2, 2]] });
  const upper = step(s, "wait");
  assert.deepEqual(upper.visitors, [[2, 2, 1]]);
  const beyond = step(upper, "wait");
  assert.deepEqual(beyond.visitors, [[2, 3, 1]]);
  const blocked = arena([[2, 2]], { ladders: [[2, 2]], pos: [2, 2, 1] });
  const next = step(blocked, "wait");
  assert.equal(next.integrity, s.maxHP);
  assert.deepEqual(next.visitors, [[2, 3]]);
});

test("a quiet climb can be followed only when the departure is witnessed", () => {
  const s = arena([[5, 2]], { ladders: [[5, 4]] });
  s.patrol[0].face = 0;
  s.patrol[0].tier = 2;
  refresh(s);
  const upstairs = step(s, "climb");
  assert.deepEqual(upstairs.patrol[0].memory.target, [5, 4, 1]);
  assert.deepEqual(upstairs.lastSeen, [5, 4, 1]);
  const hidden = step(upstairs, "east");
  assert.deepEqual(hidden.lastSeen, [5, 4, 1]);
  const following = step(hidden, "wait");
  assert.deepEqual(following.visitors, [[5, 3]]);
  const landing = step(following, "wait");
  assert.deepEqual(landing.visitors, [[5, 4]]);
  const hit = step(landing, "wait");
  assert.deepEqual(hit.visitors, [[5, 4, 1]]);
  assert.equal(hit.integrity, s.maxHP - 1);
  s.patrol[0].face = 2;
  refresh(s);
  const unseen = step(s, "climb");
  assert.equal(unseen.patrol[0].memory, undefined);
  assert.equal(unseen.lastSeen, undefined);
});

test("mass controls displacement and never waives a hit, even for a loaded courier", () => {
  for (const bot of [
    "Dusty",
    "Biscuit",
    "Otto",
    "Tread",
    "Stampede",
    "Faxwell",
    "Reboot",
  ]) {
    for (const tier of [1, 2, 3]) {
      const carry = { kind: "bot", unit: { hp: 3, id: 1 } };
      const s = arena([[5, 3]], { bot, parcel: null, carry });
      s.patrol[0].tier = tier;
      const pushed =
        bot !== "Stampede" &&
        (!["Faxwell", "Reboot"].includes(bot) || tier === 3);
      const next = step(s, "wait");
      assert.equal(next.integrity, s.integrity - 1);
      assert.deepEqual(next.pos, pushed ? [5, 5] : s.pos);
      assert.deepEqual(next.parcel, pushed ? s.pos : null);
      assert.equal(next.impact.dropped, pushed);
      assert.deepEqual(next.carry, carry);
    }
  }
});

test("surrounded Stampede holds position and can be disabled by repeated patrols", () => {
  let s = arena(
    [
      [5, 3],
      [4, 4],
      [6, 4],
    ],
    { bot: "Stampede", integrity: 5, maxHP: 10, parcel: null },
  );
  s = step(s, "wait");
  assert.equal(s.integrity, 2);
  assert.equal(s.impacts.length, 3);
  assert.ok(s.impacts.every((hit) => hit.held));
  assert.deepEqual(s.pos, [5, 4]);
  s = step(s, "wait");
  assert.equal(s.integrity, 0);
  assert.equal(s.phase, "lost");
  assert.deepEqual(s.pos, [5, 4]);
});
