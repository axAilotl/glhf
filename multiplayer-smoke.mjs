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
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { priceArena } from "./route-budget.js";
import { makeArena } from "./arenas.js";
import { arenaPath } from "./board-size.js";
import { same } from "./board.js";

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
  const routes = v.options.routes.filter((x) => x.to.length === 2);
  const i = routes.findIndex(
    (x) => x.cost === 6 && zone.tiles.some((q) => same(x.to, q)),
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
  assert.equal(next.changes.length, 6);
  assert.equal(next.changes[4].event.sprint, true);
  assert.deepEqual(
    next.changes.map((d) => d.event.to),
    routes[i].path,
  );
  return next;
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
  const sprint = opt.options.routes.find((x) => x.cost === 6);
  assert.ok(sprint);
  v = check(
    await agents.A2("play", {
      action: "move_path",
      steps: sprint.steps,
      allowSprint: true,
      revision: v.revision,
    }),
  );
  assert.equal(v.moveResult.executed, 6);
  assert.equal(v.activeSeat, "B2");
  const a = agents.B2;
  const clear = check(await a("observe"));
  const single = clear.options.routes.find((x) => x.cost === 1);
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
  await spectator.close();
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
  assert.equal(frames[5].lastEvent.sprint, true);
  assert.equal(frames[20].lastEvent.timeout, true);
  await host.locator('[data-match-tool="rematch"]').waitFor();
  await host.click('[data-match-tool="rematch"]');
  await host.check("#switch-sides");
  await host.click("#rematch-form button");
  await host.locator("#ready-seat").waitFor();
  v = check(await call("observe"));
  assert.equal(v.opener, "B");
  assert.equal(v.selfSeat, "B1");
  assert.equal((await agents.A2("observe")).selfSeat, "B2");
  await blue.goto(base + path + "?at=20");
  await blue.locator("#mp-seek").waitFor();
  assert.equal(await blue.inputValue("#mp-seek"), "20");
  await blue.click("#show-log");
  await blue
    .locator("#match-log [data-frame]")
    .filter({ hasText: "private pineapple" })
    .click();
  assert.equal(await blue.inputValue("#mp-seek"), "0");
  await blue.click("#show-log");
  await blue.locator('#match-log [data-frame="20"]').first().click();
  await screenshot(blue, "replay");
  await blue.click("#mp-toggle");
  await blue.waitForFunction(
    () => Number(document.querySelector("#mp-seek").value) > 20,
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
      bot: commands.length ? "Tread" : "Dusty",
      weapon: "Chainsword",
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
          await seats[id]("observe", { boardHash: v.boardHash }),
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
  await replay(call, board.mode);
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
  if (!process.argv[3] || process.argv[3] === "solo") await soloRoutes();
  if (!process.argv[3] || process.argv[3] === "mixed") await mixed();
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
