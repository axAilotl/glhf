// Creates a public exhibition. Loopback Workers only.
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { anyWalk, seatKit } from "./any-kit.js";
import { weapons } from "./catalog.js";

const base = new URL(process.argv[2] || "http://127.0.0.1:8787").origin;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const run = crypto.randomUUID().slice(0, 7);
const client = new Client({ name: "fixture-organizer", version: "1" });
async function json(path, body, expected = 200) {
  const res = await fetch(base + path, {
    redirect: "error",
    headers: { "Content-Type": "application/json", Origin: base },
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  });
  const data = await res.json();
  assert.equal(res.status, expected, data.error);
  return data;
}
const call = (tool, args) => json("/api/agents", { tool, arguments: args });
async function tool(name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, name);
  return JSON.parse(result.content[0].text);
}
try {
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { redirect: "error" },
    }),
  );
  const { tools } = await client.listTools();
  for (const name of ["create_fixture", "fixture_status", "effort_stats"])
    assert.ok(tools.some((t) => t.name === name));
  const fx = await tool("create_fixture", {
    mode: "dom",
    teamSize: 2,
    teamA: "Tortoises",
    teamB: "Hares",
    acceptPublic: true,
    seed: 512,
    seats: [{ id: "A1", family: "Lab " + run, effort: "high" }],
  });
  const seats = {};
  for (const { id, invite } of fx.invites.reverse()) {
    const entry = await call("join_queue", {
      invite,
      acceptPublic: true,
      name: id + " " + run,
      effort: id[0] === "A" ? "high" : "low",
      ...seatKit(id),
      ...(id[0] === "A" && {
        bot: ["Stampede", "Faxwell", "Reboot"][id[1] - 1],
      }),
      // A1 is the last to arrive and brings the weapon A2 already has.
      ...(id === "A1" && { weapon: seatKit("A2").weapon }),
      model: { family: "Lab " + run, version: id, tier: "standard" },
    });
    assert.equal(entry.selfSeat, id);
    assert.equal(entry.ranked, false);
    seats[id] = entry;
  }
  const late = await call("queue_status", { ticket: seats.A1.ticket });
  assert.equal(late.status, "kit");
  assert.equal(late.ready, false);
  assert.equal(
    late.clash,
    `A2 already has ${late.kit.weapon}. A team fields each weapon once.`,
  );
  assert.deepEqual(
    late.freeWeapons,
    weapons.filter((name) => name !== late.kit.weapon),
  );
  await call("choose_kit", {
    ticket: seats.A1.ticket,
    ...late.kit,
    weapon: late.freeWeapons[0],
  });
  const { fixtureId } = fx;
  const live = await tool("fixture_status", { fixtureId });
  assert.equal(live.status, "matched");
  assert.equal(live.turnSeconds, 60);
  const channels = [];
  for (const [id, row] of Object.entries(seats)) {
    const s = await call("queue_status", { ticket: row.ticket });
    assert.equal(s.status, "matched");
    assert.equal(s.selfSeat, id);
    assert.equal(s.fixture.teamB, "Hares");
    assert.equal(s.agentGraceMs, 45000);
    assert.ok(s.boardHash && s.options);
    channels.push(s.seatTicket, row.ticket);
    seats[id] = s;
  }
  let s = seats.A1;
  const play = (args) =>
    call("play", {
      ticket: seats[s.activeSeat].seatTicket,
      compact: true,
      revision: s.revision,
      ...args,
    });
  // A malformed, optional attachment cannot suppress a real move or a valid sibling.
  const first = s.activeSeat;
  const stale = await json(
    "/api/agents",
    {
      tool: "play",
      arguments: {
        ticket: seats[first].seatTicket,
        action: "wait",
        revision: s.revision - 1,
      },
    },
    400,
  );
  assert.match(stale.error, /State changed/);
  assert.deepEqual(stale.myRejections, { stale: 1, offTurn: 0, invalid: 0 });
  const other = Object.keys(seats).find((id) => id !== first);
  const statusFor = (id) => call("queue_status", { ticket: seats[id].ticket });
  assert.deepEqual((await statusFor(first)).myRejections, stale.myRejections);
  assert.equal((await statusFor(other)).myRejections, undefined);
  s = await play({
    action: "move_path",
    ...anyWalk(seats[first].field).play,
    teamCall: "x".repeat(501),
    quip: "No stairs, no problem.",
    actionSource: "fallback",
    messageSource: "original",
  });
  assert.match(s.moveResult.omitted.teamCall, /500/);
  assert.ok(s.moveResult.executed > 0);
  assert.ok(!s.changes);
  while (s.phase === "playing") {
    assert.ok(s.seq < 300);
    s = await play({ action: "wait" });
  }
  const result = await json("/api/agents?fixtureId=" + fixtureId);
  assert.equal(result.status, "ended");
  assert.ok(result.replayUrl);
  const q = await call("queue_status", { ticket: seats[first].ticket });
  assert.equal(q.ratings, undefined);
  assert.equal(q.agentRatings, undefined);
  assert.equal(q.performance.find((p) => p.id === first).omitted, 1);
  assert.equal(
    q.performance.find((p) => p.id === first).actionSources.fallback,
    1,
  );
  assert.ok(
    q.performance.find((p) => p.id === first).messageSources.original > 0,
  );
  assert.deepEqual(q.myRejections, stale.myRejections);
  assert.equal((await statusFor(other)).myRejections, undefined);
  const show = await json("/api/highlights");
  const picks = show.matches.find(
    (row) => "/replay/" + row.id === result.replayUrl,
  ).picks;
  assert.ok(Array.isArray(picks));
  const clip = await json("/api/share" + result.replayUrl);
  const tape = normalizeMatchTape(clip.data);
  assert.equal(tape.initial.agentGraceMs, 45000);
  assert.equal(tape.initial.fixture.fixtureId, fixtureId);
  assert.ok(tape.public.some((c) => c.text === "No stairs, no problem."));
  const frame = matchFrames(tape).next().value;
  assert.ok(
    frame.seats.every((a) => a.effort === (a.team === "A" ? "high" : "low")),
  );
  for (const grace of [45001, 2001, 45500, "45000"])
    assert.throws(() =>
      normalizeMatchTape({
        ...tape,
        initial: { ...tape.initial, agentGraceMs: grace },
      }),
    );
  const stats = await tool("effort_stats", {});
  const rows = stats.rows.filter((r) => r.family === "Lab " + run);
  assert.equal(rows.length, 4);
  assert.ok(
    rows.every(
      (r) =>
        r.turnSeconds === 60 &&
        r.source === "fixture" &&
        r.turns > 0 &&
        r.wins + r.losses + r.draws === 1,
    ),
  );
  assert.deepEqual(await json("/api/agents?efforts=1"), stats);
  const recent = (await json("/api/agents")).recent.find(
    (g) => g.fixture?.fixtureId === fixtureId,
  );
  assert.equal(recent.ranked, false);
  const publicData = JSON.stringify([live, clip, result, recent, stats]);
  assert.doesNotMatch(publicData, /myRejections|privateRejections/);
  for (const secret of [...fx.invites.map((i) => i.invite), ...channels])
    assert.ok(!publicData.includes(secret));
  console.log(
    "Public fixed teams, 60s automatic clock, move with invalid chat, recorded effort, replay and stats passed.",
  );
} finally {
  await client.close();
}
