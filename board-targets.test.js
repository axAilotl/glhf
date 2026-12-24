import test from "node:test";
import assert from "node:assert/strict";
import { makeArena } from "./arenas.js";
import { LAYERS, same } from "./board.js";
import { boardTargets } from "./board-targets.js";
import { launch, step } from "./game.js";
import { soloTargets } from "./interactions.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { occupied } from "./match-world.js";

const duel = makeArena({ mode: "hill", seed: 1 });
for (const [weapon, tile, target] of [
  ["Glock", [8, 5], [8, 5]],
  ["Boinger", [7, 5], [6, 5]],
  ["Bass", [6, 5], [5, 5]],
  ["Chainsword", [6, 6], [5, 5]],
]) {
  test(`clicking a rival with ${weapon} sends a legal play to the engine`, () => {
    const s = createMatch(
      { ...duel, walls: [], voids: [], crates: [] },
      ["A1", "B1"].map((id) => ({
        id,
        name: id,
        team: id[0],
        control: "Human",
        bot: "Tread",
        weapon,
        utility: "Portal",
      })),
    );
    const [a, b] = s.seats;
    a.pos = [5, 5];
    b.pos = tile;
    for (const aim of [null, "gear"]) {
      const options = matchOptions(s);
      const choices = boardTargets(a, options, occupied(s), aim);
      const choice = choices.find((c) => same(c.at, tile));
      assert.deepEqual(choice, { action: "use", at: tile, target });
      const next = playMatch(s, choice).at(-1);
      assert.ok(next.seats[1].hp < b.hp);
      assert.equal(next.seats[0].actionsLeft, 0);
      assert.deepEqual(
        boardTargets(next.seats[0], matchOptions(next), occupied(next), "gear"),
        [],
      );
    }
  });
}

test("the Forklift distinguishes lift, safe drop, direct collision and a deliberate short throw", () => {
  const s = launch({
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    layout: "Custom",
    start: [5, 5],
    packageAt: [0, 0],
    dock: [14, 10],
    workers: [
      [6, 5],
      [5, 6],
    ],
    gear: "Forklift",
    utility: "Forklift",
    liveAI: false,
    count: 0,
  });
  const pick = (state, at, aim) =>
    boardTargets(
      state,
      { targets: soloTargets(state) },
      state.workers.map((pos) => ({ pos })),
      aim,
    ).find((c) => same(c.at, at))?.action;
  assert.equal(pick(s, [5, 6]), "use");
  assert.equal(pick(s, [5, 6], "help"), "help");
  const lifted = step(s, "use", [5, 6]);
  assert.equal(pick(lifted, [6, 5]), undefined);
  const ready = step(lifted, "wait");
  assert.equal(pick(ready, [6, 5]), "throw");
  assert.equal(pick(ready, [5, 6]), undefined);
  assert.equal(pick(ready, [5, 6], "gear"), "use");
  assert.equal(pick(ready, [5, 6], "throw"), "throw");
  assert.equal(pick(ready, [6, 5], "use"), undefined);
  assert.equal(pick(ready, [6, 5, 1], "throw"), undefined);
});
