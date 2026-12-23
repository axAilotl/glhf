// The broadcast on the match screen, in a real browser: one recorded match and
// one room, seen by a player and by a spectator. Local Wrangler only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { chromium } from "playwright";
import { makeArena } from "./arenas.js";
import { rankedPlays } from "./highlight-picks.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { directReplay } from "./replay-plan.js";
import { recorded } from "./test-carry.js";

const base = process.argv[2] ?? "http://127.0.0.1:8787";
// Optional: an existing folder for pictures of the tie.
const shots = process.argv[3];
assert.ok(
  ["127.0.0.1", "localhost"].includes(new URL(base).hostname),
  "Run against local Wrangler",
);
async function post(path, body) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { Origin: base, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  assert.ok(!data.error, data.error);
  return data;
}
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader", "--mute-audio"],
});
const errors = [];
async function open(path, wait, steady) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.on("pageerror", (e) => errors.push(e.message));
  // A slow machine gives up the stadium. Here no drawing ever takes long.
  if (steady)
    await p.addInitScript(() => {
      const real = requestAnimationFrame;
      let now = performance.now();
      window.requestAnimationFrame = (draw) => real(() => draw((now += 16)));
    });
  await p.goto(base + path);
  await p.locator(wait).waitFor();
  return p;
}
const onAir = (p) => p.locator(".match-screen.on-air").count();

const { escort, ctf } = JSON.parse(
  gunzipSync(
    readFileSync(new URL("fixtures/pre-3v3.json.gz", import.meta.url)),
  ),
);
const match = normalizeMatchTape(escort.tape);
const plays = rankedPlays(match);
const frames = [...matchFrames(match)];
const { entries } = directReplay(frames, { plays });
const best = entries.findIndex((e) => e.replay);
// It has to cost somebody HP, for the panel to have something to take back.
const hp = (i) => frames[i].seats.map((a) => a.hp).join();
assert.ok(best > 0 && hp(best) !== hp(best - 1));

const upload = (data) =>
  post("/api/share/replay", {
    title: "GLHF broadcast test",
    data,
    listed: false,
  });
const clip = await upload(match);
const path = "/replay/" + clip.id;
const scoring = await upload(normalizeMatchTape(ctf.tape));
const level = normalizeMatchTape(recorded().end());
const tie = await upload(level);

async function openingAndCamera() {
  const p = await open(path, ".replay-card:not([hidden])");
  const names = await p.locator(".replay-card li > span > b").allTextContents();
  assert.deepEqual(
    names.sort(),
    frames[0].seats.map((a) => a.name).sort(),
    "the opening card names everybody",
  );
  // A caption lies at the bottom of the board, where this card is.
  const caption = p.locator("#mp-caption");
  await caption.evaluate((el) => {
    el.hidden = false;
    el.textContent = "Good luck, have fun.";
  });
  assert.ok(await caption.isHidden(), "no caption sticks out from under it");
  await p.click(".replay-card button");
  await p.locator(".replay-card").waitFor({ state: "hidden" });
  assert.equal(await onAir(p), 1);

  // A drag and a camera button each take the camera over, without a question.
  const board = await p.locator("#mp-board canvas").boundingBox();
  const [x, y] = [board.x + board.width / 2, board.y + board.height / 2];
  const takeOver = {
    async drag() {
      await p.mouse.move(x, y);
      await p.mouse.down();
      await p.mouse.move(x + 60, y + 20, { steps: 3 });
      await p.mouse.up();
    },
    zoom: () => p.locator('.mp-camera [aria-label="Zoom in"]').click(),
  };
  for (const [how, act] of Object.entries(takeOver)) {
    await act();
    assert.equal(await onAir(p), 0, how + " takes the camera over");
    const back = p.getByRole("button", { name: "Back to broadcast" });
    await back.click();
    assert.equal(await onAir(p), 1, "and it can be given back");
  }
  await p.close();
}

async function listOfMoments() {
  const p = await open("/replay/" + scoring.id, ".match-moments");
  const list = p.locator(".match-moments");
  const told = async () => /\d – \d/.test(await list.innerText());
  assert.match(await list.innerText(), /Score/);
  assert.equal(await told(), false, "the list gives the result away");
  await p.click('[data-view="every"]');
  assert.equal(await told(), true, "every turn has the numbers");
  await p.click('[data-view="broadcast"]');
  assert.equal(await told(), false);
  // The chapter that is playing stays in the list's window.
  const seek = p.locator("#mp-seek");
  for (const at of [await seek.getAttribute("max"), "0"]) {
    await seek.fill(at);
    const now = list.locator('[aria-current="true"]');
    assert.equal(await now.count(), 1);
    const [row, box] = [await now.boundingBox(), await list.boundingBox()];
    assert.ok(row.y >= box.y - 1, "the chapter is above the list");
    assert.ok(row.y + 10 < box.y + box.height, "the chapter is below the list");
  }
  assert.equal(await p.evaluate(() => scrollY), 0, "the page stays put");
  await p.close();
}

// A tie on the closest carry: the rule, the lead in the last round and the carry
// that won are all on the screen.
async function tieOnCarry() {
  const p = await open("/replay/" + tie.id, ".replay-card:not([hidden])");
  const rule = p.locator(".replay-card p");
  assert.match(await rule.innerText(), /closest carry .* settles a tie/);
  const all = [...matchFrames(level)];
  const last = all.findIndex((s) => s.round === s.roundCap);
  for (const width of [1280, 390]) {
    await p.setViewportSize({ width, height: 844 });
    await p.goto(base + "/replay/" + tie.id + "?at=" + (last - 2));
    // Without a scroll to the button, which a phone has far below the board.
    await p.locator("#mp-toggle").evaluate((button) => button.click());
    // It is up for a moment, so it is measured in the page.
    const place = await p.waitForFunction(() => {
      const tag = document.querySelector(".replay-pace:not([hidden])");
      if (tag?.innerText !== "Last round · Team A closest") return;
      const { left, right, top, height } = tag.getBoundingClientRect();
      const seen = [left + 1, right - 1].every(
        (x) => document.elementFromPoint(x, top + height / 2) === tag,
      );
      return { seen, left, right, top, height };
    });
    const at = await place.jsonValue();
    assert.ok(at.seen, width + " px hides the tag: " + JSON.stringify(at));
    if (shots) await p.screenshot({ path: `${shots}/tie-${width}.png` });
    const reason = p.getByText("A1 gets the parcel to 4 steps from the chute");
    await reason.waitFor({ timeout: 60000 });
    if (shots) await p.screenshot({ path: `${shots}/result-${width}.png` });
  }
  await p.close();
}

// Play is on the board. The controls it hands the keyboard to are below it, and
// going there would take the board off a phone's screen.
async function playOnPhone() {
  const p = await open(path, ".replay-card:not([hidden])");
  await p.setViewportSize({ width: 390, height: 844 });
  await p.click(".replay-card button");
  await p.locator(".replay-card").waitFor({ state: "hidden" });
  assert.equal(await p.evaluate(() => document.activeElement.id), "mp-toggle");
  assert.equal(await p.evaluate(() => scrollY), 0, "the board stays in view");
  await p.close();
}

async function instantReplay() {
  const p = await open(path + "?at=" + (best - 2), "#mp-toggle");
  // Note the panel with every change of it, and whether the replay was on.
  await p.evaluate(() => {
    const seen = (window.seen = []);
    const note = () => {
      const roster = document.querySelector(".match-roster")?.innerText;
      const tag = document.querySelector(".replay-pace.again:not([hidden])");
      const text = tag?.innerText.trim() ?? "";
      const last = seen.at(-1);
      if (last?.roster !== roster || last.text !== text)
        seen.push({ roster, text });
    };
    new MutationObserver(note).observe(document.body, {
      ...{ subtree: true, childList: true, characterData: true },
      attributes: true,
    });
  });
  await p.click("#mp-toggle");
  const tag = p.locator(".replay-pace.again:not([hidden])");
  await tag.waitFor({ timeout: 60000 });
  await tag.waitFor({ state: "hidden", timeout: 60000 });
  const seen = await p.evaluate(() => window.seen);
  const from = seen.findIndex((s) => s.text);
  const during = seen.filter((s) => s.text);
  assert.ok(during.every((s) => s.text === "Replay"));
  assert.ok(from > 0);
  for (const { roster } of during)
    assert.equal(roster, seen[from - 1].roster, "the panel went back in time");
  // Or the check above would hold for a panel that never moves.
  assert.ok(new Set(seen.map((s) => s.roster)).size > 1);
  await p.close();
}

// How many colours the stands beside the board have. Without a crowd it is
// plain background.
async function stands(p) {
  await p.waitForTimeout(1500);
  const { x, y } = await p.locator("#mp-board").boundingBox();
  const shot = await p.screenshot({
    clip: { x: x + 8, y: y + 55, width: 160, height: 90 },
  });
  return p.evaluate(async (data) => {
    const picture = new Image();
    picture.src = "data:image/png;base64," + data;
    await picture.decode();
    const canvas = new OffscreenCanvas(picture.width, picture.height);
    const c = canvas.getContext("2d");
    c.drawImage(picture, 0, 0);
    const { data: d } = c.getImageData(0, 0, canvas.width, canvas.height);
    const colors = new Set();
    for (let i = 0; i < d.length; i += 4)
      colors.add((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4));
    return colors.size;
  }, shot.toString("base64"));
}
async function stadium() {
  const seats = ["A1", "A2", "B1", "B2"];
  const room = await post("/arena", {
    board: makeArena({ mode: "dom" }),
    controls: Object.fromEntries(seats.map((id) => [id, "Human"])),
    hostSeat: null,
    opener: "A",
  });
  const call = (id, name, args) =>
    post("/arena/" + room.id + "/" + id, { ...args, name });
  const utility = "Bubble";
  let view = room;
  for (const seat of seats) {
    const [bot, weapon] =
      seat[1] === "1" ? ["Dusty", "Glock"] : ["Stampede", "Boomer"];
    const id = room.invites[seat];
    const { revision } = view;
    view = await call(id, "loadout", { bot, weapon, utility, revision });
    view = await call(id, "ready", { revision: view.revision, ready: true });
  }
  await call(room.key, "launch", { revision: view.revision });
  const look = (key) =>
    open("/multiplayer#" + room.id + "/" + key, "#mp-board canvas", true);
  const watcher = await look(room.invites.watch);
  assert.ok((await stands(watcher)) >= 40, "a spectator sees the stadium");
  const player = await look(room.invites.A1);
  assert.ok((await stands(player)) < 12, "a player sees only the board");
  assert.equal(await player.locator("#mp-on-air:visible").count(), 0);
  await watcher.close();
  await player.close();
}

try {
  await openingAndCamera();
  await listOfMoments();
  await tieOnCarry();
  await playOnPhone();
  await instantReplay();
  await stadium();
  assert.deepEqual(errors, []);
  console.log(
    "Opening card, camera handover, list of moments, a tie, phone, instant replay and stadium checked.",
  );
} finally {
  for (const { id, owner } of [clip, scoring, tie])
    await fetch(base + "/api/share/replay/" + id, {
      method: "DELETE",
      headers: { Origin: base, "X-GLHF-Owner": owner },
    });
  await browser.close();
}
