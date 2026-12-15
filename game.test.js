import { vision, path } from "./patrol.js";
import test from "node:test";
import assert from "node:assert/strict";
import { setup, launch, step, valid, defaults, same, dirs } from "./game.js";
const overflow = [
  [1, 2],
  [1, 3],
  [1, 4],
  [3, 0],
  [3, 1],
  [3, 2],
  [3, 3],
  [5, 3],
  [5, 4],
  [5, 5],
  [5, 6],
  [7, 0],
  [7, 1],
  [7, 2],
];
const north = Array(6).fill("north"),
  east = Array(8).fill("east");
for (const [layout, walls, path] of [
  ["Dock 01", defaults.walls, [...north, ...east]],
  [
    "Overflow",
    overflow,
    [
      ...north,
      "east",
      "east",
      ...Array(4).fill("south"),
      "east",
      "east",
      ...Array(2).fill("north"),
      ...east.slice(4, 6),
      "south",
      "east",
      "east",
      "north",
      "north",
      "north",
    ],
  ],
]) {
  for (const mode of ["peaceful", "stealth", "chaos"])
    test(layout + " " + mode, () => {
      let game = launch(
        setup({
          walls,
          layout,
          count: 6,
          goal:
            mode === "stealth"
              ? "Ghost"
              : mode === "peaceful"
                ? "Pacifist"
                : "Delivery",
        }),
      );
      const act = (a) => {
        game = step(game, a);
      };
      for (const d of path) {
        if (mode === "stealth" && !game.cover && game.boxes) act("box");
        const target = game.pos.map((v, i) => v + dirs[d][i]);
        while (mode !== "stealth" && game.visitors.some((v) => same(v, target)))
          act(mode === "chaos" ? "use" : "ask");
        act(d);
      }
      assert.equal(game.phase, "won");
      if (mode === "stealth") assert.equal(game.alarms, 0);
      if (mode === "chaos") assert.ok(game.used);
      if (mode === "peaceful") assert.equal(game.used, 0);
    });
}
test("crates block vision and consecutive exposure triggers an alarm", () => {
  const s = launch(setup({ goal: "Ghost", count: 1 }));
  assert.ok(vision(s).some((p) => same(p, [0, 5])));
  assert.ok(!vision({ ...s, walls: [[0, 4]] }).some((p) => same(p, [0, 5])));
  const first = step(s, "wait");
  assert.equal(first.suspicion, 1);
  assert.equal(step(first, "wait").phase, "lost");
  assert.equal(step(step(s, "north"), "box").suspicion, 0);
});
test("constraints and editor", () => {
  assert.ok(
    !valid([
      [0, 5],
      [1, 6],
    ]),
  );
  assert.ok(!valid([[8, 0]]));
  assert.equal(step(launch(setup({ goal: "Pacifist" })), "use").phase, "lost");
  assert.equal(step(launch(setup({ goal: "Ghost" })), "ask").phase, "lost");
});
test("disguises require a pickup and are consumed once", () => {
  const start = launch(setup());
  assert.throws(() => step(start, "box"), /Pick up/);
  const collected = step(start, "north");
  assert.equal(collected.boxes, 1);
  assert.ok(!collected.pickups.some((p) => same(p, collected.pos)));
  let hidden = step(collected, "box");
  assert.equal(hidden.cover, 5);
  assert.equal(hidden.boxes, 0);
  for (let i = 0; i < 5; i++) hidden = step(hidden, "wait");
  assert.equal(hidden.cover, 0);
  assert.throws(() => step(hidden, "box"), /Pick up/);
});
test("quiet patrol forecast and backup pursuit use separate destinations", () => {
  const s = launch(setup({ count: 3 }));
  const quiet = step({ ...s, cover: 2 }, "wait");
  assert.deepEqual(quiet.visitors, s.nextVisitors);
  assert.deepEqual(quiet.sight, s.nextSight);
  assert.notDeepEqual(quiet.visitors, s.visitors);
  const alarm = step(step(s, "wait"), "wait");
  assert.equal(alarm.alarms, 1);
  assert.deepEqual(alarm.lastSeen, s.pos);
  assert.ok(alarm.alert > 0);
  assert.ok([4, 5].includes(alarm.bark.clip));
  assert.ok(
    path(alarm.visitors[1], alarm.parcel, s.walls).length <
      path(quiet.visitors[1], s.parcel, s.walls).length,
  );
});
