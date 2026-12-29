// Health Pack, Point Defense, Hyper Capacitor and Nanoassembler, each rule
// played on the real engine. gear-facts.test.js holds the numbers they share
// with all other gear.
import test from "node:test";
import assert from "node:assert/strict";
import { privateLobby } from "./agent-games.js";
import { anyKit, readySeat, seatKit } from "./any-kit.js";
import { at, guide, hp, play, preview, stage, unit } from "./arena-stage.js";
import { makeArena } from "./arenas.js";
import { shell } from "./blast.js";
import { has } from "./board.js";
import { kitStats as solo, tools, utilities, weapons } from "./catalog.js";
import { summarizeEvents } from "./compact-view.js";
import {
  clashes,
  freeUtilities,
  kitProblem,
  requireFree,
  utilityProblem,
} from "./crew-rules.js";
import { loadoutOptions } from "./loadout-options.js";
import { kitStats } from "./match-kit.js";
import { seatRequest, seatView } from "./match-room.js";
import {
  applyFrame,
  frameDelta,
  matchTape,
  normalizeMatchTape,
} from "./match-tape.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { rosterFor } from "./roster.js";

const json = (value) => JSON.parse(JSON.stringify(value));
// Everyone waits until it is this robot's turn.
function until(s, id) {
  do s = play(s, "wait");
  while (s.activeSeat !== id);
  return s;
}
const why = (s, action = "use_utility") =>
  matchOptions(s).unavailable?.[action];
const covered = (s) => s.lastEvent.intercepts;
const withPack = (kit, place, options) =>
  stage({ A1: { utility: "Health Pack", ...kit } }, place, options);

test("the four utilities have the numbers the plan gives them, only in the arena", () => {
  const row = ({ range, cooldown, heal, tier }) => ({
    range,
    cooldown,
    heal,
    tier,
  });
  const names = [
    "Health Pack",
    "Point Defense",
    "Hyper Capacitor",
    "Nanoassembler",
  ];
  assert.deepEqual(
    utilities.slice(-4),
    names,
    "the older ones keep their place",
  );
  assert.deepEqual(tools.slice(-4), names);
  assert.deepEqual(
    names.map((name) => row(kitStats[name])),
    [
      { range: 2, cooldown: undefined, heal: 4, tier: undefined },
      { range: 1, cooldown: 3, heal: undefined, tier: undefined },
      { range: 2, cooldown: 3, heal: undefined, tier: undefined },
      { range: 0, cooldown: undefined, heal: undefined, tier: undefined },
    ],
  );
  for (const name of names) assert.ok(solo[name], name);
});

test("Health Pack gives a teammate up to 4 HP, four times a match", () => {
  let s = withPack({}, { A2: { pos: at(2, 0), hp: 1, maxHP: 9 } });
  assert.equal(s.seats[0].packUses, 4);
  assert.deepEqual(preview(s, "use_utility", at(2, 0)).hp, { A2: 4 });
  s = play(s, "use_utility", at(2, 0));
  assert.deepEqual(hp(s, "A2"), [5]);
  assert.match(s.lastEvent.message, /Health Pack restored 4 HP to A2\./);
  assert.equal(unit(s, "A1").packUses, 3);
  assert.equal(unit(s, "A1").cooldowns["Health Pack"], undefined);
  assert.equal(guide(s, "A1").you.charges, 3);
  // Ready again on the next turn. It never goes over the maximum.
  for (const [left, healed] of [
    [2, 4],
    [1, 1],
  ]) {
    s = until(s, "A1");
    unit(s, "A2").hp = Math.min(unit(s, "A2").hp, 9 - healed);
    s = play(s, "use_utility", at(2, 0));
    assert.deepEqual(hp(s, "A2"), [9]);
    assert.equal(unit(s, "A1").packUses, left);
    assert.match(s.lastEvent.message, new RegExp(`restored ${healed} HP`));
  }
  s = until(s, "A1");
  assert.equal(matchOptions(s).targets.use_utility, undefined);
  unit(s, "A2").hp = 1;
  s = until(play(s, "use_utility", at(2, 0)), "A1");
  assert.equal(unit(s, "A1").packUses, 0);
  assert.equal(guide(s).you.charges, 0);
  assert.equal(why(s), "No charges");
  // Neither an ammo pack nor a knock-out brings any back.
  unit(s, "A1").ammo = 0;
  s.ammoPacks = [at(0, 1)];
  s = play(s, ["south"]);
  assert.equal(unit(s, "A1").ammo, unit(s, "A1").maxAmmo);
  assert.equal(unit(s, "A1").packUses, 0);
  s = play(s, "wait");
  Object.assign(unit(s, "A1"), { hp: 0, pos: null });
  s = until(s, "A1");
  assert.equal(s.lastEvent.respawn, "A1");
  assert.equal(unit(s, "A1").packUses, 0);
});

test("Health Pack needs a hurt teammate within 2 and in sight", () => {
  const hurt = (pos) => ({ pos, hp: 1 });
  const targets = (place, map) =>
    matchOptions(withPack({}, place, { map })).targets.use_utility;
  assert.deepEqual(targets({ A2: hurt(at(1, 1)) }), [at(1, 1)]);
  assert.equal(targets({ A2: hurt(at(2, 1)) }), undefined, "3 away");
  assert.equal(targets({ A2: at(1, 0) }), undefined, "unhurt");
  assert.equal(targets({ A2: { pos: at(1, 0), hp: 0 } }), undefined);
  assert.equal(targets({ B1: hurt(at(1, 0)), A1: { hp: 1 } }), undefined);
  assert.equal(
    targets({ A2: hurt(at(2, 0)) }, { walls: [at(1, 0)] }),
    undefined,
  );
  assert.equal(targets({ A2: hurt(at(1, 0, 1)) }), undefined, "another floor");
});

// A1 wears Point Defense, A2 stands beside it, B1 fires.
const guardAt = (weapon, place = {}, options) =>
  stage(
    { A1: { utility: "Point Defense" }, B1: { weapon } },
    { A1: at(0, 0), A2: at(1, 1), B1: at(3, 0), ...place },
    options,
  );
const raise = (s) => {
  // Some weapons start a match recharging.
  for (const a of s.seats) a.cooldowns = {};
  return play(play(s, "use_utility", at(0, 0)), "wait");
};

test("Point Defense stops every projectile at the wearer and a teammate beside it", () => {
  for (const weapon of ["Glock", "Boomer", "Slime", "Gauss"])
    for (const target of [at(0, 0), at(1, 1)]) {
      const s = raise(guardAt(weapon));
      assert.equal(s.activeSeat, "B1");
      const { results } = guide(s).effects.use;
      assert.ok(results.every((r) => r.intercepted.length === 1 && !r.hp));
      const after = play(s, "use", target);
      assert.deepEqual(hp(after, "A1", "A2"), hp(s, "A1", "A2"), weapon);
      assert.ok(!unit(after, "A1").stun && !unit(after, "A2").stun, weapon);
      assert.deepEqual(covered(after), [
        {
          id: target[0] === at(0, 0)[0] ? "A1" : "A2",
          at: target,
          by: "A1",
          gear: weapon,
        },
      ]);
      assert.match(after.lastEvent.message, /Point Defense covered A[12]\.$/);
      assert.equal(unit(after, "B1").ammo, unit(s, "B1").ammo - 1, weapon);
    }
});

test("Point Defense does not stop Arc, Bass, Flamer, Chainsword or a punch", () => {
  for (const weapon of [
    "Arc",
    "Bass",
    "Flamer",
    "Chainsword",
    "Boinger",
    "Powerfist",
  ]) {
    const s = raise(guardAt(weapon, { B1: at(-1, 0), A2: at(8, 0) }));
    const { use } = matchOptions(s).targets;
    const target = has(use, at(0, 0)) ? at(0, 0) : use[0];
    const after = play(s, "use", target);
    assert.ok(hp(after, "A1")[0] < hp(s, "A1")[0], weapon);
    assert.equal(covered(after), undefined, weapon);
  }
  assert.equal(weapons.length, 14);
});

test("cover reaches the eight tiles around the wearer, on its floor and through walls", () => {
  const hit = (pos, options) => {
    const s = raise(guardAt("Gauss", { A2: pos, B1: at(4, 0) }, options));
    // The shot is put straight at the teammate, wherever it is.
    unit(s, "B1").pos = [pos[0] + 2, pos[1], ...pos.slice(2)];
    return covered(play(s, "use", pos))?.map(({ id }) => id);
  };
  for (const [x, y] of [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, -1],
    [0, -1],
    [1, -1],
  ])
    assert.deepEqual(hit(at(x, y)), ["A2"], `${x},${y}`);
  assert.equal(hit(at(2, 0)), undefined);
  assert.equal(hit(at(2, 1)), undefined);
  assert.equal(hit(at(1, 0, 1)), undefined, "one floor up");
  assert.deepEqual(hit(at(1, 1), { map: { walls: [at(1, 0), at(0, 1)] } }), [
    "A2",
  ]);
});

test("cover follows the wearer, ends as its turn after next starts, and recharges in 3", () => {
  let s = play(guardAt("Glock"), "use_utility", at(0, 0));
  assert.equal(unit(s, "A1").guard, 2);
  assert.equal(
    guide(s, "B1").players.find((p) => p.id === "A1").pointDefense,
    2,
  );
  s = play(s, ["west", "west"]);
  assert.equal(s.activeSeat, "B1", "nothing left to do");
  unit(s, "B1").pos = at(3, 1);
  const lost = play(s, "use", at(1, 1));
  assert.deepEqual(hp(lost, "A2"), [hp(s, "A2")[0] - kitStats.Glock.damage]);
  // Its cover is still up for every rival in the round after.
  for (const id of ["B1", "B2"]) {
    let later = s;
    while (later.round < 2 || later.activeSeat !== id)
      later = play(later, "wait");
    unit(later, id).pos = at(0, 0);
    unit(later, id).cooldowns = {};
    assert.equal(covered(play(later, "use", at(-2, 0))).length, 1, id);
  }
  s = until(s, "A1");
  assert.equal(unit(s, "A1").guard, 1);
  assert.match(why(s), /cooldown/);
  s = until(s, "A1");
  assert.equal(unit(s, "A1").guard, 0);
  assert.equal(guide(s).you.pointDefense, undefined);
  assert.match(why(s), /cooldown/);
  s = until(s, "A1");
  assert.deepEqual(matchOptions(s).targets.use_utility, [at(-2, 0)]);

  // A knock-out ends it.
  s = play(
    guardAt("Chainsword", { A1: { hp: 1 }, B1: at(-1, 0) }),
    "use_utility",
    at(0, 0),
  );
  s = play(play(s, "wait"), "use", at(0, 0));
  assert.equal(unit(s, "A1").guard, 0);
});

test("a rival beside the wearer is hit, and friendly fire is stopped", () => {
  // A2 fires on a teammate and a rival that both stand beside A1.
  let s = stage(
    {
      A1: { utility: "Point Defense" },
      A2: { weapon: "Treadfefer" },
    },
    { A1: at(0, 0), A2: at(0, 3), B1: at(1, 0), B2: at(0, -1) },
  );
  s = play(s, "use_utility", at(0, 0));
  s = until(s, "A2");
  assert.deepEqual(
    preview(
      { ...s, seats: [unit(s, "A2"), ...s.seats.filter((a) => a.id !== "A2")] },
      "use",
      at(0, 0),
    ).intercepted,
    ["A1"],
  );
  const after = play(s, "use", at(0, 0));
  assert.deepEqual(
    covered(after).map(({ id }) => id),
    ["A1"],
  );
  assert.deepEqual(hp(after, "A1", "B1", "B2"), [5, 3, 3]);
  assert.match(after.lastEvent.message, /2 hits\. Point Defense covered A1\.$/);
});

test("a shell is judged where everybody stands as it lands, not as it is fired", () => {
  // The marked tile is A2's. Cover goes up only after the shell is in the air.
  const shelled = (moveAway) => {
    let s = stage(
      { A1: { weapon: "Mortar", utility: "Point Defense" } },
      { A1: at(0, 0), A2: at(1, 0), B1: at(2, 0), B2: at(9, 0) },
    );
    s.marks = [shell(at(1, 0))];
    s.marks[0].remaining = 1;
    if (moveAway) unit(s, "A1").pos = at(-1, 0);
    s = play(s, "use_utility", unit(s, "A1").pos);
    const round = s.round;
    const frames = [];
    while (s.round === round && s.phase === "playing") {
      s = play(s, "wait");
      frames.push(s);
    }
    return s;
  };
  const near = shelled(false);
  assert.deepEqual(
    covered(near)
      .map(({ id, gear }) => [id, gear])
      .sort(),
    [
      ["A1", "Mortar"],
      ["A2", "Mortar"],
    ],
  );
  assert.deepEqual(hp(near, "A1", "A2", "B1"), [5, 5, 3]);
  // The recorded hits are those that hurt.
  assert.deepEqual(
    near.lastEvent.blasts[0].hits.map(({ id }) => id),
    ["B1"],
  );
  const far = shelled(true);
  assert.deepEqual(hp(far, "A1", "A2", "B1"), [5, 1, 3]);
  assert.equal(covered(far), undefined);
});

test("a blast settles who is covered before it hurts anybody, and still breaks crates", () => {
  // The wearer's cover is read once, so the order of the tiles cannot matter.
  let s = guardAt(
    "Treadfefer",
    { B1: at(4, 1) },
    { map: { crates: [at(1, 2)] } },
  );
  s = raise(s);
  const { crateHP } = s;
  const after = play(s, "use", at(1, 1));
  assert.deepEqual(
    covered(after)
      .map(({ id }) => id)
      .sort(),
    ["A1", "A2"],
  );
  assert.deepEqual(hp(after, "A1", "A2"), [5, 5]);
  assert.equal(after.crateHP[0], crateHP[0] - kitStats.Treadfefer.splash);
});

test("a Glizzy rolls for nobody who is covered", () => {
  const s = raise(
    guardAt("Glizzy", {
      A1: at(0, 0),
      A2: at(-1, -1),
      B1: at(1, 0),
      B2: at(-1, 2),
    }),
  );
  unit(s, "B2").pos = at(-2, 0);
  const west = at(0, 0);
  const { results } = guide(s).effects.use;
  const mine = results.find((r) => r.intercepted);
  assert.deepEqual(Object.keys(mine.rolls), ["B2"]);
  // One roll, for the rival behind.
  const after = play(s, "use", west, 3);
  assert.deepEqual(
    after.lastEvent.rolls.map(({ id }) => id),
    ["B2"],
  );
  assert.deepEqual(
    covered(after)
      .map(({ id }) => id)
      .sort(),
    ["A1", "A2"],
  );
  assert.deepEqual(hp(after, "A1", "A2", "B2"), [5, 5, 2]);

  unit(s, "B2").pos = at(9, 0);
  const none = play(s, "use", west);
  assert.equal(none.lastEvent.rolls, undefined);
  assert.match(none.lastEvent.message, /0 hits\. Point Defense covered/);
});

test("grease does nothing to a covered robot, for the rest of that round", () => {
  const s = raise(guardAt("Grease Gun", { B2: at(1, 0) }));
  // Only the rival slips, so one roll.
  const after = play(s, "use", at(0, 0), "east");
  assert.deepEqual(
    after.lastEvent.slips.map(({ id }) => id),
    ["B2"],
  );
  assert.deepEqual(
    covered(after)
      .map(({ id, gear }) => [id, gear])
      .sort(),
    [
      ["A1", "Grease Gun"],
      ["A2", "Grease Gun"],
    ],
  );
  assert.deepEqual(hp(after, "A1", "A2", "B2"), [5, 5, 4]);
  // Walking off and back on in the same round is still safe.
  const next = play(after, "wait");
  assert.equal(next.activeSeat, "A2");
  const back = play(next, ["east", "west"]);
  assert.deepEqual(hp(back, "A2"), [5]);
  assert.equal(unit(back, "A2").slipped, back.round);

  // Walking onto a patch while covered is stopped and named in the event.
  let walker = stage(
    { A1: { utility: "Point Defense" } },
    {},
    { grease: [{ at: at(2, 0), remaining: 2 }] },
  );
  walker = play(walker, "use_utility", at(0, 0));
  const route = matchOptions(walker).routes.find(
    (r) => r.steps.join() === "east",
  );
  assert.equal(route.slip, undefined);
  walker = play(walker, ["east"]);
  assert.deepEqual(covered(walker), [
    { id: "A1", at: at(1, 0), by: "A1", gear: "Grease Gun" },
  ]);
  assert.deepEqual(hp(walker, "A1"), [5]);
});

test("cover leaves a shield whole, and a decoy is not covered", () => {
  let s = guardAt("Gauss");
  Object.assign(unit(s, "A2"), { shield: 2, shieldHP: 2 });
  s = raise(s);
  const after = play(s, "use", at(1, 1));
  assert.equal(unit(after, "A2").shieldHP, 2);
  assert.equal(after.lastEvent.shieldHits, undefined);

  // The wearer's own decoy, as Double makes it.
  s = guardAt("Glock");
  s.doubles = [
    {
      ...{ id: "DA1", kind: "double", name: "A1 II", owner: "A1" },
      ...{ pos: at(1, 0), hp: 1, steps: [], fresh: 1 },
    },
  ];
  s = raise(s);
  const shot = play(s, "use", at(1, 0));
  assert.equal(covered(shot), undefined);
  assert.equal(unit(shot, "DA1")?.hp || 0, 0);
});

const boosted = (kits, place, options) =>
  stage({ A1: { utility: "Hyper Capacitor" }, ...kits }, place, options);

test("Hyper Capacitor adds 3 moves to its owner at once", () => {
  const s = boosted({}, { A2: at(1, 0) });
  const [a] = s.seats;
  assert.deepEqual(preview(s, "use_utility", at(0, 0)).moves, { A1: 3 });
  const after = play(s, "use_utility", at(0, 0));
  const b = unit(after, "A1");
  assert.equal(b.movesLeft, a.movesLeft + 3);
  assert.equal(b.actionsLeft, 0);
  assert.equal(b.cooldowns["Hyper Capacitor"], 3);
  assert.match(after.lastEvent.message, /A1 gets 3 more moves\.$/);
  assert.equal(b.boost, undefined);
  const next = until(after, "A1");
  assert.equal(unit(next, "A1").movesLeft, a.maxMoves, "for one turn");
  assert.match(why(next), /cooldown/);
  // Slime holds its owner, so there is nothing to add to.
  unit(s, "A1").stun = 1;
  assert.deepEqual(matchOptions(s).targets.use_utility, [at(1, 0)]);
  assert.throws(() => play(s, "use_utility", at(0, 0)), /stuck in slime/);
});

test("a teammate's moves wait for its next turn, outlast slime and end with a knock-out", () => {
  const s = boosted({}, { A2: at(2, 0) });
  assert.deepEqual(preview(s, "use_utility", at(2, 0)).movesWaiting, { A2: 3 });
  let given = play(s, "use_utility", at(2, 0));
  assert.match(given.lastEvent.message, /A2 gets 3 more moves next turn\.$/);
  const { movesLeft, boost, maxMoves } = unit(given, "A2");
  assert.deepEqual([movesLeft, boost], [unit(s, "A2").movesLeft, 3]);
  assert.equal(guide(given, "A2").you.movesWaiting, 3);
  const go = until(given, "A2");
  assert.equal(unit(go, "A2").movesLeft, maxMoves + 3);
  assert.equal(unit(go, "A2").boost, 0);
  assert.equal(unit(until(go, "A2"), "A2").movesLeft, maxMoves);

  const held = json(given);
  unit(held, "A2").stun = 1;
  const stuck = until(held, "A2");
  assert.deepEqual(
    [unit(stuck, "A2").movesLeft, unit(stuck, "A2").boost],
    [0, 3],
  );
  assert.equal(unit(until(stuck, "A2"), "A2").movesLeft, maxMoves + 3);

  given = json(given);
  Object.assign(unit(given, "A2"), { hp: 1, pos: at(2, 0) });
  unit(given, "B1").pos = at(3, 0);
  given = play(play(given, "wait"), "use", at(2, 0));
  assert.deepEqual([unit(given, "A2").hp, unit(given, "A2").boost], [0, 0]);
  const back = until(given, "A2");
  assert.equal(back.lastEvent.respawn, "A2");
  assert.ok(!unit(back, "A2").boost);
});

test("a waiting charge, an own one and an Overdrive add up in one turn", () => {
  const kits = {
    A2: { bot: "Dusty", utility: "Hyper Capacitor" },
    B1: { bot: "Dusty" },
  };
  const place = { A2: at(-2, 0), B1: at(9, 0) };
  let s = boosted(kits, place, { map: { boosts: [at(-3, 0)] } });
  s = until(play(s, "use_utility", at(-2, 0)), "A2");
  const { maxMoves } = unit(s, "A2");
  s = play(s, "use_utility", at(-2, 0));
  assert.equal(unit(s, "A2").movesLeft, maxMoves + 6);
  s = play(s, ["west"]);
  assert.equal(unit(s, "A2").movesLeft, maxMoves + 7);
  // It can all be walked, over more than one path.
  let steps = 0;
  while (s.activeSeat === "A2") {
    const [route] = matchOptions(s)
      .routes.filter((r) => !r.fallDamage)
      .sort((a, b) => b.steps.length - a.steps.length);
    steps += route.steps.length;
    s = play(s, route.steps);
  }
  assert.equal(steps, maxMoves + 7);
});

test("only a living teammate in sight without a charge waiting can be given one", () => {
  const targets = (patch, options) => {
    const s = boosted({}, { A2: patch }, options);
    return matchOptions(s).targets.use_utility.length;
  };
  assert.equal(targets({ pos: at(1, 1) }), 2);
  assert.equal(targets({ pos: at(2, 1) }), 1);
  assert.equal(targets({ pos: at(1, 1), boost: 3 }), 1);
  assert.equal(targets({ pos: at(1, 1), hp: 0 }), 1);
  assert.equal(targets({ pos: at(2, 0) }, { map: { walls: [at(1, 0)] } }), 1);
});

const nano = (place, options) =>
  stage(
    { A1: { weapon: "Boomer", utility: "Nanoassembler" } },
    { A1: { ammo: 0, ...place } },
    options,
  );

test("Nanoassembler fills the weapon and ends the turn", () => {
  const s = nano();
  const [{ maxAmmo, movesLeft }] = s.seats;
  const shown = guide(s).effects.use_utility;
  assert.equal(shown.spends.moves, movesLeft);
  assert.equal(shown.results[0].ammo, maxAmmo);
  const after = play(s, "use_utility", at(0, 0));
  const a = unit(after, "A1");
  assert.deepEqual([a.ammo, a.movesLeft, a.actionsLeft], [maxAmmo, 0, 0]);
  assert.match(
    after.lastEvent.message,
    new RegExp(`Nanoassembler loaded ${maxAmmo} ammo\\.$`),
  );
  assert.notEqual(after.activeSeat, "A1", "nothing is left to do");
  // Holding it first makes no difference.
  const manual = play(play(s, "swap"), "use", at(0, 0));
  assert.equal(unit(manual, "A1").ammo, maxAmmo);
  assert.deepEqual(matchOptions(until(after, "A1")).targets.use_utility, [
    at(0, 0),
  ]);
});

test("Nanoassembler is refused after a step or an action, and says why", () => {
  const moved = play(nano(), ["east"]);
  const text = "You have already moved. Nanoassembler takes a whole turn";
  assert.equal(why(moved), text);
  assert.throws(
    () => play(moved, "use_utility", at(1, 0)),
    (error) => error.message.includes(text),
  );
  // Fresh moves from an Overdrive do not make it a new turn.
  const over = nano();
  over.boosts = [at(1, 0)];
  const quick = play(over, ["east"]);
  assert.equal(unit(quick, "A1").movesLeft, unit(over, "A1").movesLeft + 1);
  assert.equal(why(quick), text);

  const s = stage(
    { A1: { weapon: "Glock", utility: "Nanoassembler" } },
    { B1: at(2, 0) },
  );
  const fired = play(s, "use", at(2, 0));
  assert.equal(why(fired), "No action left this turn");
  // The next turn is a new one.
  const next = until(moved, "A1");
  assert.deepEqual(matchOptions(next).targets.use_utility, [at(1, 0)]);
  // A walk can only be followed by it for robots that carry it.
  assert.equal(unit(play(stage(), ["east"]), "A1").walked, undefined);
});

test("no preview or route changes the match, whatever gear is out", () => {
  const s = raise(guardAt("Glizzy", { B1: at(2, 0) }));
  unit(s, "B1").utility = "Nanoassembler";
  const before = json(s);
  guide(s);
  matchOptions(s);
  assert.deepEqual(json(s), before);
});

const lobby = (kit) =>
  privateLobby({
    ...anyKit,
    ...{ name: "Ada", mode: "hill", teamSize: 2, seed: 3 },
    ...kit,
  });

test("a recording and a live frame keep every new field", () => {
  const kits = [
    { utility: "Point Defense", bot: "Tread", weapon: "Glock" },
    { utility: "Nanoassembler", bot: "Dusty", weapon: "Treadfefer" },
    { utility: "Hyper Capacitor", bot: "Biscuit", weapon: "Slime" },
    { utility: "Health Pack", bot: "Faxwell", weapon: "Bass" },
  ];
  const start = createMatch(
    makeArena({ mode: "hill", seed: 3 }),
    rosterFor("hill", 2).map((id, i) => ({
      id,
      team: id[0],
      name: id,
      control: "Agent",
      ...kits[["A1", "B1", "A2", "B2"].indexOf(id)],
    })),
  );
  const states = [json(start)];
  const s = states[0];
  assert.deepEqual(
    s.seats.map((a) => a.packUses ?? null),
    s.seats.map((a) => (a.utility === "Health Pack" ? 4 : null)),
  );
  // Any open row of the real map with room for a shot at A1 and A2.
  const { width, height, walls, voids } = s.board;
  const shut = [...walls, ...voids, ...s.crates];
  const spot = [];
  for (let y = 0; y < height && !spot.length; y++)
    for (let x = 0; x + 5 < width; x++) {
      const row = [0, 1, 2, 3, 4].map((n) => [x + n, y]);
      if (
        row.every(
          (p) => !has(shut, p) && s.patrol.every((u) => !has(row, u.pos)),
        )
      ) {
        spot.push(...row);
        break;
      }
    }
  for (const [id, n] of [
    ["A1", 0],
    ["A2", 1],
    ["B1", 4],
  ])
    s.seats.find((a) => a.id === id).pos = spot[n];
  const step = (action, target) => {
    const from = states.at(-1);
    states.push(
      ...playMatch(from, { action, target }, undefined, false, () => 1).slice(
        -1,
      ),
    );
  };
  const to = (id) => {
    while (states.at(-1).activeSeat !== id) step("wait");
  };
  to("A1");
  step("use_utility", spot[0]);
  to("B1");
  step("use", spot[1]);
  assert.equal(states.at(-1).lastEvent.intercepts.length, 2);
  to("A2");
  step("use_utility", spot[0]);
  assert.equal(states.at(-1).seats.find((a) => a.id === "A1").boost, 3);
  to("B1");
  const over = { phase: "ended", activeSeat: null, nextSeats: [] };
  states.push({
    ...states.at(-1),
    ...{ ...over, winner: "A", reason: "Done." },
    lastEvent: { seat: "B1", action: "wait", sprint: false, message: "Done." },
  });
  let copy = json(states[0]);
  const entries = states.map((now, i) => {
    const delta = json(frameDelta(states[i - 1] ?? null, now));
    if (!i) return { delta };
    copy = applyFrame(copy, delta);
    assert.deepEqual(copy.seats, json(now.seats));
    const { round, turnIndex } = states[i - 1];
    return {
      delta,
      event: { ...now.lastEvent, seq: i, round, turnIndex, remaining: 0 },
    };
  });
  const tape = json(
    matchTape(
      {
        state: states.at(-1),
        runId: "0".repeat(32),
        created: 0,
        brief: "",
        opener: "A",
        comms: [],
      },
      entries,
    ),
  );
  const clean = normalizeMatchTape(tape);
  assert.deepEqual(clean.deltas, tape.deltas);
  assert.deepEqual(clean.events, tape.events);
  const text = JSON.stringify(clean);
  for (const key of ["intercepts", "guard", "boost", "packUses"])
    assert.ok(text.includes(`"${key}"`), key);
  const i = tape.events.findIndex((e) => e?.intercepts);
  for (const bad of [
    { id: "Z9" },
    { by: "B1" },
    { gear: "Arc" },
    { at: "here" },
  ]) {
    const broken = json(tape);
    Object.assign(broken.events[i].intercepts[0], bad);
    assert.throws(() => normalizeMatchTape(broken), JSON.stringify(bad));
  }
});

test("a walk that met cover in the grease is not merged with the next step", () => {
  const step = (seq, more) => ({
    event: {
      ...{ seat: "A1", round: 1, seq, revision: seq, action: "east" },
      ...{ message: "", to: [seq, 0], ...more },
    },
  });
  const intercepts = [{ id: "A1", at: [2, 0], by: "A1", gear: "Grease Gun" }];
  const events = summarizeEvents(
    [step(1), step(2, { intercepts }), step(3)],
    0,
    "A",
  );
  assert.deepEqual(
    events.map((e) => e.steps.length),
    [2, 1],
  );
  assert.deepEqual(events[0].intercepts, intercepts);
});

test("a match without this gear never gets its fields", () => {
  const s = play(stage({}, { B1: at(2, 0) }), "use", at(2, 0));
  const text = JSON.stringify(play(s, ["west"]));
  for (const key of ["guard", "boost", "packUses", "walked", "intercepts"])
    assert.ok(!text.includes(`"${key}"`), key);
});

test("gear for teammates alone has no place in a rumble, and every other mode takes it", () => {
  const kit = { ...anyKit, utility: "Health Pack" };
  for (const utility of utilities) {
    const only = ["Hotfix", "Health Pack"].includes(utility);
    assert.equal(!!utilityProblem(utility, "rumble"), only, utility);
    for (const mode of ["hill", "ctf", "dom", "escort", "drill", "flights"])
      assert.equal(utilityProblem(utility, mode), null, utility);
  }
  assert.equal(freeUtilities("hill").length, utilities.length);
  assert.match(kitProblem(kit, [], null, "rumble"), /only works on teammates/);
  assert.equal(kitProblem(kit, [], null, "hill"), null);
  assert.throws(
    () => requireFree(kit, [], null, "rumble"),
    /^Error: Health Pack only works on teammates, and nobody has any in Royal Rumble\. You can take Transpose, .*Nanoassembler\.$/,
  );
  assert.deepEqual(clashes([kit], null, "rumble"), [kit]);
  assert.deepEqual(clashes([kit], null, "hill"), []);
  const rows = loadoutOptions([], { ...kit }, "rumble").utility;
  assert.deepEqual(
    rows.filter((row) => row.taken).map((row) => row.label),
    ["Hotfix · teammates only", "Health Pack · teammates only"],
  );
  assert.equal(rows.find((row) => row.selected).value, utilities[0]);
  assert.ok(
    loadoutOptions([], { ...kit }, "hill").utility.every((row) => !row.taken),
  );
});

test("a room refuses that kit in a rumble, and in a room that turns into one", () => {
  const room = lobby();
  const choose = (id, utility) =>
    seatRequest(room, id, true, "loadout", {
      ...{ revision: room.revision, ...seatKit(id), utility },
    });
  choose("B1", "Hotfix");
  readySeat(room, "B1", true);
  readySeat(room, "A1", true);
  choose("B2", "Hyper Capacitor");
  const ready = (id) => room.state.seats.find((a) => a.id === id).ready;
  assert.deepEqual([ready("A1"), ready("B1")], [true, true]);
  const board = makeArena({ mode: "rumble", size: "compact", seed: 2 });
  seatRequest(room, "host", false, "configure", {
    revision: room.revision,
    board,
  });
  assert.equal(room.state.mode, "rumble");
  // A new map asks everyone to ready up again, and that is where it is refused.
  assert.deepEqual([ready("A1"), ready("B1")], [false, false]);
  const again = (id) => readySeat(room, id, true);
  assert.throws(() => again("B1"), /^Error: Hotfix only works on teammates/);
  assert.throws(() => choose("B1", "Health Pack"), /only works on teammates/);
  choose("B1", "Point Defense");
  again("B1");
  again("A1");
  // The last ready seat starts a private room.
  assert.equal(room.state.phase, "playing");
});

test("everyone in a room sees whose cover is up", () => {
  const room = lobby({ utility: "Point Defense" });
  for (const { id } of room.state.seats.slice(1)) readySeat(room, id, true);
  assert.equal(room.state.activeSeat, "A1");
  seatRequest(room, "A1", true, "play", {
    revision: room.revision,
    action: "use_utility",
    target: room.state.seats[0].pos,
  });
  for (const id of ["A1", "B1"])
    for (const compact of [true, false]) {
      const { field } = seatView(room, id, { full: true, compact });
      const wearer = [field.you, ...field.players].find((p) => p.pointDefense);
      assert.equal(wearer?.pointDefense, 2, id);
    }
});

test("the moves until the next meeting count the ones that are waiting", () => {
  const map = {
    zones: [
      { name: "Now", tiles: [[23, 0]] },
      { name: "Next", tiles: [at(5, 0)] },
    ],
    schedule: [
      { start: 1, end: 2, notice: 1 },
      { start: 3, end: 15, notice: 1 },
    ],
  };
  const goal = (turn, patch) => {
    const s = stage(
      {},
      { A1: { movesLeft: 0, actionsLeft: 0, ...patch } },
      { map },
    );
    // A1 has one turn left before round 3, in round 2.
    Object.assign(s, turn);
    const { movesBeforeStart, withSprint, needsSprint } = guide(
      s,
      "A1",
    ).objectives.find(({ kind }) => kind === "next");
    return [movesBeforeStart, withSprint, needsSprint];
  };
  const wait = { activeSeat: "B1", turnIndex: 2, nextSeats: ["A2", "B2"] };
  assert.deepEqual(goal(wait), [2, 4, false]);
  assert.deepEqual(goal(wait, { boost: 3 }), [5, 7, false]);
  assert.deepEqual(goal(wait, { boost: 1 }), [3, 5, true]);
  // In slime for that turn, it has no moves and the charge waits on.
  assert.deepEqual(goal(wait, { boost: 3, stun: 1 }), [0, 0, false]);
  // Stuck now and free on the next turn, it has them then.
  const now = { activeSeat: "A1", turnIndex: 1 };
  assert.deepEqual(goal(now, { boost: 3, stun: 1 }), [5, 7, false]);
});
