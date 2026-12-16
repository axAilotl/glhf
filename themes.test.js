import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Box3, Group } from "three";
import { themes, themeIds, floorColor, isTheme } from "./themes.js";
import { floorDetail, prop, scenery } from "./environments.js";
import { previewBoard } from "./community-board.js";
import { mapThemes, normalizeMap } from "./shared-map.js";
import { themes as foundryThemes, makeArena } from "./arenas.js";
import { mapTool } from "./map-tools.js";
import { voiceInput } from "./director.js";
import { preset, stages } from "./board.js";
import { setup } from "./game.js";

const shape = (g) => {
  const parts = [];
  g.updateMatrixWorld(true);
  g.traverse((o) => {
    if (o.isMesh)
      parts.push([
        o.material.color.getHex(),
        ...o.matrixWorld.elements.map((n) => n.toFixed(3)),
      ]);
  });
  return JSON.stringify(parts);
};
const size = (g) => new Box3().setFromObject(g, true);

// Record the fills that previewBoard would put on a gallery card.
function preview(board) {
  const fills = new Set();
  const ctx = {
    beginPath() {},
    lineTo() {},
    closePath() {},
    setTransform() {},
    fill() {
      fills.add(this.fillStyle);
    },
  };
  previewBoard({ getContext: () => ctx }, board);
  return fills;
}

test("every theme is offered by the editors, and MCP schemas, and every stage uses one", () => {
  assert.deepEqual(Object.keys(mapThemes), themeIds);
  assert.deepEqual(foundryThemes, themeIds);
  const { theme, generate } = mapTool.inputSchema.properties;
  assert.deepEqual(theme.enum, themeIds);
  assert.deepEqual(generate.properties.theme.enum, themeIds);
  assert.ok(Object.values(stages).every((s) => isTheme(s.theme)));
  for (const bad of ["toString", "__proto__", "", undefined, ["city"]])
    assert.equal(isTheme(bad), false);
});

for (const id of themeIds)
  test(id + " has a label, palettes, a preview and solid one-tile art", () => {
    const { label, venue, sky, deck } = themes[id];
    assert.ok(label && venue && Number.isInteger(sky));
    for (const key of ["base", "rim", "tape", "ground", "slab"])
      assert.ok(Number.isInteger(deck[key]), key);
    assert.equal(deck.below.length, 4);
    assert.equal(deck.matchBelow.length, 2);
    for (const z of [0, 1])
      assert.notEqual(floorColor(id, [0, 0, z]), floorColor(id, [1, 0, z]));

    const board = {
      ...preset("Dock 01"),
      count: 7,
      layout: "Custom",
      theme: id,
    };
    assert.equal(normalizeMap(board).theme, id);
    assert.equal(setup(board).theme, id);
    assert.equal(makeArena({ theme: id }).theme, id);
    const fills = preview({ ...board, floors: 1 });
    for (const color of themes[id].preview) assert.ok(fills.has(color));
    const report = { round: 1, stage: id, robot: "Dusty", incident: "" };
    const { messages } = voiceInput({ report, speaker: 0 });
    assert.ok(messages[1].content.includes(venue));

    for (const deckLevel of [0, 1]) {
      const variants = new Set();
      for (let x = 0; x < 15; x++)
        for (let y = 0; y < 11; y++) {
          const [a, b] = [new Group(), new Group()];
          prop(a, id, x, y, deckLevel);
          prop(b, id, x, y, deckLevel);
          const drawn = shape(a);
          assert.equal(drawn, shape(b), "Same tile, same prop");
          variants.add(drawn);
          if (a.children.length === 0) assert.fail("Nothing drawn");
          const { min, max } = size(a);
          // Desert awnings already lean a little over the next tile.
          const reach = id === "desert" ? 0.71 : 0.56;
          for (const axis of ["x", "z"]) {
            assert.ok(min[axis] >= -reach && max[axis] <= reach, axis);
            assert.ok(max[axis] - min[axis] >= 0.8, "Fill the blocked tile");
          }
          assert.ok(max.y >= 0.6 && max.y <= 1.52, "Height " + max.y);
          const floor = new Group();
          floorDetail(floor, id, [x, y, deckLevel]);
          if (floor.children.length) assert.ok(size(floor).max.y <= 0.0101);
        }
      if (
        ["cyberpunk", "space", "forest", "lab", "factory", "airport"].includes(
          id,
        )
      )
        assert.ok(variants.size >= 3);
    }
    const world = new Group();
    scenery(world, id);
    // One floor and 16 corridor props, plus something to look at behind them.
    assert.ok(world.children.length > 17);
  });

test("theme selectors cover every registered theme", () => {
  for (const [file, attribute] of [
    ["editor.css", '.map-grid[data-theme="'],
    ["foundry.css", '#fy-grid[data-theme="'],
    ["community.css", '.post-art[data-theme="'],
    ["match-lobby.css", '.arena-art[data-map="'],
  ]) {
    const css = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const id of themeIds)
      assert.ok(css.includes(attribute + id + '"]'), file + " · " + id);
  }
});

test("a gallery card from a newer release still draws, but the map is refused", () => {
  const board = { ...preset("Dock 01"), count: 7, theme: "volcano" };
  assert.ok(preview(board).size > 3);
  assert.throws(() => normalizeMap(board), /theme/);
});
