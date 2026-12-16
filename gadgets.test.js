import test from "node:test";
import assert from "node:assert/strict";
import { LAYERS, same, has } from "./board.js";
import { step } from "./game.js";
import { seed } from "./patrol.js";
import { startRun, makeEvent, playEvent } from "./run.js";
import { newCapture, appendCapture, frames } from "./tape.js";
import { publication } from "./publication.js";

function arena(changes = {}, visitors = []) {
  const s = startRun({
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    theme: "warehouse",
    layout: "Custom",
    floors: 2,
    ramps: [[10, 9]],
    liveAI: false,
    start: [3, 5],
    packageAt: [0, 0, 1],
    dock: [14, 0],
    bot: "Tread",
    weapon: "Mortar",
    utility: "Forklift",
    ...changes,
  });
  s.visitors = visitors;
  return seed(s);
}
test("a delayed impact hits the occupant placed there by a forklift on the following turn", () => {
  let s = arena({ gear: "Forklift" }, [[3, 4]]);
  s = step(s, "use", [3, 4]);
  assert.equal(s.carry.kind, "picketer");
  assert.equal(s.visitors.length, 0);
  s = step(s, "swap");
  s = step(s, "wait");
  s = step(s, "use", [4, 5]);
  assert.deepEqual(s.marks, [{ at: [4, 5], remaining: 2, splash: 2 }]);
  s = step(s, "wait");
  assert.equal(s.marks[0].remaining, 1);
  assert.equal(s.cleared, 0);
  s = step(s, "swap");
  assert.equal(s.marks.length, 1);
  s = step(s, "use", [4, 5]);
  assert.equal(s.visitors.length, 1);
  s = step(s, "wait");
  assert.deepEqual(s.blasts[0], [4, 5]);
  assert.equal(s.blasts.length, 9);
  assert.equal(s.integrity, s.maxHP - 2);
  assert.equal(s.marks.length, 0);
  assert.equal(s.cleared, 1);
  assert.equal(s.carry, null);
  assert.equal(s.ammo, 3);
});
test("marks are attached to tiles and do not follow moving service bots", () => {
  let s = arena({ dronesAt: [[6, 5]] });
  s = step(step(s, "use", [6, 5]), "wait");
  assert.ok(!same(s.drones[0].pos, [6, 5]));
  s = step(s, "wait");
  assert.deepEqual(s.blasts[0], [6, 5]);
  // It wandered off the marked tile but not out of the area.
  assert.equal(s.drones[0].hp, 1);
  const crate = arena({ crates: [[5, 5]] });
  assert.equal(
    step(step(step(crate, "use", [5, 5]), "wait"), "wait").crates.length,
    0,
  );
});
test("Transpose directly deals zero damage, but the destination and pending hazards still matter", () => {
  let s = arena({ bot: "Otto", utility: "Transpose", workers: [[5, 5]] });
  const clean = step(step(s, "swap"), "use", [5, 5]);
  assert.equal(clean.integrity, s.integrity);
  assert.equal(clean.workerHP[0], 4);
  assert.deepEqual(clean.pos, [5, 5]);
  assert.deepEqual(clean.workers, [[3, 5]]);
  s = step(s, "use", [4, 5]);
  s = step(s, "east");
  s = step(s, "wait");
  s = step(s, "swap");
  s = step(s, "use", [5, 5]);
  s = step(s, "wait");
  assert.deepEqual(s.pos, [5, 5]);
  assert.equal(s.integrity, s.maxHP - 2);
  assert.equal(s.workersLost, 1);
  assert.equal(s.workers.length, 0);
  assert.equal(s.cooldown, 2);
});
test("hot sauce lasts through three phases, respects walls and burns a crossing unit only once per round", () => {
  let s = arena({
    bot: "Reboot",
    weapon: "Flamer",
    walls: [[6, 5]],
    crates: [[5, 5]],
  });
  assert.throws(() => step(s, "use", [6, 5]));
  assert.throws(() => step(s, "use", [5, 4]));
  s = step(s, "use", [5, 5]);
  assert.deepEqual(
    s.fires.map((f) => f.at),
    [
      [4, 5],
      [5, 5],
    ],
  );
  assert.equal(s.crateHP[0], 2);
  s = step(s, "east");
  assert.equal(s.integrity, s.maxHP - 1);
  assert.equal(s.crateHP[0], 2);
  s = step(s, "west");
  assert.equal(s.integrity, s.maxHP - 1);
  s = step(s, "wait");
  s = step(s, "east");
  assert.equal(s.integrity, s.maxHP - 2);
  assert.equal(s.crateHP[0], 1);
  s = step(s, "west");
  s = step(s, "wait");
  s = step(s, "wait");
  assert.equal(s.integrity, s.maxHP - 2);
  assert.deepEqual(s.fires, []);
  assert.deepEqual(s.crates, []);
});
test("Arc visits a conducting cycle once and can return to its own courier", () => {
  const s = arena({ weapon: "Arc", bot: "Stampede" });
  s.drones = [
    [4, 5],
    [4, 6],
    [3, 6],
    [4, 5, 1],
  ].map((pos, id) => ({ pos, id, hp: 3 }));
  const next = step(s, "use", [4, 5]);
  assert.equal(next.arcs.length, 4);
  assert.deepEqual(
    next.drones.map((d) => d.hp),
    [1, 1, 1, 3],
  );
  assert.equal(next.integrity, s.maxHP - 2);
  assert.equal(new Set(next.bolts.slice(1).map(String)).size, 4);
});
test("a decoy records three movements, replays one per phase and draws a nearby patrol", () => {
  let s = arena({ bot: "Biscuit", utility: "Double", gear: "Double" });
  assert.throws(() => step(s, "use", [3, 6]), /Move first/);
  for (const a of ["east", "north", "east", "wait", "south"]) s = step(s, a);
  s.visitors = [[5, 9]];
  seed(s);
  s = step(step(s, "use", [5, 7]), "wait");
  assert.deepEqual(s.double.pos, [5, 7]);
  assert.equal(s.double.remaining, 3);
  assert.deepEqual(s.visitors[0], [5, 8]);
  assert.equal(s.patrol[0].mode, "pursue");
  s = step(s, "wait");
  assert.deepEqual(s.double.pos, [5, 6]);
  s = step(s, "wait");
  assert.deepEqual(s.double.pos, [6, 6]);
  s = step(s, "wait");
  assert.deepEqual(s.double.pos, [6, 7]);
  assert.equal(s.double.remaining, 0);
  assert.equal(step(s, "wait").double, null);
});
test("a shove can push a whole queue off a ledge and land a picketer in hot sauce", () => {
  const s = arena(
    { start: [3, 5, 1], voids: [[6, 5, 1]], workers: [[4, 5, 1]] },
    [[5, 5, 1]],
  );
  s.fires = [{ at: [6, 5], remaining: 2 }];
  const next = step(s, "shove", [4, 5, 1]);
  assert.deepEqual(next.workers, [[5, 5, 1]]);
  assert.equal(next.cleared, 1);
  assert.deepEqual(next.falls[0].to, [6, 5]);
  const blocked = { ...s, walls: [[6, 5]] };
  assert.throws(() => step(blocked, "shove", [4, 5, 1]));
  assert.deepEqual(blocked.workers, [[4, 5, 1]]);
  assert.equal(blocked.patrol[0].hp, 2);
});
test("picketers receive one fall hit. A robot pushed off a ledge also takes the shove", () => {
  const top = arena({ start: [3, 5, 1], voids: [[5, 5, 1]] }, [[4, 5, 1]]);
  const down = step(top, "shove", [4, 5, 1]);
  assert.deepEqual(down.visitors, [[5, 5]]);
  assert.equal(down.patrol[0].hp, 1);
  for (const bot of ["Tread", "Reboot", "Stampede"]) {
    const s = arena({ bot, start: [3, 5, 1], voids: [[4, 5, 1]] }, [[2, 5, 1]]);
    s.patrol[0].tier = 3;
    const next = step(s, "wait");
    assert.deepEqual(next.pos, bot === "Stampede" ? s.pos : [4, 5]);
    assert.equal(next.integrity, s.integrity - (bot === "Tread" ? 2 : 1));
  }
});
test("a passenger can cross a connector, be rescued or be put down over a ledge", () => {
  let s = arena({
    gear: "Forklift",
    workers: [[3, 4]],
    ramps: [[4, 5]],
    voids: [[5, 5, 1]],
  });
  s = step(s, "use", [3, 4]);
  assert.equal(s.carry.kind, "worker");
  const helped = step(step(s, "wait"), "help");
  assert.equal(helped.rescued, 1);
  assert.equal(helped.carry, null);
  s = step(step(s, "east"), "climb");
  assert.ok(has(s.targets, [5, 5, 1]));
  s = step(s, "use", [5, 5, 1]);
  assert.deepEqual(s.workerHP, [3]);
  assert.deepEqual(s.workers, [[5, 5]]);
});
test("shared replays retain the exact marked tiles, passenger and impact", () => {
  let s = arena({ gear: "Forklift", workers: [[3, 4]], dronesAt: [[6, 7]] });
  const tape = newCapture(s);
  for (const [action, target] of [
    ["use", [3, 4]],
    ["swap"],
    ["wait"],
    ["use", [4, 5]],
    ["swap"],
    ["wait"],
    ["use", [4, 5]],
    ["wait"],
  ]) {
    s = playEvent(s, makeEvent(s, "play", { action, target }, "Agent"));
    appendCapture(tape, s);
  }
  const result = publication("replay", {
    title: "Redelivery",
    data: JSON.parse(JSON.stringify(tape)),
  });
  const shots = frames(result.data);
  assert.equal(shots[1].carry.kind, "worker");
  assert.deepEqual(shots[4].marks[0].at, [4, 5]);
  assert.equal(shots[4].carry.unit.hp, 4);
  assert.deepEqual(shots[8].blasts[0], [4, 5]);
  assert.equal(shots[8].blasts.length, 9);
  assert.equal(shots[8].workersLost, 1);
  assert.deepEqual(shots[8].drones, s.drones);
});

test("Stampede can choose any adjacent unit for trample without changing the picketer count for neutral targets", () => {
  const s = arena(
    {
      bot: "Stampede",
      level: 3,
      start: [1, 5],
      workers: [[3, 6]],
      dronesAt: [[4, 5]],
    },
    [[3, 4]],
  );
  s.pos = [3, 5];
  const ready = step(s, "swap");
  assert.deepEqual(ready.specialExits, [
    [3, 4],
    [4, 5],
    [3, 6],
  ]);
  const next = step(ready, "special", [4, 5]);
  assert.equal(next.drones.length, 0);
  assert.deepEqual(next.pos, [4, 5]);
  assert.equal(next.cleared, 0);
  const other = step(ready, "special", [3, 6]);
  assert.equal(other.workersLost, 1);
  assert.equal(other.workers.length, 0);
  assert.equal(other.cleared, 0);
});
