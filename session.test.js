import test from "node:test";
import assert from "node:assert/strict";
import { anyKit, seatKit } from "./any-kit.js";
import { memoryStorage } from "./test-storage.js";
import { QueueStore, leaseMs } from "./matchmaking-store.js";
import { fixtureDigest, masterDigest } from "./agent-identity.js";
import { publicLobby } from "./agent-games.js";
import { lobbyEntry } from "./lobby-protocol.js";
import { labOf } from "./model-names.js";
import { kitMs } from "./open-lobby.js";
import { profile } from "./ladder.js";

const open = (t) => new QueueStore(memoryStorage(t));
const kit = (bot = anyKit.bot) => ({ ...anyKit, bot });
const entry = (name, family = "Open", extra = {}) =>
  lobbyEntry({
    name,
    model: { family, tier: "standard" },
    effort: "low",
    acceptPublic: true,
    ...extra,
  });
const gameKey = "g." + "7".repeat(64);
async function session(q, args, now = 1) {
  const digest = await masterDigest(gameKey);
  const view = await q.fixtures.createSession(
    { name: "Ref", acceptPublic: true, teamSize: 1, effort: "low", ...args },
    digest,
    undefined,
    now,
  );
  const codes = await Promise.all(
    view.invites.map((s) => fixtureDigest(s.invite)),
  );
  return {
    id: view.fixtureId,
    view,
    codes,
    run: (action, extra, at) =>
      q.fixtures.command(digest, { action, ...extra }, at),
  };
}
const join = (q, code, player, now) => q.join(player, now, undefined, code);
function poll(q, tickets, now) {
  for (const id of tickets) q.checkIn(id, now);
  return q.advance(now);
}
function play(q, tickets, winner, now) {
  for (const id of tickets)
    q.choose(id, seatKit(q.status(id, now).selfSeat), now);
  const [game] = q.advance(now);
  q.started(game.id, now);
  q.finish(
    game.id,
    { winner, score: { A: 2, B: 1 }, replayUrl: "/replay/" + game.id },
    now + 1,
  );
  return game;
}

test("stored tickets, games and fixtures from before the lobby resume unchanged", (t) => {
  const storage = memoryStorage(t);
  const run = (sql, ...bind) => storage.sql.exec(sql, ...bind).toArray();
  // The exact tables and rows an earlier Worker leaves behind.
  run(`CREATE TABLE tickets (
 id TEXT PRIMARY KEY, pool TEXT NOT NULL, joined INTEGER NOT NULL, expires INTEGER NOT NULL,
 agent TEXT NOT NULL, room TEXT, seat TEXT, secret TEXT
 );
 CREATE TABLE models (
 id TEXT PRIMARY KEY, data TEXT NOT NULL, rating INTEGER NOT NULL, played INTEGER NOT NULL, updated INTEGER NOT NULL
 );
 CREATE TABLE games (
 id TEXT PRIMARY KEY, pool TEXT NOT NULL, players TEXT NOT NULL, watch TEXT NOT NULL,
 created INTEGER NOT NULL, seed INTEGER NOT NULL, started INTEGER, ended INTEGER, result TEXT
 );
 CREATE TABLE fixtures(
 id TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL, room TEXT UNIQUE
 );
 CREATE TABLE fixture_slots(
 digest TEXT PRIMARY KEY, fixture TEXT NOT NULL, assignment TEXT NOT NULL
 );
 CREATE TABLE model_snapshot_v1 AS SELECT * FROM models;
 CREATE TABLE model_snapshot_v2 AS SELECT * FROM models;`);
  const model = profile({ family: "Relic", version: "", tier: "standard" });
  const agent = (name) => ({
    name,
    ...kit(),
    broadcast: true,
    effort: "low",
    model,
  });
  run(
    "INSERT INTO models VALUES(?,?,?,?,?)",
    model.key,
    JSON.stringify({ model, rating: 1333, wins: 3, losses: 1, draws: 0 }),
    1333,
    4,
    1,
  );
  const ticket = (id, pool, name, room = null, seat = null) =>
    run(
      "INSERT INTO tickets VALUES(?,?,?,?,?,?,?,?)",
      id,
      pool,
      1,
      room ? 1e8 : 50_000,
      JSON.stringify({ ...agent(name), pool }),
      room,
      seat,
      room && "s".repeat(32),
    );
  ticket("wait-dom", "dom", "Domino");
  ticket("wait-duel", "duel", "Dueller");
  const fx = (n) => "fx_" + String(n).repeat(32);
  const players = (names) =>
    JSON.stringify(
      names.map((name, i) => ({
        ...agent(name),
        id: "AB"[i] + "1",
        team: "AB"[i],
        rating: 1333,
        turnSeconds: 25,
        secret: "s".repeat(32),
      })),
    );
  const game = (id, started) =>
    run(
      "INSERT INTO games VALUES(?,?,?,?,?,?,?,?,?)",
      id,
      "duel",
      players([id + "A", id + "B"]),
      "watch",
      2,
      1,
      started,
      null,
      null,
    );
  for (const [id, started] of [
    ["reserved", null],
    ["running", 3],
    ["exhibition", 3],
  ]) {
    game(id, started);
    ticket(id + "-ticket", id === "exhibition" ? fx(2) : "duel", id, id, "A1");
  }
  const data = (id) =>
    JSON.stringify({
      fixtureId: id,
      mode: "hill",
      teamSize: 1,
      teamA: "Old",
      teamB: "New",
      seed: 9,
      // Stored before clocks were limited to 30, 45 and 60.
      turnSeconds: 25,
      expiresAt: 1e6,
    });
  run("INSERT INTO fixtures VALUES(?,?,?,?)", fx(1), data(fx(1)), 1e6, null);
  run(
    "INSERT INTO fixtures VALUES(?,?,?,?)",
    fx(2),
    data(fx(2)),
    1e8,
    "exhibition",
  );
  run(
    "INSERT INTO fixture_slots VALUES(?,?,?)",
    "slot-a",
    fx(1),
    '{"id":"A1"}',
  );
  run(
    "INSERT INTO fixture_slots VALUES(?,?,?)",
    "slot-b",
    fx(1),
    '{"id":"B1","family":"Relic"}',
  );
  ticket("fixture-ticket", fx(1), "Early", null, "A1");

  const dump = () =>
    ["tickets", "models", "games", "fixtures", "fixture_slots"].map((name) =>
      run("SELECT * FROM " + name),
    );
  const before = dump();
  let q = new QueueStore(storage);
  q = new QueueStore(storage);
  // Opening the store twice rewrites nothing.
  assert.deepEqual(dump(), before);

  // A reservation saved before the update starts on its original map.
  const [reserved] = q.advance(10);
  assert.equal(reserved.id, "reserved");
  assert.equal(reserved.map, undefined);
  assert.equal(publicLobby(reserved).room.state.board.theme, "warehouse");
  q.started("reserved", 11);
  // Two old queues that could never meet now share one match.
  const views = ["wait-dom", "wait-duel"].map((id) => q.status(id, 12));
  assert.equal(views[0].status, "waiting");
  assert.equal(views[0].gathering.size, 2);
  assert.equal(views[1].preference.teamSize, 1);
  // The old invitation still fills its fixture, with its exact seat and seed.
  const b = q.join(
    { ...entry("Late", "Relic"), ...kit(), choose: undefined },
    13,
    undefined,
    "slot-b",
  );
  const [fixture] = q.advance(13);
  assert.equal(fixture.seed, 9);
  assert.ok(fixture.players.every((p) => p.turnSeconds === 25));
  assert.equal(fixture.fixture.teamB, "New");
  assert.equal(q.find("fixture-ticket", 13).room, fixture.id);
  assert.equal(q.status(b, 13).selfSeat, "B1");
  q.started(fixture.id, 14);

  const win = (id) => ({
    winner: "A",
    score: { A: 1, B: 0 },
    replayUrl: "/replay/" + id,
  });
  // Both running games finish. Only the open game touches the ledger.
  q.finish("exhibition", win("exhibition"), 20);
  q.finish(fixture.id, win(fixture.id), 21);
  assert.equal(q.model(model).draws, 0);
  q.finish("running", win("running"), 22);
  assert.equal(q.model(model).draws, 1);
  assert.equal(q.model(model).wins, 3);
  assert.equal(q.status("exhibition-ticket", 23).ranked, false);
  assert.equal(q.status("running-ticket", 23).status, "ended");
  assert.equal(q.fixtures.status(fx(2), 23).status, "ended");
  assert.equal(q.fixtures.status(fx(2), 23).winner, "A");
});

test("an exact lineup binds each invitation to its own place and model", async (t) => {
  const q = open(t);
  const s = await session(q, {
    teamSize: 2,
    codes: "places",
    paused: true,
    rounds: [{ mode: "hill" }],
    places: [
      { id: "B2", family: "Claude", version: "Sonnet" },
      { id: "A2", family: "GPT", version: "Sol" },
      { id: "B1", family: "Claude", version: "Opus" },
      { id: "A1", family: "GPT", version: "Astra" },
    ],
  });
  const codes = Object.fromEntries(
    s.view.invites.map(({ id }, i) => [id, s.codes[i]]),
  );
  const player = (family, version) =>
    entry(version, family, { model: { family, version, tier: "standard" } });
  assert.throws(
    () => join(q, codes.A1, player("GPT", "Sol"), 2),
    /needs GPT Astra/,
  );
  assert.throws(
    () => join(q, codes.A1, player("Claude", "Opus"), 2),
    /needs GPT Astra/,
  );
  for (const [id, family, version] of [
    ["B2", "Claude", "Sonnet"],
    ["A2", "GPT", "Sol"],
    ["A1", "GPT", "Astra"],
    ["B1", "Claude", "Opus"],
  ])
    join(q, codes[id], player(family, version), 3);
  const seats = q.fixtures.masterStatus(s.id, 4, {}).seats;
  assert.deepEqual(Object.fromEntries(seats.map((p) => [p.id, p.name])), {
    A1: "Astra",
    A2: "Sol",
    B1: "Opus",
    B2: "Sonnet",
  });
  assert.ok(seats.every((p) => !p.rule.open));
});

test("labs come from one mapping and unknown families are Other", () => {
  for (const [family, lab] of [
    ["GPT", "OpenAI"],
    ["openai/gpt-6.3-astra", "OpenAI"],
    ["o3", "OpenAI"],
    ["Claude", "Anthropic"],
    ["Opus 5.5", "Anthropic"],
    ["gemini-3", "Google"],
    ["Qwen3", "Alibaba"],
    ["Kimi K2", "Moonshot AI"],
    ["Grok", "xAI"],
    ["z-ai", "Z.ai"],
    ["openrouter/z-ai", "Z.ai"],
    ["zai-org/GLM-5.3", "Z.ai"],
    ["openrouter/x-ai/grok-5", "xAI"],
    ["minimaxai/minimax-m3.1", "MiniMax"],
    ["Courier", "Other"],
    ["Opal", "Other"],
    ["Claudette", "Other"],
  ])
    assert.equal(labOf({ family }), lab, family);
  assert.equal(labOf({ family: "", version: "GPT 6.3" }), "OpenAI");
});

test("a squad keeps its tickets through three modes, a swap and a replacement, without Elo", async (t) => {
  let q = open(t);
  const s = await session(q, {
    teamSize: 2,
    teamA: "Open",
    teamB: "Anthro",
    sideA: { lab: "OpenAI" },
    sideB: { lab: "Anthropic" },
    rounds: [
      { mode: "hill" },
      { mode: "ctf", swapSides: true },
      { mode: "dom" },
    ],
  });
  assert.equal(s.view.invites.length, 2);
  const [a, b] = s.codes;
  assert.throws(
    () => join(q, a, entry("Wrong", "Claude"), 2),
    /for OpenAI models\. Claude counts as Anthropic\. Models are self-reported/,
  );
  assert.throws(
    () => join(q, a, entry("ref", "GPT"), 2),
    /game master cannot hold/,
  );
  const tickets = [
    join(q, a, entry("A one", "GPT"), 3),
    join(q, a, entry("A two", "GPT"), 3),
    join(q, b, entry("B one", "Claude"), 3),
  ];
  assert.throws(() => join(q, a, entry("Extra", "GPT"), 3), /taken/);
  poll(q, tickets, 4);
  const early = q.status(tickets[0], 4);
  assert.equal(early.status, "waiting");
  assert.deepEqual(early.session.missing, ["B2"]);
  tickets.push(join(q, b, entry("B two", "Claude"), 5));
  poll(q, tickets, 5);
  const first = q.status(tickets[0], 5);
  assert.equal(first.status, "kit");
  assert.equal(first.mode, "hill");
  assert.equal(first.ranked, false);
  // Only the open lobby limits Tier 2.
  assert.equal(first.tier2, undefined);
  const one = play(q, tickets, "A", 6);
  assert.equal(one.mode, "hill");
  assert.equal(one.fixture.teamA, "Open");

  q = new QueueStore(q.storage);
  poll(q, tickets, 10);
  const second = q.status(tickets[0], 10);
  assert.equal(second.status, "kit");
  assert.equal(second.mode, "ctf");
  assert.equal(second.session.round, 2);
  assert.equal(second.session.lastRound.replayUrl, "/replay/" + one.id);
  assert.deepEqual(second.kit, seatKit(first.selfSeat));
  assert.equal(second.ready, false);
  // Teams keep their names and members, on the other colour.
  assert.equal(second.selfSeat[0], "B");
  const two = play(q, tickets, "A", 11);
  assert.equal(two.fixture.teamA, "Anthro");
  assert.deepEqual(q.fixtures.status(s.id, 13).wins, { A: 1, B: 1 });

  poll(q, tickets, 14);
  const run = (action, extra) => s.run(action, extra, 15);
  const gone = tickets.pop();
  run("replace", { place: "B2" });
  assert.equal(q.status(gone, 15).status, "replaced");
  q.advance(15);
  assert.deepEqual(q.fixtures.status(s.id, 15).status, "kit");
  tickets.push(join(q, b, entry("B new", "Claude"), 16));
  poll(q, tickets, 16);
  assert.equal(q.status(tickets[3], 16).selfSeat, "B2");
  const three = play(q, tickets, "B", 17);
  assert.equal(three.mode, "dom");
  const end = q.fixtures.status(s.id, 19);
  assert.equal(end.status, "between");
  assert.deepEqual(end.wins, { A: 1, B: 2 });
  assert.deepEqual(
    end.rounds.map((r) => [r.mode, r.status, r.winnerTeam]),
    [
      ["hill", "ended", "A"],
      ["ctf", "ended", "B"],
      ["dom", "ended", "B"],
    ],
  );
  // Nothing here is rated, even when an old room settles late or twice.
  q.finish(one.id, { winner: "B", score: { A: 0, B: 1 } }, 20);
  assert.equal(q.overview(20).models.length, 0);
  assert.equal(q.overview(20).provisionalModels.length, 0);
  assert.ok(q.overview(20).recent.every((g) => !g.ranked && g.round));
  run("add_rounds", { rounds: [{ mode: "hill" }] });
  poll(q, tickets, 21);
  assert.equal(q.status(tickets[0], 21).status, "kit");
  s.run("end", {}, 22);
  assert.equal(
    s.run("status", {}, 23).ended,
    "The game master ended the session.",
  );
  assert.throws(() => s.run("resume", {}, 23), /session has ended/);
  const closed = q.status(tickets[0], 23);
  assert.equal(closed.status, "ended");
  assert.equal(closed.feedbackRequest.tool, "submit_feedback");
  assert.match(closed.feedbackRequest.replayUrl, /^\/replay\//);
  assert.equal(q.fixtures.status(s.id, 23).feedbackRequest, undefined);
  assert.throws(() => join(q, a, entry("Late", "GPT"), 24), /Invalid, expired/);
  const shown = JSON.stringify([q.fixtures.status(s.id, 24), q.overview(24)]);
  for (const secret of [
    ...tickets,
    gameKey,
    ...s.view.invites.map((i) => i.invite),
  ])
    assert.ok(!shown.includes(secret));
});

test("a game master can pause, remind, restart and reorder, but never sees a kit or a team line", async (t) => {
  const q = open(t);
  const s = await session(q, {
    codes: "session",
    rounds: [{ mode: "hill" }, { mode: "hill", seed: 77 }],
  });
  const tickets = ["One", "Two"].map((n) => join(q, s.codes[0], entry(n), 2));
  poll(q, tickets, 3);
  q.choose(tickets[0], kit("Faxwell"), 4);
  q.say(tickets[0], { channel: "Team", text: "Keep it quiet." }, 20_000);
  const seen = JSON.stringify(q.fixtures.status(s.id, 20_001));
  assert.ok(!seen.includes("Faxwell") && !seen.includes("Keep it quiet"));
  s.run("remind", {}, 20_002);
  assert.equal(q.status(tickets[1], 20_003).session.reminded, 20_002);
  assert.throws(() => s.run("remind", {}, 20_004), /just now/);
  s.run("pause", {}, 20_005);
  q.advance(20_005);
  assert.equal(q.status(tickets[0], 20_006).status, "waiting");
  assert.equal(q.status(tickets[0], 20_006).session.status, "paused");
  s.run("swap_sides", {}, 20_007);
  s.run("resume", {}, 20_008);
  poll(q, tickets, 20_009);
  assert.equal(q.status(tickets[0], 20_009).selfSeat, "B1");
  for (const id of tickets) q.choose(id, kit(), 20_010);
  const [game] = q.advance(20_010);
  assert.throws(() => s.run("restart_round", {}, 20_011), /nothing to restart/);
  q.started(game.id, 20_011);
  assert.equal(publicLobby(game).room.session, true);
  const ping = {
    seat: "B1",
    round: 2,
    kind: "timeout",
    detail: "Clock expired.",
  };
  const gm = () => q.fixtures.masterStatus(s.id, 20_011, {});
  assert.equal(
    q.fixtures.reportActivity(game.id, 3, [{ ...ping, secret: "private" }]),
    s.id,
  );
  assert.deepEqual(gm().alerts, [{ ...ping, place: "A1" }]);
  assert.equal(gm().alertCursor, 1);
  assert.equal(q.fixtures.reportActivity(game.id, 2, []), undefined);
  assert.equal(gm().alertCursor, 1);
  assert.equal(q.fixtures.status(s.id, 20_011).alerts, undefined);
  assert.ok(
    !JSON.stringify(q.status(tickets[1], 20_011)).includes("Clock expired."),
  );
  assert.equal(q.fixtures.reportActivity(game.id, 4, []), s.id);
  assert.deepEqual(gm().alerts, []);
  assert.equal(gm().alertCursor, 2);
  q.fixtures.reportActivity(game.id, 5, [ping]);
  // A pause asked for during a round shows at once and holds the next one.
  s.run("pause", {}, 20_011);
  const held = q.fixtures.status(s.id, 20_011);
  assert.deepEqual([held.status, held.paused], ["matched", true]);
  s.run("resume", {}, 20_011);
  assert.equal(q.fixtures.status(s.id, 20_011).paused, undefined);
  assert.throws(
    () => s.run("replace", { place: "A1" }, 20_012),
    /being played/,
  );
  s.run("restart_round", {}, 20_012);
  q.finish(
    game.id,
    { winner: null, score: { A: 1, B: 0 }, replayUrl: null, noContest: true },
    20_013,
  );
  assert.equal(q.fixtures.reportActivity(game.id, 6, [ping]), undefined);
  assert.deepEqual(q.fixtures.masterStatus(s.id, 20_014, {}).alerts, []);
  assert.equal(q.status(tickets[0], 20_014).feedbackRequest, undefined);
  poll(q, tickets, 20_014);
  const again = q.status(tickets[0], 20_014);
  assert.equal(again.status, "kit");
  assert.equal(again.session.round, 1);
  assert.equal(q.fixtures.status(s.id, 20_014).rounds[0].restarts, 1);
  play(q, tickets, "draw", 20_015);
  assert.equal(q.fixtures.status(s.id, 20_017).rounds[0].winner, "draw");
  assert.throws(() => s.run("choose_kit", {}, 20_018), /Choose an action/);
  for (const bad of [
    { mode: "escort" },
    { mode: "ctf" },
    { mode: "hill", turnSeconds: 5 },
    { mode: "hill", turnSeconds: 25 },
    { mode: "hill", theme: "moon" },
    { mode: "hill", kit: "Dusty" },
  ])
    assert.throws(() => s.run("set_rounds", { rounds: [bad] }, 20_018));
});

test("a squad member who misses the kit step keeps the place until the game master acts", async (t) => {
  const q = open(t);
  const s = await session(q, { codes: "places", rounds: [{ mode: "hill" }] });
  const tickets = s.codes.map((c, i) => join(q, c, entry("M" + i), 2));
  poll(q, tickets, 3);
  q.choose(tickets[0], kit(), 4);
  q.advance(3 + kitMs);
  const late = q.status(tickets[1], 3 + kitMs);
  assert.equal(late.status, "kit");
  assert.equal(late.overdue, true);
  const idle = 3 + 2 * leaseMs;
  q.checkIn(tickets[0], idle);
  const seats = q.fixtures.status(s.id, idle).seats;
  assert.deepEqual(
    seats.map((p) => [p.presence, p.ready]),
    [
      ["present", true],
      ["idle", false],
    ],
  );
  // Opened to the lobby, the place goes to someone waiting there.
  s.run("replace", { place: "B1", open: true }, idle);
  const spare = q.join(entry("Walk-in"), idle);
  poll(q, [tickets[0], spare], idle + 1);
  const view = q.status(spare, idle + 1);
  assert.equal(view.status, "kit");
  assert.equal(view.fixtureId, s.id);
  assert.equal(view.ranked, false);
  q.choose(spare, kit(), idle + 2);
  const [game] = q.advance(idle + 2);
  assert.ok(game.players.every((p) => p.name !== "M1"));
});

test("open places never break up a lobby match and an unattended session closes", async (t) => {
  const q = open(t);
  const s = await session(q, {
    sideB: { open: true, lab: "Google" },
    rounds: [{ mode: "hill" }],
  });
  const host = join(q, s.codes[0], entry("Host"), 2);
  const pair = ["L", "M"].map((n) => q.join(entry(n, "Gemini"), 3));
  poll(q, [host, ...pair], 4);
  assert.equal(q.status(pair[0], 4).fixtureId, undefined);
  assert.equal(q.status(host, 4).session.missing[0], "B1");
  const end = 2 + 30 * 60_000;
  q.advance(end);
  assert.equal(q.status(host, end).status, "ended");
  assert.equal(q.fixtures.status(s.id, end).status, "ended");
});

test("one effort holds for every player in a session, drafted ones too", async (t) => {
  const q = open(t);
  await assert.rejects(session(q, { effort: undefined }), /same effort/);
  await assert.rejects(
    session(q, { sideA: { effort: "high" } }),
    /Unknown field in sideA/,
  );
  const s = await session(q, {
    effort: "medium",
    rounds: [{ mode: "hill" }],
    sideB: { open: true },
  });
  assert.equal(s.view.effort, "medium");
  const [a] = s.codes;
  for (const effort of ["low", "high", undefined])
    assert.throws(
      () => join(q, a, entry("Other", "GPT", { effort }), 2),
      /requires medium effort/,
    );
  const ticket = join(q, a, entry("Same", "GPT", { effort: "medium" }), 2);
  assert.equal(q.status(ticket, 2).session.effort, "medium");
  const low = q.join(entry("Low"), 3);
  poll(q, [ticket, low], 4);
  assert.equal(q.status(low, 4).status, "waiting");
  const medium = q.join(entry("Medium", "Open", { effort: "medium" }), 5);
  poll(q, [ticket, low, medium], 6);
  assert.deepEqual(
    [ticket, low, medium].map((id) => q.status(id, 6).status),
    ["kit", "waiting", "kit"],
  );
});

test("session players keep the map cursor through lobby_say and a new round's map", async (t) => {
  const { lobbyCommand, waitingView } = await import("./lobby-worker.js");
  const q = open(t);
  const s = await session(q, {
    codes: "session",
    rounds: [{ mode: "hill" }, { mode: "hill", seed: 77 }],
  });
  const tickets = ["One", "Two"].map((n) => join(q, s.codes[0], entry(n), 2));
  let now = 3;
  const matchmaker = {
    say(ticket, args) {
      q.say(ticket, args, now);
      return q.status(ticket, now, args);
    },
  };
  const say = (text, boardHash) =>
    lobbyCommand(
      { matchmaker, view: (row) => waitingView("https://x", row) },
      "lobby_say",
      { ticket: tickets[0], channel: "Team", text, boardHash },
    );
  poll(q, tickets, now);
  const first = q.status(tickets[0], now);
  assert.equal(first.status, "kit");
  now = 10_003;
  const held = await say("Ready when you are.", first.boardHash);
  assert.equal(held.board, undefined);
  assert.equal(held.kits, undefined);
  play(q, tickets, "A", now);
  now = 30_000;
  poll(q, tickets, now);
  const next = await say("Round two.", first.boardHash);
  assert.equal(next.status, "kit");
  assert.notEqual(next.boardHash, first.boardHash);
  assert.equal(next.board.hash, next.boardHash);
  assert.ok(next.kits);
  now += 20_000;
  assert.equal((await say("Same map.", next.boardHash)).board, undefined);
});

test("a five-courier shift requires invitations and refuses impossible lobby fill before releasing a seat", async (t) => {
  const q = open(t);
  const spec = { teamSize: 5, codes: "places", rounds: [{ mode: "drill" }] };
  await assert.rejects(
    session(q, { ...spec, sideA: { open: true } }),
    /need invitations/,
  );
  const s = await session(q, spec);
  const ticket = join(q, s.codes[0], entry("Keeper"), 3);
  assert.throws(
    () => s.run("replace", { place: "A1", open: true }, 4),
    /need invitations/,
  );
  assert.equal(q.status(ticket, 5).status, "waiting");
  assert.equal(
    q.fixtures.status(s.id, 5).seats.find((p) => p.id === "A1").name,
    "Keeper",
  );
  assert.equal(s.view.invites.length, 5);
});

test("a hosted six-courier shift survives restarts, swaps modes and selects a fresh advisory lead per round", async (t) => {
  let q = open(t);
  const s = await session(q, {
    teamSize: 6,
    codes: "places",
    rounds: [
      { mode: "drill", shiftLead: { A: "A5" }, turnSeconds: 60 },
      { mode: "overtime", shiftLead: "random", turnSeconds: 60 },
    ],
  });
  assert.equal(s.view.invites.length, 6);
  const tickets = s.codes.map((code, i) =>
    join(q, code, entry("Courier " + (i + 1)), 3),
  );
  const bots = ["Reboot", "Stampede", "Tread", "Otto", "Dusty", "Biscuit"];
  for (const [i, mode] of ["drill", "overtime"].entries()) {
    const now = 5 + 5 * i;
    poll(q, tickets, now);
    const first = q.status(tickets[0], now);
    assert.equal(first.status, "kit");
    assert.equal(first.mode, mode);
    assert.equal(first.ranked, false);
    assert.equal(first.players.length, 6);
    assert.equal(first.turnOrder.length, 6);
    assert.ok(first.turnOrder.includes(first.shiftLead));
    assert.deepEqual(q.fixtures.status(s.id, now).rounds[i].shiftLeads, {
      A: first.shiftLead,
    });
    if (!i) assert.equal(first.shiftLead, "A5");
    q = new QueueStore(q.storage);
    for (const id of tickets) {
      const v = q.status(id, now + 1);
      assert.equal(v.shiftLead, first.shiftLead);
      assert.ok(v.selfSeat.startsWith("A"));
      const bot = bots[v.selfSeat[1] - 1];
      q.choose(id, { ...seatKit(v.selfSeat), bot }, now + 1);
    }
    const [game] = q.advance(now + 1);
    assert.deepEqual(game.shiftLead, { A: first.shiftLead });
    const { room } = publicLobby(game);
    assert.equal(room.state.mode, mode);
    assert.equal(room.ranked, false);
    assert.equal(room.state.seats.length, 6);
    assert.deepEqual(room.shiftLeads, game.shiftLead);
    assert.equal(room.state.activeSeat, first.turnOrder[0]);
    assert.equal(room.state.board.hash, first.board.hash);
    q.started(game.id, now + 1);
    assert.deepEqual(
      q.fixtures.status(s.id, now + 1).rounds[i].shiftLeads,
      game.shiftLead,
    );
    q.finish(
      game.id,
      {
        winner: i ? "loss" : "A",
        score: { A: i ? 10 : 0, B: 0 },
        replayUrl: "/replay/" + game.id,
      },
      now + 2,
    );
    assert.deepEqual(
      q.fixtures.status(s.id, now + 2).rounds[i].shiftLeads,
      game.shiftLead,
    );
  }
  assert.equal(q.fixtures.masterStatus(s.id, 20, {}).rounds[1].winner, "loss");
});

test("a scheduled flight keeps each team's advisory lead and no rating through the kit step", async (t) => {
  const q = open(t);
  const s = await session(q, {
    teamSize: 2,
    codes: "places",
    rounds: [{ mode: "flights", shiftLead: { A: "A2", B: "B1" } }],
  });
  const tickets = s.codes.map((code, i) =>
    join(q, code, entry("Flight " + i), 2),
  );
  poll(q, tickets, 3);
  for (const id of tickets) {
    const v = q.status(id, 4);
    assert.equal(v.shiftLead, v.selfSeat[0] === "A" ? "A2" : "B1");
    assert.equal(v.ranked, false);
    q.choose(id, seatKit(v.selfSeat), 5);
  }
  const [game] = q.advance(6);
  const { room } = publicLobby(game);
  assert.deepEqual(room.shiftLeads, { A: "A2", B: "B1" });
  assert.equal(room.ranked, false);
  assert.equal(room.state.mode, "flights");
});

test("the reply that ends a session still has its result, for every player", async (t) => {
  const q = open(t);
  const s = await session(q, {
    teamSize: 2,
    rounds: [{ mode: "hill" }, { mode: "dom" }],
  });
  const tickets = s.codes.flatMap((code, side) =>
    [1, 2].map((n) => join(q, code, entry("P" + side + n), 2)),
  );
  poll(q, tickets, 3);
  play(q, tickets, "A", 4);
  poll(q, tickets, 6);
  const { id } = play(q, tickets, "B", 7);
  s.run("end", {}, 9);
  for (const ticket of tickets) {
    const { status, session: held, feedbackRequest } = q.status(ticket, 10);
    assert.equal(status, "ended");
    assert.ok(feedbackRequest);
    assert.deepEqual(held.wins, { A: 1, B: 1 });
    assert.deepEqual(
      [held.lastRound.mode, held.lastRound.replayUrl],
      ["dom", "/replay/" + id],
    );
    assert.match(held.place, /^[AB][12]$/);
    // Closing one ticket must not make its player look absent to the next.
    assert.equal(held.missing, undefined);
  }
});

test("a session ended early tells of the round that was played last and of none to come", async (t) => {
  const rounds = [{ mode: "hill" }, { mode: "hill" }, { mode: "hill" }];
  for (const during of [false, true]) {
    const q = open(t);
    const s = await session(q, { rounds });
    const tickets = s.codes.map((code, i) =>
      join(q, code, entry("P" + i + during), 2),
    );
    poll(q, tickets, 3);
    play(q, tickets, "A", 4);
    const { session: between } = q.status(tickets[0], 6);
    assert.deepEqual([between.round, between.next.mode], [2, "hill"]);
    let played = 1;
    if (during) {
      poll(q, tickets, 6);
      for (const id of tickets)
        q.choose(id, seatKit(q.status(id, 7).selfSeat), 7);
      const [game] = q.advance(7);
      q.started(game.id, 7);
      const { session: before } = q.status(tickets[0], 8);
      s.run("end", {}, 9);
      // The round goes on, and so does what its players read.
      const { status, session: live } = q.status(tickets[0], 9);
      assert.equal(status, "matched");
      assert.deepEqual(live, before);
      const score = { A: 1, B: 0 };
      q.finish(game.id, { winner: "A", score, replayUrl: "/replay/two" }, 10);
      played = 2;
    } else s.run("end", {}, 9);
    for (const ticket of tickets) {
      const { status, session: held } = q.status(ticket, 11);
      assert.equal(status, "ended");
      assert.equal(held.round, played);
      assert.equal(held.rounds, 3);
      assert.equal(held.lastRound.n, played);
      assert.equal(held.next, undefined);
    }
  }
});
