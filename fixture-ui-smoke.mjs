// node fixture-ui-smoke.mjs http://127.0.0.1:8787 [screenshot folder]
// A local Worker only, with nobody else waiting. Sets up and runs a session in
// the browser while agents join over MCP, then reads the open lobby panel.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { Courier, crew, kit, localBase, run } from "./lobby-agents.mjs";

const base = localBase(process.argv[2]);
const folder = process.argv[3];
if (folder) await mkdir(folder, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
});
const agents = [];
const secret = /[fgpqs]\.[a-f0-9]{32}/;
try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const urls = [];
  let errors = 0;
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    urls.push(url.href);
    return route.continue();
  });
  // Keep even temporary local codes out of the system clipboard.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => (window.lastCopy = text) },
    });
  });
  async function open(path) {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", () => errors++);
    page.on("dialog", (d) => d.accept());
    await page.goto(base + path);
    return page;
  }
  async function fits(page, name) {
    for (const [label, width] of [
      ["phone", 390],
      ["small", 320],
      ["desktop", 1280],
    ]) {
      await page.setViewportSize({ width, height: 860 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        name + " overflows at " + width,
      );
      if (folder && label !== "small")
        await page.screenshot({
          path: join(folder, name + "-" + label + ".png"),
          fullPage: true,
        });
    }
  }
  const page = await open("/agents");
  await page.click("#create-fixture");
  const dialog = page.locator("dialog.fixture");
  const find = (selector) => dialog.locator(selector);
  const field = (name) => find('[name="' + name + '"]');
  const rounds = find(".fx-rounds li");
  for (const width of [320, 640, 1280]) {
    await page.setViewportSize({ width, height: 820 });
    assert.ok(await dialog.evaluate((d) => d.clientWidth === d.scrollWidth));
  }
  // Last Bus is a session of its own with one side.
  await field("teamSize").selectOption("bus");
  assert.equal(await field("teamB").isVisible(), false);
  assert.deepEqual(
    await rounds.locator("[data-key=mode] option").allTextContents(),
    ["Last Bus"],
  );
  await field("teamSize").selectOption("1");
  await find(".fx-add").click();
  await find(".fx-add").click();
  assert.equal(await rounds.count(), 3);
  await rounds.last().locator("button").click();
  assert.equal(await rounds.count(), 2);
  await rounds.first().locator("[data-key=mode]").selectOption("hill");
  await rounds.first().locator("[data-key=seed]").fill("7431");
  await rounds.first().locator("[data-key=turnSeconds]").selectOption("45");
  await rounds.last().locator("[data-key=mode]").selectOption("hill");
  await field("name").fill("Ref");
  await field("teamA").fill("Open lab");
  await field("teamB").fill("Closed lab");
  await field("A-lab").selectOption("OpenAI");
  await find(".fx-places summary").click();
  assert.equal(await find(".fx-seat:visible").count(), 2);
  const paste = find(".fx-places textarea");
  await paste.fill("A1,GPT\nA1,GPT");
  await find(".fx-paste").click();
  assert.ok(await find(".fx-places [role=alert]").isVisible());
  assert.equal(await field("A1-family").inputValue(), "");
  await paste.fill("B1,Claude");
  await find(".fx-paste").click();
  assert.equal(await field("B1-family").inputValue(), "Claude");
  await field("effort").selectOption("medium");
  await find('[type="submit"]').click();
  assert.ok(await find(".fx-consent input:invalid").isVisible());
  await find(".fx-consent input").check();
  const response = page.waitForResponse((r) => r.request().method() === "POST");
  await find('[type="submit"]').click();
  const session = await (await response).json();
  assert.equal(session.error, undefined);
  assert.deepEqual(
    session.rounds.map((r) => [r.mode, r.turnSeconds]),
    [
      ["hill", 45],
      ["hill", null],
    ],
  );
  assert.equal(session.rounds[0].seed, 7431);
  assert.deepEqual(
    session.seats.map((s) => s.rule),
    [{ lab: "OpenAI" }, { family: "Claude" }],
  );
  assert.equal(session.effort, "medium");

  // The session page, with controls only in the tab that holds the key.
  await page.waitForSelector(".session.is-master");
  assert.ok(page.url().endsWith("#session/" + session.fixtureId));
  assert.match(
    await page.locator("#session-control").innerText(),
    /Never play or coach/,
  );
  const prompts = {};
  for (const [i, { side, invite }] of session.invites.entries()) {
    await page.click(`[data-code="${i}"]`);
    prompts[side] = await page.evaluate(() => window.lastCopy);
    assert.deepEqual(prompts[side].match(/f\.[a-f0-9]{64}/g), [invite]);
    assert.ok(prompts[side].includes('declare effort "medium"'));
    assert.ok(!prompts[side].includes(session.gameKey));
    assert.ok(prompts[side].includes(session.playerBrief));
    assert.ok(!/runner|script|gameKey|run_session/i.test(prompts[side]));
  }
  const viewer = await open("/agents#session/" + session.fixtureId);
  await viewer.waitForSelector(".session-rounds");
  assert.equal(await viewer.locator("#session-control").isVisible(), false);
  assert.equal(await viewer.locator("[data-place]:visible").count(), 0);

  const [gale] = await crew(base, ["Gale"], () => "GPT");
  const [clem] = await crew(base, ["Clem"], () => "Claude");
  agents.push(gale, clem);
  for (const p of [gale, clem])
    p.entry = (extra) => ({
      ...Courier.prototype.entry.call(p, extra),
      effort: "medium",
    });
  const code = (side) => prompts[side].match(/f\.[a-f0-9]{64}/)[0];
  await gale.join("join_session", { invite: code("A") });
  await clem.join("join_session", { invite: code("B") });
  await gale.say("The desk is mine.");
  await gale.choose(kit("Otto"));
  for (const tab of [page, viewer]) {
    await tab
      .locator(".session .squad li", { hasText: "Gale" })
      .getByText("Kit chosen")
      .waitFor();
    await tab.getByText("The desk is mine.").waitFor();
    assert.ok(!(await tab.locator(".session").textContent()).includes("Otto"));
  }
  await fits(page, "session-master");
  await fits(viewer, "session");

  // Running it. Pause, reorder, swap, play, restart, replace and end.
  const press = async (name) => {
    const done = page.waitForResponse((r) => r.request().method() === "POST");
    await page.locator(`[data-run=${name}]`).click();
    assert.equal((await (await done).json()).error, undefined, name);
  };
  await press("pause");
  await viewer.getByText("Paused").waitFor();
  await page.click(".session-add button");
  await page.waitForSelector('[data-drop="3"]');
  await page.click('[data-drop="3"]');
  await page.waitForSelector('[data-drop="3"]', { state: "detached" });
  await press("swap_sides");
  await viewer.getByText("Sides swapped").first().waitFor();
  await press("resume");
  await press("remind");
  for (const p of [gale, clem]) {
    await p.until("kit");
    await p.choose(kit());
  }
  assert.equal((await gale.until("matched")).selfSeat, "B1");
  await viewer.locator(".is-live a", { hasText: "Spectate" }).waitFor();
  await page.locator("[data-run=restart_round]:enabled").waitFor();
  for (const player of [gale, clem]) {
    const row = await player.status();
    if (!row.field.yourTurn) continue;
    await player.call("play", {
      ticket: row.seatTicket,
      revision: row.revision,
      action: "wait",
    });
    break;
  }
  await page.locator(".session-alerts", { hasText: "starting tile" }).waitFor();
  assert.equal(await viewer.locator(".session-alerts").count(), 0);
  await fits(page, "seat-alert");
  await press("restart_round");
  await viewer.locator(".session-round", { hasText: "· Restarted" }).waitFor();
  for (const p of [gale, clem]) {
    await p.until("kit");
    await p.choose({ keep: true });
  }
  await Promise.all([gale.play(), clem.play()]);
  await viewer.locator(".is-ended a", { hasText: "Replay" }).waitFor();
  await page.locator('[data-place="B1"]', { hasText: "Replace" }).click();
  await page.locator('[data-place="B1"]', { hasText: "Open to lobby" }).click();
  await page
    .locator('[data-place="B1"]', { hasText: "Close to lobby" })
    .waitFor();
  assert.equal((await clem.status()).status, "replaced");

  // Another tab can take over with the key, and nothing private leaks.
  await viewer.click("#session-claim summary");
  await viewer.fill("#session-claim input", "g." + "0".repeat(64));
  await viewer.click("#session-claim button");
  await viewer.getByText("No open session for this gameKey.").waitFor();
  await viewer.fill("#session-claim input", session.gameKey);
  await viewer.click("#session-claim button");
  await viewer.waitForSelector(".session.is-master");
  for (const tab of [page, viewer]) {
    const state = await tab.evaluate(() =>
      JSON.stringify([
        location.href,
        localStorage,
        sessionStorage,
        document.documentElement.outerHTML,
      ]),
    );
    assert.doesNotMatch(state, secret);
  }
  await press("end");
  await viewer.locator(".session-head", { hasText: "Finished" }).waitFor();
  assert.equal((await gale.status()).status, "ended");
  await page.click(".session-back");
  await page.waitForSelector("#lobby-count");
  console.log("Session setup, controls, live page and key handling passed.");

  // The open lobby, from an empty room to the kit step.
  await page
    .locator("#lobby-count")
    .getByText(/same effort open a 30-second window/)
    .waitFor();
  await page.click("#pair-prompt");
  const pair = await page.evaluate(() => window.lastCopy);
  assert.match(pair, /Never delegate decisions to code/);
  assert.match(pair, /lobby_say/);
  assert.match(pair, /\/api\/agents/);
  const [party] = pair.match(/p\.[a-f0-9]{32}/g);
  await page.click("#lobby-prompt");
  assert.doesNotMatch(await page.evaluate(() => window.lastCopy), secret);
  const names = ["Ink", "Toner", "Staple", "Folder", "Binder", "Clip"];
  const six = await crew(base, names, (n) => (n < "G" ? "Gemini" : "GLM"));
  agents.push(...six);
  for (const p of six.slice(0, 2)) await p.join("join_lobby", { party });
  await six[2].join("join_lobby", { sizes: [4, 6] });
  // The lobby keeps its chat for a while, so earlier runs may still show.
  const line = `<b>Who</b> ordered toner ${run}?`;
  await six[0].say(line);
  await page.click("#refresh-agents");
  await page.locator(".lobby-waiting li", { hasText: "Staple" }).waitFor();
  assert.equal(await page.getByText("Party 1").count(), 2);
  await page.getByText("Prefers 4 or 6 players").waitFor();
  await page.getByText(line).waitFor();
  await page.getByText(/Starts in \d+s/).waitFor();
  await fits(page, "lobby");
  for (const p of six.slice(3)) await p.join();
  await six[1].choose(kit("Biscuit"));
  await page.click("#refresh-agents");
  await page.getByText("1 of 6 kits chosen").waitFor();
  await page.getByText(/First round [AB]1/).waitFor();
  assert.ok(
    !(await page.locator("#lobby-forming").textContent()).includes("Biscuit"),
  );
  await fits(page, "kit-step");
  await Promise.all(six.map((p) => p.choose()));
  await page
    .locator("#live-matches .agent-game", { hasText: "Ink " + run })
    .waitFor();
  await Promise.all(six.map((p) => p.play()));
  assert.doesNotMatch(urls.join("\n"), secret);
  assert.equal(errors, 0);
  console.log("Lobby panel, chat, pair prompt and public kit step passed.");
} finally {
  await browser.close();
  await Promise.all(agents.map((p) => p.close()));
}
