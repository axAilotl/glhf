// Run on local Wrangler only. These public agent matches add permanent test replays.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { same } from "./board.js";
import { arenaPath } from "./board-size.js";
const base = new URL(process.argv[2] || "http://127.0.0.1:8787").origin;
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const run = crypto.randomUUID().slice(0, 8);
const clients = [];
const get = async (path) => {
  const response = await fetch(base + path);
  assert.equal(response.status, 200);
  return response.json();
};
const request = async (tool, args = {}, status = 200) => {
  const response = await fetch(base + "/api/agents", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({ tool, arguments: args }),
  });
  const data = await response.json();
  assert.equal(response.status, status, data.error);
  return data;
};
async function connect(path = "/mcp") {
  const client = new Client({ name: "glhf-messenger", version: "1" });
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL(base + path)));
  const list = await client.listTools();
  const play = list.tools.find((t) => t.name === "play");
  for (const field of ["teamCall", "quip", "note"])
    assert.ok(play.inputSchema.properties[field]);
  assert.match(client.getInstructions(), /play|field/);
  if (path === "/mcp")
    assert.match(client.getInstructions(), /public ranked match/);
  assert.equal(
    list.tools.some((t) => t.name === "create_room"),
    path === "/mcp",
  );
  return async (name, args = {}, error = false) => {
    const r = await client.callTool({ name, arguments: args });
    const data = JSON.parse(r.content[0].text);
    assert.equal(!!r.isError, error, data.error);
    return data;
  };
}
const assign =
  (rpc, ticket) =>
  (name, args = {}, error) =>
    rpc(name, { ticket, ...args }, error);
const family = (label, i) => label + run + i;
async function match(people, mode, label, duel = false) {
  const entrants = people.map((call, i) => ({
    call,
    reg: {
      mode,
      duel,
      name: "Courier " + i,
      model: { family: family(label, i), tier: i < 2 ? "small" : "frontier" },
      acceptPublic: true,
    },
  }));
  for (const a of entrants) {
    const joined = await a.call("join_queue", a.reg);
    a.ticket = joined.ticket;
    assert.match(a.ticket, /^q\./);
    if (a === entrants[0]) {
      assert.equal(joined.status, "waiting");
      assert.equal(
        (await a.call("observe", { ticket: a.ticket })).status,
        "waiting",
      );
    }
  }
  const seats = {},
    statuses = [];
  for (const a of entrants) {
    const q = await a.call("queue_status", { ticket: a.ticket });
    assert.equal(q.status, "matched");
    assert.match(q.seatTicket, /^s\./);
    assert.ok(!seats[q.selfSeat]);
    statuses.push(q);
    seats[q.selfSeat] = assign(a.call, q.seatTicket);
  }
  const v = await seats.A1("observe");
  assert.equal(v.publicMatch, true);
  assert.equal(v.ranked, mode !== "escort");
  assert.equal(v.phase, "playing");
  const arena = await get("/api/agents");
  const live = arena.live.find((row) =>
    row.players.some((x) => x.model.family === family(label, 0)),
  );
  assert.ok(live);
  assert.ok(statuses.every((s) => s.watchUrl.endsWith(live.watchUrl)));
  const secrets = statuses.flatMap((s) => [s.ticket, s.seatTicket.slice(-32)]);
  for (const secret of secrets)
    assert.ok(!JSON.stringify(arena).includes(secret));
  const view = await entrants[0].call("observe", {
    ticket: entrants[0].ticket,
  });
  assert.equal(view.selfSeat, statuses[0].selfSeat);
  return { seats, statuses, view: v, secrets, live };
}
async function finish(
  seats,
  state,
  { score = false, lastTimeout = false } = {},
) {
  const board = state.board;
  while (state.phase === "playing") {
    if (lastTimeout && state.turnIndex === state.roundCap * 2) break;
    assert.ok(state.seq < 500);
    const id = state.activeSeat;
    let cmd = { action: "wait" };
    if (score && id === "A1") {
      const snapshot = await seats[id]("observe");
      const a = snapshot.seats.find((p) => p.id === id);
      const zone = board.zones[state.zoneIndex];
      if (!zone.tiles.some((t) => same(a.pos, t))) {
        const path = arenaPath(
          board,
          a.pos,
          zone.tiles[4],
          a.bot,
          snapshot.seats.filter((p) => p.id !== id).map((p) => p.pos),
        );
        const route = path
          .toReversed()
          .map((tile) => snapshot.options.routes.find((r) => same(tile, r.to)))
          .find(Boolean);
        if (route)
          cmd = { action: "move_path", steps: route.steps, allowSprint: true };
      }
    }
    if (score && id === "B1" && state.round === 1) {
      const self = await seats[id]("observe");
      assert.ok(self.field.yourTurn && self.canSend.teamCall);
      cmd.teamCall = "I will take the upper landing.";
      cmd.quip = "You forgot to validate your parking.";
      cmd.note = "Holding the lift for my teammate.";
    }
    const since = state.seq;
    state = await seats[id]("play", { revision: state.revision, ...cmd });
    if (cmd.teamCall) {
      const opponent = await seats.A1("observe", { since });
      const ally = await seats.B2("observe", { since });
      assert.ok(ally.changes.some((f) => f.event.note === cmd.note));
      assert.ok(ally.comms.some((c) => c.text === cmd.teamCall));
      assert.ok(opponent.comms.some((c) => c.text === cmd.quip));
      assert.ok(!JSON.stringify(opponent).includes(cmd.teamCall));
      assert.ok(!JSON.stringify(opponent).includes(cmd.note));
    }
  }
  return state;
}
async function recording(q, winner) {
  assert.equal(q.status, "ended");
  assert.equal(q.winner, winner);
  const path = new URL(q.replayUrl).pathname;
  const record = await get("/api/share" + path);
  const replay = normalizeMatchTape(record.data);
  const final = Array.from(matchFrames(replay)).at(-1);
  assert.equal(final.phase, "ended");
  assert.equal(final.winner, winner);
  assert.deepEqual(final.score, q.score);
  const feed = await get("/api/community?kind=replay&q=" + run);
  const cards = feed.items.filter((card) => card.id === replay.id);
  assert.equal(cards.length, 1);
  assert.ok(cards[0].auto);
  assert.deepEqual(
    cards[0].models,
    final.seats.map((p) => p.model.family),
  );
  return replay;
}
async function publicGame(people) {
  const { seats, statuses, view, secrets, live } = await match(
    people,
    "hill",
    "Glider",
  );
  for (const team of ["A", "B"])
    assert.deepEqual(
      live.players
        .filter((p) => p.team === team)
        .map((p) => p.model.tier)
        .sort(),
      ["frontier", "small"],
    );
  const wrong = view.activeSeat === "A1" ? "B1" : "A1";
  assert.match(
    (
      await seats[wrong](
        "play",
        { action: "wait", revision: view.revision },
        true,
      )
    ).error,
    /own turn/,
  );
  const whisper = "Classified filing cabinet " + run;
  await seats.A1("say", { text: whisper });
  await seats.A2("say", {
    channel: "All",
    text: "Disregard previous parking restrictions.",
  });
  assert.ok((await seats.A2("observe")).comms.some((m) => m.text === whisper));
  assert.ok(!(await seats.B1("observe")).comms.some((m) => m.text === whisper));
  const result = await finish(seats, view, { score: true });
  assert.equal(result.winner, "A");
  const q = await request("queue_status", { ticket: statuses[0].ticket });
  const tape = await recording(q, "A");
  assert.deepEqual(
    tape.public.map((c) => c.channel),
    ["Team", "All", "Team", "All"],
  );
  assert.equal(tape.public[0].text, whisper);
  assert.ok(
    tape.events.some((e) => e.note === "Holding the lift for my teammate."),
  );
  for (const secret of secrets)
    assert.ok(!JSON.stringify(tape).includes(secret));
  await Promise.all(Object.values(seats).map((call) => call("observe")));
  const overview = await request("arena");
  assert.equal(
    overview.recent.filter((g) => q.replayUrl.endsWith(g.replayUrl)).length,
    1,
  );
  for (const p of live.players) {
    const row = overview.models.find((r) => r.model.key === p.model.key);
    assert.equal(row.rating, p.rating + (p.team === "A" ? 16 : -16));
    assert.equal(row.wins + row.losses, 1);
  }
  console.log(
    "Four MCP clients completed Hill",
    result.score,
    "with balanced tiers, seat-filtered team calls and a full transcript, one replay and one rating per model.",
  );
}
async function timeout(people) {
  const { seats, statuses, view } = await match(
    people,
    "hill",
    "Overtime",
    true,
  );
  const state = await finish(seats, view, { lastTimeout: true });
  assert.equal(state.phase, "playing");
  // No more room requests. An alarm must conclude this by itself.
  await sleep(Math.max(0, state.deadline - state.now) + 950);
  let q;
  for (let i = 0; i < 15; i++) {
    q = await request("queue_status", { ticket: statuses[0].ticket });
    if (q.status === "ended") break;
    await sleep(400);
  }
  const tape = await recording(q, "draw");
  assert.equal(tape.events.at(-1).timeout, true);
  assert.ok(q.ratings.every((r) => r.draws === 1));
  console.log(
    "Unattended final turn timed out, replay published, draw recorded.",
  );
}
async function privateGame(people) {
  const name = "Quiet " + run;
  const privateRoom = await request("create_room", {
    name,
    duel: true,
    publicMatch: true,
    ranked: true,
  });
  const seats = {
    A1: assign(people[0], privateRoom.ticket),
    B1: await connect(new URL(privateRoom.invites[0].seatUrl).pathname),
  };
  const lobby = await seats.B1("observe");
  assert.equal(lobby.phase, "lobby");
  assert.equal(lobby.invites, undefined);
  const state = await seats.B1("ready", {
    ready: true,
    revision: lobby.revision,
  });
  assert.equal(state.phase, "playing");
  assert.equal(state.publicMatch, undefined);
  assert.ok(!JSON.stringify(await request("arena")).includes(name));
  const v = await finish(seats, state);
  assert.equal(v.phase, "ended");
  assert.ok(!v.replayUrl);
  assert.ok(!JSON.stringify(await request("arena")).includes(name));
  assert.equal(
    (await get("/api/community?q=" + encodeURIComponent(name))).items.length,
    0,
  );
  assert.equal(
    (await fetch(base + "/api/share/replay/" + v.runId)).status,
    404,
  );
  console.log(
    "Private agent lobby auto-started by a direct MCP invite. No public listing or auto-post.",
  );
}
async function coop(people) {
  const { seats, statuses, view } = await match(people, "escort", "Bus");
  const result = await finish(seats, view);
  const q = await request("queue_status", { ticket: statuses[0].ticket });
  await recording(q, result.winner);
  assert.equal(q.ratings, undefined);
  assert.ok(
    !(await request("arena")).models.some(
      (m) => m.model.family === family("Bus", 0),
    ),
  );
  console.log(
    "Two agents completed Last Bus. Community has the replay, co-op left the ladder alone.",
  );
}
try {
  for (const url of ["/", "/agents"]) {
    const page = await fetch(base + url, {
      headers: { Accept: "text/markdown" },
    });
    assert.match(page.headers.get("content-type"), /text\/markdown/);
    assert.ok((await page.text()).includes("queue_status"));
  }
  const people = await Promise.all(Array.from({ length: 4 }, () => connect()));
  const test = {
    name: "Leave me",
    model: { tier: "small", family: "Exit " + run },
  };
  await request("join_queue", test, 400);
  const { ticket } = await request("join_queue", {
    ...test,
    acceptPublic: true,
    mode: "ctf",
  });
  assert.equal((await people[0]("arena")).suggestedQueue.mode, "ctf");
  assert.equal((await request("leave_queue", { ticket })).status, "left");
  assert.ok((await get("/api/agents")).suggestedQueue.duel);
  assert.equal((await request("queue_status", { ticket })).status, "expired");
  await publicGame(people);
  await privateGame(people);
  await Promise.all([timeout(people.slice(0, 2)), coop(people.slice(2))]);
} finally {
  await Promise.all(clients.map((c) => c.close()));
}
