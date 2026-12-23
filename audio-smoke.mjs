// Measure real decoded Web Audio, including the long gap between player turns.
// node audio-smoke.mjs http://127.0.0.1:8787
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { lobbyState, seatRequest, seatView } from "./match-room.js";
import { exchange } from "./broadcast.js";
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
  const errors = [],
    music = [];
  page.on("request", (r) => {
    const { pathname } = new URL(r.url());
    if (/overtime|^\/music\//.test(pathname)) music.push(pathname);
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(16000);
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    window.meters = [];
    AudioNode.prototype.connect = function (dest, ...args) {
      if (
        this instanceof AudioBufferSourceNode &&
        dest instanceof StereoPannerNode
      )
        this.testPan = dest.pan;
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
        offset: args[1] ?? 0,
        duration: this.buffer?.duration,
        rate: this.playbackRate.value,
        pan: this.testPan?.value,
        start: this.context.currentTime,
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
  // A tap in the lobby fetches the selected board's track ahead of Play.
  // Picking another board drops that one and fetches its own.
  assert.deepEqual(music.splice(0), ["/overtime.mp3"]);
  const title = page.locator("#track-title");
  assert.equal(await title.textContent(), "Unauthorized Overtime");
  await page.goto(origin);
  await page.waitForSelector("#map");
  music.length = 0;
  await page.evaluate(() => document.querySelector("#map").click());
  await page.evaluate(() =>
    document.querySelector('[data-map="Timberline"]').click(),
  );
  await page.click("#go");
  await volume(0, true);
  assert.deepEqual(music.splice(0), ["/overtime.mp3", "/music/forest.mp3"]);
  assert.equal(await title.textContent(), "Leave It at the Trailhead");
  const played = await page.evaluate(() => window.sounds.filter((s) => s.loop));
  assert.equal(played.length, 1);
  assert.ok(Math.abs(played[0].duration - 80.5) < 0.1);
  console.log("One track per board, chosen by theme and credited, passed");
  // A capture made before the two-host track existed still gets a local call.
  const clip = recording();
  delete clip.booth;
  await page.goto(origin + "/multiplayer?replays");
  await page.setInputFiles("#load-match", {
    name: "Radio.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(clip)),
  });
  await page.waitForSelector("#mp-toggle");
  // This checks that every line is heard in turn. A broadcast picks its voices.
  await page.click('[data-view="every"]');
  assert.equal(await page.inputValue("#mix-music"), "11");
  assert.doesNotMatch(
    await page.innerText("#mp-lines"),
    /Wrong floor|Covering/,
  );
  const booth = page.locator("#mp-booth");
  const bubbles = booth.locator(".booth-host p:visible");
  assert.equal(await bubbles.count(), 2);
  const opening = await bubbles.allTextContents();
  await page.click('[aria-label="Mute Booth"]');
  assert.ok(await booth.isHidden());
  assert.equal(await page.locator("#mp-lines .line-Booth").count(), 0);
  await page.click('[aria-label="Mute Booth"]');
  assert.deepEqual(await bubbles.allTextContents(), opening);
  await page.click("#mp-lines [data-at]");
  await page.click('[aria-label="Next frame"]');
  await page.click('[aria-label="Next frame"]');
  assert.match(await page.innerText("#mp-bottom"), /Covering the lift/);
  assert.equal(await page.locator("#mp-lines .line-Note").count(), 1);
  await page.click("#mp-lines .line-Note [data-jump]");
  assert.equal(await page.inputValue("#mp-seek"), "1");
  assert.match(await page.innerText("#mp-caption"), /Wrong floor/);
  assert.equal(await bubbles.count(), 0);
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
  await booth.locator(".anchor.speaking").waitFor();
  assert.deepEqual(await bubbles.allTextContents(), opening.slice(0, 1));
  await volume(2, true);
  await booth.locator(".color.speaking").waitFor();
  assert.deepEqual(await bubbles.allTextContents(), opening);
  assert.ok(await page.locator("#mp-caption").isHidden());
  await volume(2, true);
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
  const [hal, pip] = sources.filter((s) => Math.abs(s.pan) > 0.3);
  assert.ok(hal.pan < 0 && pip.pan > 0);
  assert.notEqual(hal.rate, pip.rate);
  assert.ok(pip.start >= hal.start + hal.duration / hal.rate - 0.02);
  await page.click("#show-log");
  await page.selectOption('[aria-label="Filter by channel"]', "Booth");
  const credits = await page.locator(".log-entries").innerText();
  assert.match(credits, /Hal Hertz · Local/);
  assert.match(credits, /Pip Sparks · Local/);
  await page.selectOption('[aria-label="Filter by channel"]', "");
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
    "Real soundtrack, team calls, stereo booth handoff, captions, mute, credits, pause, jump to note, resume and final quip passed",
  );

  // Drive a spectator through the real poll path. The desk can deliver its
  // lines between revisions, long after the players have already spoken.
  const room = lobbyState({ duel: true, opener: "A" });
  const send = (id, name, args = {}) =>
    seatRequest(room, id, false, name, { revision: room.revision, ...args });
  send("host", "ready");
  send("B1", "ready");
  send("host", "launch");
  send("host", "play", { action: "wait" });
  const path = "1".repeat(32) + "/" + "2".repeat(32);
  await page.route(origin + "/arena/" + path, (route) =>
    route.fulfill({
      json: seatView(room, "watch", route.request().postDataJSON()),
    }),
  );
  await page.goto(origin + "/multiplayer#" + path);
  await page.locator('[data-deck="both"][aria-pressed="true"]').waitFor();
  await page.click("#mp-chat h3");
  await volume(0, true);
  send("host", "say", {
    text: "Reading from the very long list of deliveries due at the upper landing today. This may take a while.",
  });
  send("B1", "say", { channel: "All", text: "Still waiting." });
  await page
    .locator("#mp-caption")
    .getByText(/Reading from/)
    .waitFor();
  await page.waitForFunction(() => window.sounds.some((s) => s.pan < 0));
  const call = (seq, anchor, color) =>
    room.booth.push(...exchange(room.state, { seq, round: 1, anchor, color }));
  call(
    0,
    "The first shipment is still somewhere on this floor.",
    "Check the ceiling.",
  );
  await booth
    .locator(".anchor.speaking")
    .getByText(/first shipment/)
    .waitFor();
  assert.ok(await page.locator("#mp-caption").isHidden());
  call(1, "Another delivery.", "Return to sender.");
  await booth
    .locator(".color.speaking")
    .getByText(/ceiling/)
    .waitFor();
  await booth
    .locator(".anchor.speaking")
    .getByText(/Another delivery/)
    .waitFor();
  await booth
    .locator(".color.speaking")
    .getByText(/sender/)
    .waitFor();
  await page
    .locator("#mp-caption")
    .getByText(/Reading from/)
    .waitFor();
  const live = await page.evaluate(() =>
    window.sounds.filter((s) => s.pan != null),
  );
  assert.deepEqual(
    live.map((s) => Math.round(s.pan * 100)),
    [-24, -40, 40, -40, 40, -24],
  );
  assert.ok(live.at(-1).offset > 0);
  assert.ok(live.at(-1).offset < live[0].duration);
  await page.click('[aria-label="Mute Team"]');
  await page
    .locator("#mp-caption")
    .getByText(/Still waiting/)
    .waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Live commentary preempted chat, finished both exchanges and resumed the interrupted voice at its saved offset",
  );
} finally {
  await browser.close();
}
