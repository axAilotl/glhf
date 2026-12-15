import { maps, stages } from "./catalog.js";
import { vision, path } from "./patrol.js";
import test from "node:test";
import assert from "node:assert/strict";
import { setup, launch, step, valid, same, dirs } from "./game.js";
for (const layout of maps) {
  const { walls } = stages[layout];
  const route = [
    ...path([0, 6], [0, 0], walls),
    ...path([0, 0], [8, 0], walls),
  ];
  const moves = route.map((p, i) => {
    const start = route[i - 1] || [0, 6];
    return Object.keys(dirs).find((key) =>
      same(
        dirs[key],
        p.map((v, j) => v - start[j]),
      ),
    );
  });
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
      for (const d of moves) {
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
test("announced shoves can be dodged, canceled or avoided by disguise", () => {
  const first = step(launch(setup()), "north");
  assert.deepEqual(first.threat.tile, first.pos);
  assert.deepEqual(first.threat.source, [0, 4]);
  for (const action of ["east", "ask", "box", "use"]) {
    const s = step(first, action);
    assert.equal(s.integrity, 3, action);
    assert.equal(s.impact, null);
  }
  const blocked = step(first, "north");
  assert.equal(blocked.integrity, 2);
  assert.deepEqual(blocked.pos, [0, 6]);
});
test("a robot ignoring the picket line loses the run", () => {
  let s = step(launch(setup()), "north");
  for (let hp = 2; hp >= 0; hp--) {
    assert.ok(s.threat);
    s = step(s, "wait");
    assert.equal(s.integrity, hp);
  }
  assert.equal(s.phase, "lost");
  assert.match(s.log[0], /disabled/);
});
test("a dropped parcel remains on the board and can be recovered", () => {
  let s = launch(setup());
  for (const a of ["north", "ask", ...Array(5).fill("north"), "wait", "wait"])
    s = step(s, a);
  assert.equal(s.parcel, null);
  assert.ok(s.threat);
  const drop = step(s, "wait");
  assert.deepEqual(drop.parcel, s.pos);
  assert.equal(drop.impact.dropped, true);
  assert.deepEqual(drop.pos, [1, 0]);
  assert.equal(step(drop, "west").parcel, null);
});

test("Magnet retrieves a parcel at range, Portal crosses occupied tiles and recharges", () => {
  let s = launch(setup({ bot: "Tread", gear: "Magnet", count: 0 }));
  assert.ok(step(s, "use").parcel);
  s = step(step(s, "north"), "north");
  assert.equal(step(s, "use").parcel, null);
  let t = launch(setup({ bot: "Otto", gear: "Portal", count: 1 }));
  t = step(t, "north");
  assert.ok(t.threat);
  t = step(t, "use");
  assert.deepEqual(t.pos, [0, 2]);
  assert.equal(t.integrity, 3);
  assert.throws(() => step(t, "use"), /recharging/);
  for (let i = 0; i < 3; i++) t = step(t, "east");
  assert.equal(t.cooldown, 0);
});
test("Bubble absorbs the announced hit and gives two more turns of cover", () => {
  let s = step(launch(setup({ gear: "Bubble" })), "north");
  assert.ok(s.threat);
  for (const a of ["use", "wait", "wait"]) {
    s = step(s, a);
    assert.equal(s.integrity, 3);
  }
  assert.ok(s.threat);
  assert.equal(step(s, "wait").integrity, 2);
});
test("custom edits preserve the selected environment", () => {
  const s = setup({ layout: "Dune Shift" });
  const custom = setup({ ...s, layout: "Custom", walls: [] });
  assert.equal(launch(custom).theme, "desert");
  assert.deepEqual(custom.walls, []);
});
