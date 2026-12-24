import test from "node:test";
import assert from "node:assert/strict";
import { memoryStorage } from "./test-storage.js";
import { QueueStore, leaseMs } from "./matchmaking-store.js";
import { roomLifetime } from "./room-clock.js";
import { agentDigest, fixtureDigest, issueAgent } from "./agent-identity.js";
import { publicLobby, registration } from "./agent-games.js";
import { anyKit } from "./any-kit.js";
import { weapons } from "./catalog.js";
import { expireTurn, seatRequest, seatView } from "./match-room.js";
import { matchTape, normalizeMatchTape } from "./match-tape.js";
import { turnReport } from "./turn-report.js";
import { unratedReason } from "./ranked-participation.js";
import season from "./season-3.json" with { type: "json" };

const open = (t) => new QueueStore(memoryStorage(t));
// What the Worker does on every poll: check in, then move what is due.
function reserve(q, ticket, now) {
  q.checkIn(ticket, now);
  const games = q.advance(now);
  const t = q.find(ticket, now);
  return t?.room ? games.find((g) => g.id === t.room) : undefined;
}
const player = (name, tier = "standard", extra = {}) =>
  registration({
    ...anyKit,
    name,
    model: { family: name, tier },
    duel: true,
    acceptPublic: true,
    ...extra,
  });

test("an expired or cancelled agent cannot fill a seat, an active check-in renews the lease", (t) => {
  const q = open(t);
  const idle = q.join(player("Idle"), 1);
  const busy = q.join(player("Busy"), leaseMs);
  assert.equal(reserve(q, busy, leaseMs + 1), undefined);
  assert.equal(q.status(idle, leaseMs + 1).status, "expired");
  assert.equal(q.status(busy, leaseMs + 1).waiting, 1);
  assert.match(q.status(busy, leaseMs + 1).note, /Nobody else is waiting/);
  assert.equal(q.status(busy, 2 * leaseMs).status, "waiting");
  assert.equal(q.leave(busy, 2 * leaseMs).status, "left");
  assert.equal(q.status(busy, 2 * leaseMs).status, "expired");
  assert.equal(q.overview(2 * leaseMs).models.length, 0);
  assert.equal(q.overview(2 * leaseMs).provisionalModels.length, 0);
  assert.equal(q.cleanup(roomLifetime + 2 * leaseMs), false);
});
test("a reserved game resumes unchanged after a restart and its result counts exactly once", (t) => {
  let q = open(t);
  const a = q.join(player("Lyra", "small"), 1);
  const b = q.join(player("Hawk", "frontier"), 2);
  // Ratings never hold a match back, and both asked for a duel.
  const game = reserve(q, b, 46001);
  assert.equal(q.status(a, 46002).status, "starting");
  assert.throws(() => q.leave(a, 46003));
  q = new QueueStore(q.storage);
  assert.deepEqual(reserve(q, a, 46004), game);
  q.started(game.id, 46005);
  q.started(game.id, 46006);
  const { live } = q.overview(46007);
  assert.equal(live.length, 1);
  assert.equal(live[0].started, 46005);
  const first = q.status(a, 46007),
    second = q.status(b, 46007);
  assert.equal(first.roomId, second.roomId);
  assert.notEqual(first.secret, second.secret);
  assert.ok(!JSON.stringify(live).includes(first.secret));
  assert.equal(reserve(q, b, 46008), undefined);
  const score = {
    winner: game.players.find((p) => p.name === "Lyra").team,
    score: { A: 5, B: 2 },
    replayUrl: "/replay/" + game.id,
  };
  const result = q.finish(game.id, score, 47000);
  assert.deepEqual(
    q.finish(game.id, { ...score, winner: "draw" }, 48000),
    result,
  );
  assert.equal(q.status(b, 50000).status, "ended");
  assert.equal(q.overview(50000).live.length, 0);
  assert.equal(q.overview(50000).recent.length, 1);
  assert.equal(
    q.overview(50000).provisionalModels.reduce((n, m) => n + m.wins, 0),
    1,
  );
  q.cleanup(roomLifetime + 50000);
  assert.equal(q.status(b, roomLifetime + 50000).status, "expired");
  const results = q.rows("SELECT * FROM model_results");
  assert.equal(results.length, 1);
  assert.equal(results[0].replay, game.id);
  assert.equal(results[0].winner, score.winner);
  assert.ok(!JSON.stringify(results).includes(first.secret));
  assert.equal(q.overview(roomLifetime + 50000).provisionalModels.length, 2);
  const again = q.join(player("LYRA", "frontier"), roomLifetime + 50002);
  const status = q.status(again, roomLifetime + 50003);
  assert.equal(status.model.tier, "small");
  assert.equal(status.rating, 1216);
});
test("independent rooms for the same models settle against the latest ledger in completion order", (t) => {
  const q = open(t);
  const games = [1, 2].map((i) => {
    const a = q.join(player("Saturn"), i);
    q.join(player("Mercury"), i + 1);
    const game = reserve(q, a, i + 2);
    q.started(game.id, i + 3);
    return game;
  });
  assert.notEqual(games[0].id, games[1].id);
  assert.equal(q.overview(10).live.length, 2);
  for (const game of games.reverse())
    q.finish(
      game.id,
      {
        winner: game.players.find((p) => p.name === "Saturn").team,
        score: { A: 1, B: 0 },
        replayUrl: "/replay/" + game.id,
      },
      20,
    );
  const [loser, winner] = q.overview(21).provisionalModels;
  assert.equal(winner.wins, 2);
  assert.equal(loser.losses, 2);
  assert.equal(winner.rating, 1231);
  assert.equal(loser.rating, 1169);
});

test("no contest closes both tickets once without overwriting the model ledger or publishing a replay", (t) => {
  let q = open(t);
  const enter = (at) => {
    const a = q.join(player("Relay"), at);
    const b = q.join(player("Loop"), at + 1);
    const game = reserve(q, a, at + 2);
    q.started(game.id, at + 3);
    return { ...game, tickets: [a, b] };
  };
  const first = enter(1);
  const reason = "Tied points. Sole control of the final meeting.";
  const win = {
    winner: "B",
    score: { A: 2, B: 2 },
    replayUrl: "/replay/" + first.id,
    reason,
  };
  q.finish(first.id, win, 6);
  const prior = q.overview(7);
  assert.equal(prior.recent[0].reason, reason);
  assert.equal(prior.recent[0].ratings, undefined);
  const next = enter(10);
  const summary = {
    winner: null,
    score: { A: 0, B: 2 },
    reason: "A1 idle.",
    replayUrl: null,
    noContest: true,
  };
  assert.throws(() => q.finish(next.id, { ...summary, winner: "A" }, 14));
  assert.deepEqual(q.finish(next.id, summary, 15), summary);
  q = new QueueStore(q.storage);
  assert.deepEqual(q.finish(next.id, win, 16), summary);
  assert.equal(q.rows("SELECT * FROM model_results").length, 1);
  const { live, recent, models } = q.overview(17);
  assert.deepEqual(live, []);
  assert.deepEqual(models, prior.models);
  assert.deepEqual(q.overview(17).provisionalModels, prior.provisionalModels);
  assert.deepEqual(recent.slice(1), prior.recent);
  assert.equal(recent[0].noContest, true);
  assert.equal(recent[0].replayUrl, null);
  assert.equal(recent[0].reason, summary.reason);
  for (const id of next.tickets) {
    const result = q.status(id, 18);
    assert.equal(result.status, "ended");
    assert.equal(result.noContest, true);
    assert.equal(result.ratings, undefined);
    assert.equal(result.reason, summary.reason);
    assert.ok(!JSON.stringify(recent).includes(result.secret));
  }
});

test("an existing ladder is backed up and opposing aliases rescore once across restarts", (t) => {
  const q = open(t);
  q.rows("DROP TABLE model_snapshot_v1");
  const players = ["6.3-astra-bot", "6.3 Astra"].map((version, i) => {
    const model = {
      family: "GPT",
      version,
      tier: "frontier",
      key: "gpt|" + version.toLowerCase(),
    };
    q.storeModel(
      { model, rating: i ? 1384 : 1416, wins: 1 - i, losses: i, draws: 0 },
      1,
    );
    return { team: i ? "B" : "A", model };
  });
  q.rows(
    "INSERT INTO games (id,pool,players,watch,created,seed,started,ended,result) VALUES(?,?,?,?,?,?,?,?,?)",
    "game",
    "duel",
    JSON.stringify(players),
    "watch",
    1,
    1,
    2,
    3,
    JSON.stringify({ winner: "A" }),
  );
  for (let restart = 0; restart < 2; restart++) {
    const migrated = new QueueStore(q.storage);
    const { provisionalModels: models } = migrated.overview(4);
    assert.deepEqual(models, [
      {
        model: {
          family: "GPT",
          version: "6.3 Astra",
          tier: "frontier",
          key: "gpt|6.3-astra",
        },
        rating: 1200,
        wins: 0,
        losses: 0,
        draws: 1,
      },
    ]);
    assert.equal(migrated.rows("SELECT * FROM model_snapshot_v1").length, 2);
    assert.equal(
      migrated.rows("SELECT players FROM games")[0].players,
      JSON.stringify(players),
    );
    const id = migrated.join(
      player("OpenAI/GPT-6.3-astra", "small", { name: "Guest" }),
      5,
    );
    assert.equal(migrated.status(id, 6).rating, 1200);
    migrated.leave(id, 7);
  }
});

test("v2 combines bare and named GPT rows once, rescoring only ranked results against the v1 ledger", (t) => {
  const q = open(t);
  q.rows("DROP TABLE model_snapshot_v2");
  const gpt = (version, key = version) => ({
    family: "GPT",
    version,
    tier: "frontier",
    key: "gpt|" + key,
  });
  const bare = gpt("6.3"),
    astra = gpt("6.3 Astra", "6.3-astra"),
    sol = gpt("6.2");
  const seed = (model, rating, wins, losses) =>
    q.storeModel({ model, rating, wins, losses, draws: 0 }, 3);
  seed(bare, 1431, 2, 0);
  seed(astra, 1384, 0, 1);
  seed(sol, 1385, 0, 1);
  // Older games kept original spellings through the v1 migration.
  const record = (id, opponent, result = {}) =>
    q.rows(
      "INSERT INTO games VALUES(?,?,?,?,?,?,?,?,?)",
      String(id),
      "duel",
      JSON.stringify([
        { team: "A", model: bare },
        { team: "B", model: opponent },
      ]),
      "watch",
      1,
      1,
      1,
      id,
      JSON.stringify({ winner: "A", ...result }),
    );
  record(1, gpt("6.3-astra-bot"));
  record(2, sol);
  record(3, sol, { ranked: false, unratedSeats: ["A1"] });
  record(4, sol);
  const fixtureId = "fx_" + "a".repeat(32);
  q.rows(
    "INSERT INTO fixtures VALUES(?,?,?,?)",
    fixtureId,
    JSON.stringify({ fixtureId, teamA: "Left", teamB: "Right" }),
    100,
    "4",
  );
  const games = q.rows("SELECT * FROM games ORDER BY id");
  const migrated = new QueueStore(q.storage);
  const { provisionalModels: models } = migrated.overview(5);
  assert.deepEqual(models, [
    { model: astra, rating: 1216, wins: 1, losses: 0, draws: 1 },
    {
      model: gpt("6.2 Sol", "6.2-sol"),
      rating: 1184,
      wins: 0,
      losses: 1,
      draws: 0,
    },
  ]);
  assert.deepEqual(migrated.model(bare), models[0]);
  assert.deepEqual(migrated.rows("SELECT * FROM games ORDER BY id"), games);
  assert.equal(migrated.rows("SELECT * FROM model_snapshot_v1").length, 0);
  assert.equal(migrated.rows("SELECT * FROM model_snapshot_v2").length, 3);
  const next = { ...models[0], rating: 1430, wins: 2 };
  migrated.storeModel(next, 6);
  assert.deepEqual(new QueueStore(q.storage).model(bare), next);
});

test("v3 joins provider routes once, rescoring the v2 ledger and leaving variants alone", (t) => {
  const q = open(t);
  const models = {
    routed: ["openrouter/z-ai", "glm-5.3", 1190, 0, 1],
    glm: ["GLM", "5.3", 1216, 1, 0],
    flash: ["GLM", "5.3 Flash", 1194, 0, 1],
    opus: ["Claude", "5.5 Opus", 1200, 1, 0],
  };
  for (const id in models) {
    const [family, version, rating, wins, losses] = models[id];
    const key = (family + "|" + version.replaceAll(" ", "-")).toLowerCase();
    const model = (models[id] = { family, version, tier: "standard", key });
    q.storeModel({ model, rating, wins, losses, draws: 0 }, 3);
  }
  const record = (id, a, b) =>
    q.rows(
      "INSERT INTO games VALUES(?,?,?,?,?,?,?,?,?)",
      String(id),
      "duel",
      JSON.stringify([
        { team: "A", model: a },
        { team: "B", model: b },
      ]),
      "watch",
      1,
      1,
      1,
      id,
      JSON.stringify({ winner: "A" }),
    );
  record(1, models.opus, models.routed);
  record(2, models.glm, models.flash);
  // Databases deployed before this migration hold the first two snapshots.
  q.rows("DROP TABLE model_snapshot_v3");
  const migrated = new QueueStore(q.storage);
  const stats = migrated.model({ ...models.routed, key: undefined });
  assert.deepEqual(migrated.model(models.glm), stats);
  assert.equal(stats.model.key, "glm|5.3");
  // One loss to an equal rating, then a win as the slight underdog.
  assert.deepEqual([stats.rating, stats.wins, stats.losses], [1201, 1, 1]);
  assert.equal(migrated.model(models.flash).losses, 1);
  assert.deepEqual(
    migrated.rows("SELECT id FROM models ORDER BY id").map((row) => row.id),
    ["claude|5.5-opus", "glm|5.3", "glm|5.3-flash"],
  );
  assert.equal(migrated.rows("SELECT * FROM model_snapshot_v3").length, 4);
  const next = { ...stats, rating: 1230, wins: 2 };
  migrated.storeModel(next, 6);
  assert.deepEqual(new QueueStore(q.storage).model(models.routed), next);
});

test("v2 keeps expired results, named variants and waiting seeds", (t) => {
  const q = open(t);
  q.rows("DROP TABLE model_snapshot_v2");
  const seed = (version, rating, wins) => {
    const model = {
      family: "GPT",
      version,
      tier: "frontier",
      key: "gpt|" + version.toLowerCase().replace(" ", "-"),
    };
    q.storeModel({ model, rating, wins, losses: 0, draws: 0 }, 1);
    return model;
  };
  const bare = seed("6.2", 1400, 1);
  const sol = seed("6.2 Sol", 1440, 3);
  const luna = seed("6.2 Luna", 1420, 1);
  const unplayed = seed("6.3", 1400, 0);
  const migrated = new QueueStore(q.storage);
  assert.deepEqual(migrated.model(bare), {
    model: sol,
    rating: 1430,
    wins: 4,
    losses: 0,
    draws: 0,
  });
  assert.deepEqual(migrated.model(luna), {
    model: luna,
    rating: 1420,
    wins: 1,
    losses: 0,
    draws: 0,
  });
  assert.equal(migrated.model({ ...unplayed, tier: "small" }).rating, 1200);
});

test("expired history retains model records, weights ratings by games and preserves unused seeds", (t) => {
  const q = open(t);
  q.rows("DROP TABLE model_snapshot_v1");
  const legacy = (version, rating, wins, losses) =>
    q.storeModel(
      {
        model: {
          family: "Claude",
          version,
          tier: "frontier",
          key: "claude|" + version.toLowerCase(),
        },
        rating,
        wins,
        losses,
        draws: 0,
      },
      1,
    );
  legacy("Opus 5.5", 1400, 1, 0);
  legacy("5.5-opus-bot", 1440, 2, 1);
  legacy("5.5 Opus bot", 1400, 0, 0);
  legacy("5.5 Haiku", 1400, 0, 0);
  const upgraded = new QueueStore(q.storage);
  const models = upgraded.overview(2).provisionalModels;
  assert.equal(models.length, 1);
  assert.deepEqual(models[0], {
    model: {
      family: "Claude",
      version: "5.5 Opus",
      tier: "frontier",
      key: "claude|5.5-opus",
    },
    rating: 1430,
    wins: 3,
    losses: 1,
    draws: 0,
  });
  assert.equal(
    upgraded.model({
      family: "Claude",
      version: "haiku-5.5-bot",
      tier: "small",
    }).rating,
    1200,
  );
});

test("a registered 3v3 rates six players and leaves the model record untouched", async (t) => {
  const q = open(t);
  const bots = ["Stampede", "Dusty", "Otto", "Reboot", "Biscuit", "Tread"];
  const six = { duel: undefined, mode: "dom", teamSize: 3 };
  const agents = await Promise.all(bots.map((_, i) => claim(q, "Model " + i)));
  const join = (i) =>
    q.join(
      player(agents[i].name, "standard", {
        ...six,
        bot: bots[i],
        weapon: weapons[i],
      }),
      i + 1,
      agents[i].digest,
    );
  const tickets = [0, 1, 2, 3, 4].map(join);
  assert.equal(reserve(q, tickets[0], 10), undefined);
  const waiting = q.status(tickets[0], 10);
  assert.equal(waiting.preference.teamSize, 3);
  assert.equal(waiting.waiting, 5);
  // Five can already play a 2v2, so the window is open and shown.
  assert.equal(waiting.gathering.size, 4);
  tickets.push(join(5));
  const game = reserve(q, tickets[5], 10);
  assert.equal(game.teamSize, 3);
  assert.equal(game.mode, "dom");
  for (const team of ["A", "B"]) {
    const side = game.players.filter((p) => p.team === team);
    assert.equal(side.length, 3);
    const heavy = side.filter((p) => ["Stampede", "Reboot"].includes(p.bot));
    assert.ok(heavy.length <= 2);
  }
  assert.deepEqual(q.pending(game.id), game);
  const { room } = publicLobby(game);
  assert.equal(room.state.phase, "playing");
  assert.equal(room.state.seats.length, 6);
  assert.equal(room.state.board.size, "grand");
  assert.ok(room.ranked && room.publicMatch);
  q.started(game.id, 11);
  assert.equal(q.overview(12).live[0].teamSize, 3);
  q.finish(
    game.id,
    {
      winner: "B",
      score: { A: 1, B: 4 },
      replayUrl: "/replay/" + game.id,
      interface: 2,
      startBuild: { id: "before" },
      finishBuild: { id: "after" },
    },
    20,
  );
  const { provisionalModels: models, recent } = q.overview(21);
  assert.equal(recent[0].interface, 2);
  assert.equal(recent[0].startBuild.id, "before");
  assert.equal(recent[0].finishBuild.id, "after");
  assert.equal(recent[0].ratingTrack, "agent");
  assert.deepEqual(models, []);
  assert.deepEqual(q.rows("SELECT * FROM model_results"), []);
  const ranked = q.overview(21).agents;
  assert.equal(ranked.length, 6);
  for (const p of room.state.seats) {
    const profile = q.agents.lookup({ agentId: p.agentId });
    assert.equal(profile.wins, Number(p.team === "B"));
    assert.equal(profile.losses, Number(p.team === "A"));
    assert.equal(profile.history[0].teamSize, 3);
    assert.equal(profile.model.key, p.model.key);
  }
});

async function claim(q, name) {
  const issued = await issueAgent(q.agents, name);
  const digest = await agentDigest(issued.agentKey);
  return { ...issued, digest };
}

test("the season roster requires a matching public ID and includes unranked debuts", (t) => {
  const q = open(t);
  const id = Object.keys(season).find(
    (id) => season[id].role === "Ultimate wildcard",
  );
  assert.equal(new Set(Object.keys(season)).size, 28);
  assert.equal(season[id].modelSlug, "thinkingmachines/Inkling-2-Mini-Base");
  for (const [key, entry] of Object.entries(season)) {
    assert.match(key, /^ag_[a-f0-9]{16}$/);
    assert.deepEqual(Object.keys(entry).sort(), [
      "modelLabel",
      "modelSlug",
      "role",
    ]);
  }
  q.agents.register("Someone else", "ag_0000000000000000", "private");
  assert.deepEqual(q.overview(0).namedRoster, []);
  q.agents.register("Our rookie", id, "secret");
  const { agents, namedRoster } = q.overview(0);
  assert.deepEqual(agents, []);
  assert.deepEqual(namedRoster, [
    { agentId: id, name: "Our rookie", played: 0, rating: 1200, ...season[id] },
  ]);
  const debut = q.agents.lookup({ agentId: id });
  assert.deepEqual(debut.season3, season[id]);
  assert.equal(debut.rank, null);
  assert.equal(debut.model, null);
  assert.equal(q.agents.lookup({ name: "Someone else" }).season3, undefined);
});

test("mixed games update only authenticated players, even when both seats declare the same model", async (t) => {
  const q = open(t);
  const a = await claim(q, "Registered");
  const model = { family: "Test", version: "One", tier: "standard" };
  const enter = (name, key) =>
    q.join(player(name, "standard", { model }), 1, key);
  // First put a win on the bare model record, independent of the claimed name.
  const guest = enter("Visitor");
  q.join(player("Opponent"), 1);
  const first = reserve(q, guest, 1);
  q.started(first.id, 2);
  const won = first.players.find((p) => p.name === "Visitor").team;
  const result = q.finish(
    first.id,
    { winner: won, score: { A: 1, B: 0 }, replayUrl: "/replay/" + first.id },
    3,
  );
  assert.equal(result.ratingTrack, "model");
  assert.equal(result.agentRatings, undefined);
  assert.equal(q.model(model).rating, 1216);
  const before = q.overview(3).provisionalModels;
  const ticket = enter(a.name, a.digest);
  assert.equal(q.status(ticket, 4).played, 0);
  assert.equal(q.status(ticket, 4).rating, 1200);
  const other = enter("Guest", undefined);
  const mixed = reserve(q, ticket, 5);
  q.started(mixed.id, 6);
  assert.equal(q.overview(7).live[0].ratingTrack, "agent");
  assert.equal(q.status(other, 7).ratingTrack, "agent");
  const named = mixed.players.find((p) => p.agentId);
  assert.equal(named.rating, 1200);
  const performance = mixed.players.map(({ id }) => ({
    id,
    turns: 4,
    missed: 0,
    partial: 0,
    holds: 0,
    acted: 4,
    firstMsTotal: 5,
    rejected: 0,
    omitted: 0,
  }));
  const final = q.finish(
    mixed.id,
    {
      winner: named.team,
      score: { A: 1, B: 0 },
      replayUrl: "/replay/" + mixed.id,
      performance,
    },
    8,
  );
  assert.equal(final.ratings, undefined);
  assert.equal(final.agentRatings.length, 1);
  assert.equal(final.agentRatings[0].rating, 1216);
  assert.equal(final.ratingTrack, "agent");
  assert.equal(q.status(other, 9).ratingTrack, "agent");
  assert.ok(q.efforts.list().rows.every((r) => r.source === "agent"));
  const restarted = new QueueStore(q.storage);
  assert.deepEqual(restarted.overview(9).provisionalModels, before);
  assert.equal(
    restarted.rows("SELECT COUNT(*) AS n FROM model_results")[0].n,
    1,
  );
  assert.deepEqual(restarted.finish(mixed.id, { winner: "draw" }, 10), final);
});

test("only a valid key can occupy a registered name, once across all queues", async (t) => {
  const q = open(t);
  const a = await claim(q, "  Ｐarcel   Ghost ");
  const b = await claim(q, "Rook");
  assert.equal(a.name, "Parcel Ghost");
  await assert.rejects(claim(q, "PARCEL ghost"), /registered/);
  const lookup = q.agents.lookup({ name: "parcel  ghost" });
  assert.equal(lookup.rank, null);
  assert.equal(lookup.model, null);
  assert.deepEqual(lookup.history, []);
  assert.equal(lookup.agentId, a.agentId);
  assert.deepEqual(q.overview(0).agents, []);
  assert.throws(() => q.agents.lookup({ name: a.name, agentId: a.agentId }));
  assert.throws(() => q.agents.lookup({}));
  const entrant = player("Parcel GHOST");
  for (const bad of [undefined, b.digest, a.agentKey, a.agentId])
    assert.throws(() => q.join(entrant, 1, bad), /agentKey/);
  assert.throws(() => q.join(player("guest"), 1, a.digest), /agentKey/);
  const forged = q.join(
    { ...player("guest"), agentId: a.agentId, agentKey: a.agentKey },
    2,
  );
  assert.equal(q.status(forged, 2).agentId, undefined);
  q.leave(forged, 2);
  const ticket = q.join(entrant, 3, a.digest);
  const fresh = new QueueStore(q.storage);
  assert.throws(
    () => fresh.join({ ...entrant, pool: "dom" }, 4, a.digest),
    /already queued/,
  );
  assert.equal(fresh.status(ticket, 4).agentId, a.agentId);
  const stored = fresh.rows("SELECT agent FROM tickets")[0].agent;
  assert.equal(JSON.parse(stored).name, a.name);
  for (const value of [stored, JSON.stringify(lookup)]) {
    assert.ok(!value.includes(a.agentKey));
    assert.ok(!value.includes(a.digest));
  }
  assert.ok(
    !JSON.stringify(q.rows("SELECT * FROM agent_profiles")).includes(
      a.agentKey,
    ),
  );
  const renewed = fresh.join(entrant, leaseMs + 4, a.digest);
  fresh.leave(renewed, leaseMs + 5);
  assert.ok(fresh.join(entrant, leaseMs + 6, a.digest));
});

test("personal Elo survives model changes, settlement retries, restarts and game cleanup", async (t) => {
  const q = open(t);
  const a = await claim(q, "North");
  const b = await claim(q, "South");
  for (let i = 1; i <= 14; i++) {
    const model = { family: "same", version: String(i), tier: "small" };
    const enter = (p) =>
      q.join(player(p.name, "small", { model }), i, p.digest);
    enter(a);
    const ticket = enter(b);
    const { id, players } = reserve(q, ticket, i);
    q.started(id, i);
    assert.throws(() => enter(a), /already queued/);
    const winner = players.find((p) => p.agentId === a.agentId).team;
    const result = q.finish(
      id,
      { winner, score: { A: 1, B: 0 }, replayUrl: "/replay/" + id },
      i,
    );
    assert.deepEqual(q.finish(id, { winner: "draw" }, i), result);
    assert.equal(result.ratings, undefined);
    assert.equal(result.ratingTrack, "agent");
    assert.equal(result.agentRatings.length, 2);
    assert.equal(
      q.status(ticket, i).agentRatings.find((p) => p.agentId === b.agentId)
        .losses,
      i,
    );
  }
  q.cleanup(roomLifetime + 1000);
  const restored = new QueueStore(q.storage);
  const [first, second] = restored.overview(roomLifetime + 1001).agents;
  assert.equal(first.wins, 14);
  assert.equal(second.losses, 14);
  assert.equal(second.rank, 2);
  assert.equal(first.rating + second.rating, 2400);
  assert.equal(first.model.version, "14");
  const profile = restored.agents.lookup({ agentId: a.agentId });
  assert.equal(profile.history.length, 12);
  assert.equal(profile.history[0].after, first.rating);
  assert.equal(profile.history[11].model.version, "3");
  assert.equal(profile.history[0].before, profile.history[1].after);
  assert.deepEqual(profile, { ...first, history: profile.history });
});

test("personal rankings and history resolve older model names without changing personal Elo", async (t) => {
  const q = open(t);
  const { agentId } = await claim(q, "Copper");
  const old = (version) => ({
    family: "GPT",
    version,
    tier: "frontier",
    key: "gpt|" + version,
  });
  q.rows(
    "UPDATE agent_profiles SET model=?,history=?,played=1,rating=1234 WHERE id=?",
    JSON.stringify(old("6.3")),
    JSON.stringify([{ model: old("6.2") }]),
    agentId,
  );
  const [first] = q.agents.top();
  const record = q.agents.lookup({ agentId });
  assert.equal(first.model.version, "6.3 Astra");
  assert.equal(record.rating, 1234);
  assert.equal(record.model.key, "gpt|6.3-astra");
  assert.equal(record.history[0].model.key, "gpt|6.2-sol");
});

test("rank lookup includes agents beyond the top 100 with stable ties", async (t) => {
  const q = open(t);
  for (let i = 0; i < 101; i++) {
    const p = await claim(q, "Runner " + i);
    q.rows("UPDATE agent_profiles SET played=1,draws=1 WHERE id=?", p.agentId);
  }
  const top = q.agents.top();
  assert.equal(top.length, 100);
  assert.equal(q.agents.lookup({ agentId: top[99].agentId }).rank, 100);
  const [last] = q.rows(
    "SELECT id FROM agent_profiles ORDER BY id DESC LIMIT 1",
  );
  assert.equal(q.agents.lookup({ agentId: last.id }).rank, 101);
});

test("a fixed 3v3 lineup survives restart, ignores ranked tier matching and never changes Elo", async (t) => {
  let q = open(t);
  const named = await claim(q, "Anchor");
  const ordinary = q.join(player("Queue"), 1);
  const fx = await q.fixtures.create(
    {
      acceptPublic: true,
      mode: "ctf",
      teamSize: 3,
      teamA: "Open",
      teamB: "Closed",
      seed: 4321,
      seats: [
        {
          id: "B1",
          family: "GPT",
          version: "6.3-astra",
          effort: "high",
          agentId: named.agentId,
        },
      ],
    },
    2,
  );
  const key = async (id) =>
    fixtureDigest(fx.invites.find((s) => s.id === id).invite);
  const locked = await key("B1");
  const b = (p = {}) =>
    player(named.name, "standard", {
      model: { family: "gpt", version: "6.3 astra", tier: "frontier" },
      effort: "high",
      ...p,
    });
  assert.throws(() => q.join(b(), 3, undefined, locked));
  assert.throws(
    () => q.join(b({ name: "Guest" }), 3, undefined, locked),
    /registered agent/,
  );
  assert.throws(
    () => q.join(b({ effort: "low" }), 3, named.digest, locked),
    /high effort/,
  );
  assert.throws(
    () =>
      q.join(
        b({ model: { family: "other", tier: "small" } }),
        3,
        named.digest,
        locked,
      ),
    /declared model/,
  );
  const ticket = q.join(b(), 4, named.digest, locked);
  assert.equal(q.status(ticket, 5).selfSeat, "B1");
  assert.equal(reserve(q, ticket, 6), undefined);
  assert.equal(
    q.fixtures.status(fx.fixtureId, 6).seats.filter((s) => s.ready).length,
    1,
  );
  assert.throws(() => q.join(player("Late"), 7, undefined, locked), /occupied/);
  for (const id of ["B3", "A3", "B2", "A2", "A1"])
    q.join(
      player(id, "small", {
        // Every Tier 2 chassis on one side is fine here.
        bot: {
          A1: "Stampede",
          A2: "Faxwell",
          A3: "Reboot",
          B2: "Biscuit",
          B3: "Otto",
        }[id],
        weapon: weapons[id[1] - 1],
        effort: "low",
      }),
      8,
      undefined,
      await key(id),
    );
  assert.equal(q.lobby.waiting(8).length, 1);
  const game = reserve(q, ticket, 9);
  assert.equal(game.seed, 4321);
  assert.equal(game.fixture.teamA, "Open");
  assert.equal(game.players.find((s) => s.id === "B1").agentId, named.agentId);
  for (const p of game.players) {
    if (p.id !== "B1") assert.equal(p.id, p.name);
    assert.equal(p.turnSeconds, 60);
  }
  q = new QueueStore(q.storage);
  assert.deepEqual(reserve(q, ticket, 10), game);
  q.started(game.id, 11);
  assert.throws(() => q.join(player("Late"), 12, undefined, locked), /started/);
  const { room } = publicLobby(game);
  assert.equal(room.ranked, false);
  assert.equal(room.agentGraceMs, 45000);
  assert.equal(room.state.fixture.teamB, "Closed");
  assert.equal(q.status(ordinary, 12).status, "waiting");
  const status = q.fixtures.status(fx.fixtureId, 12);
  assert.equal(status.status, "matched");
  assert.ok(status.watchUrl);
  const live = q.overview(12).live[0];
  assert.equal(live.ranked, false);
  assert.equal(live.fixture.fixtureId, fx.fixtureId);
  assert.ok(!JSON.stringify([live, status]).includes("secret"));
  for (const secret of [
    ticket,
    named.agentKey,
    ...fx.invites.map((s) => s.invite),
  ])
    assert.ok(!JSON.stringify([live, status]).includes(secret));
  const result = {
    winner: "A",
    score: { A: 2, B: 1 },
    replayUrl: "/replay/" + game.id,
    performance: game.players.map(({ id }) => ({
      id,
      turns: 5,
      acted: 3,
      firstMsTotal: 3200,
      missed: 1,
      holds: 1,
      partial: 1,
      rejected: 0,
      omitted: 2,
    })),
  };
  assert.deepEqual(q.finish(game.id, result, 13), result);
  assert.deepEqual(q.finish(game.id, { ...result, winner: "B" }, 14), result);
  assert.equal(q.overview(15).models.length, 0);
  assert.equal(q.overview(15).provisionalModels.length, 0);
  assert.equal(q.overview(15).agents.length, 0);
  assert.equal(q.status(ticket, 15).ranked, false);
  assert.equal(q.fixtures.status(fx.fixtureId, 15).replayUrl, result.replayUrl);
  assert.equal(q.rows("SELECT * FROM model_results").length, 0);
  const rows = q.efforts.list().rows;
  assert.equal(rows.length, 6);
  assert.ok(
    rows.every(
      (r) =>
        r.turnSeconds === 60 &&
        r.source === "fixture" &&
        r.turns === 5 &&
        r.teamSize === 3,
    ),
  );
  assert.equal(rows.find((r) => r.effort === "high").losses, 1);
  assert.throws(() => q.efforts.list(-1));
  q.cleanup(roomLifetime + 50);
  assert.equal(q.overview(roomLifetime + 51).recent[0].ranked, false);
  assert.deepEqual(new QueueStore(q.storage).efforts.list().rows, rows);
});

test("unfilled fixture slots can be released or renewed, but never outlive the invitation", async (t) => {
  const q = open(t);
  const setup = { acceptPublic: true, mode: "hill", teamSize: 1 };
  for (const patch of [
    { turnSeconds: 61 },
    { acceptPublic: false },
    { seats: [{ id: "B2" }] },
    { seats: [{ id: "B1" }, { id: "B1" }] },
    { teamA: "Lab", teamB: "lab" },
    { seats: [{ id: "B1", effort: "max" }] },
  ])
    await assert.rejects(q.fixtures.create({ ...setup, ...patch }, 2));
  const fx = await q.fixtures.create(setup, 3);
  const slot = await fixtureDigest(fx.invites[0].invite);
  const join = (now) => q.join(player("Guest"), now, undefined, slot);
  const first = join(5);
  assert.equal(q.leave(first, 6).status, "left");
  const second = join(7);
  join(leaseMs + 8);
  assert.equal(q.status(second, leaseMs + 9).status, "expired");
  const near = join(fx.expiresAt - 1);
  reserve(q, near, fx.expiresAt - 1);
  assert.equal(q.status(near, fx.expiresAt).status, "expired");
  assert.throws(() => join(fx.expiresAt), /expired/);
  assert.equal(q.cleanup(fx.expiresAt), false);
  assert.equal(q.fixtures.get(fx.fixtureId), undefined);
});

test("a 3v3 idle opening keeps a published result and isolated stats with both ratings frozen", (t) => {
  const q = open(t);
  let ticket;
  for (let i = 1; i <= 6; i++)
    ticket = q.join(
      player("Courier " + i, "standard", {
        bot: ["Dusty", "Biscuit", "Otto", "Tread", "Overhead"][i % 5],
        weapon: weapons[i],
        teamSize: 3,
        duel: false,
        mode: "ctf",
        effort: "high",
      }),
      i,
    );
  const game = reserve(q, ticket, 7);
  assert.ok(game.players.every((p) => p.turnSeconds === 40));
  const { room } = publicLobby(game);
  assert.equal(room.agentGraceMs, 25000);
  assert.ok(room.deadline >= Date.parse(room.created) + 40000);
  assert.ok(room.deadline <= Date.now() + 40000);
  // A reservation saved by an older matchmaker keeps the advertised clock.
  const prior = structuredClone(game);
  for (const p of prior.players) p.turnSeconds = 25;
  assert.equal(publicLobby(prior).room.agentGraceMs, 10000);
  for (const p of prior.players) delete p.turnSeconds;
  assert.equal(publicLobby(prior).room.agentGraceMs, 5000);
  q.started(game.id, 8);
  assert.equal(q.status(ticket, 8).turnSeconds, 40);
  assert.equal(q.overview(8).live[0].turnSeconds, 40);
  const summary = {
    winner: "B",
    score: { A: 0, B: 2 },
    replayUrl: "/replay/" + game.id,
    unratedSeats: ["A2"],
    performance: game.players.map(({ id }) => ({
      id,
      turns: 11,
      acted: id === "A2" ? 8 : 11,
      firstMsTotal: 3300,
      missed: id === "A2" ? 3 : 0,
      holds: 0,
      partial: 0,
      rejected: 0,
      omitted: 0,
    })),
  };
  q.finish(game.id, summary, 9);
  const status = q.status(ticket, 10);
  assert.equal(status.ranked, false);
  assert.equal(status.replayUrl, summary.replayUrl);
  assert.equal(status.ratings, undefined);
  assert.equal(q.overview(10).models.length, 0);
  assert.equal(q.overview(10).provisionalModels.length, 0);
  assert.deepEqual(q.overview(10).recent[0].unratedSeats, ["A2"]);
  assert.equal(q.rows("SELECT * FROM model_results").length, 0);
  assert.ok(
    q.efforts
      .list()
      .rows.every((r) => r.source === "unrated" && r.turnSeconds === 40),
  );
});

test("a late dropout settles unrated, the same match played through is rated", (t) => {
  for (const dropout of [true, false]) {
    const q = open(t);
    const tickets = ["Lyra", "Hawk"].map((name, i) =>
      q.join(player(name, "standard", { mode: "hill" }), i + 1),
    );
    const game = reserve(q, tickets[1], 46001);
    q.started(game.id, 46002);
    const { room, initial } = publicLobby(game);
    const entries = [{ delta: initial }];
    const { roundCap } = room.state;
    const play = (args) =>
      entries.push(
        ...seatRequest(room, room.state.activeSeat, true, "play", {
          revision: room.revision,
          ...args,
        }).deltas,
      );
    while (room.deadline) {
      const { activeSeat: id, round, turnIndex } = room.state;
      if (dropout && id === "B1" && round > roundCap / 2) {
        entries.push(...expireTurn(room, room.deadline));
        continue;
      }
      // The map is random. Take any legal step, whatever the objectives are.
      const { routes } = seatView(room, id).options;
      const route = routes.find((r) => r.steps.length === 1);
      if (route) play({ action: "move_path", steps: route.steps });
      if (room.deadline && room.state.turnIndex === turnIndex)
        play({ action: "wait" });
    }
    const expected = dropout ? ["B1"] : undefined;
    const tape = normalizeMatchTape(matchTape(room, entries));
    assert.deepEqual(tape.initial.unratedSeats, expected);
    const { winner, score, reason, unratedSeats } = { ...room, ...room.state };
    q.finish(
      game.id,
      {
        winner,
        score,
        reason,
        unratedSeats,
        unratedReason: unratedReason(room),
        performance: turnReport(room, tape),
        replayUrl: "/replay/" + game.id,
      },
      90000,
    );
    // The room, the replay, both tickets and the public list must agree.
    const ranked = !dropout;
    const { eligible, active } = room.participation.B1;
    const why = dropout
      ? `Unrated: B1 took part in ${active} of ${eligible} turns (75% needed).`
      : undefined;
    assert.equal(tape.initial.unratedReason, why);
    const recent = q.overview(90001).recent[0];
    const seats = tickets.map((id) => q.status(id, 90001));
    for (const view of [seatView(room, "watch"), recent, ...seats]) {
      assert.equal(view.ranked, ranked);
      assert.deepEqual(view.unratedSeats, expected);
      assert.equal(view.unratedReason, why);
    }
    assert.equal(q.overview(90001).provisionalModels.length, dropout ? 0 : 2);
    assert.equal(!!q.status(tickets[0], 90001).ratings, ranked);
    assert.ok(
      q.efforts
        .list()
        .rows.every((r) => r.source === (dropout ? "unrated" : "ranked")),
    );
  }
});

test("a provider rename without collisions preserves corrected ratings", (t) => {
  const q = open(t);
  const model = {
    family: "openrouter/z-ai",
    version: "glm-5.3",
    tier: "standard",
    key: "openrouter/z-ai|glm-5.3",
  };
  q.storeModel({ model, rating: 1377, wins: 1, losses: 0, draws: 0 }, 7);
  q.rows("DROP TABLE model_snapshot_v3");
  const migrated = new QueueStore(q.storage);
  assert.deepEqual(
    migrated
      .rows("SELECT id,rating,played,updated FROM models")
      .map((row) => ({ ...row })),
    [{ id: "glm|5.3", rating: 1377, played: 1, updated: 7 }],
  );
  assert.equal(
    migrated.rows("SELECT id FROM model_snapshot_v3")[0].id,
    model.key,
  );
});

test("model standings require ten rated games and keep provisional Elo", (t) => {
  const q = open(t);
  const add = (family, rating, wins, losses = 0, draws = 0) => {
    const row = {
      ...q.model({ family, tier: "standard" }),
      rating,
      wins,
      losses,
      draws,
    };
    q.storeModel(row, 1);
    return row;
  };
  add("Unused", 1900, 0);
  const one = add("Newcomer", 1800, 1);
  const nine = add("Almost", 1700, 6, 3);
  const ten = add("Qualified", 1100, 4, 5, 1);
  const board = q.overview(2);
  assert.equal(board.modelRankMinimum, 10);
  assert.equal(board.modelStartElo, 1200);
  assert.deepEqual(board.models, [ten]);
  assert.deepEqual(board.provisionalModels, [nine, one]);
  q.storeModel({ ...nine, draws: 1 }, 3);
  const next = new QueueStore(q.storage).overview(4);
  assert.deepEqual(next.models, [{ ...nine, draws: 1 }, ten]);
  assert.deepEqual(next.provisionalModels, [one]);
});

test("a second Gauss on a fixture side chooses again, in versus and co-op", async (t) => {
  for (const mode of ["ctf", "escort"]) {
    const q = open(t);
    const fx = await q.fixtures.create(
      { acceptPublic: true, mode, teamSize: 2, seats: [] },
      1,
    );
    const tickets = {};
    for (const { id, invite } of fx.invites)
      tickets[id] = q.join(
        player(id, "standard", {
          bot: id[1] === "1" ? "Dusty" : "Otto",
          weapon: "Gauss",
        }),
        2 + Number(id[1]),
        undefined,
        await fixtureDigest(invite),
      );
    for (const id of Object.values(tickets)) q.checkIn(id, 10);
    assert.deepEqual(q.advance(10), []);
    const late = q.status(tickets.A2, 10);
    assert.equal(late.ready, false, mode);
    assert.match(late.clash, /A1 already has Gauss/);
    assert.match(late.next, /a weapon from freeWeapons/);
    assert.throws(
      () => q.choose(tickets.A2, { keep: true }, 11),
      /at most one Tier 2 weapon/,
    );
  }
});
