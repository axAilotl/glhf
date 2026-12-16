// Measure real decoded Web Audio, including the long gap between player turns.
// node audio-smoke.mjs http://127.0.0.1:8787
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { lobbyState, seatRequest } from "./match-room.js";
import { matchTape } from "./match-tape.js";
const { origin, hostname } = new URL(
  process.argv[2] || "http://127.0.0.1:8787",
);
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(hostname));

function recording() {
  const r = lobbyState({ duel: true, opener: "A" });
  const send = (id, name, p = {}) =>
    seatRequest(r, id, false, name, { revision: r.revision, ...p });
  send("host", "ready");
  send("B1", "ready");
  const frames = [{ delta: send("host", "launch").initial }];
  send("host", "say", { text: "Upper landing." });
  send("host", "say", { ping: "GO", at: [6, 4] });
  send("B1", "say", { text: "Closing the lift." });
  const step = (id, p) => frames.push(...send(id, "play", p).deltas);
  step("host", {
    action: "move_path",
    steps: ["north", "north"],
    quip: "Wrong floor!",
    note: "Covering the lift.",
  });
  while (r.deadline) {
    const end = r.state.turnIndex === r.state.roundCap * 2;
    step(r.state.activeSeat === "A1" ? "host" : "B1", {
      action: "wait",
      ...(end ? { quip: "Have a good night!" } : {}),
    });
  }
  return matchTape(r, frames);
}
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 870 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(16000);
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    window.meters = [];
    AudioNode.prototype.connect = function (dest, ...args) {
      if (this instanceof GainNode && dest === this.context.destination) {
        const analyser = this.context.createAnalyser();
        analyser.fftSize = 4096;
        connect.call(this, analyser);
        window.meters.push(() => {
          const wave = new Float32Array(analyser.fftSize);
          analyser.getFloatTimeDomainData(wave);
          return Math.max(...wave.map(Math.abs));
        });
      }
      return connect.call(this, dest, ...args);
    };
    window.sounds = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.sounds.push({
        loop: this.loop,
        duration: this.buffer?.duration,
        rate: this.playbackRate.value,
      });
      return start.apply(this, args);
    };
  });
  const volume = (i, playing) =>
    page.waitForFunction(
      ([index, on]) =>
        window.meters.length === 3 &&
        (on ? window.meters[index]() > 0.001 : window.meters[index]() < 0.0001),
      [i, playing],
    );
  await page.goto(origin);
  await page.click('#ai[aria-pressed="true"]');
  await page.click("#go");
  await volume(0, true);
  await page.waitForTimeout(1050);
  await volume(0, true);
  await page.click("#sound");
  await page.click("#mute-all");
  await volume(0, false);
  await page.click("#mute-all");
  await volume(0, true);
  await page.locator("#mix-music").press("Home");
  await volume(0, false);
  await page.locator("#mix-music").press("ArrowRight");
  await page.locator("#mix-music").press("PageUp");
  await page.click("#close-mix");
  await page.click("#watch");
  await volume(0, false);
  console.log(
    "Music while idle, master and music controls, solo replay pause passed",
  );
  const clip = recording();
  await page.goto(origin + "/multiplayer?replays");
  await page.setInputFiles("#load-match", {
    name: "Radio.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(clip)),
  });
  await page.waitForSelector("#mp-toggle");
  assert.equal(await page.inputValue("#mix-music"), "11");
  assert.doesNotMatch(
    await page.innerText("#mp-lines"),
    /Wrong floor|Covering/,
  );
  await page.click("#mp-lines [data-at]");
  await page.click('[aria-label="Next frame"]');
  await page.click('[aria-label="Next frame"]');
  assert.match(await page.innerText("#mp-bottom"), /Covering the lift/);
  assert.equal(await page.locator("#mp-lines .line-Note").count(), 1);
  await page.click("#mp-lines .line-Note [data-jump]");
  assert.equal(await page.inputValue("#mp-seek"), "1");
  assert.match(await page.innerText("#mp-caption"), /Wrong floor/);
  await page.click('[aria-label="Mute All"]');
  assert.doesNotMatch(await page.innerText("#mp-lines"), /Wrong floor/);
  assert.match(await page.innerText("#mp-lines"), /Closing the lift/);
  assert.match(await page.innerText("#mp-bottom"), /Covering the lift/);
  await page.click('[aria-label="Mute All"]');
  await page.click('[aria-label="Previous frame"]');
  assert.equal(await page.locator("#mp-lines .line-Note").count(), 0);
  await page.click("#mp-toggle");
  await volume(0, true);
  await volume(2, true);
  await page
    .locator("#mp-caption")
    .getByText(/Closing the lift/)
    .waitFor();
  await page
    .locator("#mp-caption")
    .getByText(/Wrong floor/)
    .waitFor();
  await page.click("#mp-toggle");
  await volume(0, false);
  await volume(2, false);
  const sources = await page.evaluate(() => window.sounds);
  assert.ok(sources.some((s) => s.loop && s.duration > 120));
  assert.ok(sources.filter((s) => s.rate !== 1).length >= 3);
  await page.click("#show-log");
  await page.selectOption('[aria-label="Filter by player"]', "A1");
  assert.equal(
    await page.locator(".log-counts strong").first().textContent(),
    "2",
  );
  assert.deepEqual(
    (await page.locator(".log-counts strong").allTextContents()).slice(-4),
    ["1", "1", "1", "1"],
  );
  await page.selectOption('[aria-label="Filter by channel"]', "Note");
  await page
    .locator("#match-log [data-frame]")
    .filter({ hasText: "Covering the lift." })
    .click();
  assert.equal(await page.inputValue("#mp-seek"), "1");
  await page.click("#mp-toggle");
  await page
    .locator("#mp-caption")
    .getByText(/Wrong floor/)
    .waitFor();
  await page.click("#mp-toggle");
  await page.locator("#mp-seek").evaluate((el) => {
    el.value = Number(el.max) - 1;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.click("#mp-toggle");
  await page
    .locator("#mp-caption")
    .getByText(/Have a good night/)
    .waitFor();
  await volume(2, true);
  await volume(0, false);
  assert.deepEqual(errors, []);
  console.log(
    "Real soundtrack, spoken team calls, in-order opening lines, pause, jump to note, resume and final quip passed",
  );
} finally {
  await browser.close();
}
