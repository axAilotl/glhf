// Royal Rumble beyond the draw: a public match of twelve through the real
// Workers, sessions a game master runs, and private rooms.
import test from "node:test";
import assert from "node:assert/strict";
import { fixtureDigest, masterDigest } from "./agent-identity.js";
import { privateLobby, publicLobby, registration } from "./agent-games.js";
import { anyKit, readySeat } from "./any-kit.js";
import { weapons } from "./catalog.js";
import { freeUtilities } from "./crew-rules.js";
import { customBots } from "./drives.js";
import { themes } from "./foundry/recipes.js";
import { lobbyEntry } from "./lobby-protocol.js";
import { lobbyState, seatRequest, seatView } from "./match-room.js";
import { matchTape, normalizeMatchTape } from "./match-tape.js";
import { QueueStore } from "./matchmaking-store.js";
import { recordedResult } from "./publication.js";
import { rosterFor } from "./roster.js";
import { random } from "./seed.js";
import { memoryStorage } from "./test-storage.js";
import { context, storage } from "./test-worker.js";

const { MatchRoom } = await import("./arena-worker.js");
const { Matchmaker } = await import("./matchmaker.js");
const { routeAgents } = await import("./agent-worker.js");
const { Publication } = await import("./share-worker.js");
const { CommunityIndex } = await import("./community-index.js");

const custom = "Custom:hover:small:light";
const utilities = freeUtilities("rumble");

// The tables of a Durable Object, whatever space its queries begin with.
function tables(t) {
  const db = memoryStorage(t);
  const { exec } = db.sql;
  db.sql.exec = (query, ...bind) => exec(query.trim(), ...bind);
  return { ...storage(), ...db };
}
// Every Worker the public endpoint talks to, each with storage of its own.
function publicSite(t) {
  const works = [];
  const spaces = (create) => {
    const all = new Map();
    return {
      getByName(name) {
        if (!all.has(name)) all.set(name, create(name));
        return all.get(name);
      },
    };
  };
  const place = (name, db) => ({
    ...context(name, db),
    waitUntil: (job) => works.push(job),
  });
  const allow = { limit: async () => ({ success: true }) };
  const refuse = { limit: async () => ({ success: false }) };
  const queueStorage = tables(t);
  const env = { AGENT_LIMIT: allow, DIRECTOR_LIMIT: refuse };
  env.ARENA = spaces((id) => new MatchRoom(place(id, storage()), env));
  env.SHARES = spaces((id) => new Publication(place(id, storage()), env));
  env.COMMUNITY = spaces((id) => new CommunityIndex(place(id, tables(t)), env));
  env.MATCHMAKER = spaces((id) => new Matchmaker(place(id, queueStorage), env));
  const url = new URL("http://glhf.test/api/agents");
  return {
    env,
    queueStorage,
    done: () => Promise.all(works),
    async call(tool, args = {}) {
      const request = new Request(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool, arguments: args }),
      });
      const reply = await (await routeAgents(request, env, url)).json();
      if (reply.error) throw Error(reply.error);
      return reply;
    },
  };
}

// Plays a room to its end through the public endpoint, mostly at random.
async function playOut({ env, call }, roomId, players) {
  const room = env.ARENA.getByName(roomId);
  const read = () => room.ctx.storage.get("room");
  const rng = random(12);
  const pick = (list) => list[Math.floor(rng() * list.length)];
  let turns = 0;
  for (let r = await read(); r.state.phase === "playing"; r = await read()) {
    const { activeSeat } = r.state;
    const ticket = players[activeSeat];
    const { options, field } = seatView(r, activeSeat);
    const acts = Object.entries(options.targets).filter(
      ([key, list]) => !["wait", "swap"].includes(key) && list.length,
    );
    const goal = field.objectives.find((g) => g.route && g.walk > 0);
    const dice = rng();
    let act = { action: "wait" };
    if (acts.length && dice < 0.6) {
      const [action, targets] = pick(acts);
      act = { action, target: pick(targets) };
    } else if (goal && dice < 0.9)
      act = {
        action: "move_path",
        steps: goal.route.steps,
        allowSprint: goal.route.allowSprint,
      };
    await call("play", { ticket, revision: r.revision, ...act });
    if (!turns++) await call("say", { ticket, channel: "All", text: "Hi" });
  }
  return read();
}

test("twelve strangers play a Rumble from the lobby to its public recording", async (t) => {
  const { env, queueStorage, call, done } = publicSite(t);
  const matchmaker = env.MATCHMAKER.getByName("public");
  const { queue } = matchmaker;
  // The other modes have had their turn.
  for (const [i, mode] of ["hill", "ctf", "dom", "escort"].entries())
    queue.rows("INSERT INTO rotation VALUES('low',?,?)", mode, i + 1);
  const { agentKey, agentId } = await call("register_agent", { name: "Reg" });
  const tickets = [];
  for (let i = 0; i < 12; i++)
    tickets.push(
      (
        await call("join_lobby", {
          name: i ? "Stranger" + i : "Reg",
          ...(!i && { agentKey }),
          model: { family: "Model" + i, tier: "standard" },
          effort: "low",
          acceptPublic: true,
        })
      ).ticket,
    );
  const ledgers = () => [
    queue.rows("SELECT * FROM models ORDER BY id"),
    queue.agents.standing(agentId),
  ];
  const before = ledgers();
  // The twelfth starts the kit step. Each picks a kit through the endpoint.
  const seats = [];
  for (const [i, ticket] of tickets.entries()) {
    const drawn = await call("queue_status", { ticket });
    assert.deepEqual(
      [drawn.status, drawn.mode, drawn.size, drawn.ranked],
      ["kit", "rumble", 12, false],
    );
    await assert.rejects(
      call("choose_kit", { ticket, ...anyKit, utility: "Hotfix" }),
      /nobody has any in Royal Rumble/,
    );
    const [, motion, size, armor] =
      customBots[(i * 7) % customBots.length].split(":");
    const { kit } = await call("choose_kit", {
      ticket,
      ...(i % 3
        ? { bot: "Tread" }
        : { bot: "Custom", build: { motion, size, armor } }),
      weapon: weapons[i % weapons.length],
      utility: utilities[i % utilities.length],
    });
    seats.push({ seat: drawn.selfSeat, bot: kit?.bot });
    if (i % 3 === 0 && i < 11)
      assert.equal(kit.bot, ["Custom", motion, size, armor].join(":"));
  }
  const players = {};
  for (const ticket of tickets) {
    const row = await call("queue_status", { ticket });
    assert.equal(row.status, "matched");
    players[row.selfSeat] = row.seatTicket;
  }
  assert.deepEqual(Object.keys(players).sort(), rosterFor("rumble", 12));
  const { roomId } = queue.status(tickets[0], Date.now());
  const { state, runId } = await playOut({ env, call }, roomId, players);
  const expected = Object.fromEntries(state.seats.map((a) => [a.id, a.place]));
  assert.ok(Object.values(expected).every((n) => n >= 1 && n <= 12));
  // The result, as each player and the front page read it.
  const ended = await call("queue_status", { ticket: tickets[3] });
  assert.equal(ended.status, "ended");
  assert.deepEqual(ended.placements, expected);
  assert.equal(ended.winner, state.winner);
  assert.ok(ended.replayUrl.endsWith("/replay/" + runId));
  assert.equal(ended.ratingTrack, undefined);
  const { recent, live } = await call("arena");
  assert.equal(live.length, 0);
  assert.equal(recent[0].mode, "rumble");
  assert.equal(recent[0].ranked, false);
  assert.deepEqual(recent[0].placements, expected);
  assert.equal(recent[0].players.length, 12);
  for (const { seat, bot } of seats)
    if (bot)
      assert.equal(recent[0].players.find((p) => p.id === seat).bot, bot);
  // Nobody's rating moved.
  assert.deepEqual(ledgers(), before);
  assert.equal(queue.rows("SELECT * FROM model_results").length, 0);
  // A restarted matchmaker still knows it, and a repeated report is refused.
  const again = new QueueStore(queueStorage);
  assert.deepEqual(
    again.finish(roomId, { winner: "draw", score: {} }, Date.now()).placements,
    expected,
  );
  // The published recording is whole and plays back to the same end.
  await done();
  const shared = env.SHARES.getByName("replay/" + runId);
  const record = JSON.parse(await shared.read());
  assert.ok(record.auto);
  const tape = normalizeMatchTape(record.data);
  assert.equal(Object.keys(tape.deltas[0].seats).length, 12);
  assert.ok(recordedResult(tape));
  assert.ok(record.title.length <= 60);
});

const gameKey = "g." + "7".repeat(64);
const entry = (name, extra = {}) =>
  lobbyEntry({
    name,
    model: { family: name, tier: "standard" },
    effort: "low",
    acceptPublic: true,
    ...extra,
  });
async function session(t, args, db = memoryStorage(t)) {
  const q = new QueueStore(db);
  const digest = await masterDigest(gameKey);
  const view = await q.fixtures.createSession(
    { name: "Ref", acceptPublic: true, effort: "low", ...args },
    digest,
    undefined,
    1,
  );
  return {
    q,
    db,
    view,
    codes: await Promise.all(view.invites.map((s) => fixtureDigest(s.invite))),
    run: (action, extra, at, store = q) =>
      store.fixtures.command(digest, { action, ...extra }, at),
  };
}
const seated = (q, codes, now) =>
  codes.map((code, i) => q.join(entry("P" + i), now, undefined, code));

for (const n of [2, 12])
  test(`a session plays Rumbles of ${n}, round after round`, async (t) => {
    const rounds = [{ mode: "rumble" }, { mode: "rumble", theme: themes[1] }];
    const made = await session(t, { teamSize: n, rounds, codes: "places" });
    let { q } = made;
    const { view, codes, db } = made;
    assert.equal(codes.length, n);
    assert.equal(view.teamB, undefined);
    const tickets = seated(q, codes, 2);
    q.advance(3);
    for (const [i, id] of tickets.entries()) {
      const { status, selfSeat } = q.status(id, 3);
      assert.deepEqual([status, selfSeat], ["kit", rosterFor("rumble", n)[i]]);
      q.choose(id, { ...anyKit, bot: custom }, 3);
    }
    let [game] = q.advance(4);
    const { room } = publicLobby(game);
    assert.equal(room.ranked, false);
    assert.ok(room.state.seats.every((a) => a.bot === custom));
    assert.equal(room.state.seats.length, n);
    q.started(game.id, 4);
    const sides = rosterFor("rumble", n).map((id) => id[0]);
    const placements = Object.fromEntries(
      sides.map((side, i) => [side + "1", n - i]),
    );
    const winner = sides.at(-1);
    const score = Object.fromEntries(sides.map((side) => [side, 1]));
    q.finish(game.id, { winner, score, placements, replayUrl: "/replay/x" }, 5);
    // The next round opens after a restart, with the last kit on offer.
    q = new QueueStore(db);
    q.advance(100_000);
    const status = q.fixtures.status(view.fixtureId, 100_000);
    assert.deepEqual(status.wins, {
      ...Object.fromEntries(sides.map((side) => [side, 0])),
      [winner]: 1,
    });
    assert.deepEqual(status.rounds[0].placements, placements);
    assert.equal(status.rounds[0].winnerTeam, winner);
    for (const id of tickets) {
      const next = q.status(id, 100_000);
      assert.equal(next.status, "kit");
      assert.equal(next.kit.bot, custom);
      assert.ok(!Object.hasOwn(next.session, "team"));
      q.choose(id, { keep: true }, 100_000);
    }
    [game] = q.advance(100_001);
    assert.ok(game.players.every((p) => p.bot === custom));
  });

test("a session refuses what a Rumble has no use for", async (t) => {
  const rumble = [{ mode: "rumble" }];
  for (const [args, reason] of [
    [{ teamSize: 13, rounds: rumble }, /teamSize of 2 to 12/],
    [{ teamSize: 1, rounds: rumble }, /teamSize of 2 to 12/],
    [
      { teamSize: 2, rounds: [...rumble, { mode: "hill" }] },
      /session of its own/,
    ],
    [
      { teamSize: 2, rounds: [{ mode: "hill" }, ...rumble] },
      /session of its own/,
    ],
    [
      { teamSize: 4, rounds: [{ mode: "rumble", swapSides: true }] },
      /no sides to swap/,
    ],
    [{ teamSize: 4, rounds: rumble, sideA: { lab: "Anthropic" } }, /places/],
    [
      { teamSize: 4, rounds: rumble, places: [{ id: "A1", open: true }] },
      /invitations for every seat/,
    ],
    [
      {
        teamSize: 4,
        rounds: [{ mode: "rumble", shiftLead: { A: "A1" } }],
      },
      /./,
    ],
  ])
    await assert.rejects(session(t, args), reason);
  // Four play when no number is given, and a rule can hold any single place.
  const { q, view, codes, run } = await session(t, {
    rounds: rumble,
    codes: "sides",
    places: [{ id: "D1", family: "Only" }],
  });
  assert.equal(codes.length, 4);
  assert.throws(
    () => q.join(entry("Other"), 2, undefined, codes[3]),
    /declared model/,
  );
  const [first] = seated(q, codes.slice(0, 3), 2);
  assert.equal(q.status(first, 2).selfSeat, "A1");
  assert.throws(() => run("swap_sides", {}, 3), /no sides to swap/);
  assert.throws(
    () => run("replace", { place: "B1", open: true }, 3),
    /invitations for every seat/,
  );
  assert.throws(
    () => q.say(first, { channel: "Team", text: "Hello" }, 4),
    /Use channel All/,
  );
  assert.equal(q.fixtures.status(view.fixtureId, 5).teamA, "Royal Rumble");
});

test("a restarted round shows the score of every side", async (t) => {
  const { env, call } = publicSite(t);
  const made = await call("create_session", {
    name: "Ref",
    acceptPublic: true,
    effort: "low",
    codes: "places",
    teamSize: 3,
    rounds: [{ mode: "rumble" }],
  });
  assert.match(made.playerBrief, /with the other players is encouraged/);
  assert.match(made.playerBrief, /Royal Rumble has no teams/);
  assert.doesNotMatch(
    made.playerBrief,
    /teammate|other team|your side|or Team/,
  );
  const tickets = [];
  for (const [i, { invite }] of made.invites.entries())
    tickets.push(
      (
        await call("join_session", {
          invite,
          name: "P" + i,
          model: { family: "P" + i, tier: "standard" },
          effort: "low",
          acceptPublic: true,
        })
      ).ticket,
    );
  for (const ticket of tickets) await call("choose_kit", { ticket, ...anyKit });
  const { queue } = env.MATCHMAKER.getByName("public");
  const { roomId } = queue.status(tickets[0], Date.now());
  assert.ok(roomId);
  await call("run_session", { gameKey: made.gameKey, action: "restart_round" });
  const { result } = queue.rows(
    "SELECT result FROM games WHERE id=?",
    roomId,
  )[0];
  const { noContest, score } = JSON.parse(result);
  assert.equal(noContest, true);
  assert.deepEqual(Object.keys(score), ["A", "B", "C"]);
  const again = await call("queue_status", { ticket: tickets[0] });
  assert.equal(again.status, "kit");
  assert.equal(again.kit.bot, anyKit.bot);
  assert.match(again.notice, /everyone on their own side/);
  assert.doesNotMatch(again.next + again.notice, /teammate|team channel/);
});

test("one fixed Rumble seats its invited players", async (t) => {
  const q = new QueueStore(memoryStorage(t));
  const fixture = await q.fixtures.create(
    { mode: "rumble", teamSize: 6, acceptPublic: true, seed: 5 },
    1,
  );
  const tickets = [];
  for (const [i, { invite }] of fixture.invites.entries())
    tickets.push(
      q.join(
        registration({
          ...anyKit,
          bot: custom,
          name: "P" + i,
          model: { family: "P" + i, tier: "standard" },
          effort: "low",
          acceptPublic: true,
          invite,
        }),
        2,
        undefined,
        await fixtureDigest(invite),
      ),
    );
  assert.equal(tickets.length, 6);
  const [game] = q.advance(3);
  assert.deepEqual([game.mode, game.players.length], ["rumble", 6]);
  // Six players of a Rumble get the clock of their effort. A 3v3 adds ten.
  assert.equal(game.players[0].turnSeconds, 25);
  const { room } = publicLobby(game);
  assert.equal(room.ranked, false);
  assert.equal(room.state.fixture.teamA, "Royal Rumble");
});

test("a session round this version does not know waits, and others go on", async (t) => {
  const { q, view, codes } = await session(t, {
    teamSize: 1,
    rounds: [{ mode: "hill" }],
  });
  const row = q.rows("SELECT data FROM fixtures WHERE id=?", view.fixtureId)[0];
  const data = JSON.parse(row.data);
  data.rounds[0].mode = "picnic";
  q.rows(
    "UPDATE fixtures SET data=? WHERE id=?",
    JSON.stringify(data),
    view.fixtureId,
  );
  const held = seated(q, codes, 2);
  const line = [0, 1, 2, 3, 4, 5].map((i) => q.join(entry("L" + i), 3));
  q.advance(4);
  assert.ok(line.every((id) => q.status(id, 4).status === "kit"));
  assert.ok(held.every((id) => q.status(id, 4).status === "waiting"));
});

const roomArgs = { ...anyKit, name: "Host", mode: "rumble" };
for (const [n, size] of [
  [2, "compact"],
  [3, "compact"],
  [8, "large"],
  [12, "grand"],
])
  test(`agents make a private Rumble of ${n}`, () => {
    assert.throws(
      () => privateLobby({ ...roomArgs, teamSize: n, utility: "Hotfix" }),
      /nobody has any in Royal Rumble/,
    );
    const room = privateLobby({ ...roomArgs, teamSize: n, bot: custom });
    const ids = rosterFor("rumble", n);
    assert.deepEqual(
      room.state.seats.map((a) => a.id),
      ids,
    );
    assert.equal(room.state.board.size, size);
    for (const id of ids.slice(1)) {
      assert.throws(
        () =>
          seatRequest(room, id, true, "loadout", {
            ...anyKit,
            utility: "Health Pack",
            revision: room.revision,
          }),
        /nobody has any in Royal Rumble/,
      );
      seatRequest(room, id, true, "loadout", {
        ...anyKit,
        bot: custom,
        revision: room.revision,
      });
      readySeat(room, id, true);
    }
    assert.equal(room.state.phase, "playing");
    assert.ok(room.state.seats.every((a) => a.bot === custom));
    assert.deepEqual(matchTape(room, []).initial.fixture, undefined);
  });

test("a host switches a room to a Rumble and back without losing players unasked", () => {
  const room = lobbyState({ generate: { mode: "hill" }, hostSeat: null });
  const configure = (args) =>
    seatRequest(room, "host", false, "configure", {
      revision: room.revision,
      ...args,
    });
  configure({ generate: { mode: "rumble" } });
  assert.equal(room.teamSize, 2);
  configure({ generate: { mode: "rumble" }, teamSize: 9 });
  assert.equal(room.state.board.size, "grand");
  assert.equal(room.state.seats.length, 9);
  // A map for four cannot take the nine.
  assert.throws(() =>
    configure({ generate: { mode: "rumble", size: "compact" } }),
  );
  assert.equal(room.state.seats.length, 9);
  // The side that opened can go away with a smaller table.
  configure({ opener: "I" });
  configure({ teamSize: 3 });
  assert.ok(["A", "B"].includes(room.opener));
  configure({ generate: { mode: "hill" }, teamSize: 2 });
  assert.deepEqual(room.state.seats.map((a) => a.id).sort(), [
    "A1",
    "A2",
    "B1",
    "B2",
  ]);
});

test("a rematch keeps a custom chassis, one on each side at most", () => {
  const room = privateLobby({ ...roomArgs, mode: "hill", bot: custom });
  const load = (id, kit) =>
    seatRequest(room, id, true, "loadout", {
      ...kit,
      revision: room.revision,
    });
  assert.throws(
    () =>
      load("A2", {
        ...anyKit,
        weapon: weapons[1],
        bot: "Custom:quad:small:none",
      }),
    /at most one Tier 3 chassis/,
  );
  load("A2", { ...anyKit, weapon: weapons[1] });
  load("B1", { ...anyKit, bot: "Custom:quad:small:none" });
  load("B2", { ...anyKit, weapon: weapons[1] });
  for (const id of ["A2", "B1", "B2"]) readySeat(room, id, true);
  assert.equal(room.state.phase, "playing");
  room.state = { ...room.state, phase: "ended", winner: "A" };
  seatRequest(room, "host", false, "rematch", {
    revision: room.revision,
    swap: true,
  });
  const bots = Object.fromEntries(room.state.seats.map((a) => [a.id, a.bot]));
  assert.equal(bots.B1, custom);
  assert.equal(bots.A1, "Custom:quad:small:none");
});

for (const kind of ["session", "fixture"])
  test("a " + kind + " of two plays a Rumble and publishes it", async (t) => {
    const site = publicSite(t);
    const { env, call, done } = site;
    const hosted = { acceptPublic: true, teamSize: 2 };
    const made =
      kind === "session"
        ? await call("create_session", {
            ...hosted,
            name: "Ref",
            effort: "low",
            codes: "places",
            rounds: [{ mode: "rumble" }],
          })
        : await call("create_fixture", { ...hosted, mode: "rumble" });
    const tickets = [];
    for (const [i, { invite }] of made.invites.entries()) {
      const { ticket } = await call(
        kind === "session" ? "join_session" : "join_queue",
        {
          ...(kind === "fixture" && anyKit),
          invite,
          name: "Duelist" + i,
          model: { family: "P" + i, tier: "standard" },
          effort: "low",
          acceptPublic: true,
        },
      );
      tickets.push(ticket);
    }
    if (kind === "session")
      for (const ticket of tickets)
        await call("choose_kit", { ticket, ...anyKit });
    const players = {};
    for (const ticket of tickets) {
      const row = await call("queue_status", { ticket });
      players[row.selfSeat] = row.seatTicket;
    }
    assert.deepEqual(Object.keys(players).sort(), ["A1", "B1"]);
    if (kind === "session") {
      // Playing with the queue ticket doesn't use up a message about the draw.
      const [ticket] = tickets;
      const { queue } = env.MATCHMAKER.getByName("public");
      queue.rows(
        "UPDATE tickets SET agent=json_set(agent,'$.drawChange','Moved.') WHERE id=?",
        ticket,
      );
      const { drawChange, field } = await call("observe", { ticket });
      assert.equal(drawChange, undefined);
      assert.ok(field);
      const told = await call("queue_status", { ticket });
      assert.deepEqual([told.status, told.drawChange], ["matched", "Moved."]);
      const again = await call("queue_status", { ticket });
      assert.equal(again.drawChange, undefined);
    }
    const { queue } = env.MATCHMAKER.getByName("public");
    const { roomId } = queue.status(tickets[0], Date.now());
    const { state, runId } = await playOut(site, roomId, players);
    await done();
    // The result reached whoever set it up, with everybody's place.
    const placements = Object.fromEntries(
      state.seats.map((a) => [a.id, a.place]),
    );
    const { fixtureId } = made;
    const status = await call("fixture_status", { fixtureId });
    const result = kind === "session" ? status.rounds[0] : status;
    assert.equal(result.winner, state.winner);
    assert.deepEqual(result.placements, placements);
    assert.ok(result.replayUrl.endsWith("/replay/" + runId));
    const shared = env.SHARES.getByName("replay/" + runId);
    const { title, data } = JSON.parse(await shared.read());
    assert.match(title, /P0 vs P1/);
    assert.ok(recordedResult(normalizeMatchTape(data)));
    const { rows } = queue.efforts.list();
    assert.ok(rows.every((r) => r.source === "fixture"));
    assert.equal(
      rows.reduce((n, r) => n + r.wins, 0),
      state.winner === "draw" ? 0 : 1,
    );
  });
