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
try {
  const p = await browser.newPage({ viewport: { width: 1360, height: 820 } });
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
  await p.selectOption("select", "Ghost");
  await p.click("#link");
  const url = new URL(await p.locator("textarea").first().inputValue());
  await p.click("#close");
  const client = new Client({ name: "smoke", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(url));
  assert.equal((await client.listTools()).tools.length, 7);
  let state;
  async function call(name, args = {}, stale = false) {
    const result = await client.callTool({
      name,
      arguments: { ...(state ? { revision: state.revision } : {}), ...args },
    });
    assert.equal(!!result.isError, stale, result.content[0].text);
    state = JSON.parse(result.content[0].text);
  }
  await call("observe");
  assert.equal(state.goal, "Ghost");
  await call("stage", { layout: "Data Center" });
  await call("loadout", { bot: "Tread", gear: "Portal" });
  await p.waitForSelector('.choice.on[data-value="Tread"]');
  await p.locator("#map").getByText("Data Center").waitFor();
  assert.equal(state.theme, "server");
  await call("stage", { layout: "Dock 01" });
  await call("scenario", { goal: "Ghost", count: 5 });
  await call("loadout", { bot: "Biscuit", gear: "Chainsword" });
  await p.waitForSelector('.choice.on[data-value="Biscuit"]');
  await call("launch");
  await call("say", { text: "Special delivery for the picket line!" });
  await p.locator(".bubble.radio").waitFor();
  await p.waitForFunction(() => window.voices.some((v) => v.speed !== 1));
  assert.equal(state.turn, 0);
  assert.ok(await p.isDisabled("[data-action=box]"));
  await p.click("[data-action=north]");
  await p.waitForSelector("[data-action=box]:enabled");
  await p.getByText("Shove incoming").waitFor();
  await p.click("[data-action=box]");
  await p.getByText(/In disguise/).waitFor();
  await call("play", { action: "north" }, true);
  assert.equal(state.turn, 2);
  for (const action of [...Array(5).fill("north"), ...Array(8).fill("east")]) {
    if (!state.cover) await call("play", { action: "box" });
    await call("play", { action });
  }
  assert.equal(state.phase, "won");
  assert.equal(state.alarms, 0);
  await p.getByText("Delivered!", { exact: true }).waitFor();
  await p.click("#back");
  await p.waitForSelector("[data-value=Boinger]");
  await p.click("#link");
  await p.click("#disconnect");
  await p.waitForSelector("dialog", { state: "hidden" });
  await client.close();
  console.log(
    "MCP co-op, stale turn, ghost delivery, unlock, disconnect passed",
  );
  await p.selectOption("select", "Delivery");
  await p.click("#go");
  await p.keyboard.press("w");
  await p.getByText("Shove incoming").waitFor();
  if (process.env.WARNING) await p.screenshot({ path: process.env.WARNING });
  for (const hp of [2, 1, 0]) {
    await p.click("[data-action=wait]");
    await p.getByText("Integrity " + hp + "/3").waitFor();
  }
  await p.locator("h2", { hasText: "Robot disabled" }).waitFor();
  await p.click("#back");
  console.log("Patrol warning, knockback damage and disabled robot passed");
  await p.click("#edit");
  await p.click("#extra");
  await p.click("#save");
  await p.selectOption("select", "Delivery");
  await p.click("#go");
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  await p.keyboard.press("e");
  await p.getByText("1 gear uses").waitFor();
  await p.waitForFunction(() =>
    window.voices.some((v) => v.speed === 1 && v.duration > 1.01),
  );
  await p.keyboard.press("w");
  await p.getByText(/2 \/ 36 turns/).waitFor();
  await p.click("#back");
  for (const [bot, gear, layout] of [
    ["Otto", "Portal", "Data Center"],
    ["Tread", "Bubble", "Dune Shift"],
    ["Otto", "Magnet", "Burger Borough"],
  ]) {
    await p.click('[data-value="' + bot + '"]');
    await p.click('[data-value="' + gear + '"]');
    await p.click("#map");
    await p.click('[data-map="' + layout + '"]');
    await p.click("#go");
    await p.click('[data-action="use"]');
    await p.getByText("1 gear uses").waitFor();
    if (gear !== "Magnet") assert.ok(await p.isDisabled('[data-action="use"]'));
    await p.click("#back");
  }
  console.log(
    "New stages, MCP stage selection, chassis, arm tools and recharge passed",
  );
  assert.deepEqual(errors, []);
  console.log("Map editor and solo keyboard controls passed");
} finally {
  await browser.close();
}
