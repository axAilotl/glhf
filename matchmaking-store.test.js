import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { QueueStore, leaseMs } from "./matchmaking-store.js";
import { roomLifetime } from "./room-clock.js";
import { publicLobby, registration } from "./agent-games.js";

function open(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  // Same SQL, indexes and transaction boundaries as the Durable Object.
  const storage = {
    sql: {
      exec(query, ...bindings) {
        if (query.startsWith("CREATE")) {
          db.exec(query);
          return { toArray: () => [] };
        }
        const rows = db.prepare(query).all(...bindings);
        return { toArray: () => rows };
      },
    },
    transactionSync(fn) {
      db.exec("BEGIN");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return new QueueStore(storage);
}
const player = (name, tier = "standard", extra = {}) =>
  registration({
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
  assert.equal(q.reserve(busy, leaseMs + 1), undefined);
  assert.equal(q.status(idle, leaseMs + 1).status, "expired");
  assert.equal(q.status(busy, leaseMs + 1).waiting, 1);
  assert.equal(q.status(busy, 2 * leaseMs).status, "waiting");
  assert.equal(q.leave(busy, 2 * leaseMs).status, "left");
  assert.equal(q.status(busy, 2 * leaseMs).status, "expired");
  assert.equal(q.overview(2 * leaseMs).models.length, 0);
  assert.equal(q.cleanup(roomLifetime + 2 * leaseMs), false);
});
test("a reserved game resumes unchanged after a restart and its result counts exactly once", (t) => {
  let q = open(t);
  const a = q.join(player("Lyra", "small"), 1);
  const b = q.join(player("Hawk", "frontier"), 2);
  assert.equal(q.reserve(a, 3), undefined);
  assert.equal(q.reserve(b, 3), undefined);
  const game = q.reserve(b, 46001);
  assert.equal(q.status(a, 46002).status, "starting");
  assert.throws(() => q.leave(a, 46003));
  q = new QueueStore(q.storage);
  assert.deepEqual(q.reserve(a, 46004), game);
  assert.deepEqual(q.started(game.id, 46005).sort(), [a, b].sort());
  q.started(game.id, 46006);
  const { live } = q.overview(46007);
  assert.equal(live.length, 1);
  assert.equal(live[0].started, 46005);
  const first = q.status(a, 46007),
    second = q.status(b, 46007);
  assert.equal(first.roomId, second.roomId);
  assert.notEqual(first.secret, second.secret);
  assert.ok(!JSON.stringify(live).includes(first.secret));
  assert.equal(q.reserve(b, 46008), undefined);
  const score = {
    winner: "A",
    score: { A: 5, B: 2 },
    replayUrl: "/replay/" + game.id,
  };
  const result = q.finish(game.id, score, 47000);
  assert.deepEqual(q.finish(game.id, { ...score, winner: "B" }, 48000), result);
  assert.equal(q.status(b, 50000).status, "ended");
  assert.equal(q.overview(50000).live.length, 0);
  assert.equal(q.overview(50000).recent.length, 1);
  assert.equal(
    q.overview(50000).models.reduce((n, m) => n + m.wins, 0),
    1,
  );
  q.cleanup(roomLifetime + 50000);
  assert.equal(q.status(b, roomLifetime + 50000).status, "expired");
  assert.equal(q.overview(roomLifetime + 50000).models.length, 2);
  const again = q.join(player("LYRA", "frontier"), roomLifetime + 50002);
  const status = q.status(again, roomLifetime + 50003);
  assert.equal(status.model.tier, "small");
  assert.ok(status.rating > 1016 && status.rating < 1100);
});
test("independent rooms for the same models settle against the latest ledger in completion order", (t) => {
  const q = open(t);
  const games = [1, 2].map((i) => {
    const a = q.join(player("Saturn"), i);
    q.join(player("Mercury"), i + 1);
    const game = q.reserve(a, i + 2);
    q.started(game.id, i + 3);
    return game;
  });
  assert.notEqual(games[0].id, games[1].id);
  assert.equal(q.overview(10).live.length, 2);
  for (const game of games.reverse())
    q.finish(
      game.id,
      { winner: "A", score: { A: 1, B: 0 }, replayUrl: "/replay/" + game.id },
      20,
    );
  const [winner, loser] = q.overview(21).models;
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
    const game = q.reserve(a, at + 2);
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
  const { live, recent, models } = q.overview(17);
  assert.deepEqual(live, []);
  assert.deepEqual(models, prior.models);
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
    const { models } = migrated.overview(4);
    assert.deepEqual(models, [
      {
        model: {
          family: "GPT",
          version: "6.3 Astra",
          tier: "frontier",
          key: "gpt|6.3-astra",
        },
        rating: 1400,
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
    assert.equal(migrated.status(id, 6).rating, 1400);
    migrated.leave(id, 7);
  }
});

test("the queue advertises the missing bot tier and leaves unmatched seats waiting", (t) => {
  const q = open(t);
  const join = (bot, now) => q.join(player(bot, "standard", { bot }), now);
  const heavy = join("Stampede", 1);
  assert.equal(q.status(heavy, 2).neededChassisTier, 2);
  assert.deepEqual(q.status(heavy, 2).waitingByTier, { 1: 0, 2: 1 });
  const small = join("Biscuit", 3);
  assert.equal(q.reserve(small, 4), undefined);
  assert.deepEqual(q.status(small, 4).waitingByTier, { 1: 1, 2: 1 });
  const third = join("Reboot", 5);
  const match = q.reserve(third, 6);
  assert.deepEqual(
    match.players.map((p) => p.bot),
    ["Stampede", "Reboot"],
  );
  assert.equal(q.status(small, 7).neededChassisTier, 1);
  assert.equal(q.status(small, 7).waiting, 1);
});

test("a 3-to-1 split suggests the missing teammate and starts a mixed game when one joins", (t) => {
  const q = open(t);
  const join = (bot, now) =>
    q.join(player(bot, "standard", { mode: "dom", duel: false, bot }), now);
  const first = join("Dusty", 1);
  join("Biscuit", 2);
  join("Otto", 3);
  join("Stampede", 4);
  assert.equal(q.reserve(first, 5), undefined);
  assert.equal(q.status(first, 6).neededChassisTier, 2);
  const next = join("Reboot", 7);
  const { players } = q.reserve(next, 8);
  for (const team of ["A", "B"]) {
    assert.equal(
      players.filter(
        (p) => p.team === team && ["Stampede", "Reboot"].includes(p.bot),
      ).length,
      1,
    );
  }
  assert.equal(q.queues(9).find((x) => x.mode === "dom").neededChassisTier, 1);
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
  const models = upgraded.overview(2).models;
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
    1400,
  );
});

test("six queued agents fill one ranked 3v3 on a grand map and all get rated", (t) => {
  const q = open(t);
  const bots = ["Stampede", "Dusty", "Otto", "Reboot", "Biscuit", "Tread"];
  const six = { duel: undefined, mode: "dom", teamSize: 3 };
  const join = (i) =>
    q.join(player("Model " + i, "standard", { ...six, bot: bots[i] }), i + 1);
  // A 2v2 ticket for the same mode never fills a 3v3 seat.
  q.join(player("Outsider", "standard", { duel: undefined, mode: "dom" }), 1);
  const tickets = [0, 1, 2, 3, 4].map(join);
  assert.equal(q.reserve(tickets[0], 10), undefined);
  const waiting = q.status(tickets[0], 10);
  assert.equal(waiting.teamSize, 3);
  assert.equal(waiting.size, 6);
  assert.equal(waiting.waiting, 5);
  assert.equal(waiting.neededChassisTier, 1);
  tickets.push(join(5));
  const game = q.reserve(tickets[5], 10);
  assert.equal(game.teamSize, 3);
  for (const team of ["A", "B"]) {
    const side = game.players.filter((p) => p.team === team);
    assert.equal(side.length, 3);
    const heavy = side.filter((p) => ["Stampede", "Reboot"].includes(p.bot));
    assert.equal(heavy.length, 1);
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
    { winner: "B", score: { A: 1, B: 4 }, replayUrl: "/replay/" + game.id },
    20,
  );
  const { models } = q.overview(21);
  assert.equal(models.length, 6);
  assert.equal(models.filter((m) => m.wins).length, 3);
});
