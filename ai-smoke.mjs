// Exercise a single live decision in a private solo run. The replay must also
// work with the network offline. Use --local-only to require the fallback.
import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 820 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.argv[2] || "http://127.0.0.1:8787");
  await page.waitForSelector('#ai[aria-pressed="true"]');
  await page.click("#go");
  await page.waitForSelector("[data-action=wait]");
  const started = Date.now();
  await page.click("[data-action=wait]");
  await page.waitForSelector(".last-order");
  const film = await page.evaluate(
    () => JSON.parse(localStorage.getItem("glhf-film-2"))[0],
  );
  const decision = film.events[0].director;
  console.log("Patrol phase", Date.now() - started, "ms", decision);
  try {
    assert.equal(film.version, 3);
    assert.equal(film.deltas.length, 2);
    assert.ok(decision);
    if (process.argv.includes("--local-only")) {
      assert.equal(decision.fallback, true);
      assert.equal(decision.order, "normal");
    } else {
      assert.ok(!decision.fallback, "Clef unavailable");
      assert.ok(decision.line, "Inkling unavailable");
      await page.locator(".bubble.picketer").waitFor();
    }
    await page.context().setOffline(true);
    await page.click("#watch");
    await page.click("#ff");
    assert.equal(await page.inputValue("#seek"), "1");
    assert.ok(await page.locator(".director-order").isVisible());
    if (decision.line)
      assert.ok(
        (await page.textContent(".timeline .picket-line")).includes(
          decision.line,
        ),
      );
    await page.click("#exit");
    assert.deepEqual(errors, []);
    console.log("Captured patrol replayed offline.");
  } finally {
    await page.context().setOffline(false);
    if (await page.locator("#exit").count()) await page.click("#exit");
    await page.click("#back");
    await page.waitForSelector("#go");
  }
} finally {
  await browser.close();
}
