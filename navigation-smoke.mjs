// node navigation-smoke.mjs http://127.0.0.1:8787
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const { origin, hostname } = new URL(
  process.argv[2] || "http://127.0.0.1:8787",
);
assert.ok(
  ["127.0.0.1", "localhost", "[::1]"].includes(hostname),
  "Run against local Wrangler",
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader"],
});
const markers = {
  "/": "#go",
  "/multiplayer": "#create-arena",
  "/agents": "#copy-mcp",
  "/parcel-center": "#pc-screen",
  "/feedback": "#write-feedback",
  "/community": "main [data-kind=map]",
};
const libraries = {
  "/?library=editor": "#map-roll",
  "/?library=map": "#edit-current",
  "/multiplayer?foundry": "#fy-seed",
  "/?library=replay": "#replay-links",
  "/multiplayer?replays": "#match-links",
};
const localReplay = {
  "/": "/?library=replay",
  "/multiplayer": "/multiplayer?replays",
};
const link = (href) =>
  'header a:not(.brand):not(#nav-back)[href="' + href + '"]';
const errors = [];

async function header(page, path) {
  await page.waitForSelector(markers[path]);
  assert.equal(new URL(page.url()).pathname, path);
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.isVisible('header a.brand[href="/"]'));
  for (const href of [
    ...Object.keys(markers),
    ...Object.keys(libraries),
    "/community?kind=highlight",
  ]) {
    if (href === localReplay[path] && (await page.isVisible("header #history")))
      continue;
    assert.ok(
      await page.isVisible(link(href)),
      path + " missing visible link to " + href,
    );
  }
  const clipped = await page.locator("header").evaluate((el) => {
    const width = document.documentElement.clientWidth;
    return [el, ...el.querySelectorAll("a,button")]
      .filter((node) => {
        const box = node.getBoundingClientRect();
        return (
          box.width > 0 &&
          (box.left < -1 ||
            box.right > width + 1 ||
            node.scrollWidth > node.clientWidth + 2)
        );
      })
      .map((node) => node.id || node.textContent.trim());
  });
  assert.deepEqual(
    clipped,
    [],
    path + " header at " + page.viewportSize().width + "px",
  );
}

async function open(path, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + path);
  await header(page, path);
  return page;
}

async function go(page, path, back = false) {
  await page.click(back ? "#nav-back" : link(path));
  await header(page, path);
}

const lobby = (page) =>
  page.evaluate(() => ({
    mode: document.querySelector('[data-mode][aria-pressed="true"]').dataset
      .mode,
    seedAndHash: document.querySelector(".sheet-label small").textContent,
    controls: Array.from(document.querySelectorAll("[data-seat]"), (el) => [
      el.dataset.seat,
      el.value,
    ]),
    host: document.querySelector("#my-seat").value,
    opener: document.querySelector("#opener").value,
    allowMaps: document.querySelector("#allow-maps").checked,
    brief: document.querySelector("#mp-brief").value,
  }));

// Give the browser time to paint a half-loaded route. Checking only the
// finished page misses the wrong board and fallback header font.
async function coldNavigation() {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  await page.route(/\.(js|woff2)$/, async (route) => {
    await delay(route.request().resourceType() === "font" ? 400 : 90);
    await route.continue();
  });
  await page.addInitScript(() => {
    window.paintProblems = [];
    function inspect() {
      const viewer = document.querySelector("#viewer");
      if (viewer?.checkVisibility({ visibilityProperty: true }))
        window.paintProblems.push("solo board on Community");
      const bar = document.querySelector("#site-pages");
      if (
        bar?.checkVisibility({ visibilityProperty: true }) &&
        (!bar.querySelector("svg") ||
          !document.fonts.check("700 15px Barlow") ||
          !document.fonts.check('italic 900 42px "Barlow Condensed"'))
      )
        window.paintProblems.push("unfinished header");
      requestAnimationFrame(inspect);
    }
    requestAnimationFrame(inspect);
  });
  await page.goto(origin + "/community");
  await header(page, "/community");
  assert.deepEqual(await page.evaluate(() => window.paintProblems), []);
  await page.close();
}

async function returnToLobby() {
  const page = await open("/", 1440);
  await go(page, "/multiplayer");
  await page.click("[data-mode=ctf]");
  await page.click("#open-foundry");
  await page.fill("#fy-seed", "482");
  await page.click("#fy-roll");
  await page.click("#fy-use");
  await page.selectOption("[data-seat=A2]", "Agent");
  await page.selectOption("[data-seat=B2]", "Agent");
  await page.selectOption("#my-seat", "B1");
  await page.selectOption("#opener", "A");
  await page.fill("#mp-brief", "Return with the same draft.");
  await page.check("#allow-maps");
  const before = await lobby(page);
  assert.equal(before.mode, "ctf");
  assert.match(before.seedAndHash, /482 · [a-f0-9]{8}/);
  await go(page, "/community");
  const highlights = link("/community?kind=highlight");
  await page.click(highlights);
  await page.waitForSelector("main [data-kind=highlight][aria-current=page]");
  assert.equal(await page.getAttribute(highlights, "aria-current"), "page");
  await page.click("main [data-kind=map]");
  assert.equal(await page.getAttribute(highlights, "aria-current"), null);
  await page.waitForSelector("main [data-kind=map][aria-current=page]");
  await page.selectOption("#sort", "top");
  await page.waitForURL((url) => url.searchParams.get("sort") === "top");
  await go(page, "/multiplayer", true);
  assert.deepEqual(await lobby(page), before);

  await page.click("#create-arena");
  await page.waitForSelector("#invite-players");
  const room = page.url();
  assert.ok(new URL(room).hash);
  await go(page, "/community");
  await page.click("#nav-back");
  await page.waitForSelector("#invite-players");
  assert.ok(page.url() === room, "Back should return to the same private room");
  await page.close();
}

// The daily picks belong to the gallery even on days with no recordings.
async function communityHighlights() {
  const page = await open("/agents", 1440);
  page.context().on("page", () => errors.push("Community opened a new tab"));
  const gallery = "/community?kind=highlight";
  async function checkDaily() {
    await page.waitForSelector("main [data-kind=highlight][aria-current=page]");
    await page
      .locator("#daily-picks")
      .getByRole("heading", { name: /daily top five/i })
      .waitFor();
    assert.equal(new URL(page.url()).pathname, "/community");
    assert.equal(new URL(page.url()).searchParams.get("kind"), "highlight");
    assert.doesNotMatch(await page.title(), /multiplayer/i);
    assert.equal(
      await page.getAttribute("#site-pages [aria-current=page]", "href"),
      "/community",
    );
    assert.equal(
      await page.getAttribute(link(gallery), "aria-current"),
      "page",
    );
    assert.equal(await page.locator('header a[target="_blank"]').count(), 0);
  }

  await page.getByRole("link", { name: "Watch highlights" }).click();
  await checkDaily();
  await page.waitForSelector("#daily-picks .daily-header");
  // Local archives can be empty. With recordings, exercise both playback
  // entry points and the return trip through the main navigation.
  const picks = page.locator("#daily-picks [data-clip]");
  const count = await picks.count();
  assert.ok(count <= 5);
  if (count) {
    for (const control of [picks.first(), page.locator("#cut-play")]) {
      await control.click();
      await page.waitForSelector(".mp-highlight", { timeout: 30000 });
      assert.equal(
        await page.getAttribute(link(gallery), "aria-current"),
        "page",
      );
      assert.equal(
        await page.getAttribute("#site-pages [aria-current=page]", "href"),
        "/community",
      );
      assert.equal(await page.locator('header a[target="_blank"]').count(), 0);
      assert.doesNotMatch(await page.title(), /multiplayer/i);
      await page.click("[data-match-tool=exit]");
      await checkDaily();
      await picks.first().waitFor();
    }
  }
  await page.click("#community");
  await page.waitForSelector("main [data-kind=replay][aria-current=page]");
  await go(page, "/agents", true);

  const day = "2026-12-16";
  await page.goto(origin + "/multiplayer?highlights=1&day=" + day);
  await checkDaily();
  assert.equal(new URL(page.url()).searchParams.get("day"), day);
  await page.click(link("/community?kind=replay"));
  await page.waitForSelector("main [data-kind=replay][aria-current=page]");
  assert.equal(await page.isVisible("#daily-picks"), false);
  assert.equal(new URL(page.url()).searchParams.has("day"), false);
  await replayFilters(page);
  await page.close();
}

// One choice for every list. With recordings, no result is on the page before.
async function hiddenResults() {
  const page = await open("/agents", 1440);
  const button = page.locator("#show-results");
  const told = page.locator('main [data-result="shown"]');
  const visible = () =>
    told.evaluateAll((all) => all.filter((el) => el.checkVisibility()).length);
  await button.filter({ hasText: "Show results" }).waitFor();
  assert.equal(await visible(), 0);
  await button.click();
  await button.filter({ hasText: "Hide results" }).waitFor();
  assert.equal(await visible(), await told.count());
  await go(page, "/community");
  await button.filter({ hasText: "Hide results" }).waitFor();
  await button.click();
  assert.equal(await visible(), 0);
  await page.click("main [data-kind=map]");
  await button.waitFor({ state: "hidden" });
  await page.reload();
  await page.click("main [data-kind=highlight]");
  await button.filter({ hasText: "Show results" }).waitFor();
  await page.close();
}

async function replayFilters(page) {
  await page.selectOption("#players", "multi");
  await page.selectOption("#mode", "hill");
  await page.selectOption("#sort", "old");
  await page.fill("#query", "courier");
  await page.waitForURL((url) => url.searchParams.get("q") === "courier");
  const url = new URL(page.url());
  assert.equal(url.searchParams.get("players"), "multi");
  assert.equal(url.searchParams.get("mode"), "hill");
  assert.equal(url.searchParams.get("sort"), "old");
  await page.reload();
  await page.waitForSelector("#players");
  assert.equal(await page.inputValue("#players"), "multi");
  assert.equal(await page.inputValue("#mode"), "hill");
  assert.equal(await page.inputValue("#sort"), "old");
  assert.equal(await page.inputValue("#query"), "courier");

  await page.selectOption("#players", "solo");
  assert.equal(await page.inputValue("#mode"), "");
  await page.selectOption("#mode", "Ghost");
  assert.equal(new URL(page.url()).searchParams.get("mode"), "Ghost");
  await page.click("#clear-filters");
  assert.equal(await page.inputValue("#players"), "");
  assert.equal(await page.inputValue("#mode"), "");
  assert.equal(await page.inputValue("#sort"), "new");
  assert.equal(await page.inputValue("#query"), "");
  for (const key of ["players", "mode", "sort", "q"])
    assert.equal(new URL(page.url()).searchParams.has(key), false, key);
}

async function mobile() {
  const page = await open("/agents", 390);
  await go(page, "/feedback");
  await go(page, "/community");
  await go(page, "/feedback", true);
  await go(page, "/agents", true);
  for (const [href, target] of Object.entries(libraries)) {
    await page.click(link(href));
    await page.waitForSelector("dialog[open] " + target);
    await page.click("#close");
    const path = new URL(href, origin).pathname;
    await header(page, path);
    if (href === "/?library=map" || href === "/multiplayer?foundry") {
      const replay = localReplay[path];
      await page.click(
        (await page.isVisible("header #history"))
          ? "header #history"
          : link(replay),
      );
      await page.waitForSelector("dialog[open] " + libraries[replay]);
      await page.click("#close");
    }
  }
  await go(page, "/");
  await page.close();
}

try {
  await coldNavigation();
  await returnToLobby();
  await communityHighlights();
  await hiddenResults();
  await mobile();
  assert.deepEqual(errors, []);
  console.log(
    "Shared header, contextual back, multiplayer draft, same-tab Community highlights, replay filters, mobile maps and replay libraries passed",
  );
} finally {
  await browser.close();
}
