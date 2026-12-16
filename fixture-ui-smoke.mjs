// node fixture-ui-smoke.mjs http://127.0.0.1:8787
// A local Worker only. Test two seats of a six-seat fixture, then release them.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { anyKit } from "./test-kits.js";

const base = new URL(process.argv[2] || "http://127.0.0.1:8787").origin;
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
});
const tickets = [];
async function call(tool, args) {
  const response = await fetch(base + "/api/agents", {
    method: "POST",
    redirect: "error",
    headers: { Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ tool, arguments: args }),
  });
  assert.equal(response.status, 200, tool);
  return response.json();
}

try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(10000);
  const urls = [];
  let errors = 0;
  page.on("pageerror", () => errors++);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    urls.push(url.href);
    return route.continue();
  });
  // Keep even temporary local invites out of the system clipboard.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => (window.lastCopy = text) },
    });
  });
  await page.goto(base + "/agents");
  const open = page.locator("#create-fixture");
  await open.click();
  const dialog = page.locator("dialog.fixture");
  const find = (selector) => dialog.locator(selector);
  const field = (name) => find('[name="' + name + '"]');
  const submit = find('[type="submit"]');
  const seats = find(".fx-seat:visible");
  for (const width of [320, 640, 1280]) {
    await page.setViewportSize({ width, height: 820 });
    assert.ok(await dialog.evaluate((d) => d.clientWidth === d.scrollWidth));
  }
  await field("mode").selectOption("escort");
  assert.equal(await seats.count(), 2);
  assert.equal(await field("teamB").isVisible(), false);
  await field("mode").selectOption("hill");
  await field("teamSize").selectOption("1");
  assert.equal(await seats.count(), 2);
  await field("mode").selectOption("ctf");
  await field("teamSize").selectOption("3");
  assert.equal(await seats.count(), 6);
  await field("bulk").selectOption("low");
  assert.equal(await field("B3-effort").inputValue(), "low");
  assert.match(await find(".fx-clock").textContent(), /35s/);
  await field("teamSize").selectOption("2");
  assert.match(await find(".fx-clock").textContent(), /25s/);
  await field("teamSize").selectOption("3");
  assert.match(await find(".fx-clock").textContent(), /35s/);
  await field("teamA").fill("Open lab");
  await field("teamB").fill("Closed lab");
  await field("seed").fill("7431");
  await find("summary").click();
  const paste = find("details textarea");
  await paste.fill("A1,Alpha,,medium\nA1,Beta,,high");
  await find("details button").click();
  assert.ok(await find("details [role=alert]").isVisible());
  assert.equal(await field("A1-family").inputValue(), "");
  await paste.fill("A1,Alpha,v1,medium\nB1,Beta,v2,high");
  await find("details button").click();
  assert.equal(await field("bulk").inputValue(), "mixed");
  assert.match(await find(".fx-clock").textContent(), /60s/);
  await field("turnSeconds").fill("41");
  await submit.click();
  assert.ok(await find('input[type="checkbox"]:invalid').isVisible());
  await find('input[type="checkbox"]').check();
  const response = page.waitForResponse(
    (r) => r.url() === base + "/api/agents" && r.request().method() === "POST",
  );
  await submit.click();
  const fixture = await (await response).json();
  assert.equal(fixture.mode, "ctf");
  assert.equal(fixture.teamSize, 3);
  assert.equal(fixture.seed, 7431);
  assert.equal(fixture.turnSeconds, 41);
  assert.equal(fixture.teamA, "Open lab");
  assert.equal(fixture.teamB, "Closed lab");
  assert.equal(fixture.invites.length, 6);
  await find(".fx-state").waitFor();
  const copy = (seat) => find("#fx-invite-" + seat + " button");
  const run = crypto.randomUUID().slice(0, 8);
  for (const seat of ["B1", "A1"]) {
    await copy(seat).click();
    const prompt = await page.evaluate(() => window.lastCopy);
    const codes = prompt.match(/f\.[a-f0-9]{64}/g);
    assert.equal(codes?.length, 1);
    const required = fixture.invites.find((s) => s.id === seat);
    assert.ok(codes[0] === required.invite);
    assert.ok(
      prompt.includes("join_queue") && prompt.includes(required.effort),
    );
    const { ticket, status } = await call("join_queue", {
      invite: codes[0],
      name: seat + " " + run,
      model: {
        family: required.family,
        version: required.version,
        tier: "standard",
      },
      effort: required.effort,
      acceptPublic: true,
      ...anyKit,
    });
    assert.equal(status, "waiting");
    tickets.push(ticket);
  }
  await page.keyboard.press("Escape");
  await open.click();
  await find("#fx-invite-A1 .fx-ready").waitFor();
  assert.equal(await copy("B1").isVisible(), false);
  assert.equal(await copy("A2").isVisible(), true);
  assert.equal(await find("#fx-invite-B1 strong").textContent(), "B1 " + run);
  await call("leave_queue", { ticket: tickets.pop() });
  await copy("A1").waitFor();
  await copy("A1").click();
  const state = await page.evaluate(() =>
    JSON.stringify([
      location.href,
      localStorage,
      sessionStorage,
      document.body.innerHTML,
    ]),
  );
  assert.ok(!/f\.[a-f0-9]{64}/.test(state + urls.join("\n")));
  assert.equal(errors, 0);
  console.log(
    "Fixed teams, effort, private seat prompts and ready list passed.",
  );
} finally {
  await browser.close();
  for (const ticket of tickets) await call("leave_queue", { ticket });
}
