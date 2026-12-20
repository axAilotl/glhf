// Run against Wrangler with node floors-smoke.mjs http://127.0.0.1:8787.
// The test waits for the real server clock. It needs no Cloudflare AI credits.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: [
    "--enable-unsafe-swiftshader",
    ...(process.env.MAP ? ["--host-resolver-rules=" + process.env.MAP] : []),
  ],
});
const client = new Client({ name: "glhf-floors-test", version: "1" });
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 900 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const click = (selector) => page.click(selector);
  const visible = (selector) => page.waitForSelector(selector);
  const cell = (tile) => `[data-cell="${tile}"]`;
  const bot = (name) => `[data-field="bot"][data-value="${name}"]`;
  const paint = async (tool, tile) => {
    await click(`[data-tool="${tool}"]`);
    await click(cell(tile));
    assert.equal(await page.getAttribute(cell(tile), "data-kind"), tool);
  };
  const upperParcel = [2, 10, 1];
  const upperDock = [3, 10, 1];
  const upgrades = ["Faxwell", "Reboot", "Stampede"];
  await page.goto(process.argv[2] || "http://127.0.0.1:8787");
  await click('#ai[aria-pressed="true"]');
  await visible('#ai[aria-pressed="false"]');
  for (const name of upgrades) await visible(bot(name) + ".locked");
  await click(bot("Stampede"));
  await visible("dialog[open]");
  await click("#close");
  await visible(bot("Dusty") + ".on");

  // Make a tiny delivery route with different objects at the same x,y.
  await click("#edit");
  await click("#clear");
  await page.selectOption("#map-theme", "city");
  await click("#add-floor");
  assert.ok(await page.isDisabled("#save"));
  await paint("elevators", [1, 10, 1]);
  await paint("packageAt", upperParcel);
  await paint("dock", upperDock);
  await paint("walls", [6, 6, 1]);
  await click('[data-edit-floor="0"]');
  assert.equal(
    await page.getAttribute(cell([1, 10]), "data-kind"),
    "elevators",
  );
  await paint("crates", [6, 6]);
  await click("#route");
  await visible(".on-route");
  await page.fill("#map-name", "Tiny high line");
  await click("#save-map");
  await visible("#save-map-copy");
  await paint("ramps", [8, 8]);
  await page.fill("#map-name", "Tiny high line remix");
  await click("#save-map-copy");
  await click("#save");
  await page.waitForSelector("dialog", { state: "hidden" });
  await page.reload();
  await click("#my-maps");
  assert.equal(await page.locator("[data-load-map]").count(), 2);
  await click('[data-load-map="0"]');
  await page.waitForSelector("dialog", { state: "hidden" });
  console.log(
    "Two-floor paint, paired elevator, route, save, remix and reload passed",
  );

  await click("#link");
  const uri = new URL(
    await page.locator("dialog[open] textarea[readonly]").first().inputValue(),
  );
  await client.connect(new StreamableHTTPClientTransport(uri));
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes("/room/") && r.request().method() === "POST" && r.ok(),
    ),
    page.check("#allow"),
  ]);
  await click("#close");
  let state;
  async function call(name, args = {}, rejected = false) {
    const previous = state?.revision;
    const result = await client.callTool({
      name,
      arguments: name === "observe" ? {} : { revision: previous, ...args },
    });
    state = JSON.parse(result.content[0].text);
    assert.equal(!!result.isError, rejected, state.error || name);
    if (rejected && args.revision === undefined)
      assert.equal(state.revision, previous);
    return state;
  }
  const play = (action, target) => call("play", { action, target });
  const loadout = (name, rejected = false) =>
    call(
      "loadout",
      { bot: name, weapon: "Slime", utility: "Jetpack" },
      rejected,
    );
  await call("observe");
  assert.equal(state.agentSetup, true);
  assert.equal(state.liveAI, false);
  assert.equal(state.floors, 2);
  assert.equal(state.theme, "city");
  assert.deepEqual(state.walls, [[6, 6, 1]]);
  assert.deepEqual(state.crates, [[6, 6]]);
  assert.deepEqual(state.elevators, [[1, 10]]);
  assert.deepEqual(state.ramps, [[8, 8]]);
  assert.deepEqual(state.packageAt, upperParcel);
  assert.deepEqual(state.dock, upperDock);
  for (const name of upgrades) {
    assert.ok(!state.availableBots.includes(name));
    await loadout(name, true);
    assert.match(state.error, /unlock/i);
    assert.equal(state.bot, "Dusty");
  }

  const started = Date.now();
  const launch = await call("launch");
  assert.ok(launch.deadline >= started + 20000);
  await visible('[data-floor-view="0"]');
  await click('[data-floor-view="1"]');
  await click('[data-floor-view="0"]');
  // Do not issue a new MCP request to prompt expiration. Wait for the host
  // to receive the autonomous pass and save it to the actual recording.
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem("glhf-film-2") || "[]")[0]?.events[0]
        ?.actor === "Clock",
    null,
    { timeout: 25000 },
  );
  assert.ok(Date.now() - started >= 19500, "The clock passed too early");
  await call("play", { action: "east", revision: launch.revision }, true);
  assert.equal(state.revision, launch.revision + 1);
  assert.equal(state.lastEvent.actor, "Clock");
  assert.equal(state.lastEvent.action, "wait");
  assert.equal(state.turn, 2);
  assert.deepEqual(state.pos, [0, 10]);
  assert.ok(state.deadline > launch.deadline);
  await click("[data-action=east]");
  await visible("[data-action=climb]:enabled");
  await call("observe");
  assert.equal(state.actor, "Human");
  assert.ok(!state.deadline);
  assert.deepEqual(state.pos, [1, 10]);
  await play("climb");
  assert.deepEqual(state.pos, [1, 10, 1]);
  assert.ok(state.deadline);
  await play("east");
  assert.equal(state.parcel, null);
  await play("west");
  assert.equal(state.movesLeft, 0);
  assert.equal(state.actionsLeft, 1);
  await call("play", { action: "east" }, true);
  await play("wait");
  await play("east");
  await play("east");

  async function finish(wins) {
    assert.equal(state.phase, "won");
    assert.equal(state.deliveries, wins);
    assert.ok(!state.deadline);
    await page.getByText("Delivered!", { exact: true }).waitFor();
    assert.equal(
      await page.evaluate(() => Number(localStorage.deliveries)),
      wins,
    );
    await click("#watch");
    await visible("#seek");
    assert.equal(await page.locator(".timeline button").count(), state.seq + 1);
    if (wins === 1) assert.match(await page.textContent(".timeline"), /Clock/);
    await click("#exit");
    await click("#back");
    await visible("#go");
    await call("observe");
    assert.equal(state.phase, "setup");
    const next = upgrades[wins - 1];
    assert.ok(state.availableBots.includes(next));
    await click(bot(next) + ":not(.locked)");
    await visible(bot(next) + ".on");
    await call("observe");
    assert.equal(state.bot, next);
    for (const locked of upgrades.slice(wins)) {
      assert.ok(!state.availableBots.includes(locked));
      await visible(bot(locked) + ".locked");
      await loadout(locked, true);
    }
    console.log("Delivery", wins, "unlocked", next);
  }
  await finish(1);
  console.log(
    "20-second pass, stale action rejection, human takeover, climb and clock replay passed",
  );

  // Both equipped and built-in flight must reject an otherwise clear landing
  // on the opposite side of an unbroken ceiling, including direct MCP targets.
  await loadout("Faxwell");
  await call("launch");
  await visible("[data-action=special]");
  const rim = [1, 10, 1];
  await call("play", { action: "special", target: rim }, true);
  await play("swap");
  await call("play", { action: "use", target: upperParcel }, true);
  assert.equal(state.jetCharges, 3);
  assert.equal(state.actionsLeft, 1);
  await visible('[data-slot="Jetpack"][aria-pressed="true"]');
  await click("#back");
  await visible("#go");
  await call("observe");
  await call("edit_map", { voids: [[0, 10, 1]] });
  await call("launch");
  for (const target of [rim, [0, 10], rim]) {
    assert.ok(state.specialExits.some((p) => String(p) === String(target)));
    await play("special", target);
    assert.deepEqual(state.pos, target);
    assert.ok(state.jump.path.some((p) => String(p) === "0,10,1"));
    if (target !== rim || state.turn === 1) await play("wait");
  }
  await play("east");
  await play("east");
  await finish(2);

  await loadout("Reboot");
  await call("launch");
  await play("special");
  assert.ok(state.shield);
  await call("play", { action: "special" }, true);
  await play("swap");
  assert.equal(state.gear, "Jetpack");
  assert.equal(state.jetCharges, 3);
  await call("play", { action: "use", target: upperParcel }, true);
  await play("wait");
  await call("play", { action: "use", target: upperDock }, true);
  assert.equal(state.jetCharges, 3);
  await play("use", upperParcel);
  assert.equal(state.jetCharges, 2);
  assert.deepEqual(state.pos, upperParcel);
  await play("east");
  await finish(3);

  await call("edit_map", { spawns: [[7, 10]], count: 1 });
  await call("launch");
  assert.equal(state.maxMoves, 2);
  for (let n = 0; n < 10 && !state.specialExits.length; n++)
    await play(state.movesLeft ? "east" : "wait");
  assert.equal(state.integrity, state.maxHP - 1);
  assert.equal(state.impact.held, true);
  assert.deepEqual(state.pos, state.impact.from);
  console.log(
    "Solid-deck rejection, shaft traversal, action budgets and same-patrol damage without moving Stampede passed",
  );
  const adjacent = state.specialExits[0];
  assert.ok(adjacent);
  await visible("[data-action=special]:enabled");
  await play("special", adjacent);
  assert.equal(state.cleared, 1);
  assert.deepEqual(state.pos, adjacent);
  assert.deepEqual(state.visitors, []);
  await page
    .getByText(/Trampled/i)
    .first()
    .waitFor();
  // Keep a bot off the board until the last moment, then drop it on the
  // marked tile. The server, host feed and captured replay must agree.
  await click("#back");
  await visible("#go");
  await call("observe");
  const pad = [3, 10];
  await call("edit_map", { base: "blank", dronesAt: [pad], count: 0 });
  await call("loadout", {
    bot: "Otto",
    weapon: "Mortar",
    utility: "Forklift",
  });
  await call("launch");
  await play("east");
  await play("east");
  await play("swap");
  await play("use", pad);
  assert.equal(state.carry.kind, "bot");
  await play("swap");
  await play("wait");
  await play("use", pad);
  await play("wait");
  assert.deepEqual(state.marks, [{ at: pad, remaining: 1, splash: 2 }]);
  await play("swap");
  await play("use", pad);
  assert.equal(state.carry, null);
  await play("wait");
  assert.deepEqual(state.drones, []);
  assert.deepEqual(state.blasts[0], pad);
  assert.equal(state.integrity, state.maxHP - 2);
  await page
    .getByText(/Impact at 3,10/)
    .first()
    .waitFor();
  await click("#watch");
  await visible("#seek");
  assert.equal(await page.locator(".timeline button").count(), state.seq + 1);
  await click("#exit");
  console.log("MCP Forklift, delayed impact, host playback and capture passed");
  await click("#back");
  await visible("#go");
  await call("observe");
  await call("edit_map", {
    base: "blank",
    floors: 2,
    start: [0, 10, 1],
    ramps: [[1, 10]],
    spawns: [[7, 10, 1]],
    count: 1,
    walls: [[7, 9, 1]],
    voids: [[8, 10, 1]],
  });
  await call("launch");
  // End the second turn on the step after shoving so the human has an action.
  const approach = 6 - state.maxMoves;
  for (let n = 0; n < 5; n++) {
    if (n === approach) await play("wait");
    await play("east");
  }
  await play("shove", [6, 10, 1]);
  await play("east");
  assert.deepEqual(state.shoveTargets, [[7, 10, 1]]);
  assert.equal(state.patrol[0].hp, 2);
  await page
    .locator(".feed small")
    .filter({ hasText: /east.*6,10,1/ })
    .waitFor();
  await page.keyboard.press("v");
  await page
    .getByText(/Over the edge/)
    .first()
    .waitFor();
  await call("observe");
  assert.equal(state.lastEvent.actor, "Human");
  assert.equal(state.lastEvent.action, "shove");
  assert.deepEqual(state.visitors, [[8, 10]]);
  assert.equal(state.patrol[0].hp, 1);
  await click('[data-floor-view="0"]');
  console.log(
    "Agent setup, human shove and picketer fall from L1 to L0 passed",
  );
  await click("#back");
  await visible("#go");
  await call("observe");
  const edge = [3, 10, 1];
  await call("edit_map", {
    base: "blank",
    floors: 2,
    start: [0, 10, 1],
    ramps: [[1, 10]],
    workers: [[0, 9, 1], edge],
    voids: [[4, 10, 1]],
    count: 0,
  });
  await call("launch");
  if (state.gear !== "Forklift") await play("swap");
  await play("use", [0, 9, 1]);
  await call("play", { action: "throw", target: edge }, true);
  await play("wait");
  assert.ok(state.throwTargets.some((t) => String(t) === String(edge)));
  const moves = state.movesLeft;
  await visible("[data-action=throw]:enabled");
  await page.keyboard.press("t");
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await visible('[data-action="throw"][aria-pressed="true"]');
  const target = await page
    .locator(`[data-board-target="${edge}"]`)
    .boundingBox();
  const x = target.x + target.width / 2,
    y = target.y + target.height / 2;
  await page.mouse.move(x, y);
  assert.match(
    await page.locator(".route-tip").textContent(),
    /3,10.*Throw.*Push over edge to L0.*worker.*both −1 HP/,
  );
  await page.mouse.click(x, y);
  await page
    .locator(".feed small")
    .filter({ hasText: /Human.*throw/ })
    .waitFor();
  await call("observe");
  assert.equal(state.actionsLeft, 0);
  assert.equal(state.movesLeft, moves);
  assert.equal(state.carry, null);
  assert.deepEqual(state.workers, [[4, 10], edge]);
  assert.deepEqual(state.workerHP, [2, 3]);
  await click("#watch");
  await visible("#seek");
  await page.locator(".timeline button").last().click();
  await page
    .getByText(/Pushed 1 unit/)
    .first()
    .waitFor();
  await click("#exit");
  console.log(
    "Human Forklift throw, edge collision, MCP observation, replay and both action orders passed",
  );
  await click("#link");
  await click("#disconnect");
  await page.waitForSelector("dialog", { state: "hidden" });
  assert.deepEqual(errors, []);
  console.log(
    "Faxwell grapples, Reboot repair, Jetpack range and charges, Stampede trample passed",
  );
} finally {
  await client.close();
  await browser.close();
}
