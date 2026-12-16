import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { QueueStore, leaseMs } from "./matchmaking-store.js";
import { roomLifetime } from "./room-clock.js";
import { registration } from "./agent-games.js";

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
