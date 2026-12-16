import test from "node:test";
import assert from "node:assert/strict";
import { captureTurns, clockFor, priceArena } from "./route-budget.js";
import { makeArena, normalizeArena } from "./arenas.js";
import { arenaPath } from "./board-size.js";
import { createMatch, playMatch } from "./match.js";
import { witnessBoard, proofSeats } from "./foundry/convoy.js";
import { has } from "./board.js";

test("travel clocks use the four worked examples, reject over-cap routes and check notice", () => {
  assert.deepEqual(captureTurns(2, 16, 16), [4, 8]);
  assert.deepEqual(captureTurns(4, 16, 16), [3, 4]);
  assert.deepEqual(captureTurns(4, 3, 1), [1, 0]); // One ordinary move after pickup.
  assert.deepEqual(captureTurns(4, 5, 1), [1, 1]); // Sprint pickup cancels the sixth step.
  assert.equal(clockFor("ctf", [12]).roundCap, 21);
  assert.equal(clockFor("dom", [2, 4]).roundCap, 20);
  assert.equal(clockFor("escort", [20, 27]).roundCap, 30);
  assert.equal(clockFor("escort", [30, 42]).roundCap, 45);
  assert.throws(() => clockFor("ctf", [18]), /32 rounds/);
  assert.throws(() => clockFor("dom", [2, 6]), /26 rounds/);
  assert.throws(() => clockFor("escort", [31, 27]), /47 rounds/);
  assert.throws(() => clockFor("hill", [2, 6, 2]), /notice/);
  assert.throws(() => clockFor("hill", [2, 1.2, 4]), /whole/);
  assert.deepEqual(clockFor("hill", [2, 2, 2]), {
    roundCap: 15,
    schedule: [
      { start: 1, end: 5, notice: 1 },
      { start: 6, end: 10, notice: 4 },
      { start: 11, end: 15, notice: 9 },
    ],
  });
  assert.deepEqual(clockFor("hill", [3, 4, 2]).schedule, [
    { start: 1, end: 6, notice: 1 },
    { start: 7, end: 13, notice: 3 },
    { start: 14, end: 18, notice: 12 },
  ]);
});

test("Packing Slip opens in two heavy activations and prices every courier, even without stairs", () => {
  const board = makeArena();
  assert.deepEqual(board.price.legs, [2, 2, 2]);
  assert.deepEqual(
    board.schedule.map((s) => s.notice),
    [1, 4, 9],
  );
  assert.equal(Object.keys(board.price.byBot).length, 7);
  const [stairs] = board.stairs;
  assert.equal(arenaPath(board, stairs, [...stairs, 1], "Tread").length, 1);
  assert.ok(arenaPath(board, stairs, [...stairs, 1], "Dusty").length > 1);
  board.stairs.push(...board.elevators, ...board.ramps);
  board.elevators = [];
  board.ramps = [];
  assert.throws(() => normalizeArena(board), /Dusty|lift|ramp/);
});

test("Domination bypass avoids B, CTF proves both loaded and alternate routes for every bot", () => {
  const dom = makeArena({ mode: "dom" });
  for (const routes of Object.values(priceArena(dom).routes)) {
    const bypass = routes.at(-1);
    assert.ok(has(dom.zones[0].tiles, bypass[0]));
    assert.ok(has(dom.zones[2].tiles, bypass.at(-1)));
    assert.ok(bypass.every((p) => !has(dom.zones[1].tiles, p)));
  }
  const ctf = makeArena({ mode: "ctf" }),
    result = priceArena(ctf);
  assert.ok(result.roundCap >= 20 && result.roundCap <= 30);
  for (const paths of Object.values(result.routes))
    for (const [i, team, other] of [
      [0, "A", "B"],
      [3, "B", "A"],
    ]) {
      const [out, back, alt] = paths.slice(i, i + 3);
      assert.deepEqual(out.at(-1), ctf.flags[other]);
      assert.deepEqual(back.at(-1), ctf.chutes[team]);
      assert.deepEqual(alt.at(-1), ctf.chutes[team]);
      assert.ok(alt.length <= back.length + 5);
      assert.notDeepEqual(back, alt);
    }
});

test("both start assignments dispatch with two and four living workers via real match events", () => {
  const b = makeArena({ mode: "escort" });
  const { witnesses } = priceArena(b);
  assert.equal(witnesses.length, 4);
  for (const { count, commands, rounds, carrier } of witnesses) {
    let s = createMatch(witnessBoard(b, b.roundCap), proofSeats);
    for (const command of commands) {
      assert.equal(command.seat, s.activeSeat);
      s = playMatch(s, command).at(-1);
    }
    assert.equal(
      commands.find((c) => c.action === "dispatch").seat,
      proofSeats[carrier].id,
    );
    assert.equal(s.winner, "A");
    assert.equal(s.aboard, count);
    assert.equal(s.round, rounds);
    assert.ok(s.round <= Math.min(s.dispatched + 2, b.roundCap));
    assert.ok(commands.some((c) => c.action === "climb"));
    assert.equal(commands.filter((c) => c.action === "help").length, count);
  }
});
