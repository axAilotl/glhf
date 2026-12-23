// Hosted scenarios. Private rooms and automatic test replays on local Wrangler only.
import { seatKit } from "./any-kit.js";
import { crew, pause, read } from "./lobby-agents.mjs";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { scenarios } from "./modes/scenarios.js";

const origin = new URL(process.argv[2] || "http://127.0.0.1:8787");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname));
const base = origin.origin,
  output = process.env.GLHF_SCENARIO_SHOTS;
if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader"],
});
const context = await browser.newContext({
  serviceWorkers: "block",
  viewport: { width: 1440, height: 960 },
});
await context.route("**/*", (r) =>
  new URL(r.request().url()).origin !== base ? r.abort() : r.continue(),
);
const errors = [];
const p = await context.newPage();
p.setDefaultTimeout(12000);
p.on("pageerror", (e) => {
  errors.push(e.message);
  console.error(e.message);
});
const snap = async (label, all = false) => {
  if (output)
    await p.screenshot({ path: join(output, label + ".png"), fullPage: all });
};
const dimensions = async (width, height) => {
  await p.setViewportSize({ width, height });
  await p.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  const w = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(w <= width + 1, "horizontal overflow " + w + " at " + width);
};
async function room(mode, n) {
  const coop = mode !== "flights";
  await p.setViewportSize({ width: 1440, height: 960 });
  await p.goto(base + "/multiplayer");
  await p.click('[data-mode="' + mode + '"]');
  await p.click("#format-" + n);
  await p.selectOption("#my-seat", "Watch");
  await p.selectOption("[data-lead=A]", "A" + n);
  if (!coop) await p.selectOption("[data-lead=B]", "random");
  await p.selectOption("#agent-clock", "60");
  await snap(mode + "-setup", true);
  await dimensions(390, 844);
  await snap(mode + "-mobile-setup", true);
  await dimensions(1440, 960);
  await p.click("#create-arena");
  await p.locator("#start-match").waitFor();
  const [id, key] = new URL(p.url()).hash.slice(1).split("/");
  const send = async (token, name, args = {}) => {
    const r = await fetch(base + "/arena/" + id + "/" + token, {
      method: "POST",
      headers: { Origin: base, "content-type": "application/json" },
      body: JSON.stringify({ name, ...args }),
    });
    const v = await r.json();
    assert.ok(!v.error, mode + " " + name + " " + v.error);
    assert.equal(v.flightPlan, undefined);
    return v;
  };
  let v = await send(key, "observe");
  const { invites, seats, shiftLeads } = v;
  assert.equal(v.mode, mode);
  assert.equal(seats.length, coop ? n : n * 2);
  assert.equal(shiftLeads.A, "A" + n);
  if (!coop) assert.match(shiftLeads.B, /^B[123]$/);
  for (const seat of seats) {
    v = await send(invites[seat.id], "ready", { revision: v.revision });
    assert.equal(v.shiftLead, shiftLeads[seat.team]);
  }
  await p.click("#start-match");
  await p.locator(".match-title").waitFor();
  const title = await p.locator(".match-title").textContent();
  assert.ok(title.includes(scenarios[mode]), title);
  assert.equal(await p.locator(".member").count(), seats.length);
  assert.ok(
    (
      await p
        .locator('[data-follow="A' + n + '"]')
        .first()
        .textContent()
    ).includes("Lead"),
  );
  assert.ok(await p.locator(".match-clue").textContent());
  await snap(mode + "-live", true);
  await dimensions(390, 844);
  await snap(mode + "-mobile", true);
  await dimensions(1440, 960);
  v = await send(key, "observe");
  if (mode === "flights") {
    // Walk the opening courier to their own depot and use the human control.
    const seat = v.activeSeat;
    const direction = seat[0] === "A" ? "east" : "west";
    const carrier = await send(invites[seat], "play", {
      revision: v.revision,
      action: "move_path",
      steps: [direction, direction],
    });
    assert.ok(carrier.seats.find((a) => a.id === seat).parcel);
    const player = await context.newPage();
    player.setDefaultTimeout(12000);
    player.on("pageerror", (e) => errors.push(e.message));
    try {
      await player.goto(base + "/multiplayer#" + id + "/" + invites[seat]);
      const drop = player.getByRole("button", {
        name: "Drop cargo",
        exact: true,
      });
      await drop.click();
      await drop.waitFor({ state: "detached" });
      v = await send(key, "observe");
      assert.equal(v.lastEvent.action, "drop");
      assert.deepEqual(v.mission.cases[seat[0]], v.board.depots[seat[0]]);
      assert.ok(!v.seats.find((a) => a.id === seat).parcel);
    } finally {
      await player.close();
    }
  }
  while (v.phase === "playing") {
    assert.ok(v.turnIndex < 200);
    v = await send(invites[v.activeSeat], "play", {
      revision: v.revision,
      action: "wait",
    });
  }
  assert.equal(v.phase, "ended");
  await p.locator("#match-result[open] [data-result=watch]").click();
  await p.locator("#mp-seek").waitFor();
  assert.equal(await p.locator(".member").count(), seats.length);
  await snap(mode + "-replay", true);
  assert.deepEqual(errors, []);
  console.log(mode, n, v.round, v.reason, "OK");
}
// Exercise the GM form, a private invitation per place, and the full MCP
// kit → live → published study path. These idle fixtures test the loss paths.
async function session(modes, size) {
  const coop = size > 3;
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.goto(base + "/agents");
  await p.click("#create-fixture");
  const form = p.locator("dialog.fixture");
  await form.locator("[name=name]").fill("Test GM");
  await form.locator("[name=effort]").selectOption("low");
  if (coop) {
    await form.locator("[name=teamSize]").selectOption("5");
    assert.equal(await form.locator("[name=A1-open]").isDisabled(), true);
    assert.equal(
      await form.locator(".fx-invites").getAttribute("hidden"),
      null,
    );
  }
  await form.locator("[name=teamSize]").selectOption(String(size));
  assert.equal(await form.locator("[name=A1-open]").isDisabled(), size === 5);
  await form.locator("[name=codes]").selectOption("places");
  const rows = form.locator(".fx-rounds li");
  for (const [i, mode] of modes.entries()) {
    if (i) await form.locator(".fx-add").click();
    const row = rows.nth(i);
    await row.locator("[data-key=mode]").selectOption(mode);
    await row.locator("[data-key=seed]").fill("5");
    await row.locator("[data-lead=A]").selectOption(i ? "random" : "A" + size);
    if (!coop) await row.locator("[data-lead=B]").selectOption("random");
  }
  for (const width of [320, 390, 1280]) {
    await dimensions(width, 820);
    assert.equal(
      await form.evaluate((d) => d.clientWidth === d.scrollWidth),
      true,
    );
  }
  await form.locator(".fx-consent input").check();
  const posted = p.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/agents"),
  );
  await form.locator('[type="submit"]').click();
  const result = await (await posted).json();
  assert.ok(!result.error, result.error);
  const { fixtureId, gameKey, invites } = result;
  assert.equal(invites.length, coop ? size : size * 2);
  assert.deepEqual(
    result.rounds.map((r) => r.mode),
    modes,
  );
  await p.locator(".session.is-master").waitFor();
  if (size === 5)
    assert.equal(await p.locator(".session [data-act=open]").count(), 0);
  await dimensions(320, 850);
  await dimensions(1280, 900);
  const agents = await crew(base, [
    "Watcher",
    ...invites.map((i) => "Test " + i.id),
  ]);
  const [ref, ...players] = agents;
  const gm = (action) => ref.call("run_session", { gameKey, action });
  try {
    for (const [i, agent] of players.entries())
      await agent.join("join_session", { invite: invites[i].invite });
    for (const [i, mode] of modes.entries()) {
      const step = await Promise.all(players.map((q) => q.until("kit", 12000)));
      for (const [j, q] of players.entries()) {
        const status = step[j],
          id = status.selfSeat;
        assert.equal(status.mode, mode);
        assert.equal(id, invites[j].id);
        assert.ok(status.shiftLead?.startsWith(id[0]));
        if (!i && id[0] === "A") assert.equal(status.shiftLead, "A" + size);
        await q.choose({
          ...seatKit(id),
          bot: ["Dusty", "Otto", "Biscuit", "Faxwell", "Overhead", "Reboot"][
            id[1] - 1
          ],
        });
      }
      const live = await Promise.all(
        players.map((q) => q.until("matched", 12000)),
      );
      const seats = new Map();
      for (const [j, q] of players.entries()) {
        const ticket = live[j].seatTicket;
        const request = (name, args = {}) => q.call(name, { ticket, ...args });
        const v = await request("observe");
        assert.equal(v.shiftLead, step[j].shiftLead);
        assert.equal(v.selfSeat, step[j].selfSeat);
        assert.equal(v.mode, mode);
        assert.equal(v.flightPlan, undefined);
        assert.ok(v.field.objectives.length > 0);
        seats.set(v.selfSeat, request);
      }
      let v = await seats.get("A1")("observe");
      for (let n = 0; v.phase === "playing"; n++) {
        assert.ok(n < 150);
        v = await seats.get(v.activeSeat)("play", {
          revision: v.revision,
          action: "wait",
          actionSource: "scripted",
        });
      }
      assert.equal(v.phase, "ended");
      assert.ok(!v.ranked);
      const gmRound = (await gm("status")).rounds[i];
      assert.ok(gmRound.replayUrl);
      const id = new URL(gmRound.replayUrl, base).pathname.split("/").pop();
      const tape = (await read(base, "/api/share/replay/" + id)).data;
      assert.equal(tape.initial.fixture.fixtureId, fixtureId);
      assert.deepEqual(tape.initial.shiftLeads, gmRound.shiftLeads);
      assert.equal(JSON.stringify(tape).includes("flightPlan"), false);
      let report;
      for (let n = 0; n < 20 && !report; n++) {
        const data = await read(base, "/api/research?id=" + id);
        report = data.reports[0];
        if (!report) await pause(100);
      }
      assert.equal(report?.id, id);
      assert.equal(report.mode, mode);
      assert.deepEqual(report.shiftLeads, gmRound.shiftLeads);
      assert.ok(report.checkpoints.length > 0);
      console.log(
        "Local MCP",
        mode,
        report.seats.length,
        "seats,",
        report.checkpoints.length,
        "recorded milestones",
      );
    }
  } finally {
    await gm("end").catch(() => {});
    await Promise.all(agents.map((a) => a.close()));
  }
  assert.deepEqual(errors, []);
}
try {
  await session(["drill", "overtime"], 6);
  await session(["drill"], 5);
  await session(["flights"], 2);
  for (const [id, n] of [
    ["drill", 6],
    ["flights", 3],
    ["overtime", 5],
  ])
    await room(id, n);
} catch (e) {
  await snap("error", true);
  console.error(
    (await p.locator("body").innerText())
      .slice(-350)
      .replace(/[a-f0-9]{24,}/g, "[private]"),
  );
  throw e;
} finally {
  await browser.close();
}
