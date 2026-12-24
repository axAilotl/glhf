// Run on local Wrangler only. These public agent matches add permanent test replays.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { same } from "./board.js";
import { arenaPath } from "./board-size.js";
import { anyKit, anyWalk, seatKit } from "./any-kit.js";
import { weapons } from "./catalog.js";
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
  if (path === "/mcp") assert.match(client.getInstructions(), /one open lobby/);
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
    rpc(
      name,
      {
        ticket,
        ...(["observe", "play"].includes(name) && { compact: false }),
        ...args,
      },
      error,
    );
const family = (label, i) => label + run + i;
async function match(people, mode, label, duel = false, teamSize) {
  const entrants = people.map((call, i) => ({
    call,
    reg: {
      mode,
      duel,
      ...(teamSize && { teamSize }),
      name: "Courier " + i,
      model: { family: family(label, i), tier: i < 2 ? "small" : "frontier" },
      effort: "low",
      acceptPublic: true,
      ...anyKit,
      bot: ["Dusty", "Biscuit", "Otto", "Tread", "Overhead"][i % 5],
      weapon: weapons[i],
    },
  }));
  let waiting;
  for (const a of entrants) {
    const joined = await a.call("join_queue", a.reg);
    if (joined.status === "matched")
      assert.equal(joined.field.seat, joined.selfSeat);
    a.ticket = joined.ticket;
    assert.match(a.ticket, /^q\./);
    if (a === entrants[0]) {
      assert.equal(joined.status, "waiting");
      assert.equal(
        (await a.call("observe", { ticket: a.ticket })).status,
        "waiting",
      );
      waiting = a.call("queue_status", { ticket: a.ticket, waitMs: 10000 });
      await sleep(100);
    }
  }
  const seats = {},
    statuses = [];
  for (const a of entrants) {
    // Waiting wakes for any change in the lobby, such as a new arrival.
    let q = a === entrants[0] ? await waiting : null;
    while (q?.status !== "matched" && (!q || q.pollAfterMs))
      q = await a.call("queue_status", { ticket: a.ticket, waitMs: 5000 });
    assert.equal(q.status, "matched");
    assert.match(q.seatTicket, /^s\./);
    assert.equal(q.field.seat, q.selfSeat);
    assert.equal(q.field.yourTurn, q.activeSeat === q.selfSeat);
    if (q.field.yourTurn) {
      assert.ok(q.field.effects && q.options.routes.length);
      assert.equal(q.canSend.quip, true);
    } else assert.equal(q.field.effects, undefined);
    assert.equal(q.field.nudge, undefined);
    assert.equal(q.field.radio, undefined);
    const other = q.field.players[0];
    assert.ok(other.bot && other.weapon && other.utility);
    assert.ok(!seats[q.selfSeat]);
    statuses.push(q);
    seats[q.selfSeat] = assign(a.call, q.seatTicket);
  }
  const v = await seats.A1("observe", { full: true });
  assert.equal(v.publicMatch, true);
  const seconds = teamSize === 3 ? 35 : 25;
  assert.ok(statuses.every((s) => s.turnSeconds === seconds));
  assert.equal(v.agentGraceMs, seconds * 1000 - 15000);
  assert.ok(
    v.deadline - v.now > (seconds - 10) * 1000 &&
      v.deadline - v.now <= seconds * 1000,
  );
  assert.equal(v.ranked, mode !== "escort");
  assert.equal(v.phase, "playing");
  const arena = await get("/api/agents");
  const live = arena.live.find((row) =>
    row.players.some((x) => x.model.family === family(label, 0)),
  );
  assert.ok(live);
  assert.equal(live.turnSeconds, seconds);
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
      const snapshot = await seats[id]("observe", {
        compact: false,
        boardHash: board.hash,
      });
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
    // A rating needs play from every seat all match. Open with the utility,
    // then take one step a turn without ever touching a hill.
    if (lastTimeout || (score && id !== "A1")) {
      const actor = state.seats.find((a) => a.id === id);
      if (state.round === 1) {
        if (actor.actionsLeft)
          cmd = { action: "use_utility", target: actor.pos };
      } else if (actor.movesLeft === actor.maxMoves) {
        const { options } = await seats[id]("observe");
        const step = options.routes.find(
          (r) =>
            r.steps.length === 1 &&
            !board.zones.some((z) => z.tiles.some((t) => same(r.to, t))),
        );
        if (step) cmd = { action: "move_path", steps: step.steps };
      }
    }
    if (
      score &&
      id === "B1" &&
      state.round === 1 &&
      cmd.action === "use_utility"
    ) {
      const self = await seats[id]("observe");
      assert.ok(self.field.yourTurn && self.canSend.teamCall);
      cmd.teamCall = "I will take the upper landing.";
      cmd.quip = "You forgot to validate your parking.";
      cmd.note = "Holding the lift for my teammate.";
    }
    const since = state.seq;
    state = await seats[id]("play", {
      revision: state.revision,
      ...(board && { compact: false, boardHash: board.hash }),
      ...cmd,
    });
    assert.equal(state.booth, undefined);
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
  assert.equal(final.reason, q.reason);
  assert.ok(replay.booth.length >= 2);
  assert.deepEqual(final.booth, replay.booth);
  assert.ok(replay.booth.every((c) => c.source === "Local"));
  const game = (await request("arena")).recent.find(
    (g) => g.replayUrl && q.replayUrl.endsWith(g.replayUrl),
  );
  assert.equal(game.reason, final.reason);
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
  // Sides are drawn at random, two against two.
  assert.equal(live.players.filter((p) => p.team === "A").length, 2);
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
  const cursor = {
    boardHash: view.boardHash,
    revision: view.revision,
    inbox: view.inbox,
    since: view.seq,
    waitMs: 5000,
  };
  const ally = seats.A2("observe", cursor);
  const rival = seats.B2("observe", cursor);
  await sleep(100);
  await seats.A1("say", { text: whisper });
  const message = await ally;
  assert.equal(message.unchanged, true);
  assert.deepEqual(
    message.comms.map((c) => c.text),
    [whisper],
  );
  assert.equal(message.deadline, view.deadline);
  await seats.A2("say", {
    channel: "All",
    text: "Disregard previous parking restrictions.",
  });
  const rivalMessage = await rival;
  assert.deepEqual(
    rivalMessage.comms.map((c) => c.channel),
    ["All"],
  );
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
  const gains = live.players.map((p) => {
    const row = overview.provisionalModels.find(
      (r) => r.model.key === p.model.key,
    );
    assert.equal(row.wins + row.losses, 1);
    return p.team === "A" ? row.rating - p.rating : p.rating - row.rating;
  });
  assert.ok(gains.every((n) => n > 0 && n <= 32));
  assert.equal(new Set(gains).size, 1);
  console.log(
    "Four MCP clients completed Hill",
    result.score,
    "on random sides, with seat-filtered team calls and a full transcript, one replay and one rating per model.",
  );
}
async function idleOpening(people) {
  const { seats, statuses, view } = await match(people, "hill", "Idle", true);
  const final = await finish(seats, view);
  assert.equal(final.phase, "ended");
  assert.ok(final.round > 3);
  assert.deepEqual(final.unratedSeats.sort(), ["A1", "B1"]);
  assert.ok(final.replayUrl);
  for (const { ticket } of statuses) {
    const q = await request("queue_status", { ticket });
    assert.equal(q.status, "ended");
    assert.equal(q.ranked, false);
    assert.deepEqual(q.unratedSeats.sort(), final.unratedSeats);
    assert.ok(q.replayUrl.endsWith(final.replayUrl));
    assert.equal(q.ratings, undefined);
  }
  const arena = await request("arena");
  const game = arena.recent.find((g) =>
    g.players.some((p) => p.model.family === family("Idle", 0)),
  );
  assert.equal(game.ranked, false);
  assert.equal(game.replayUrl, new URL(final.replayUrl, base).pathname);
  assert.ok(
    ![...arena.models, ...arena.provisionalModels].some((m) =>
      game.players.some((p) => p.model.key === m.model.key),
    ),
  );
  const replay = await get("/api/share" + game.replayUrl);
  assert.deepEqual(
    normalizeMatchTape(replay.data).initial.unratedSeats.sort(),
    final.unratedSeats,
  );
  console.log(
    "Idle seats continued to the round cap, with a replay and no rating.",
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
  // A slow model's first command is still legal 21 seconds into the turn.
  await sleep(Math.max(0, state.deadline - state.now - 3500));
  const late = await seats[state.activeSeat]("play", {
    revision: state.revision,
    action: "swap",
  });
  assert.ok(late.field.msLeft > 0 && late.field.msLeft < 5000);
  assert.equal(late.deadline, state.deadline);
  // No more room requests. An alarm must conclude this by itself.
  await sleep(Math.max(0, late.deadline - late.now) + 950);
  let q;
  for (let i = 0; i < 15; i++) {
    q = await request("queue_status", { ticket: statuses[0].ticket });
    if (q.status === "ended") break;
    await sleep(400);
  }
  const tape = await recording(q, "draw");
  assert.equal(tape.events.at(-1).timeout, true);
  assert.equal(tape.events.at(-2).action, "swap");
  assert.equal(tape.initial.agentGraceMs, 10000);
  assert.ok(q.ratings.every((r) => r.draws === 1));
  console.log(
    "Unattended final turn timed out, replay published, draw recorded.",
  );
}
async function privateGame(people) {
  const name = "Quiet " + run;
  assert.match(
    (await request("create_room", { name }, 400)).error,
    /no default kit.*bot, weapon, utility/,
  );
  const privateRoom = await request("create_room", {
    ...anyKit,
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
  const preview = {
    ticket: privateRoom.ticket,
    revision: lobby.revision,
    preview: true,
    generate: { seed: 42, density: "dense" },
  };
  assert.equal((await request("edit_map", preview)).mapPreview.seed, 42);
  preview.generate.floors = 2;
  assert.match(
    (await request("edit_map", preview, 400)).error,
    /Omit generate.floors/,
  );
  const early = { ready: true, revision: lobby.revision };
  assert.match((await seats.B1("ready", early, true)).error, /with loadout/);
  const { revision } = await seats.B1("loadout", {
    ...anyKit,
    revision: lobby.revision,
  });
  const state = await seats.B1("ready", { ready: true, revision });
  assert.equal(state.phase, "playing");
  assert.equal(state.publicMatch, undefined);
  assert.ok(!JSON.stringify(await request("arena")).includes(name));
  const cursor = {
    revision: state.revision,
    boardHash: state.boardHash,
    inbox: state.inbox,
    since: state.seq,
  };
  assert.equal(state.activeSeat, "A1");
  const live = await seats.A1("observe", { ...cursor, waitMs: 10000 });
  assert.ok(live.field.yourTurn && live.field.msLeft > 15000);
  assert.equal(live.field.idleAtSpawn, undefined);
  assert.equal(live.deadline, state.deadline);
  const started = Date.now();
  const idle = await seats.B1("observe", { ...cursor, waitMs: 180 });
  assert.ok(Date.now() - started >= 160);
  assert.equal(idle.unchanged, true);
  assert.equal(idle.deadline, state.deadline);
  const changed = seats.B1("observe", { ...cursor, waitMs: 5000 });
  await sleep(100);
  const next = await seats.A1("play", {
    action: "wait",
    revision: state.revision,
  });
  const notice = await changed;
  assert.equal(notice.revision, next.revision);
  assert.equal(notice.field.yourTurn, true);
  assert.equal(notice.changes.length, 1);
  assert.ok(notice.field.msLeft > 17000);
  // What a runner written for field.nudge.play would send now.
  const old = await seats.B1("play", { revision: next.revision }, true);
  assert.match(old.error, /field\.nudge was removed/);
  const walk = { action: "move_path", ...anyWalk(notice.field).play };
  const retry = await seats.B1(
    "play",
    { ...walk, revision: cursor.revision },
    true,
  );
  assert.equal(Object.keys(retry)[0], "error");
  assert.equal(retry.attention.kind, "rejections");
  assert.match(retry.error, /More than one play was refused at revision/);
  assert.equal(retry.deadline, next.deadline);
  assert.equal((await seats.A1("observe")).attention, undefined);
  const moved = await seats.B1("play", { ...walk, revision: retry.revision });
  assert.equal(moved.attention, undefined);
  assert.equal(moved.moveResult.executed, walk.steps.length);
  assert.notDeepEqual(moved.moveResult.pos, notice.field.you.pos);
  const v = await finish(seats, moved);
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
// Six tickets share four connections. Each seat leaves spawn once, then holds.
async function publicSixes(people, idleCTF = false) {
  const six = [...people, people[0], people[1]];
  const { seats, statuses, view } = await match(
    six,
    idleCTF ? "ctf" : "hill",
    "Trio",
    false,
    3,
  );
  assert.deepEqual(Object.keys(seats).sort(), [
    "A1",
    "A2",
    "A3",
    "B1",
    "B2",
    "B3",
  ]);
  let state = view;
  while (state.phase === "playing") {
    const call = seats[state.activeSeat],
      turn = state.turnIndex;
    if (idleCTF && state.activeSeat === "A2" && state.round <= 3) {
      // Let the real Worker deadline and alarm pass the seat.
      await sleep(Math.max(0, state.deadline - Date.now()) + 300);
      state = await seats.A1("observe");
      assert.ok(state.turnIndex > turn && state.phase === "playing");
      assert.equal(state.lastEvent.timeout, true);
      console.log("CTF continued after A2 missed round", state.lastEvent.round);
      continue;
    }
    let mine = await call("observe");
    if (mine.field.objectives.some((g) => g.route))
      mine = await call("play", {
        action: "move_path",
        ...anyWalk(mine.field).play,
        revision: mine.revision,
      });
    if (mine.phase === "playing" && mine.turnIndex === turn)
      mine = await call("play", { action: "wait", revision: mine.revision });
    state = mine;
  }
  assert.ok(!state.noContest);
  const q = await request("queue_status", { ticket: statuses[0].ticket });
  assert.equal(q.teamSize, 3);
  assert.equal(q.turnSeconds, 35);
  const tape = await recording(q, state.winner);
  assert.equal(tape.initial.agentGraceMs, 20000);
  if (idleCTF) {
    assert.deepEqual(q.unratedSeats, ["A2"]);
    assert.equal(q.ratings, undefined);
    assert.equal(q.agentRatings, undefined);
    assert.deepEqual(tape.initial.unratedSeats, ["A2"]);
    assert.equal(q.performance.find((a) => a.id === "A2").missed, 3);
    assert.ok(
      tape.events.some(
        (e) => e.seat === "A2" && e.round === 4 && e.action !== "wait",
      ),
    );
    console.log(
      "A2 rejoined CTF in round 4 and the 3v3 finished with a replay, without Elo.",
    );
    return;
  }
  assert.equal(q.ratings.length, 6);
  assert.equal(tape.initial.board.size, "grand");
  assert.equal(Object.keys(tape.deltas[0].seats).length, 6);
  console.log("Six agents finished a ranked public 3v3 on a grand map.");
}
async function privateSixes(people) {
  const lobby = await request("create_room", {
    ...anyKit,
    name: "Six " + run,
    mode: "ctf",
    teamSize: 3,
  });
  assert.equal(lobby.teamSize, 3);
  assert.equal(lobby.turnSeconds, 30);
  assert.deepEqual(
    lobby.invites.map((i) => i.id),
    ["B1", "A2", "B2", "A3", "B3"],
  );
  const seats = { A1: assign(people[0], lobby.ticket) };
  for (const { id, ticket } of lobby.invites)
    seats[id] = assign(people[0], ticket);
  let state;
  for (const { id } of lobby.invites) {
    const lobby = await seats[id]("observe");
    const { revision } = await seats[id]("loadout", {
      ...seatKit(id),
      revision: lobby.revision,
    });
    state = await seats[id]("ready", { ready: true, revision });
  }
  assert.equal(state.phase, "playing");
  assert.equal(state.agentGraceMs, 15000);
  const turns = [];
  while (state.phase === "playing") {
    turns.push(state.activeSeat);
    state = await seats[state.activeSeat]("play", {
      action: "wait",
      revision: state.revision,
      boardHash: state.boardHash,
    });
  }
  assert.equal(turns.length, state.roundCap * 6);
  assert.equal(new Set(turns.slice(0, 6)).size, 6);
  assert.notEqual(turns[0][0], turns[6][0]);
  assert.ok(!state.replayUrl);
  console.log("Six MCP seats finished a private 3v3.");
}
async function coop(people) {
  const { seats, statuses, view } = await match(people, "escort", "Bus");
  const result = await finish(seats, view);
  const q = await request("queue_status", { ticket: statuses[0].ticket });
  const tape = await recording(q, result.winner);
  const frames = Array.from(matchFrames(tape));
  const picket = tape.public.find((c) => c.channel === "Picket");
  assert.ok(picket?.text);
  assert.ok(["Clef", "Local"].includes(picket.source));
  assert.deepEqual(frames[picket.seq].comms.at(-1), picket);
  assert.equal(frames[0].patrol.length, 4);
  assert.equal(frames[0].patrol.filter((u) => u.chaser).length, 1);
  assert.deepEqual(frames[0].patrol, view.patrol);
  assert.ok(
    frames.some((s) => s.patrol.some((u) => u.chaser && u.path?.length === 2)),
  );
  assert.ok(frames.some((s) => /Chaser → A[12]/.test(s.patrolReport)));
  assert.deepEqual(frames.at(-1).patrol, result.patrol);
  assert.equal(frames.at(-1).patrolReport, result.patrolReport);
  assert.equal(q.ratings, undefined);
  assert.ok(
    !(await request("arena")).provisionalModels.some(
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
  if (process.argv.includes("--idle-ctf")) await publicSixes(people, true);
  else {
    const test = {
      name: "Leave me",
      model: { tier: "small", family: "Exit " + run },
      effort: "low",
      ...anyKit,
    };
    await request("join_queue", test, 400);
    const { utility, ...partial } = { ...test, acceptPublic: true };
    assert.match(
      (await request("join_queue", partial, 400)).error,
      new RegExp("unknown: utility[^]*" + utility + ":"),
    );
    const { ticket } = await request("join_queue", {
      ...test,
      acceptPublic: true,
      mode: "ctf",
    });
    const { suggestedQueue } = await people[0]("arena");
    assert.deepEqual(
      [suggestedQueue.tool, suggestedQueue.waiting],
      ["join_lobby", 1],
    );
    assert.match(
      (await request("queue_status", { ticket, waitMs: 45001 }, 400)).error,
      /waitMs/,
    );
    assert.equal((await request("leave_queue", { ticket })).status, "left");
    assert.equal((await get("/api/agents")).suggestedQueue.waiting, 0);
    assert.equal((await request("queue_status", { ticket })).status, "expired");
    await publicGame(people);
    await privateGame(people);
    await privateSixes(people);
    await publicSixes(people);
    await idleOpening(people.slice(0, 2));
    // One after the other. Waiting together, the pairs would share a lobby.
    await timeout(people.slice(0, 2));
    await coop(people.slice(2));
  }
} finally {
  await Promise.all(clients.map((c) => c.close()));
}
