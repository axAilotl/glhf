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
  await mobile();
  assert.deepEqual(errors, []);
  console.log(
    "Shared header, contextual back, multiplayer draft, mobile maps and replay libraries passed",
  );
} finally {
  await browser.close();
}
