// Run with node generator-smoke.mjs http://127.0.0.1:8787 against local Wrangler.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { generateMission } from "./mission-generator.js";
import { normalizeMap } from "./shared-map.js";
import { clockVersion } from "./arena-clock.js";
import { makeArena, newMap, normalizeArena } from "./arenas.js";
import { convertMode } from "./foundry/convert.js";
import { presetMap } from "./foundry/recipes.js";

const base = new URL(process.argv[2] || "http://127.0.0.1:8787");
assert.ok(
  ["127.0.0.1", "localhost"].includes(base.hostname),
  "Run against local Wrangler",
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader"],
});
const client = new Client({ name: "glhf-generator", version: "1" });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e));
const click = (selector) => page.click(selector);
const seeded = { seed: 0xffffffff, theme: "city", floors: 2, density: "dense" };

// Quick setup uses the same generators and submits the board shown in the preview.
async function quickSetup() {
  await page.goto(base.href);
  const sketch = () =>
    page.locator("#map-sketch").evaluate((el) => el.toDataURL());
  const previous = await sketch();
  await page.selectOption("#mission-mode", "Ghost");
  await page.selectOption("#quick-theme", seeded.theme);
  await page.selectOption("#quick-floors", "2");
  await page.selectOption("#quick-density", seeded.density);
  await page.fill("#quick-seed", String(seeded.seed));
  await click("#roll-map");
  const config = await page.evaluate(() => JSON.parse(localStorage.config));
  assert.equal(config.goal, "Ghost");
  assert.deepEqual(
    normalizeMap(config),
    normalizeMap({ ...generateMission(seeded), count: 7 }),
  );
  const lower = await sketch();
  assert.ok(previous !== lower);
  await page.reload();
  assert.equal(await page.inputValue("#quick-seed"), String(seeded.seed));
  assert.equal(await page.inputValue("#quick-density"), seeded.density);
  assert.ok(lower === (await sketch()));
  await click('[data-sketch="1"]');
  assert.ok(lower !== (await sketch()));
  await click("#roll-map");
  assert.notEqual(await page.inputValue("#quick-seed"), String(seeded.seed));
  assert.ok(lower !== (await sketch()));
  await click("#map");
  await click('[data-map="Dock 01"]');
  await page.selectOption("#mission-mode", "Delivery");

  await page.goto(new URL("/multiplayer", base).href);
  await page.selectOption("#agent-clock", "60");
  await page.selectOption("[data-seat=A2]", "Agent");
  await page.fill("#mp-brief", "All aboard!");
  await click('[data-mode="ctf"]');
  assert.equal(
    await page.locator('#quick-recipe option[value="packing"]').count(),
    0,
  );
  await page.selectOption("#quick-recipe", "ridge");
  await page.selectOption("#quick-size", "grand");
  await page.selectOption("#quick-theme", "forest");
  await click("#roll-map");
  assert.equal(await page.inputValue("#quick-theme"), "forest");
  const before = await sketch();
  await click('[data-sketch="1"]');
  assert.ok(before !== (await sketch()));
  await click('[data-mode="escort"]');
  await page.selectOption("#quick-theme", "cyberpunk");
  for (const size of ["compact", "grand"]) {
    await page.selectOption("#quick-size", size);
    const expected = makeArena(
      newMap({ mode: "escort", size, theme: "cyberpunk" }),
    );
    assert.ok(
      (await page.textContent(".sheet-label small")).includes(
        expected.hash.slice(0, 8),
      ),
    );
    assert.equal(
      await page.textContent("#max-minutes"),
      String(expected.roundCap * 2),
    );
  }
  assert.equal(await page.inputValue("#agent-clock"), "60");
  assert.equal(await page.inputValue("[data-seat=A2]"), "Agent");
  assert.equal(await page.inputValue("#mp-brief"), "All aboard!");
  await click("#open-foundry");
  await click("#fy-save");
  await click("#fy-use");
  const saved = await page.textContent(".sheet-label small");
  await click("#arena-preset");
  await page.selectOption("#quick-saved", "saved-0");
  assert.equal(await page.textContent(".sheet-label small"), saved);
  const created = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/arena" && r.ok(),
  );
  await click("#create-arena");
  const room = await (await created).json();
  assert.equal(room.boardHash.slice(0, 8), saved.slice(-8));
  assert.equal(room.clockChoice, 60);
  await page
    .locator(".ready-panel")
    .getByText(/60s per turn for everyone/)
    .waitFor();
}

async function editor() {
  await page.goto(base.href);
  await click('#ai[aria-pressed="true"]');
  await click("#edit");
  for (const key of ["theme", "floors", "density"])
    await page.selectOption("#map-" + key, String(seeded[key]));
  await click("#map-roll");
  const roll = await page.inputValue("#map-seed");
  assert.match(roll, /^\d+$/);
  await page.selectOption("#population", "19");
  await click("#save-map");
  await page.setViewportSize({ width: 1400, height: 940 });
  await page.fill("#map-seed", String(seeded.seed));
  await click("#map-generate");
  assert.ok(await page.isHidden("#save-map-copy"), "Roll into a fresh draft");
  await click("#undo");
  assert.equal(await page.inputValue("#map-seed"), roll);
  assert.ok(await page.isVisible("#save-map-copy"));
  await click("#redo");
  await click('[data-edit-floor="1"]');
  await click("#route");
  await page.waitForSelector(".map-grid .on-route");
  await click("#save-map");
  await click("#save");
  await page.waitForSelector("dialog", { state: "hidden" });
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage["glhf-maps-1"]),
  );
  assert.equal(saved.length, 2);
  for (const [i, seed] of [seeded.seed, Number(roll)].entries()) {
    const map = generateMission({ ...seeded, seed });
    assert.deepEqual(saved[i].data, normalizeMap({ ...map, count: 19 }));
  }
  await page.reload();
  await page.locator("#map").getByText(saved[0].title).waitFor();
  return saved[0].data;
}

async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const state = JSON.parse(result.content[0].text);
  assert.ok(!result.isError, state.error);
  return state;
}

async function coOp(saved) {
  await click("#link");
  const url = await page
    .locator("dialog textarea[readonly]")
    .first()
    .inputValue();
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes("/room/") && r.request().method() === "POST" && r.ok(),
    ),
    page.check("#allow"),
  ]);
  await click("#close");
  let state = await call("observe");
  assert.deepEqual(normalizeMap(state), saved);
  // Downsize to cap 19 active picketers at 12, then keep those 12 on the original map.
  for (const generate of [
    { seed: 0, theme: "office", floors: 1, density: "light" },
    seeded,
  ]) {
    const { revision } = state;
    const edit = { revision, generate };
    const preview = await call("edit_map", { ...edit, preview: true });
    const expected = normalizeMap({ ...generateMission(generate), count: 12 });
    assert.deepEqual(normalizeMap(preview.mapPreview), expected);
    const observed = await call("observe");
    assert.equal(observed.revision, revision);
    assert.deepEqual(normalizeMap(observed), normalizeMap(state));
    state = await call("edit_map", edit);
    assert.equal(state.revision, revision + 1);
    assert.deepEqual(normalizeMap(state), expected);
  }
  const run = await call("launch", { revision: state.revision });
  assert.deepEqual(run.pos, saved.start);
  const move = run.routes.find((r) => r.cost === 1);
  const next = await call("play", {
    revision: run.revision,
    action: "move_path",
    steps: move.steps,
  });
  assert.deepEqual(next.pos, move.to);
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem("glhf-film-2") || "[]")[0]?.events[0]
        ?.actor === "Agent",
  );
  await page.waitForSelector('[data-floor-view="1"]');
  await click("#link");
  await click("#disconnect");
  await page.waitForSelector("#go");
}

// Roll a grand ridge, switch its mode in place and undo back to the roll.
async function convert() {
  await page.goto(new URL("/multiplayer?foundry", base).href);
  await page.selectOption("#fy-recipe", "ridge");
  await page.selectOption("#fy-size", "grand");
  await page.fill("#fy-seed", "42");
  await click("#fy-roll");
  const price = () => page.textContent("#fy-price");
  const board = makeArena(newMap({ recipe: "ridge", size: "grand", seed: 42 }));
  assert.ok((await price()).includes(board.hash.slice(0, 8)));
  await page.fill("#fy-name", "Trust issues");
  await page.locator("#fy-name").blur();
  const named = normalizeArena({ ...board, title: "Trust issues" });
  for (const mode of ["escort", "ctf"]) {
    await page.selectOption("#fy-convert", mode);
    await click("#fy-convert-go");
    const next = convertMode(named, mode, clockVersion);
    assert.ok((await price()).includes(next.hash.slice(0, 8)), mode);
    assert.equal(await page.inputValue("#fy-mode"), mode);
    assert.equal(await page.inputValue("#fy-name"), "Trust issues");
    await click("#fy-undo");
    assert.ok((await price()).includes(named.hash.slice(0, 8)));
  }
}

async function foundry() {
  await page.goto(new URL("/multiplayer?foundry", base).href);
  await page.selectOption("#fy-recipe", "merger");
  await click("#fy-roll");
  const random = Number(await page.inputValue("#fy-seed"));
  const hash = (seed, generatorVersion) =>
    makeArena(newMap({ mode: "ctf", seed, generatorVersion })).hash.slice(0, 8);
  const price = await page.textContent("#fy-price");
  assert.ok(price.includes(hash(random)) && price.startsWith("20 rounds"));
  await click("#fy-preset");
  const preset = makeArena(presetMap("merger", "ctf"));
  assert.equal(preset.roundCap, 20);
  assert.ok(
    (await page.textContent("#fy-price")).includes(preset.hash.slice(0, 8)),
  );
  const seed = random === 42 ? 43 : 42;
  await page.fill("#fy-seed", String(seed));
  await click("#fy-roll");
  // A seed from an older map still builds that map.
  await page.selectOption("#fy-generator", "2");
  await page.fill("#fy-seed", String(seed));
  await click("#fy-roll");
  assert.ok((await page.textContent("#fy-price")).includes(hash(seed, 2)));
  await click("#fy-undo");
  await click("#fy-upper");
  await click("#fy-route");
  await page.waitForSelector('#fy-grid [data-plot="0,0,1"]');
  await page.waitForSelector('#fy-grid path[d*="L"]', { state: "attached" });
  await click("#fy-use");
  assert.equal(
    await page.textContent(".sheet-label small"),
    "SEED " + seed + " · " + hash(seed),
  );
}

try {
  await quickSetup();
  await coOp(await editor());
  await convert();
  await foundry();
  assert.deepEqual(errors, []);
  console.log(
    "Quick setup previews, saved maps and room clock, solo rolls, undo, MCP edits, mode conversion and Foundry routes passed",
  );
} finally {
  await client.close();
  await browser.close();
}
