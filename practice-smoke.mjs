// Practice in a real browser, on desktop and phone. It needs any local server
// with the page. Nothing here may ask that server for a room.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.argv[2] || "http://127.0.0.1:8787";
assert.ok(
  ["127.0.0.1", "localhost"].includes(new URL(base).hostname),
  "Run against a local server",
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader"],
});
const errors = [],
  posts = [];
async function open(path, options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => r.method() === "POST" && posts.push(r.url()));
  await page.goto(base + path);
  await page.waitForSelector("#start-practice");
  return page;
}
const inRound = (page, n) =>
  page.waitForFunction(
    (n) =>
      document
        .querySelector(".match-ticker")
        ?.innerText.replace(/\s+/g, " ")
        .startsWith("R " + n + "/"),
    n,
  );
const tool = (page, name) =>
  page.locator("#mp-tools button", { hasText: name });
// The player's turn, or the end of the match.
const settled = (page) =>
  page.waitForFunction(() => {
    const skip = document.querySelector('#mp-tools [data-extra="3"]');
    return (
      document.querySelector("#mp-tools button") && (!skip || skip.disabled)
    );
  });

async function run(name, options) {
  const page = await open("/practice", options);
  const fits = async () =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      name + " scrolls sideways",
    );
  await fits();
  const start = await page.locator("#start-practice").boundingBox();
  assert.ok(start.y + start.height <= options.viewport.height, "Start in view");
  await page.click("#start-practice");
  await inRound(page, 1);
  await settled(page);
  await fits();
  assert.match(await page.innerText("#match-time"), /No limit/);
  await page.keyboard.press("Space");
  await inRound(page, 2);
  await settled(page);
  // A reload goes on where the match was, also in the moment a turn ends.
  await page.evaluate(() => {
    document.querySelector('#mp-command [data-do="wait"]').click();
    location.reload();
  });
  await inRound(page, 3);
  await settled(page);
  await tool(page, "Undo turn").click();
  await inRound(page, 2);
  await tool(page, "Change kit").click();
  await page.selectOption("#mp-bot", "Faxwell");
  await page.click("#save-kit");
  await page.locator("#mp-roster", { hasText: "Faxwell" }).waitFor();
  await settled(page);
  // Leaving keeps the match for later.
  await page.keyboard.press("Space");
  await page.waitForTimeout(300);
  await tool(page, "Exit").click();
  await page.click("#resume-match");
  await settled(page);
  while (await tool(page, "Skip").count()) {
    await page.keyboard.press("Space");
    await page.waitForTimeout(150);
    await page.evaluate(() =>
      document
        .querySelector('#mp-tools [data-extra="3"]:not(:disabled)')
        ?.click(),
    );
    await settled(page);
  }
  const result = page.locator("#match-result[open]");
  await result.waitFor();
  await fits();
  assert.ok(await result.locator("button", { hasText: "Restart" }).isVisible());
  await result.locator('[data-result="home"]').click();
  await page.waitForSelector("#start-practice");
  assert.equal(await page.locator("#resume-match").count(), 0);
  await page.click("#open-tapes");
  await page.waitForSelector("[data-save-match]");
  await page.click("[data-watch-match]");
  await page.waitForSelector("#mp-toggle");
  assert.equal(await tool(page, "Share").count(), 0);
  await tool(page, "Exit").click();
  await page.waitForSelector("#start-practice");
  // The list of real matches knows nothing of this one.
  const names = await page.evaluate(async () =>
    (await indexedDB.databases()).map((d) => d.name).sort(),
  );
  assert.deepEqual(names, ["glhf-practice", "glhf-practice-open"]);
  await page.context().close();
  console.log(name + " ok");
}
await run("desktop", { viewport: { width: 1440, height: 900 } });
await run("phone", {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
const linked = await open(
  "/practice?mode=rumble&players=5&others=still&C1=computer,Otto,Boomer,Magnet&kit=Tread,Gauss,Portal",
);
assert.match(await linked.innerText("#own-kit"), /Tread\s+Gauss \/ Portal/);
assert.equal(await linked.inputValue('[data-plays="B1"]'), "still");
assert.equal(await linked.inputValue('[data-plays="C1"]'), "computer");
await browser.close();
assert.deepEqual(errors, []);
assert.deepEqual(posts, []);
console.log("Practice smoke passed");
