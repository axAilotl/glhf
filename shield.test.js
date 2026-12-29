// The owner's shield rules, each one played on the real engine.
import test from "node:test";
import assert from "node:assert/strict";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { CONNECTORS, atFloor, has } from "./board.js";
import { shell } from "./blast.js";
import { weapons } from "./catalog.js";
import { kitStats, stopsAtShield, weaponReadyNextTurn } from "./match-kit.js";
import { actionEffects } from "./action-effects.js";
import { matchStep } from "./match-pace.js";
import { damage } from "./match-world.js";
import { applyFrame, frameDelta } from "./match-tape.js";
import { summarizeEvents } from "./compact-view.js";
import { gearStatus, noTargets } from "./gear-status.js";

const me = [10, 8];
const east = (n, z) => atFloor([me[0] + n, me[1]], z);
const none = (keys) => Object.fromEntries(keys.map((k) => [k, []]));
const board = (mode, map) => ({
  mode,
  width: 24,
  height: 17,
  floors: 2,
  size: "compact",
  hash: "x",
  ...none(["walls", "voids", "crates", "repairs", "boosts", "ammoAt"]),
  ...none(["boxesAt", "spawns", "workers", "bus", ...CONNECTORS]),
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
  ...map,
});
function stage(kits = {}, place = {}, { mode = "hill", map } = {}) {
  const s = structuredClone(
    createMatch(
      board(mode, map),
      ["A1", "B1", "A2", "B2"].map((id) => ({
        id,
        team: id[0],
        name: id,
        control: "Agent",
        bot: "Tread",
        weapon: "Glock",
        utility: "Bubble",
        ...kits[id],
      })),
    ),
  );
  Object.assign(seat(s, "A1"), { pos: me, cooldowns: {} });
  for (const [id, patch] of Object.entries(place))
    Object.assign(seat(s, id), patch);
  return s;
}
const seat = (s, id) => s.seats.find((a) => a.id === id);
// Every roll comes up with its highest number.
const highest = (sides) => sides;
const play = (s, action, target) =>
  playMatch(s, { action, target }, undefined, false, highest).at(-1);
const up = (hp = 2) => ({ shield: 2, shieldHP: hp });
const state = (a) => [a.hp, a.shield, a.shieldHP];
const kinds = (a, b) => matchStep(a, b).effects.map((e) => e.kind);

test("the owner's arithmetic, for every hit size and shield", () => {
  for (const [hit, hp, left, loss] of [
    [1, 2, 1, 0],
    [1, 1, 0, 0],
    [2, 2, 0, 0],
    [2, 1, 0, 1],
    [3, 2, 0, 1],
    [4, 2, 0, 1],
    [4, 1, 0, 1],
    [9, 2, 0, 1],
  ]) {
    const s = stage({}, { B1: { pos: east(2), ...up(hp) } });
    s.lastEvent = {};
    assert.equal(damage(s, seat(s, "B1"), hit), loss);
    assert.deepEqual(state(seat(s, "B1")), [5 - loss, left ? 2 : 0, left]);
    assert.deepEqual(s.lastEvent.shieldHits, [{ id: "B1", remaining: left }]);
  }
  const s = stage({}, { B1: { pos: east(2), hp: 1, ...up(1) } });
  s.lastEvent = {};
  damage(s, seat(s, "B1"), 2);
  assert.equal(seat(s, "B1").hp, 0, "1 HP over can still knock out");
});

test("each weapon against a shielded flag carrier, and its preview", () => {
  const seen = {};
  for (const weapon of weapons) {
    const n = weapon === "Chainsword" ? 1 : 2;
    const flag = { flag: "A" };
    const s = stage(
      { A1: { weapon } },
      { B1: { pos: east(n), ...up(), ...flag } },
      { mode: "ctf" },
    );
    s.flags.A = { ...s.flags.A, at: null, carrier: "B1" };
    const targets = matchOptions(s).targets.use;
    const at = [east(n), east(1), me].find((p) => has(targets, p));
    const after = play(s, "use", at);
    const b = seat(after, "B1");
    seen[weapon] = [...state(b), b.stun, b.flag, kinds(s, after).join()];
    const row = actionEffects(s, seat(s, "A1"), { use: [at] }).use.results?.[0];
    if (weapon === "Mortar") continue;
    assert.deepEqual(
      [row.rolls, row.slips],
      [
        weapon === "Glizzy" ? { B1: [1, 3] } : undefined,
        weapon === "Grease Gun" ? ["B1"] : undefined,
      ],
    );
    // What a roll decides is not in the preview.
    if (row.rolls) continue;
    assert.equal(row.hp?.B1 ?? 0, b.hp - 5, weapon);
    assert.equal(row.shield?.B1 ?? 0, b.shieldHP - 2, weapon);
    assert.equal(row.drops, undefined, weapon);
  }
  assert.deepEqual(seen, {
    Glock: [5, 0, 0, 0, "A", "Glock,block,pop"],
    Gauss: [4, 0, 0, 0, "A", "Gauss,block,pop"],
    Chainsword: [2, 2, 2, 0, "A", "Chainsword"],
    Boomer: [5, 0, 0, 0, "A", "Boomer,block,pop"],
    Slime: [5, 2, 1, 0, "A", "Slime,block"],
    Bass: [5, 0, 0, 0, "A", "Bass,block,pop"],
    Boinger: [3, 2, 2, 0, "A", "Boinger"],
    Flamer: [5, 2, 1, 0, "A", "Flamer,block"],
    Mortar: [5, 2, 2, 0, "A", "Mortar"],
    Arc: [5, 0, 0, 0, "A", "Arc,block,pop"],
    Treadfefer: [4, 0, 0, 0, "A", "Treadfefer,block,pop"],
    // The shield takes the HP. The slip still moves the robot off the flag.
    "Grease Gun": [5, 2, 1, 0, null, "Grease Gun,slip,block"],
    Glizzy: [4, 0, 0, 0, "A", "Glizzy,block,pop"],
    Powerfist: [1, 2, 2, 0, "A", "Powerfist"],
  });
});

test("Arc still jumps through a shielded unit, and only lost HP drops cargo", () => {
  const s = stage(
    { A1: { weapon: "Arc" } },
    {
      B1: { pos: east(2), ...up(1), flag: "A" },
      B2: { pos: east(3), ...up(2) },
    },
    { mode: "ctf" },
  );
  s.flags.A = { ...s.flags.A, at: null, carrier: "B1" };
  const after = play(s, "use", east(2));
  assert.deepEqual(state(seat(after, "B1")), [4, 0, 0]);
  assert.equal(seat(after, "B1").flag, null);
  assert.deepEqual(state(seat(after, "B2")), [5, 0, 0]);
  assert.match(after.lastEvent.message, /B1 dropped/);
});

test("mortar then fire at one close are two hits", () => {
  const s = stage({}, { B1: { pos: east(4), shield: 9, shieldHP: 2 } });
  s.marks = [{ ...shell(east(4)), remaining: 1 }];
  s.fires = [{ at: east(4), remaining: 3, burned: 0 }];
  s.turnIndex = 4;
  s.activeSeat = "B2";
  const after = play(s, "wait");
  assert.deepEqual(state(seat(after, "B1")), [3, 0, 0], "4 costs 1, fire 1");
  assert.deepEqual(after.lastEvent.shieldHits, [{ id: "B1", remaining: 0 }]);
  assert.equal(after.lastEvent.blasts[0].hits[0].damage, 4);
  assert.deepEqual(kinds(s, after), ["impact", "block", "pop"]);
});

test("walking into fire spends the shield and stops the walk; falls and attention do not", () => {
  let s = stage({}, { A1: { shield: 1, shieldHP: 2 } });
  s.fires = [{ at: east(1), remaining: 3, burned: 0 }];
  let after = play(s, "east");
  assert.deepEqual(state(seat(after, "A1")), [5, 1, 1]);
  assert.equal(after.lastEvent.stop, "damage");
  assert.equal(seat(after, "A1").burned, 1);
  s = stage(
    {},
    { A1: { pos: east(0, 1), shield: 1, shieldHP: 2 } },
    { map: { voids: [east(1, 1)] } },
  );
  after = play(s, "east");
  assert.deepEqual(state(seat(after, "A1")), [4, 1, 2]);
  s = stage({}, { A1: { shield: 1, shieldHP: 2 } });
  after = playMatch(s, { action: "wait" }, undefined, true).at(-1);
  assert.deepEqual(state(seat(after, "A1")), [4, 1, 2]);
});

test("a shield locks every weapon but melee, and frees it on breaking", () => {
  for (const weapon of weapons) {
    const s = stage(
      { A1: { weapon, utility: "Transpose" } },
      { A1: { shield: 1, shieldHP: 2 }, B1: { pos: east(1) } },
      { map: { crates: [[10, 7]] } },
    );
    const { targets } = matchOptions(s);
    assert.equal(!targets.use, stopsAtShield(weapon), weapon);
    if (kitStats[weapon].breakage)
      assert.equal(!targets.break, stopsAtShield(weapon), weapon);
    assert.ok(targets.use_utility && targets.shove, weapon);
    if (!stopsAtShield(weapon)) continue;
    assert.throws(
      () => play(s, "use", east(1)),
      /Locked while your shield is up/,
    );
    Object.assign(seat(s, "A1"), { shield: 0, shieldHP: 0 });
    assert.ok(matchOptions(s).targets.use, weapon);
  }
});

test("readyNextTurn matches what the wearer can do on its next turn", () => {
  let s = stage();
  s = play(s, "use_utility", me);
  const said = [],
    could = [];
  for (let i = 0; i < 4; i++) {
    if (s.activeSeat === "A1") s = play(s, "wait");
    said.push(weaponReadyNextTurn(seat(s, "A1")));
    seat(s, "B1").pos = east(2);
    while (s.activeSeat !== "A1") s = play(s, "wait");
    could.push(!!matchOptions(s).targets.use);
  }
  assert.deepEqual(said, could);
  assert.deepEqual(could, [false, true, true, true]);
});

test("the event, not the frame, tells a hit from a shield running out", () => {
  // A2 plays just before B2. Its last action both hits B2 and starts B2's
  // turn, so the shield runs out in the same frame.
  const last = (hit) => {
    const s = stage({}, { A2: { pos: east(2), movesLeft: 0, actionsLeft: 1 } });
    Object.assign(seat(s, "B2"), { pos: me, shield: 1, shieldHP: 2 });
    seat(s, "A1").pos = [0, 0];
    Object.assign(s, { turnIndex: 3, activeSeat: "A2" });
    return [s, hit ? play(s, "use", me) : play(s, "wait")];
  };
  const [a, hit] = last(true),
    [b, idle] = last(false);
  assert.deepEqual(state(seat(hit, "B2")), state(seat(idle, "B2")));
  assert.deepEqual(kinds(a, hit), ["Glock", "block", "pop"]);
  assert.deepEqual(kinds(b, idle), ["pop"]);
  assert.deepEqual(hit.lastEvent.shieldHits, [{ id: "B2", remaining: 0 }]);
});

test("Bubble and Reboot refill to 2, and the field survives a tape and an old one", () => {
  let s = stage({ A1: { bot: "Reboot" } }, { A1: { shield: 1, shieldHP: 1 } });
  const row = actionEffects(s, seat(s, "A1"), matchOptions(s).targets).special;
  assert.deepEqual(row.results[0].shield, { A1: 1 });
  const next = play(s, "special", me);
  assert.deepEqual(state(seat(next, "A1")), [7, 2, 2]);
  assert.deepEqual(
    applyFrame(s, frameDelta(s, next), next.lastEvent).seats,
    next.seats,
  );
  // A frame from an old recording: a timer and no shield HP.
  s = stage({}, { B1: { pos: east(2), shield: 2 } });
  assert.ok(!("shieldHP" in seat(s, "B1")));
  assert.equal(
    seat(play(s, "use", east(2)), "B1").hp,
    5 - kitStats.Glock.damage,
  );
  const gone = structuredClone(s);
  seat(gone, "B1").shield = 0;
  gone.lastEvent = { seat: "B2", action: "wait" };
  assert.deepEqual(kinds(s, gone), ["pop"]);
});

test("a broken shield can be shoved and stomped at once, a whole one cannot", () => {
  const s = stage(
    { A1: { bot: "Stampede" } },
    { B1: { pos: east(1), ...up() }, A2: { pos: [11, 9] } },
  );
  const open = (x) => {
    const { shove, trample } = matchOptions(x).targets;
    return [has(shove ?? [], east(1)), has(trample ?? [], east(1))];
  };
  assert.deepEqual(open(s), [false, false]);
  s.lastEvent = {};
  damage(s, seat(s, "B1"), 1);
  assert.deepEqual(open(s), [false, false], "1 left still blocks");
  damage(s, seat(s, "B1"), 1);
  assert.deepEqual(open(s), [true, true]);
});

test("a melee knock-out through a shield leaves nothing of it for the return", () => {
  let s = stage(
    { A1: { weapon: "Chainsword" } },
    { B1: { pos: east(1), hp: 1, ...up() } },
  );
  s = play(s, "use", me);
  assert.deepEqual(s.lastEvent.disabled, ["B1"]);
  // It comes back without its action, then has a whole turn.
  for (let turn = 0; turn < 2; turn++) {
    do s = play(s, "wait");
    while (s.activeSeat !== "B1");
    assert.deepEqual(state(seat(s, "B1")), [5, 0, 0]);
  }
  assert.match(matchOptions(s).unavailable.use, /in sight/);
});

test("a walk into fire keeps the shield's hit in its one event line", () => {
  const s = stage({}, { A1: { shield: 1, shieldHP: 2 } });
  s.fires = [{ at: east(2), remaining: 3, burned: 0 }];
  const frames = playMatch(s, { action: "move_path", steps: ["east", "east"] });
  const events = summarizeEvents(
    frames.map((f, i) => ({
      event: { ...f.lastEvent, round: 1, revision: i + 1 },
    })),
    0,
    "B",
  );
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].steps, ["east", "east"]);
  assert.deepEqual(events[0].shieldHits, [{ id: "A1", remaining: 1 }]);
});

test("the match screen gives the engine's reason, and marks a locked weapon in either slot", () => {
  const s = stage({}, { A1: up(), B1: { pos: east(2) } });
  assert.equal(noTargets(matchOptions(s)), "Locked while your shield is up");
  assert.equal(
    noTargets(matchOptions(s), "break"),
    "Locked while your shield is up",
  );
  assert.equal(gearStatus(seat(s, "A1"), "Glock"), "Locked by shield");
  const swapped = play(s, "swap", me);
  assert.equal(seat(swapped, "A1").gear, "Bubble");
  assert.equal(gearStatus(seat(swapped, "A1"), "Glock"), "Locked by shield");
  assert.equal(gearStatus(seat(swapped, "A1"), "Bubble"), "Utility");
  const alone = stage();
  assert.match(noTargets(matchOptions(alone)), /in sight within 5/);
  assert.equal(gearStatus(seat(alone, "A1"), "Glock"), "4/4 ammo");
  assert.equal(noTargets({}), "No targets in range");
});
