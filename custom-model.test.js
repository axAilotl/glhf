// How a custom chassis and the look of a rumble are drawn, without a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { Box3, Group } from "three";
import { makeArena } from "./arenas.js";
import { floorOf, has } from "./board.js";
import { utilities, weapons } from "./catalog.js";
import { chassisOf, customBots } from "./drives.js";
import { liveries } from "./livery.js";
import { piecesLayer, terrainLayer } from "./match-terrain.js";
import { createMatch } from "./match.js";
import { gear, robot } from "./models.js";
import { closing, insideArea } from "./modes/rumble.js";
import { footprintFor, rosterFor, sides } from "./roster.js";

const poses = [0, 0.2, 0.5, 0.8, 1];
const build = (bot, tool = "Glock", team = "A", stowed = "Bubble") =>
  robot(new Group(), bot, tool, team, stowed);
const meshes = (node) => {
  const list = [];
  node.traverse((o) => o.isMesh && list.push(o));
  return list;
};
const places = (node) => {
  node.updateMatrixWorld(true);
  return JSON.stringify(meshes(node).map((o) => o.matrixWorld.elements));
};
const boxOf = (node) => new Box3().setFromObject(node);

test("every legal build stands on the floor, fits its tile and moves", () => {
  for (const bot of customBots) {
    const model = build(bot);
    const { min, max } = boxOf(model);
    const floats = chassisOf(bot).motion === "hover";
    assert.ok(Math.abs(min.y) < 0.06 || (floats && min.y < 0.5), bot);
    // At the scale of the board a tile is just under 2.9 across, and the health
    // bar hangs at 3.5.
    assert.ok(max.y < 3.5 && min.x > -1.8 && min.z > -1.6, bot);
    const rest = places(model);
    for (const t of poses) {
      model.userData.stride(t);
      model.userData.special?.(t);
      const { min, max } = boxOf(model);
      for (const v of [...min, ...max]) assert.ok(Number.isFinite(v), bot);
      if (t === 0.2) assert.notEqual(places(model), rest, bot + " is stiff");
    }
    assert.equal(!!model.userData.special, !!chassisOf(bot).special, bot);
  }
});

test("motion, size and armor each change the build, and a key always gives the same one", () => {
  const seen = new Map(customBots.map((bot) => [places(build(bot)), bot]));
  assert.equal(seen.size, customBots.length);
  for (const bot of customBots) assert.equal(seen.get(places(build(bot))), bot);
  const tall = (size) =>
    boxOf(build(`Custom:wheels:${size}:light`, "Glock", "A", null)).max.y;
  assert.ok(tall("small") < tall("medium") && tall("medium") < tall("large"));
});

test("a custom chassis carries both pieces of its kit and wears a jetpack", () => {
  const held = (model) => {
    const found = [];
    model.traverse((o) => o.userData.gear && found.push(meshes(o).length));
    return found.sort();
  };
  const parts = (name) => meshes(gear(new Group(), name)).length;
  const bot = "Custom:biped:medium:light";
  for (const weapon of weapons)
    for (const utility of utilities) {
      if ([weapon, utility].includes("Jetpack")) continue;
      assert.deepEqual(
        held(build(bot, weapon, "A", utility)),
        [parts(weapon), parts(utility)].sort(),
        weapon + " and " + utility,
      );
    }
  const back = (tool, stowed) => boxOf(build(bot, tool, "A", stowed)).min.z;
  const bare = back("Glock", "Bubble");
  // Worn while it is in use, and while the weapon is.
  assert.ok(back("Jetpack", "Glock") < bare - 0.1);
  assert.ok(back("Glock", "Jetpack") < bare - 0.1);
});

test("twelve sides have twelve coats, and a robot without one keeps its own", () => {
  assert.deepEqual(Object.keys(liveries), sides);
  const coat = (team) =>
    JSON.stringify(
      meshes(build("Custom:quad:medium:heavy", "Glock", team)).map((o) =>
        o.material.color.getHex(),
      ),
    );
  assert.equal(new Set([null, ...sides].map(coat)).size, 13);
});

const board = makeArena({
  mode: "rumble",
  size: footprintFor("rumble", 12),
  seed: 4,
});
const kit = { bot: "Dusty", weapon: "Glock", utility: "Bubble" };
const rumble = (n, round) => ({
  ...createMatch(
    board,
    rosterFor("rumble", 12)
      .slice(0, n)
      .map((id) => ({ ...kit, id, team: id[0], name: id, control: "Agent" })),
  ),
  round,
});
// The tiles with a mesh of this colour on them.
const tilesIn = (layer, color) => {
  layer.updateMatrixWorld(true);
  const found = new Set();
  for (const o of meshes(layer))
    if (o.material.color.getHex() === color)
      found.add(
        [o.parent.position.x, o.parent.position.z].map(Math.round).join(),
      );
  return [...found].sort();
};

test("closed ground and ground that closes next are marked on both floors", () => {
  const s = rumble(12, 1);
  const [closed, soon] = [0xe0243c, 0xffb300];
  let announced = 0;
  for (const round of [1, 4, 6, 9, 11, 15]) {
    const next = closing({ board, round });
    announced += !!next;
    for (const deck of [0, 1]) {
      const layer = piecesLayer({ ...s, round }, deck, []);
      const tiles = [];
      for (let x = 0; x < board.width; x++)
        for (let y = 0; y < board.height; y++) {
          const p = deck ? [x, y, 1] : [x, y];
          if (!has(board.voids, p)) tiles.push(p);
        }
      const keys = (list) => list.map(([x, y]) => x + "," + y).sort();
      const open = (p) => insideArea(board, round, p);
      assert.deepEqual(
        tilesIn(layer, closed),
        keys(tiles.filter((p) => !open(p))),
      );
      assert.deepEqual(
        tilesIn(layer, soon),
        keys(
          tiles.filter(
            (p) => next && open(p) && !insideArea(board, next.start, p),
          ),
        ),
      );
    }
  }
  assert.equal(announced, 2);
});

test("only the starts in use are drawn, and nobody's once it is out", () => {
  const s = rumble(5, 1);
  const drawn = (state) => {
    const layer = [0, 1].map((deck) => piecesLayer(state, deck, []));
    return sides.filter((team) =>
      board.pads[team].some((p) =>
        tilesIn(layer[floorOf(p)], liveries[team].flat).includes(
          p[0] + "," + p[1],
        ),
      ),
    );
  };
  assert.deepEqual(drawn(s), ["A", "B", "C", "D", "E"]);
  s.seats[1] = { ...s.seats[1], hp: 0, pos: null, out: true };
  assert.deepEqual(drawn(s), ["A", "C", "D", "E"]);
  // The floor itself, which is kept for the whole match, has none.
  const floors = [0, 1].map((deck) => terrainLayer(board, deck));
  for (const team of sides)
    for (const floor of floors)
      assert.deepEqual(tilesIn(floor, liveries[team].flat), [], team);
});
