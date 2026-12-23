// The end of a Parcel Center show, in a real browser. The show is the one of a
// day without matches, so it is short. Local Wrangler only.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { composeShow } from "./parcel-show.js";

const base = process.argv[2] ?? "http://127.0.0.1:8787";
assert.ok(
  ["127.0.0.1", "localhost"].includes(new URL(base).hostname),
  "Run against local Wrangler",
);
const day = "2026-12-18";
const quietDay = {
  ...{ day, earlier: null, later: null, days: [], totalMatches: 0 },
  ...{ segments: [], cuts: [] },
  show: composeShow({ day, facts: [], history: [] }),
};
// The robot's antenna is the highest thing on the closing slate, which is 1080
// high.
const slateTop = 250;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader", "--mute-audio"],
});
try {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const p = await browser.newPage({ viewport });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.route("**/api/parcel-center*", (r) =>
      r.fulfill({ json: quietDay }),
    );
    await p.route("**/api/agents*", (r) => r.fulfill({ status: 503 }));
    await p.goto(base + "/parcel-center");
    const again = p.locator("#pc-big-play");
    await again.click();
    await again.waitFor({ state: "hidden" });
    for (const _ of quietDay.show.beats) await p.click("#pc-next");
    await p.getByText("FINALE", { exact: true }).waitFor({ timeout: 90000 });
    assert.match(await again.innerText(), /watch again/i);
    const [button, screen] = await Promise.all(
      [again, p.locator("#pc-screen")].map((el) => el.boundingBox()),
    );
    const below = button.y + button.height - screen.y;
    assert.ok(
      (below * 1080) / screen.height < slateTop,
      `the button covers the slate at ${viewport.width} px`,
    );
    await again.click();
    await p.getByText("ON AIR", { exact: true }).first().waitFor();
    // A phone has the mode and the round of a play under the picture. Captions
    // off takes only the words away.
    const small = viewport.width < 700;
    for (const on of [true, false]) {
      assert.equal(await p.locator("#pc-said").isVisible(), small);
      assert.equal(await p.locator("#pc-line").isVisible(), small && on);
      await p.click("#pc-cc");
    }
    assert.deepEqual(errors, []);
    await p.close();
  }
  console.log("Closing slate and Watch again checked.");
} finally {
  await browser.close();
}
