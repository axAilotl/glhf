import { agentCode, playEvent } from "./run.js";
import { newCapture, appendCapture, capturedFrames } from "./capture.js";
// A real Worker, two independent browser profiles and two MCP clients.
// Only run locally. The suite creates, reads and revokes Community links.
import assert from "node:assert/strict";
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { seatKit } from "./any-kit.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { priceArena } from "./route-budget.js";
import { makeArena } from "./arenas.js";
import { arenaPath } from "./board-size.js";
import { LAYERS, same } from "./board.js";

const base = process.argv[2] || "http://127.0.0.1:8787";
assert.ok(
  ["127.0.0.1", "localhost"].includes(new URL(base).hostname),
  "Run against local Wrangler",
);
const out = join(tmpdir(), "glhf-multiplayer");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--enable-unsafe-swiftshader"],
});
const errors = [],
  clients = [],
  links = [];
const page = async (width = 1440) => {
  const p = await browser.newPage({ viewport: { width, height: 940 } });
  p.setDefaultTimeout(10000);
  p.on("pageerror", (e) => {
    errors.push(e.message);
    console.log("Browser error", e.message);
  });
  return p;
};
const host = await page(),
  blue = await page(1320);
function post(path, args) {
  return fetch(base + path, {
    method: "POST",
    headers: { Origin: base, "content-type": "application/json" },
    body: JSON.stringify(args),
  }).then((r) => r.json());
}
const check = (data) => {
  assert.ok(!data.error, data.error);
  return data;
};
async function agent(link) {
  const c = new Client({ name: "glhf-playtest", version: "1" });
  clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL(link)));
  const result = await c.listTools();
  assert.ok(result.tools.some((t) => t.name === "edit_map"));
  return async (name, args = {}) => {
    const r = await c.callTool({ name, arguments: args });
    const view = JSON.parse(r.content[0].text);
    assert.equal(r.isError, !!view.error);
    return view;
  };
}
function actor(room, id) {
  const key = id === "host" ? room.key : room.invites[id];
  return (name, args = {}) =>
    post("/arena/" + room.id + "/" + key, { ...args, name });
}
const screenshot = (p, name) =>
  p.screenshot({ path: join(out, name + ".png") });
async function until(test, ms = 9000) {
  const end = Date.now() + ms;
  for (;;) {
    const result = await test();
    if (result) return result;
    if (Date.now() >= end) throw Error("Timed out waiting for room update");
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}
async function share(kind, data, title, step = 0) {
  const item = check(
    await post("/api/share/" + kind, { title, data, listed: true, step }),
  );
  const path = "/" + kind + "/" + item.id;
  links.push({ path, owner: item.owner });
  const record = check(await (await fetch(base + "/api/share" + path)).json());
  assert.equal(record.title, title);
  return { path, record };
}
async function replay(call, mode) {
  const tape = normalizeMatchTape(check(await call("replay")));
  assert.equal(tape.initial.board.mode, mode);
  const frames = Array.from(matchFrames(tape));
  const final = check(await call("observe"));
  const end = frames.at(-1);
  for (const key of [
    "score",
    "seats",
    "workers",
    "patrol",
    "round",
    "turnIndex",
    "winner",
    "flags",
  ])
    assert.deepEqual(end[key], final[key], key);
  for (const word of ["/arena/", "invites"])
    assert.ok(!JSON.stringify(tape).includes(word));
  if (mode === "hill")
    assert.deepEqual(
      tape.public.map((c) => c.text ?? c.ping),
      ["HELP", "private pineapple", "We should have emailed."],
    );
  const { path, record } = await share(
    "replay",
    tape,
    "GLHF test " + mode,
    tape.events.length,
  );
  assert.deepEqual(record.data, tape);
  await writeFile(join(out, mode + ".json"), JSON.stringify(tape));
  console.log(
    mode,
    frames.length + " frames",
    JSON.stringify(end.score),
    "R" + end.round,
    "winner",
    end.winner,
    "rescues",
    end.aboard,
    JSON.stringify(tape).length + " bytes",
  );
  return { frames, path };
}
async function walk(p, call, zone) {
  const v = check(await call("observe"));
  const { maxMoves } = v.seats.find((a) => a.id === v.selfSeat);
  const full = maxMoves + 2;
  const routes = v.options.routes.filter((x) => x.to.length === 2);
  const i = routes.findIndex(
    (x) => x.cost === full && zone.tiles.some((q) => same(x.to, q)),
  );
  assert.ok(i >= 0, "Sprint to the meeting");
  await p.locator("#mp-route").focus();
  const key = i > routes.length / 2 ? "ArrowLeft" : "ArrowRight";
  for (let j = 0; j < Math.min(i, routes.length - i); j++)
    await p.keyboard.press(key);
  assert.match(await p.locator("#mp-hint").innerText(), /Sprint/);
  await p.keyboard.press("Enter");
  const next = await until(async () => {
    const d = await call("observe", { since: v.seq });
    return d.turnIndex !== v.turnIndex && d;
  });
  assert.equal(next.changes.length, full);
  assert.equal(next.changes[maxMoves].event.sprint, true);
  assert.deepEqual(
    next.changes.map((d) => d.event.to),
    routes[i].path,
  );
  return next;
}
// Aim at real screen positions. The marker itself has no pointer events,
// so these clicks go through the same 3D picking as a human's.
async function targeting() {
  const p = await page();
  await p.emulateMedia({ reducedMotion: "reduce" });
  const target = async (tile, hint, click = true) => {
    const dot = p.locator(`[data-board-target="${tile}"]`);
    await dot.scrollIntoViewIfNeeded();
    const b = await dot.boundingBox();
    const x = b.x + b.width / 2,
      y = b.y + b.height / 2;
    await p.mouse.move(x, y);
    await p.locator(".route-tip, #mp-hint").filter({ hasText: hint }).waitFor();
    assert.equal(await p.locator("dialog[open]").count(), 0);
    if (click) await p.mouse.click(x, y);
  };
  const config = {
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    layout: "Custom",
    theme: "office",
    floors: 2,
    start: [5, 5],
    packageAt: [7, 5, 1],
    dock: [14, 1],
    ramps: [[10, 6]],
    workers: [
      [5, 4],
      [6, 5],
      [5, 6, 1],
    ],
    voids: [
      [5, 4, 1],
      [6, 4, 1],
      [7, 4, 1],
      [6, 6, 1],
    ],
    dronesAt: [[5, 8]],
    count: 0,
    bot: "Overhead",
    utility: "Forklift",
    gear: "Forklift",
    liveAI: false,
  };
  await p.addInitScript((cfg) => {
    localStorage.config = JSON.stringify(cfg);
  }, config);
  await p.goto(base);
  await p.click("#go");
  await p
    .locator(".board-guide span:visible")
    .filter({ hasText: /^X/ })
    .first()
    .waitFor();
  await p
    .locator(".board-guide span:visible")
    .filter({ hasText: /^Y/ })
    .first()
    .waitFor();
  await p.click('[data-action="use"]');
  // The model on 6,5 overlaps the lift marker behind it.
  await target([5, 4], /5,4 · Lift/);
  await p.getByText(/Carrying worker/).waitFor();
  await p.click('[data-action="wait"]');
  await p.click('[data-action="throw"]');
  await target([6, 5], /Throw · Push.*both −1 HP/, false);
  await p.keyboard.press("Escape");
  await p.locator("#cancel-aim").waitFor({ state: "hidden" });
  // The equipped Forklift can throw straight at an occupied square.
  await target([6, 5], /Throw · Push/);
  await p.locator(".feed small").filter({ hasText: "throw" }).waitFor();
  await p.click('[data-action="wait"]');
  await p.click('[data-action="special"]');
  for (const key of ["2", "1", "0"]) {
    await p.keyboard.press(key);
    await p
      .locator(
        `[data-floor-view][aria-keyshortcuts="${key}"][aria-pressed="true"]`,
      )
      .waitFor();
  }
  await p.setViewportSize({ width: 390, height: 844 });
  // Wait for the board's ResizeObserver to reproject the targets.
  await p.waitForFunction(() => {
    const canvas = document.querySelector("#stage canvas");
    return canvas.width === canvas.clientWidth && canvas.width <= 390;
  });
  await target([4, 5], /L0 · 4,5 · Jump/);
  await p.locator(".feed small").filter({ hasText: "special" }).waitFor();

  await p.setViewportSize({ width: 1440, height: 940 });
  await p.goto(base);
  await p.click("#go");
  await p.click('[data-slot="Glock"]');
  await target([5, 8], /Glock.*3 HP/);
  await p
    .locator('[data-slot="Glock"]')
    .filter({ hasText: "7/8 ammo" })
    .waitFor();

  const room = check(
    await post("/arena", {
      generate: { mode: "hill" },
      teamSize: 1,
      opener: "A",
      turnSeconds: 60,
    }),
  );
  const call = actor(room, "host"),
    other = actor(room, "B1");
  let v = check(
    await call("loadout", {
      revision: room.revision,
      bot: "Overhead",
      weapon: "Glock",
      utility: "Jetpack",
    }),
  );
  v = check(await other("ready", { revision: v.revision, ready: true }));
  v = check(await call("ready", { revision: v.revision, ready: true }));
  v = check(await call("launch", { revision: v.revision }));
  assert.ok(v.deadline - Date.now() > 55000);
  const tile = v.options.targets.jump.find((t) =>
    v.options.routes.some((r) => same(t, r.to)),
  );
  assert.ok(tile);
  await p.goto(base + "/multiplayer#" + room.id + "/" + room.key);
  await p.locator('[data-do="jump"]').waitFor();
  await p.keyboard.press("2");
  await p.locator('[data-deck="both"][aria-pressed="true"]').waitFor();
  await p.keyboard.press("0");
  await p.locator('[data-deck="0"][aria-pressed="true"]').waitFor();
  await p.click('[data-do="jump"]');
  await target(tile, /Jump/);
  const after = await until(async () => {
    const next = check(await call("observe"));
    return next.seq > v.seq && next;
  });
  assert.equal(after.lastEvent.action, "jump");
  assert.deepEqual(after.seats.find((a) => a.id === "A1").pos, tile);
  await p.close();
  console.log(
    "Solo lift, direct throw, phone jump, weapon swap and multiplayer jump on a walkable tile passed",
  );
}

async function soloRoutes() {
  for (const [parcel, obstruction, n] of [
    [12, false, 6],
    [3, false, 3],
    [5, false, 5],
    [12, true, 4],
  ]) {
    const token =
      crypto.randomUUID().replaceAll("-", "") +
      crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    const room = (name, args = {}) => post("/room/" + token, { ...args, name });
    let v = check(
      await room("create", {
        config: { liveAI: false, sprintEnabled: true },
        agentSetup: true,
      }),
    );
    const client = await agent(base + "/mcp/" + (await agentCode(token)));
    try {
      v = check(
        await client("edit_map", {
          base: "blank",
          start: [0, 5],
          packageAt: [parcel, 5],
          walls: obstruction ? [[5, 5]] : [],
          revision: v.revision,
        }),
      );
      if (parcel === 3)
        v = check(
          await client("set_name", {
            name: "Post Haste",
            revision: v.revision,
          }),
        );
      v = check(await client("launch", { revision: v.revision }));
      const start = check(await room("observe")),
        capture = newCapture(start),
        deadline = v.deadline;
      if (!v.agentName)
        v = check(
          await client("set_name", {
            name: "Post Haste",
            revision: v.revision,
          }),
        );
      assert.equal(v.agentName, "Post Haste");
      assert.equal(deadline, v.deadline);
      const rev = v.revision;
      const command = {
        revision: rev,
        action: "move_path",
        steps: Array(6).fill("east"),
        allowSprint: true,
      };
      v = check(await client("play", command));
      assert.equal(v.moveResult.executed, n);
      assert.equal(v.revision, rev + n);
      assert.deepEqual(v.pos, [n, 5]);
      if (n <= 4) {
        assert.equal(v.movesLeft, 4 - n);
        assert.equal(v.actionsLeft, 1);
        assert.equal(v.deadline, deadline);
      }
      assert.ok((await client("play", command)).error);
      const hostView = check(await room("observe"));
      let f = start;
      for (const e of hostView.events) {
        f = playEvent(f, e);
        appendCapture(capture, f);
      }
      const frames = Array.from(capturedFrames(capture));
      assert.equal(frames.at(-1).agentName, "Post Haste");
      assert.equal(
        frames.filter((s) => s.lastEvent?.sprint).length,
        n >= 5 ? 1 : 0,
      );
      assert.deepEqual(frames.at(-1).pos, v.pos);
      assert.equal(frames.at(-1).seq, v.seq);
    } finally {
      await room("close");
    }
  }
  console.log(
    "Four solo MCP lanes, callsigns, stale resends, human snapshots and capture playback",
  );
}

// The result is shown after the final animations. Its headline depends on
// who's watching, but every client must agree with the server's decision.
async function resultPanel(p, winner, team) {
  const panel = p.locator("#match-result");
  await panel.waitFor({ timeout: 30000 });
  const headline =
    winner === "draw"
      ? "Draw"
      : !team
        ? "Team " + winner + " wins"
        : team === winner
          ? "Victory"
          : "Defeat";
  assert.equal(await panel.getAttribute("data-winner"), winner);
  assert.equal(
    await panel.getAttribute("data-outcome"),
    team || winner === "draw" ? headline.toLowerCase() : "spectator",
  );
  assert.equal((await panel.locator("h2").textContent()).trim(), headline);
  assert.ok(await panel.locator('[data-result="home"]').isVisible());
  assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await panel.screenshot({
    path: join(
      out,
      "final-" + headline + "-" + p.viewportSize().width + ".png",
    ),
  });
}

async function leaveResult(p, action) {
  await p.click(`#match-result [data-result="${action}"]`);
  await p.locator("#match-result").waitFor({ state: "hidden" });
  if (action === "home") {
    await p.waitForURL(base + "/multiplayer");
    await p.locator("#create-arena").waitFor();
  } else {
    await p.locator("#mp-board canvas").waitFor();
  }
}

// A teammate got ready with the same kit while this form was open. The form says
// so itself, where a person can see it.
async function refusedForm(p) {
  for (const width of [390, 1440]) {
    await p.setViewportSize({ width, height: 940 });
    await p.click("#kit-form button");
    const reason = p.locator("#kit-form [role=alert]");
    await reason
      .getByText(/A2 already has Dusty\..*A2 already has Mortar\./)
      .waitFor();
    const seen = await reason.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      const top = document.elementFromPoint(x + width / 2, y + height / 2);
      return el.contains(top);
    });
    assert.ok(seen, "the reason is on screen at width " + width);
    await screenshot(p, "refused-" + width);
  }
  await p.click("#close");
}

async function mixed() {
  await host.goto(base + "/multiplayer");
  await host.locator("#create-arena").waitFor();
  await screenshot(host, "lobby");
  for (const id of ["A2", "B2"])
    await host.selectOption("[data-seat=" + id + "]", "Agent");
  await host.check("#allow-maps");
  await host.click("#create-arena");
  await host.click("#invite-players");
  const [id, key] = new URL(host.url()).hash.slice(1).split("/");
  const call = actor({ id, key }, "host");
  let v = check(await call("observe"));
  const info = { id, key, ...v },
    watch = actor(info, "watch"),
    other = actor(info, "B1");
  const agents = {
    A2: await agent(await host.inputValue("#invite-A2")),
    B2: await agent(await host.inputValue("#invite-B2")),
  };
  const join = await host.inputValue("#invite-B1");
  await host.click("#close");
  await blue.goto(join);
  await blue.locator("#ready-seat").waitFor();
  await host.click("#loadout-seat");
  await host.selectOption("#mp-bot", "Dusty");
  await host.selectOption("#mp-weapon", "Mortar");
  for (const [seat, client] of Object.entries(agents)) {
    v = check(await client("observe"));
    assert.equal(v.selfSeat, seat);
    if (seat === "A2") {
      const preview = check(
        await client("edit_map", {
          revision: v.revision,
          generate: { mode: "hill", seed: 42 },
          preview: true,
        }),
      );
      assert.equal(preview.mapPreview.seed, 42);
      assert.equal(preview.boardHash, v.boardHash);
      v = check(
        await client("edit_map", {
          revision: v.revision,
          board: v.board,
          preview: false,
        }),
      );
    }
    v = check(
      await client("set_name", {
        revision: v.revision,
        name: "Courier " + seat,
      }),
    );
    v = check(
      await client("loadout", {
        revision: v.revision,
        // The host sits beside A2 and gets a free chassis from the form.
        bot: "Dusty",
        weapon: "Mortar",
        utility: "Forklift",
      }),
    );
    v = check(await client("ready", { revision: v.revision, ready: true }));
  }
  // Wait for the final ready revision, which follows the name change.
  await host.locator(".ready-dot.checked").nth(1).waitFor();
  await host.getByText("Courier B2").first().waitFor();
  await refusedForm(host);
  await host.click("#loadout-seat");
  await host.fill("#player-name", "Mailroom Supervisor");
  await host.click("#kit-form button");
  await host
    .locator(".seat-strip.mine")
    .getByText(/Mailroom Supervisor/)
    .waitFor();
  await host.click("#ready-seat");
  await blue.locator(".ready-dot.checked").nth(2).waitFor();
  await blue.click("#ready-seat");
  await host.locator("#start-match:enabled").waitFor();
  await screenshot(host, "seats");
  await host.click("#start-match");
  await host.locator("#mp-route").waitFor();
  v = check(await call("observe"));
  assert.equal(v.activeSeat, "A1");
  const before = v.revision;
  const start = v.deadline;
  const ping = check(await agents.A2("say", { ping: "HELP", at: [2, 3, 1] }));
  const line = check(await agents.A2("say", { text: "private pineapple" }));
  assert.equal(ping.revision, before);
  assert.equal(line.deadline, start);
  assert.equal((await other("observe")).comms.length, 0);
  assert.equal((await watch("observe")).comms.length, 2);
  assert.equal((await call("observe")).comms.length, 2);
  assert.ok((await watch("play", { revision: before, action: "wait" })).error);
  assert.ok(
    (await agents.A2("play", { revision: before, action: "wait" })).error,
  );
  await host
    .locator("#mp-chat")
    .getByText("private pineapple", { exact: false })
    .first()
    .waitFor();
  await screenshot(host, "meeting");
  const zone = v.board.zones[0];
  v = await walk(host, call, zone);
  assert.ok((await call("play", { action: "east", revision: before })).error);
  await blue.locator("#mp-route").waitFor();
  v = await walk(blue, other, zone);
  assert.equal(v.activeSeat, "A2");
  const opt = check(
    await agents.A2("observe", { boardHash: v.boardHash, since: 6 }),
  );
  assert.equal(opt.board, undefined);
  const sprint = opt.options.routes.find(
    (x) => (x.cost ?? x.steps.length) === 8,
  );
  assert.ok(sprint);
  v = check(
    await agents.A2("play", {
      action: "move_path",
      steps: sprint.steps,
      allowSprint: true,
      revision: v.revision,
    }),
  );
  assert.equal(v.moveResult.executed, 8);
  assert.equal(v.activeSeat, "B2");
  const a = agents.B2;
  const clear = check(await a("observe"));
  const single = clear.options.routes.find(
    (x) => (x.cost ?? x.steps.length) === 1,
  );
  v = check(
    await a("play", {
      action: "move_path",
      steps: single.steps,
      revision: v.revision,
    }),
  );
  const partial = v.revision;
  const deadline = v.deadline;
  v = check(
    await a("say", { text: "We should have emailed.", channel: "All" }),
  );
  assert.equal(v.deadline, deadline);
  const spectator = await page(1200);
  await spectator.goto(base + "/multiplayer#" + id + "/" + info.invites.watch);
  await spectator.locator("#mp-board").waitFor();
  // Switching focus keeps the other deck's couriers on the board. Both
  // restores the automatic cutaway and removes the off-deck label treatment.
  const visibleSeats = check(await watch("observe")).seats.filter((a) => a.pos);
  for (const floor of [1, 0, "both"]) {
    const button = spectator.locator(`[data-deck="${floor}"]`);
    await button.click();
    assert.equal(await button.getAttribute("aria-pressed"), "true");
    const dimmed = visibleSeats.filter(
      (a) => floor !== "both" && (a.pos[2] ?? 0) !== floor,
    );
    assert.equal(
      await spectator.locator(".mp-labels .seat-badge").count(),
      visibleSeats.length,
    );
    assert.equal(
      await spectator.locator(".mp-other-deck .seat-badge").count(),
      dimmed.length,
    );
  }
  await spectator
    .getByText("We should have emailed.", { exact: false })
    .first()
    .waitFor();
  assert.ok(
    (await spectator.locator("body").innerText()).includes("private pineapple"),
  );
  await spectator.click("#show-log");
  await spectator
    .locator("#match-log")
    .getByText(/private pineapple/)
    .first()
    .waitFor();
  await spectator.click("#close");
  await screenshot(spectator, "watch");
  await new Promise((resolve) =>
    setTimeout(resolve, Math.max(0, deadline - Date.now() + 100)),
  );
  v = await a("play", { revision: partial, action: "wait" });
  assert.ok(v.error);
  assert.equal(v.turnIndex, 5);
  assert.equal(v.revision, partial + 1);
  assert.equal(v.lastEvent.timeout, true);
  assert.deepEqual(v.score, { A: 0, B: 0 });
  console.log(
    "Two human Sprints, MCP Sprint, contested hill, private inbox and exactly one timed pass",
  );
  const seatClients = { A1: call, B1: other, ...agents };
  while (v.phase === "playing")
    v = check(
      await seatClients[v.activeSeat]("play", {
        action: "wait",
        revision: v.revision,
        boardHash: v.boardHash,
      }),
    );
  const { path, frames } = await replay(call, "hill");
  // Biscuit, Biscuit and Dusty sprint 6, 6 and 8 tiles, then one step runs out.
  assert.equal(frames[5].lastEvent.sprint, true);
  assert.equal(frames[22].lastEvent.timeout, true);
  await Promise.all([
    resultPanel(host, v.winner, "A"),
    resultPanel(blue, v.winner, "B"),
    resultPanel(spectator, v.winner),
  ]);
  await screenshot(host, "result");
  await leaveResult(spectator, "home");
  await spectator.close();
  await leaveResult(blue, "home");
  await leaveResult(host, "dismiss");
  await host.locator('[data-match-tool="rematch"]').waitFor();
  await host.click('[data-match-tool="rematch"]');
  await host.check("#switch-sides");
  await host.click("#rematch-form button");
  await host.locator("#ready-seat").waitFor();
  v = check(await call("observe"));
  assert.equal(v.opener, "B");
  assert.equal(v.selfSeat, "B1");
  assert.equal((await agents.A2("observe")).selfSeat, "B2");
  await blue.goto(base + path + "?at=22");
  await blue.locator("#mp-seek").waitFor();
  assert.equal(await blue.inputValue("#mp-seek"), "22");
  await blue.click("#show-log");
  await blue
    .locator("#match-log [data-frame]")
    .filter({ hasText: "private pineapple" })
    .click();
  assert.equal(await blue.inputValue("#mp-seek"), "0");
  await blue.click("#show-log");
  await blue.locator('#match-log [data-frame="22"]').first().click();
  await screenshot(blue, "replay");
  await blue.click("#mp-toggle");
  await blue.waitForFunction(
    () => Number(document.querySelector("#mp-seek").value) > 22,
  );
  await blue.click("#mp-toggle");
  await blue.goto(base + "/community?kind=replay");
  await blue.locator('a[data-open][href^="' + path + '"]').click();
  await blue.locator("#mp-seek").waitFor();
  await blue.click('[data-match-tool="exit"]');
  await blue.waitForURL(base + "/community?kind=replay");
  console.log(
    "Side reversal, seek past timeout and close shared recording back to Community",
  );
}
// Nothing may push a page sideways, including six badges on one floor.
async function fits(p, name) {
  const wide = await p.evaluate(() => {
    const limit = document.documentElement.clientWidth + 1;
    const box = (q) => document.querySelector(q)?.getBoundingClientRect();
    const floors = box("#mp-floors"),
      camera = box(".mp-camera");
    return {
      page: document.documentElement.scrollWidth > limit,
      outside: [
        ...document.querySelectorAll(
          ".ready-panel *, .match-ticker *, #mp-roster *, #mp-floors *",
        ),
      ]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width && (r.right > limit || r.left < -1);
        })
        .map((el) => el.className || el.id || el.tagName),
      overlap:
        !!floors &&
        floors.right > camera.left &&
        floors.bottom > camera.top &&
        floors.top < camera.bottom,
    };
  });
  assert.deepEqual(wide, { page: false, outside: [], overlap: false }, name);
}
// Two browser seats and four MCP clients, from the format picker to a replay.
async function sixes() {
  const phone = await page(390);
  // Cover instant results as well as the animated board on the other player.
  await host.emulateMedia({ reducedMotion: "reduce" });
  await phone.emulateMedia({ reducedMotion: "reduce" });
  await host.goto(base + "/multiplayer");
  await host.click("#format-3");
  assert.equal(await host.inputValue("#quick-size"), "large");
  assert.ok(await host.isDisabled('#quick-size option[value="compact"]'));
  await host.locator("#create-arena:enabled").waitFor();
  assert.equal(await host.locator(".assignment [data-seat]").count(), 6);
  for (const id of ["A2", "B2", "A3", "B3"])
    await host.selectOption("[data-seat=" + id + "]", "Agent");
  await host.selectOption("#opener", "A");
  await fits(host, "3v3 setup");
  await screenshot(host, "3v3-format");
  await phone.goto(base + "/multiplayer");
  // An edited map stays intact until the host explicitly chooses to replace it.
  await phone.click("#open-foundry");
  await phone.fill("#fy-name", "Keep my board");
  await phone.locator("#fy-name").blur();
  await phone.click("#fy-use");
  await phone.click("#format-3");
  assert.ok(await phone.isDisabled("#create-arena"));
  assert.equal(await phone.textContent(".sheet-label h2"), "Keep my board");
  await phone.locator("#use-large").waitFor();
  await fits(phone, "3v3 phone notice");
  await phone.locator(".format-picker").evaluate((el) => el.scrollIntoView());
  await screenshot(phone, "3v3-phone-needs-map");
  await phone.click("#use-large");
  await fits(phone, "3v3 phone setup");
  await phone.locator(".format-picker").evaluate((el) => el.scrollIntoView());
  await screenshot(phone, "3v3-phone-format");
  await host.click("#create-arena");
  await host.click("#invite-players");
  assert.equal(await host.locator("[data-copy-invite]").count(), 6);
  await screenshot(host, "3v3-invitations");
  const [id, key] = new URL(host.url()).hash.slice(1).split("/");
  const call = actor({ id, key }, "host");
  const join = await host.inputValue("#invite-B1");
  const watch = await host.inputValue("#invite-watch");
  const clients = {};
  for (const seat of ["A2", "B2", "A3", "B3"])
    clients[seat] = await agent(await host.inputValue("#invite-" + seat));
  await phone.goto(host.url());
  await phone.click("#invite-players");
  await phone
    .locator("[data-copy-invite=B3]")
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await phone.locator("[data-copy-invite=B3]").click();
  await screenshot(phone, "3v3-phone-invitations");
  await host.click("#close");
  await blue.goto(join);
  const bots = { A2: "Stampede", B2: "Faxwell", A3: "Biscuit", B3: "Otto" };
  for (const [seat, client] of Object.entries(clients)) {
    let v = check(await client("observe"));
    assert.equal(v.selfSeat, seat);
    assert.equal(v.teamSize, 3);
    v = check(
      await client("set_name", {
        revision: v.revision,
        name: "Overnight Mailroom WWWWW".slice(0, 21) + " " + seat,
      }),
    );
    v = check(
      await client("loadout", {
        revision: v.revision,
        ...seatKit(seat),
        bot: bots[seat],
      }),
    );
    check(await client("ready", { revision: v.revision, ready: true }));
  }
  for (const [call, name] of [
    [actor({ id, key }, "host"), "Overnight Mailroom WW A1"],
    [
      actor({ id, key: join.split("/").at(-1) }, "host"),
      "Overnight Mailroom WW B1",
    ],
  ]) {
    const { revision } = check(await call("observe"));
    check(await call("set_name", { revision, displayName: name }));
  }
  await blue.locator(".seat-strip").getByText("WW A1").waitFor();
  await blue.locator(".seat-strip").getByText("WW B1").waitFor();
  await host.locator(".seat-strip").getByText("WW B1").waitFor();
  // A browser readies with the revision it last polled.
  await blue.locator(".ready-dot.checked").nth(3).waitFor();
  await blue.click("#ready-seat");
  await host.locator(".ready-dot.checked").nth(4).waitFor();
  await host.click("#ready-seat");
  await host.locator("#start-match:enabled").waitFor();
  assert.equal(await host.locator(".seat-strip").count(), 6);
  await fits(host, "3v3 ready room");
  await screenshot(host, "3v3-ready");
  await phone.goto(watch);
  await phone.locator(".seat-strip").nth(5).waitFor();
  await fits(phone, "3v3 phone ready room");
  await phone.locator(".ready-panel").evaluate((el) => el.scrollIntoView());
  await screenshot(phone, "3v3-phone-ready");
  await host.click("#start-match");
  await host.locator("#mp-route").waitFor();
  await phone.goto("about:blank");
  await phone.goto(watch);
  await phone.locator("#mp-board canvas").waitFor({ timeout: 30000 });
  await fits(phone, "3v3 phone opening");
  await screenshot(phone, "3v3-phone-opening");
  const browsers = { A1: host, B1: blue };
  const acted = new Set();
  let v = check(await call("observe"));
  while (v.phase === "playing") {
    const seat = v.activeSeat;
    const before = v.turnIndex;
    acted.add(seat);
    if (browsers[seat]) {
      const p = browsers[seat];
      // Four agents can play an entire rotation before this browser's next poll.
      // Don't focus a route on the previous turn's still-visible controls.
      await p
        .locator(".match-ticker")
        .getByText("Turn " + before + "/")
        .waitFor();
      await p.locator('[data-do="wait"]').waitFor();
      if (v.round < 4) {
        await p.locator("#mp-route").focus();
        await p.keyboard.press("ArrowRight");
        await p.keyboard.press("Enter");
        await until(async () => (await call("observe")).seq > v.seq);
      }
      // A click during the previous request is ignored, as it is for a player.
      await until(async () => {
        const now = check(await call("observe"));
        if (now.turnIndex !== before || now.phase === "ended") return true;
        await p
          .locator('[data-do="wait"]')
          .click({ timeout: 500 })
          .catch(() => {});
      });
    } else {
      const c = clients[seat];
      let view = check(await c("observe", { boardHash: v.boardHash }));
      const goal = view.field.objectives.find(
        (g) => g.kind === "active" && g.walk > 0,
      );
      const play = goal?.route
        ? {
            action: "move_path",
            steps: goal.route.steps,
            allowSprint: goal.route.allowSprint,
          }
        : { action: "wait" };
      view = check(
        await c("play", {
          revision: view.revision,
          ...play,
          ...(v.round === 2 && {
            teamCall: seat + " has the meeting room.",
            quip: seat + " would like this in writing.",
            note: "Heading for the meeting.",
          }),
        }),
      );
      if (view.phase === "playing" && view.turnIndex === before)
        check(await c("play", { revision: view.revision, action: "wait" }));
    }
    v = await until(async () => {
      const next = check(await call("observe"));
      return (next.turnIndex !== before || next.phase === "ended") && next;
    });
    if (v.round === 4 && v.turnIndex % 6 === 1) {
      await blue.locator(".match-roster .member").nth(5).waitFor();
      await new Promise((done) => setTimeout(done, 900));
      await fits(host, "3v3 live");
      await fits(phone, "3v3 phone live");
      await screenshot(host, "3v3-live");
      await screenshot(phone, "3v3-phone-live");
      for (const width of [360, 540, 760, 860, 1000]) {
        await phone.setViewportSize({ width, height: 940 });
        await fits(phone, "3v3 live at " + width);
        await screenshot(phone, "3v3-live-" + width);
      }
      await phone.setViewportSize({ width: 390, height: 940 });
      await phone.locator("#mp-roster").evaluate((el) => el.scrollIntoView());
      await screenshot(phone, "3v3-phone-roster");
    }
  }
  assert.equal(acted.size, 6);
  const tape = normalizeMatchTape(check(await call("replay")));
  const frames = Array.from(matchFrames(tape));
  assert.equal(frames[0].seats.length, 6);
  assert.deepEqual(frames.at(-1).score, v.score);
  assert.deepEqual(frames.at(-1).seats, v.seats);
  assert.equal(tape.public.length, 8);
  const step = tape.public[0].seq;
  const { path, record } = await share("replay", tape, "GLHF test 3v3", step);
  assert.deepEqual(record.data, tape);
  await Promise.all([
    resultPanel(host, v.winner, "A"),
    resultPanel(blue, v.winner, "B"),
    resultPanel(phone, v.winner),
  ]);
  await screenshot(phone, "3v3-phone-result");
  await leaveResult(phone, "home");
  await leaveResult(host, "dismiss");
  await host.locator('[data-match-tool="watch"]').click();
  await host.locator("#mp-seek").waitFor();
  for (const p of [blue, phone]) {
    await p.goto(base + path + "?at=" + step);
    await p.locator("#mp-seek").waitFor();
    assert.equal(await p.inputValue("#mp-seek"), String(step));
    await new Promise((done) => setTimeout(done, 600));
    await fits(p, "3v3 replay");
    await screenshot(p, p === blue ? "3v3-replay" : "3v3-phone-replay");
  }
  await blue.click("#show-log");
  assert.equal(
    await blue.locator('[aria-label="Filter by player"] option').count(),
    7,
  );
  await blue.selectOption('[aria-label="Filter by player"]', "B3");
  assert.equal(
    await blue.locator('#match-log [data-frame][data-player="A3"]').count(),
    0,
  );
  await screenshot(blue, "3v3-transcript");
  await phone.close();
  await host.emulateMedia({ reducedMotion: null });
  console.log(
    "3v3 hill with two browsers and four MCP clients",
    frames.length + " frames",
    JSON.stringify(v.score),
    "R" + v.round,
    JSON.stringify(tape).length + " bytes",
  );
}
async function automated(board, commands = []) {
  const allAgents = board.mode !== "dom";
  const ids = board.mode === "escort" ? ["A1", "A2"] : ["A1", "A2", "B1", "B2"];
  const controls = Object.fromEntries(
    ids.map((id) => [id, allAgents ? "Agent" : "Human"]),
  );
  const info = check(
    await post("/arena", { board, controls, hostSeat: null, opener: "A" }),
  );
  const call = actor(info, "host"),
    seats = {};
  let v = info;
  for (const id of ids) {
    const c = (seats[id] = allAgents
      ? await agent(base + "/mcp/arena/" + info.id + "/" + info.invites[id])
      : actor(info, id));
    const kit = {
      // The recorded commands need two couriers who walk 2 a turn.
      bot: (commands.length ? ["Tread", "Stampede"] : ["Dusty", "Biscuit"])[
        id[1] - 1
      ],
      weapon: ["Chainsword", "Glock"][id[1] - 1],
      utility: "Bubble",
    };
    v = check(await c("loadout", { revision: v.revision, ...kit }));
    v = check(await c("ready", { revision: v.revision, ready: true }));
  }
  v = check(await call("launch", { revision: v.revision }));
  for (const order of commands) {
    if (v.phase === "ended") break;
    const { seat, action, allowSprint, ...rest } = order;
    assert.equal(v.activeSeat, seat);
    const command = allowSprint
      ? { action: "move_path", steps: [action], allowSprint }
      : { action, ...rest };
    v = check(
      await seats[seat]("play", {
        revision: v.revision,
        boardHash: v.boardHash,
        ...command,
      }),
    );
  }
  if (board.mode === "escort") {
    assert.equal(v.winner, "A");
    assert.ok(v.aboard >= 2);
    assert.ok(v.dispatched);
  } else {
    const target =
      board.mode === "ctf" ? board.flags.B : board.zones[0].tiles[4];
    while (v.phase === "playing") {
      const id = v.activeSeat;
      let cmd = { action: "wait" };
      if (id === "A1") {
        const state = check(
          // This pathfinder needs every seat's position, which only the
          // expanded view carries.
          await seats[id]("observe", {
            boardHash: v.boardHash,
            compact: false,
          }),
        );
        const a = state.seats.find((a) => a.id === id);
        const goal = a.flag ? board.chutes.A : target;
        const path = arenaPath(
          board,
          a.pos,
          goal,
          a.bot,
          state.seats.filter((x) => x.id !== id).map((a) => a.pos),
        );
        const route = state.options.routes
          .filter((r) => path.some((p) => same(p, r.to)))
          .sort(
            (a, b) =>
              path.findIndex((p) => same(p, b.to)) -
              path.findIndex((p) => same(p, a.to)),
          )[0];
        if (route)
          cmd = { action: "move_path", steps: route.steps, allowSprint: true };
      }
      v = check(
        await seats[id]("play", {
          revision: v.revision,
          boardHash: v.boardHash,
          ...cmd,
        }),
      );
    }
    assert.equal(v.winner, "A");
  }
  const { path, frames } = await replay(call, board.mode);
  // This match always has a decisive result. Rejoining a completed room
  // should identify the winners even when the final animation was missed.
  if (board.mode === "dom") {
    for (const seat of ["A1", "B1", "watch"]) {
      const visitor = await page();
      await visitor.goto(
        base + "/multiplayer#" + info.id + "/" + info.invites[seat],
      );
      await resultPanel(visitor, v.winner, seat === "watch" ? null : seat[0]);
      if (seat === "A1") {
        await leaveResult(visitor, "dismiss");
        await visitor.click('[data-match-tool="results"]');
        await visitor.locator("#match-result[open]").waitFor();
      }
      await leaveResult(visitor, "home");
      await visitor.close();
    }
    const viewer = await page(390);
    await viewer.goto(base + path + "?at=" + (frames.length - 1));
    await viewer.locator("#mp-seek").waitFor();
    // Scrubbing to the last frame is silent. Playing through it shows results.
    assert.equal(await viewer.locator("#match-result[open]").count(), 0);
    await viewer.click('[data-step="-1"]');
    await viewer.click("#mp-toggle");
    await resultPanel(viewer, v.winner);
    await viewer.keyboard.press("Escape");
    await viewer.locator("#match-result").waitFor({ state: "hidden" });
    await viewer.close();
  }
}
async function overlays() {
  for (const mode of ["dom", "ctf"]) await automated(makeArena({ mode }));
  // The editor's no-patrol convoy witnesses must execute verbatim in a real room.
  const b = { ...makeArena({ mode: "escort" }), spawns: [], boosts: [] };
  const { witnesses } = priceArena(b);
  for (const w of [witnesses[0], witnesses[3]]) await automated(b, w.commands);
}
async function sizeLimits() {
  const basePayload = JSON.stringify({
    title: "Upload boundary",
    data: makeArena(),
    listed: false,
  });
  for (const size of [3000000, 3000001]) {
    const raw = basePayload.padEnd(size);
    const response = await fetch(base + "/api/share/map", {
      method: "POST",
      headers: { Origin: base, "Content-Type": "application/json" },
      body: raw,
    });
    const result = await response.json();
    if (response.ok)
      links.push({ path: "/map/" + result.id, owner: result.owner });
    assert.equal(response.status, size === 3000000 ? 201 : 400);
  }
  console.log(
    "Upload limit accepts 3,000,000 bytes and rejects one extra byte",
  );
}
async function foundry() {
  await host.goto(base + "/multiplayer");
  await host.click("[data-mode=ctf]");
  await host.click("#open-foundry");
  await host.click("#fy-upper");
  await host.click("#fy-edit");
  await host.selectOption("#fy-brush", "walls");
  await host.click('[data-plot="29,21,1"]');
  await host.fill("#fy-name", "Proof of postage");
  await host.locator("#fy-name").blur();
  await host.click("#fy-save");
  await screenshot(host, "foundry");
  const ready = host.waitForEvent("download");
  await host.click("#fy-export");
  const file = await ready;
  const map = JSON.parse(
    await (
      await import("node:fs/promises")
    ).readFile(await file.path(), "utf8"),
  );
  assert.ok(map.data.walls.some((p) => same(p, [29, 21, 1])));
  const { path, record } = await share("map", map.data, "Proof of postage");
  assert.equal(record.data.hash, map.data.hash);
  await blue.goto(base + "/community?kind=map");
  await blue
    .locator('a[data-open][href="' + path + '"]')
    .first()
    .click();
  await blue.locator("#open-foundry").waitFor();
  await blue.click("#open-foundry");
  await blue.click("#fy-upper");
  await blue.click('[data-plot="29,21,1"]');
  await blue.click("#fy-use");
  await blue.click("#create-arena");
  await blue.locator("#ready-seat").waitFor();
  const [id, key] = new URL(blue.url()).hash.slice(1).split("/");
  const view = check(await actor({ id, key }, "host")("observe"));
  assert.equal(view.boardHash, map.data.hash);
  console.log(
    "L1 far corner, Community listing, second-profile remix and room match",
  );
}

try {
  if (!process.argv[3] || process.argv[3] === "targeting") await targeting();
  if (!process.argv[3] || process.argv[3] === "solo") await soloRoutes();
  if (!process.argv[3] || process.argv[3] === "mixed") await mixed();
  if (!process.argv[3] || process.argv[3] === "sixes") await sixes();
  if (!process.argv[3] || process.argv[3] === "overlays") await overlays();
  if (!process.argv[3] || process.argv[3] === "foundry") await foundry();
  if (!process.argv[3] || process.argv[3] === "limits") await sizeLimits();
  assert.deepEqual(errors, []);
} finally {
  for (const p of [host, blue])
    if (!p.isClosed())
      await screenshot(p, p === host ? "host-end" : "blue-end").catch(() => {});
  for (const { path, owner } of links)
    await fetch(base + "/api/share" + path, {
      method: "DELETE",
      headers: { Origin: base, "X-GLHF-Owner": owner },
    });
  for (const c of clients) await c.close();
  await browser.close();
}
