import {
  agentMap,
  shareMoment,
  visitShares,
  cleanupShares,
} from "./share-smoke.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: [
    "--enable-unsafe-swiftshader",
    ...(process.env.MAP ? ["--host-resolver-rules=" + process.env.MAP] : []),
  ],
});
const context = await browser.newContext({
  viewport: { width: 1360, height: 820 },
});
const p = await context.newPage();
try {
  p.setDefaultTimeout(30000);
  const errors = [];
  p.on("pageerror", (e) => {
    errors.push(e);
    console.error(e);
  });
  await p.addInitScript(() => {
    window.voices = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > 0.25)
        window.voices.push({
          speed: this.playbackRate.value,
          duration: this.buffer.duration,
        });
      return start.apply(this, args);
    };
  });
  await p.goto(process.argv[2] || "http://localhost:8787");
  await p.waitForSelector("#go");
  // Fixed Ghost route exercises the deterministic patrols. Live AI has its own smoke test.
  await p.click('#ai[aria-pressed="true"]');
  await p.waitForSelector('#ai[aria-pressed="false"]');
  await p.click("#brief");
  await p.fill("#prompt textarea", "Stay quiet. Deliver the parcel.");
  await p.click("#prompt button");
  await p.selectOption("#mission-mode", "Ghost");
  await p.click("#link");
  const url = new URL(
    await p
      .locator("dialog[open] article textarea[readonly]")
      .first()
      .inputValue(),
  );
  let client = new Client({ name: "glhf-test", version: "2" });
  await client.connect(new StreamableHTTPClientTransport(url));
  assert.ok(
    (await client.listTools()).tools.some((t) => t.name === "edit_map"),
  );
  let state;
  async function call(name, args = {}, rejected = false) {
    const previous = state;
    const result = await client.callTool({
      name,
      arguments: { ...(state ? { revision: state.revision } : {}), ...args },
    });
    state = JSON.parse(result.content[0].text);
    assert.equal(!!result.isError, rejected, state.error || name);
    if (rejected && args.revision === undefined)
      assert.equal(previous.revision, state.revision);
    return state;
  }
  await call("observe");
  assert.match(state.brief, /Stay quiet/);
  assert.equal(state.boxesAt.length, 2);
  assert.equal(state.boxSteps, 3);
  await call("scenario", { goal: "Rush", count: 0 }, true);
  await call("edit_map", { base: "blank" }, true);
  assert.equal(state.goal, "Ghost");
  await p.check("#allow");
  await p.waitForResponse(
    (r) => r.url().includes("/room/") && r.status() === 200,
  );
  await p.click("#close");
  await call("observe");
  assert.equal(state.agentSetup, true);
  const mapLink = await agentMap(p, call);
  await call("stage", { layout: "Overflow" });
  await call("scenario", { goal: "Ghost", count: 7 });
  await call("loadout", { bot: "Dusty", weapon: "Slime", utility: "Portal" });
  await p.locator("#map").getByText("Overflow", { exact: true }).waitFor();
  await p.waitForSelector('[data-value="Slime"].on');
  await call("launch");
  assert.equal(state.liveAI, false);
  await call("say", { text: "Union approved delivery service!" });
  await p.locator(".bubble.radio").waitFor();
  await p.waitForFunction(() => window.voices.some((v) => v.speed !== 1));
  assert.equal(state.turn, 1);
  assert.equal(state.tick, 0);
  assert.ok(await p.isDisabled("[data-action=box]"));
  await call("play", { action: "box" }, true);
  await call("play", { action: "west" }, true);
  await call("play", { action: "east", target: [14, 0] }, true);
  await p.click('[aria-label="Turn right"]');
  await p.click('[aria-label="Zoom in"]');
  await p.click('[aria-label="Reset view"]');
  await p.click("[data-action=north]");
  await p.getByText("3 moves", { exact: true }).waitFor();
  await call("play", { action: "north", revision: state.revision }, true);
  assert.equal(state.tick, 1);
  assert.deepEqual(state.pos, [0, 9]);
  const actions = { N: "north", S: "south", E: "east", W: "west", ".": "wait" };
  for (const c of "NNN.NEN.NNE.EEE.NNN.WW.WWW.EEE.EES.EEN.EE.ESS.NN.SN.SN.SEW.EEN.EE".slice(
    1,
  )) {
    await call("play", {
      action: actions[c],
      note: c === "." ? "Wait for the patrol" : "Following the quiet route.",
    });
    assert.notEqual(
      state.phase,
      "lost",
      `Ghost step ${state.tick} at ${state.pos} · ${state.log[0]}`,
    );
  }
  assert.equal(state.phase, "won");
  assert.equal(state.alarms, 0);
  await p.getByText("Delivered!", { exact: true }).waitFor({ timeout: 120000 });
  await p.click("#share-result");
  await p.waitForSelector("#share-name");
  await p.click("#close");
  await p.click("#watch");
  assert.equal(await p.locator(".timeline button").count(), state.seq + 1);
  await p.getByText("Wait for the patrol", { exact: true }).first().waitFor();
  await p.click("#ff");
  const replayLink = await shareMoment(p);
  await p.click("#pause");
  await p.getByText("Pause", { exact: true }).waitFor();
  await p.click("#pause");
  const [download] = await Promise.all([
    p.waitForEvent("download"),
    p.click("#download"),
  ]);
  const replayPath = await download.path();
  await p.click("#exit");
  await p.click("#back");
  await p.waitForSelector("[data-value=Boinger]");
  await p.click("#link");
  await p.click("#disconnect");
  await p.waitForSelector("dialog", { state: "hidden" });
  await client.close();
  await p.reload();
  await p.click("#history");
  await p.setInputFiles("#import", replayPath);
  await p.waitForSelector("#seek");
  await p.click("#exit");
  await visitShares(browser, p, mapLink, replayLink);
  console.log(
    "MCP setup lock, speech, stale action, atomic moves, Ghost run, replay export/import and disconnect passed",
  );
  await p.click("#map");
  await p.click('[data-map="Burger Borough"]');
  await p.click('[data-value="Otto"]');
  await p.click('[data-value="Portal"]');
  await p.selectOption("#mission-mode", "Delivery");
  await p.click("#go");
  await p.keyboard.press("w");
  await p.keyboard.press("e");
  assert.equal(await p.locator("dialog[open]").count(), 0);
  const portal = await p.locator('[data-board-target="2,9"]').boundingBox();
  await p.mouse.click(
    portal.x + portal.width / 2,
    portal.y + portal.height / 2,
  );
  await p.getByText(/crossed one wall/).waitFor();
  await p.keyboard.press("x");
  await p.getByText(/6\/6 ammo/).waitFor();
  await p.click("#back");
  await p.click("#edit");
  await p.click("#clear");
  await p.click('[data-tool="voids"]');
  await p.click('[data-cell="3,4"]');
  await p.click('[data-tool="packageAt"]');
  await p.click('[data-cell="6,2"]');
  await p.click('[data-tool="ammoAt"]');
  await p.click('[data-cell="3,8"]');
  await p.click('[data-tool="boxesAt"]');
  await p.click('[data-cell="4,8"]');
  await p.click('[data-cell="5,8"]');
  await p.click('[data-tool="walls"]');
  await p.click('[data-cell="0,9"]');
  await p.click('[data-cell="0,8"]');
  await p.click('[data-tool="crates"]');
  await p.click('[data-cell="1,10"]');
  assert.ok(await p.isDisabled("#save"), "Keep a route open around the crate");
  await p.click("#undo");
  await p.click('[data-cell="2,10"]');
  await p.click("#save");
  await p.reload();
  await p.waitForSelector("#go");
  const config = await p.evaluate(() => JSON.parse(localStorage.config));
  assert.deepEqual(config.packageAt, [6, 2]);
  assert.deepEqual(config.ammoAt, [[3, 8]]);
  assert.deepEqual(config.voids, [[3, 4]]);
  await p.click('[data-value="Portal"]');
  await p.click("#link");
  const secondURL = new URL(
    await p
      .locator("dialog[open] article textarea[readonly]")
      .first()
      .inputValue(),
  );
  client = new Client({ name: "glhf-test", version: "2" });
  await client.connect(new StreamableHTTPClientTransport(secondURL));
  await p.click("#close");
  state = null;
  await call("observe");
  await call("launch");
  assert.equal(state.gear, "Portal");
  assert.equal(state.level, 2);
  assert.equal(state.ammo, 6);
  await call("play", { action: "use", target: [0, 7] }, true);
  await call("play", { action: "use", target: [0, 8] }, true);
  assert.deepEqual(state.pos, [0, 10]);
  assert.equal(state.turn, 1);
  await call("play", { action: "east" });
  await call("play", { action: "break" }, true);
  await call("play", { action: "swap" });
  await call("play", { action: "break" });
  assert.equal(state.ammo, 5);
  assert.equal(state.crateHP[0], 1);
  await call("play", { action: "east" }, true);
  await call("play", { action: "break" }, true);
  await call("play", { action: "wait" });
  await call("play", { action: "break" });
  assert.equal(state.crates.length, 0);
  assert.equal(state.ammo, 4);
  for (const action of ["east", "east", "swap", "wait", "north", "north"])
    await call("play", { action });
  assert.deepEqual(state.pos, [3, 8]);
  assert.equal(state.ammo, 6);
  assert.equal(state.ammoPacks.length, 0);
  assert.equal(state.gear, "Portal");
  await p.getByText(/Ammo pack · refilled/).waitFor();
  assert.equal(state.movesLeft, 1);
  await call("play", { action: "wait" });
  await call("play", { action: "east" });
  await call("play", { action: "east" });
  assert.equal(state.boxes, 2);
  await p.getByText("Box ×2", { exact: true }).waitFor();
  for (const action of ["north", "south"]) {
    if (!state.actionsLeft || !state.movesLeft)
      await call("play", { action: "wait" });
    await call("play", { action: "box" });
    await p.getByText("Hidden · 3 steps", { exact: true }).waitFor();
    for (const left of [2, 1, 0]) {
      if (!state.movesLeft) await call("play", { action: "wait" });
      await call("play", { action });
      assert.equal(state.cover, left);
    }
    await p.getByText("Undetected", { exact: true }).waitFor();
  }
  assert.equal(state.boxes, 0);
  console.log("Both boxes collected and used for three steps apiece");
  await p.click("#link");
  await p.click("#disconnect");
  await client.close();
  console.log(
    "Custom MCP mission, blocked double wall, two-hit crate, weapon swap and ammo refill passed",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Camera, two slots, thin-wall portal and saved terrain/item edits passed",
  );
} finally {
  try {
    await cleanupShares(p.context());
  } finally {
    await browser.close();
  }
}
