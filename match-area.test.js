import { anyKit, readySeat } from "./any-kit.js";
import test from "node:test";
import assert from "node:assert/strict";
import { privateLobby } from "./agent-games.js";
import { makeArena } from "./arenas.js";
import { shell } from "./blast.js";
import { has } from "./board.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { matchGear } from "./match-effects.js";
import { kitStats } from "./match-kit.js";
import { expireTurn, seatRequest, seatView } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";

for (const weapon of ["Chainsword", "Bass"]) {
  test(`${weapon} works at spawn without a target and records the empty activation`, () => {
    const room = privateLobby({
      ...anyKit,
      name: "Echo",
      weapon,
      duel: true,
      seed: 1,
    });
    const { initial } = readySeat(room, "B1", true);
    const actor = room.state.seats[0];
    const view = () => seatView(room, "A1", { compact: true });
    const use = () =>
      seatRequest(room, "A1", true, "play", {
        revision: room.revision,
        action: "use",
      });
    const { options } = view();
    assert.deepEqual(options.targets.use, [actor.pos]);
    assert.ok(options.area.length);
    assert.equal(has(options.area, actor.pos), false);
    const { deltas, moveResult } = use();
    assert.equal(moveResult.actionsLeft, 0);
    assert.equal(moveResult.movesLeft, actor.movesLeft);
    assert.equal(moveResult.turnEnded, false);
    const spent = view().options;
    assert.equal(spent.targets.use, undefined);
    assert.equal(spent.area, undefined);
    assert.throws(use);
    assert.equal(
      room.state.seats[0].ammo,
      actor.ammo - (weapon === "Bass" ? 1 : 0),
    );
    const entries = [{ delta: initial }, ...deltas];
    const passRound = () => {
      entries.push(...expireTurn(room, room.deadline));
      entries.push(...expireTurn(room, room.deadline));
      assert.equal(room.state.activeSeat, "A1");
    };
    passRound();
    if (weapon === "Bass") {
      assert.equal(view().options.targets.use, undefined);
      assert.throws(use);
      passRound();
    }
    assert.deepEqual(view().options.targets.use, [actor.pos]);
    while (room.deadline) entries.push(...expireTurn(room, room.deadline));
    const tape = normalizeMatchTape(matchTape(room, entries));
    const [before, after] = matchFrames(tape);
    assert.deepEqual(after.lastEvent.target, actor.pos);
    const [effect] = matchGear(before, after);
    assert.equal(effect.kind, weapon);
    assert.deepEqual(effect.hits, []);
  });
}

// Stage four couriers on a clear section of a two-deck Foundry board.
const board = makeArena({ mode: "hill", seed: 1 });
function stage(weapon, overrides = {}, walls = []) {
  const s = createMatch(
    { ...board, walls, crates: [], voids: [] },
    ["A1", "B1", "A2", "B2"].map((id) => ({
      id,
      team: id[0],
      name: id,
      bot: "Tread",
      weapon,
      utility: "Bubble",
      control: "Human",
    })),
  );
  const positions = {
    A1: [5, 5],
    B1: [13, 5],
    A2: [2, 11],
    B2: [15, 12],
    ...overrides,
  };
  for (const a of s.seats) a.pos = positions[a.id];
  return s;
}

test("Chainsword hits everyone around it in any of eight directions, its own team included", () => {
  const ring = [
    [4, 4],
    [5, 4],
    [6, 4],
    [6, 5],
    [6, 6],
    [5, 6],
    [4, 6],
    [4, 5],
  ];
  for (let i = 0; i < 8; i += 2) {
    const s = stage("Chainsword", {
      B1: ring[i],
      A2: ring[(i + 2) % 8],
      B2: ring[i + 1],
    });
    const { area, targets } = matchOptions(s);
    assert.deepEqual(targets.use, [[5, 5]]);
    assert.deepEqual(area.map(String).sort(), ring.map(String).sort());
    assert.throws(() => playMatch(s, { action: "use", target: [7, 5] }));
    const [next] = playMatch(s, { action: "use" });
    for (const a of next.seats)
      assert.equal(
        a.hp,
        a.maxHP - (a.id === "A1" ? 0 : kitStats.Chainsword.damage),
        String(a.pos),
      );
    const [effect] = matchGear(s, next);
    assert.deepEqual(effect.hits.map((hit) => hit.id).sort(), [
      "A2",
      "B1",
      "B2",
    ]);
    // Clients that address an opponent explicitly still trigger the same sweep.
    const [aimed] = playMatch(s, { action: "use", target: ring[i + 1] });
    assert.deepEqual(aimed.seats, next.seats);
    assert.deepEqual(aimed.lastEvent.target, s.seats[0].pos);
  }
});

test("a spin on the upper deck respects blocked corners and never reaches downstairs", () => {
  const s = stage(
    "Chainsword",
    { A1: [5, 5, 1], B1: [6, 6, 1], A2: [4, 5, 1], B2: [5, 6] },
    [[6, 5, 1]],
  );
  const { area } = matchOptions(s);
  assert.ok(has(area, [4, 6, 1]));
  for (const target of [
    [5, 5, 1],
    [6, 5, 1],
    [6, 6, 1],
    [5, 6],
  ]) {
    assert.equal(has(area, target), false);
  }
  assert.throws(() => playMatch(s, { action: "use", target: [6, 6, 1] }));
  assert.throws(() => playMatch(s, { action: "use", target: [5, 6] }));
  // Only the teammate beside it on the deck is in reach.
  const [next] = playMatch(s, { action: "use", target: [5, 5, 1] });
  for (const a of next.seats)
    assert.equal(
      a.maxHP - a.hp,
      a.id === "A2" ? kitStats.Chainsword.damage : 0,
    );
});

test("Bass hits visible allies and rivals within two steps, sparing its user and targets behind cover", () => {
  const s = stage("Bass", { B1: [7, 5], A2: [4, 5], B2: [5, 7] }, [[5, 6]]);
  const { area } = matchOptions(s);
  assert.ok(has(area, [7, 5]) && has(area, [4, 4]));
  assert.ok(!has(area, [5, 7]) && !has(area, [7, 6]));
  assert.throws(() => playMatch(s, { action: "use", target: [7, 6] }));
  const [next] = playMatch(s, { action: "use" });
  for (const a of next.seats)
    assert.equal(
      a.hp,
      a.maxHP - (["B1", "A2"].includes(a.id) ? kitStats.Bass.damage : 0),
    );
  const [effect] = matchGear(s, next);
  assert.deepEqual(effect.hits.map((hit) => hit.id).sort(), ["A2", "B1"]);
  s.seats[0].ammo = 0;
  assert.equal(matchOptions(s).targets.use, undefined);
  assert.throws(() => playMatch(s, { action: "use" }));
});

test("a single-target kit still requires an eligible unit", () => {
  const s = stage("Slime");
  assert.equal(matchOptions(s).targets.use, undefined);
  assert.throws(() => playMatch(s, { action: "use" }));
  assert.throws(() => playMatch(s, { action: "use", target: s.seats[0].pos }));
});

for (const weapon of ["Flamer", "Mortar"]) {
  test(`${weapon} can prepare unoccupied ground within legal range`, () => {
    const s = stage(weapon, {}, [[6, 5]]);
    const targets = matchOptions(s).targets.use;
    const target = weapon === "Flamer" ? [5, 8] : [7, 7];
    assert.ok(has(targets, target));
    for (const invalid of [
      [6, 5],
      [5, 6, 1],
      [5, 11],
    ])
      assert.throws(() => playMatch(s, { action: "use", target: invalid }));
    const [next] = playMatch(s, { action: "use", target });
    assert.equal(next.seats[0].ammo, s.seats[0].ammo - 1);
    assert.equal(next.seats[0].actionsLeft, 0);
    if (weapon === "Flamer")
      assert.deepEqual(
        next.fires.map((f) => f.at),
        [
          [5, 6],
          [5, 7],
          [5, 8],
        ],
      );
    else assert.deepEqual(next.marks, [shell(target)]);
    s.seats[0].ammo = 0;
    assert.throws(() => playMatch(s, { action: "use", target }));
  });
}
