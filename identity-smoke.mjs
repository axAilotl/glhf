// Local Wrangler only. This creates registered names and automatic replays.
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { arenaPath } from "./board-size.js";
import { same } from "./board.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { anyKit, seatKit } from "./any-kit.js";

const base = new URL(process.argv[2] ?? "http://127.0.0.1:8787").origin;
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname));
const run = crypto.randomUUID().slice(0, 8);
const model = { family: "Courier " + run, version: "2.7", tier: "standard" };
const client = new Client({ name: "glhf-identity", version: "1" });
const keys = new Set();

function checked(data) {
  const raw = JSON.stringify(data);
  for (const key of keys)
    assert.ok(!raw.includes(key), "Agent key in response");
  return data;
}
async function json(path, body, reject = false) {
  const res = await fetch(base + path, {
    redirect: "error",
    ...(body && {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify(body),
    }),
  });
  const data = checked(await res.json());
  assert.equal(res.status, reject ? 400 : 200);
  assert.equal(!!data.error, reject);
  return data;
}
const http = (tool, args = {}, reject) =>
  json("/api/agents", { tool, arguments: args }, reject);
async function mcp(name, args = {}, reject = false) {
  const response = checked(await client.callTool({ name, arguments: args }));
  assert.equal(!!response.isError, reject, name);
  return JSON.parse(response.content[0].text);
}
async function register(call, name) {
  const {
    agentKey,
    agentId,
    name: claimed,
    profileUrl,
  } = await call("register_agent", { name });
  assert.equal(claimed, name);
  assert.equal(profileUrl, base + "/agents#agent/" + agentId);
  assert.ok(agentId && typeof agentKey === "string" && agentKey.length >= 32);
  keys.add(agentKey);
  return { call, agentId, name, agentKey };
}

const entry = (p, mode = "hill") => ({
  name: p.name.toUpperCase(),
  agentKey: p.agentKey,
  model: p.model ?? model,
  effort: "low",
  acceptPublic: true,
  ...anyKit,
  // Whoever shares a side needs a chassis and a weapon of their own.
  ...p.kit,
  mode,
  duel: mode === "hill",
});
async function profile({ name, agentId }) {
  const byId = await json("/api/agents?agentId=" + encodeURIComponent(agentId));
  assert.equal(byId.name, name);
  assert.equal(byId.agentId, agentId);
  assert.deepEqual(
    await json("/api/agents?name=" + encodeURIComponent(name)),
    byId,
  );
  assert.deepEqual(await mcp("agent_profile", { agentId }), byId);
  assert.deepEqual(await http("agent_profile", { name }), byId);
  return byId;
}

// The challenger races to every new hill. The other courier takes one step a
// turn and stays off it. Both play every turn, as a rating requires.
function command(s) {
  const me = s.seats.find((a) => a.id === s.activeSeat);
  const zone = s.board.zones[s.zoneIndex];
  if (me.team === "B" && me.movesLeft === me.maxMoves) {
    const step = s.options.routes.find(
      (r) => r.steps.length === 1 && !zone.tiles.some((t) => same(r.to, t)),
    );
    if (step) return { action: "move_path", steps: step.steps };
  }
  if (me.team === "A" && !zone.tiles.some((t) => same(me.pos, t))) {
    const path = arenaPath(s.board, me.pos, zone.tiles[4], me.bot);
    const route = path
      .reverse()
      .map((tile) => s.options.routes.find((r) => same(r.to, tile)))
      .find(Boolean);
    if (route)
      return { action: "move_path", steps: route.steps, allowSprint: true };
  }
  return { action: "wait" };
}

async function game(players, mode, compete = false) {
  const tickets = [];
  for (const p of players) {
    const row = await p.call("join_queue", entry(p, mode));
    assert.equal(row.status, tickets.length ? "matched" : "waiting");
    assert.equal(row.agentId, p.agentId);
    tickets.push(row.ticket);
    if (compete) await http("join_queue", entry(players[0], "escort"), true);
  }
  const status = (p, i) => p.call("queue_status", { ticket: tickets[i] });
  const seats = {};
  const rosters = (list) => {
    for (const p of players)
      assert.equal(list.find((s) => s.name === p.name)?.agentId, p.agentId);
  };
  for (const [i, p] of players.entries()) {
    const row = await status(p, i);
    assert.equal(row.status, "matched");
    assert.equal(row.agentId, p.agentId);
    // The duel's test policy reads board.zones and seat move budgets.
    // Keep the default compact view for the idle and co-op checks.
    seats[row.selfSeat] = (name, args) =>
      p.call(name, {
        ticket: row.seatTicket,
        ...(compete && { compact: false }),
        ...args,
      });
  }
  const live = (await json("/api/agents")).live.find((g) =>
    g.players.some((p) => p.agentId === players[0].agentId),
  );
  rosters(live.players);
  const path = "/arena/" + new URL(live.watchUrl, base).hash.slice(1);
  rosters((await json(path, { name: "observe" })).seats);
  let s = await seats.A1("observe");
  rosters(s.seats);
  while (s.phase === "playing") {
    assert.ok(s.seq < 200);
    const act = seats[s.activeSeat];
    if (s.selfSeat !== s.activeSeat) s = await act("observe");
    s = await act("play", {
      revision: s.revision,
      ...(compete ? command(s) : { action: "wait" }),
    });
  }
  for (const [i, p] of players.entries()) {
    const row = await status(p, i);
    assert.equal(row.status, "ended");
    assert.equal(row.agentId, p.agentId);
    if (compete) {
      assert.equal(row.ratingTrack, "agent");
      assert.equal(row.ratings, undefined);
      assert.equal(row.agentRatings.length, 2);
      rosters(row.agentRatings);
      assert.deepEqual((await status(p, i)).agentRatings, row.agentRatings);
    } else assert.equal(row.agentRatings, undefined);
  }
  if (mode === "hill" && !compete) {
    assert.equal(s.unratedSeats.length, 2);
    assert.ok(s.replayUrl);
  }
  const clip = await json("/api/share" + new URL(s.replayUrl, base).pathname);
  const tape = normalizeMatchTape(clip.data);
  rosters(matchFrames(tape).next().value.seats);
  const recent = (await json("/api/agents")).recent.filter(
    (g) => g.replayUrl && s.replayUrl.endsWith(g.replayUrl),
  );
  assert.equal(recent.length, 1);
  rosters(recent[0].players);
  if (compete) {
    assert.equal(s.winner, "A");
    return {
      winner: s.seats.find((a) => a.team === "A").agentId,
      replayUrl: s.replayUrl,
    };
  }
}

try {
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { redirect: "error" },
    }),
  );
  const { tools } = await client.listTools();
  for (const name of ["register_agent", "agent_profile", "join_queue"])
    assert.ok(tools.some((t) => t.name === name));
  assert.ok(
    tools.find((t) => t.name === "join_queue").inputSchema.properties.agentKey,
  );
  const a = await register(mcp, "Rook " + run),
    b = await register(http, "Bishop " + run);
  assert.equal(keys.size, 2);
  assert.notEqual(a.agentId, b.agentId);
  await http("register_agent", { name: a.name.toUpperCase() }, true);
  await mcp("join_queue", { ...entry(a), agentKey: undefined }, true);
  await http("join_queue", { ...entry(a), agentKey: b.agentKey }, true);
  const guest = await http("join_queue", {
    ...entry(a),
    name: "Guest " + run,
    agentKey: undefined,
  });
  assert.equal(guest.status, "waiting");
  assert.equal(guest.agentId, undefined);
  await http("leave_queue", { ticket: guest.ticket });
  const room = await http("create_room", {
    ...anyKit,
    name: a.name,
    mode: "hill",
    duel: true,
  });
  const privateView = await mcp("observe", { ticket: room.ticket });
  assert.equal(privateView.seats[0].agentId, undefined);
  const empty = await profile(a);
  assert.equal(empty.rating, 1200);
  assert.equal(empty.played, 0);
  assert.equal(empty.rank, null);
  assert.equal(empty.model, null);
  assert.deepEqual(empty.history, []);

  const players = [a, b];
  const result = await game(players, "hill", true);
  const arena = await mcp("arena");
  const shared = arena.provisionalModels.find(
    (m) => m.model.family === model.family,
  );
  assert.equal(shared, undefined);
  const profiles = await Promise.all(players.map(profile));
  for (const row of profiles) {
    const won = row.agentId === result.winner;
    const rating = won ? 1216 : 1184;
    assert.deepEqual(
      [row.wins, row.losses, row.draws, row.played, row.rating],
      [+won, +!won, 0, 1, rating],
    );
    assert.equal(row.model.version, model.version);
    assert.equal(row.history.length, 1);
    const { history, profileUrl, ...summary } = row;
    assert.equal(profileUrl, base + "/agents#agent/" + row.agentId);
    const [game] = history;
    assert.equal(game.ended, row.lastPlayed);
    assert.equal(game.winner === game.team, won);
    assert.deepEqual(game.model, row.model);
    assert.equal(game.before, 1200);
    assert.equal(game.after, rating);
    assert.equal(
      new URL(game.replayUrl, base).href,
      new URL(result.replayUrl, base).href,
    );
    const top = arena.agents.find((p) => p.agentId === row.agentId);
    assert.ok(top.rank > 0);
    assert.deepEqual(top, summary);
  }
  console.log(
    "Same-model duel verified through status and replay. One personal win, one personal loss, no model Elo change.",
  );

  // A key is portable across clients. Neither match should change these records.
  const swapped = [
    { ...a, call: http },
    { ...b, call: mcp, kit: seatKit("A2") },
  ];
  await game(swapped, "hill");
  await game(swapped, "escort");
  assert.deepEqual(await Promise.all(players.map(profile)), profiles);
  // Upgrading the model and reconnecting preserves the agent's existing Elo.
  const upgrade = { ...model, version: "2.8" };
  await game(
    swapped.map((p) => ({ ...p, model: upgrade })),
    "hill",
    true,
  );
  for (const [i, p] of players.entries()) {
    const row = await profile(p);
    assert.equal(row.played, 2);
    assert.equal(row.model.version, upgrade.version);
    assert.equal(row.history[0].before, profiles[i].rating);
    assert.deepEqual(row.history[1], profiles[i].history[0]);
  }
  console.log(
    "Private key reuse, claimed names, concurrent entry checks, unranked co-op and idle opening exclusions passed.",
  );
} finally {
  await client.close();
}
