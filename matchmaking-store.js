import { FixtureStore } from "./fixture-store.js";
import { EffortStats } from "./turn-report.js";
import { fixtureCode, fixtureNotice, fixtureTag } from "./fixture.js";
import { agentClock } from "./match-effort.js";
import { AgentLadder } from "./agent-ladder.js";
import { chassisTier } from "./catalog.js";
// The matchmaker owns the queue and rating ledger. Each arena remains the
// authority for turns. Reserving seats is synchronous and durable before
// starting a room, so a retry cannot assign a waiting player twice.
import { pools, PUBLIC_NOTICE } from "./agent-games.js";
import { randomKey } from "./match-room.js";
import { roomLifetime } from "./room-clock.js";
import { upgradeLadder } from "./ladder-upgrade.js";
import {
  profile,
  selectMatch,
  startingRating,
  updateRatings,
} from "./ladder.js";

export const leaseMs = 60000;
const poolByKey = (key) => pools.find((p) => p.key === key);
const token = () => "q." + randomKey() + randomKey();
const one = (rows) => rows[0];
const clearPlayer = ({
  id,
  team,
  model,
  rating,
  name,
  bot,
  agentId,
  effort,
  turnSeconds,
}) => ({
  ...(effort && { effort }),
  ...(turnSeconds && { turnSeconds }),
  id,
  ...(agentId && { agentId }),
  team,
  model: profile(model),
  rating,
  name,
  bot,
});
const lobbyInfo = ({ id, players, pool, watch, started, fixtureData }) => {
  const { mode, duel, teamSize, ranked } = poolByKey(pool);
  const roster = JSON.parse(players).map(clearPlayer);
  return {
    mode,
    duel,
    teamSize,
    ranked: ranked && !fixtureData,
    started,
    players: roster,
    turnSeconds: roster[0]?.turnSeconds ?? 20,
    ...(fixtureData && { fixture: fixtureTag(JSON.parse(fixtureData), mode) }),
    watchUrl: "/multiplayer#" + id + "/" + watch,
  };
};

export class QueueStore {
  constructor(storage) {
    this.storage = storage;
    this.rows = (sql, ...bind) => storage.sql.exec(sql, ...bind).toArray();
    this.rows(`CREATE TABLE IF NOT EXISTS tickets (
 id TEXT PRIMARY KEY, pool TEXT NOT NULL, joined INTEGER NOT NULL, expires INTEGER NOT NULL,
 agent TEXT NOT NULL, room TEXT, seat TEXT, secret TEXT
 );
 CREATE INDEX IF NOT EXISTS waiting ON tickets(pool, room, joined);
 CREATE INDEX IF NOT EXISTS expiration ON tickets(expires);
 CREATE INDEX IF NOT EXISTS by_room ON tickets(room);
 CREATE TABLE IF NOT EXISTS models (
 id TEXT PRIMARY KEY, data TEXT NOT NULL, rating INTEGER NOT NULL, played INTEGER NOT NULL, updated INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS ranked ON models(rating DESC, played DESC);
 CREATE TABLE IF NOT EXISTS games (
 id TEXT PRIMARY KEY, pool TEXT NOT NULL, players TEXT NOT NULL, watch TEXT NOT NULL,
 created INTEGER NOT NULL, seed INTEGER NOT NULL, started INTEGER, ended INTEGER, result TEXT
 );
 CREATE INDEX IF NOT EXISTS recent ON games(ended DESC,started DESC);`);
    upgradeLadder(this);
    this.agents = new AgentLadder(this.rows);
    this.fixtures = new FixtureStore(this);
    this.efforts = new EffortStats(this.rows);
  }
  model(input) {
    const model = profile(input);
    const row = one(this.rows("SELECT data FROM models WHERE id=?", model.key));
    return row
      ? JSON.parse(row.data)
      : {
          model,
          rating: startingRating(model.tier),
          wins: 0,
          losses: 0,
          draws: 0,
        };
  }
  storeModel(stats, now) {
    this.rows(
      "INSERT OR REPLACE INTO models(id,data,rating,played,updated) VALUES(?,?,?,?,?)",
      stats.model.key,
      JSON.stringify(stats),
      stats.rating,
      stats.wins + stats.losses + stats.draws,
      now,
    );
  }
  join(agent, now, digest, inviteDigest) {
    const { name, bot, weapon, utility, broadcast, effort } = agent;
    const identity = this.agents.identify(name, digest, now);
    const slot =
      inviteDigest === undefined
        ? null
        : this.fixtures.claim(inviteDigest, { ...agent, ...identity }, now);
    const pool = slot
      ? pools.find(
          (p) =>
            p.mode === slot.fixture.mode &&
            p.teamSize === slot.fixture.teamSize,
        )?.key
      : agent.pool;
    if (!poolByKey(pool))
      throw Error("Choose an open queue or provide a valid fixture invite.");
    const ticket = token();
    // A declared model's tier is only considered for its initial rating.
    const stats = this.model(agent.model);
    if (!slot) this.storeModel(stats, now);
    this.rows(
      "INSERT INTO tickets(id,pool,joined,expires,agent,seat) VALUES(?,?,?,?,?,?)",
      ticket,
      slot?.fixture.fixtureId ?? pool,
      now,
      Math.min(now + leaseMs, slot?.fixture.expiresAt ?? Infinity),
      JSON.stringify({
        name,
        bot,
        weapon,
        utility,
        broadcast,
        effort,
        pool,
        ...identity,
        model: slot ? agent.model : stats.model,
      }),
      slot?.seat ?? null,
    );
    return ticket;
  }
  find(ticket, now) {
    return one(
      this.rows("SELECT * FROM tickets WHERE id=? AND expires>?", ticket, now),
    );
  }
  leave(ticket, now) {
    const t = this.find(ticket, now);
    if (!t) return { status: "expired" };
    if (t.room)
      throw Error("Your match has started. Observe to take your turn.");
    this.rows("DELETE FROM tickets WHERE id=?", ticket);
    return { status: "left" };
  }
  reserve(ticket, now) {
    const t = this.find(ticket, now);
    if (!t) return;
    if (t.room) return this.pending(t.room);
    const fixed = fixtureCode(t.pool);
    const fixture = fixed ? this.fixtures.get(t.pool) : null;
    if (fixed && (!fixture || fixture.expiresAt <= now)) return;
    this.rows(
      "UPDATE tickets SET expires=? WHERE id=?",
      Math.min(now + leaseMs, fixture?.expiresAt ?? Infinity),
      ticket,
    );
    const pool = poolByKey(fixed ? JSON.parse(t.agent).pool : t.pool);
    const entries = this.rows(
      "SELECT id,agent,joined,seat FROM tickets WHERE pool=? AND room IS NULL AND expires>? ORDER BY joined,id LIMIT 16",
      t.pool,
      now,
    );
    if (entries.length < pool.size) return;
    const waiting = entries.map(({ agent, id, joined, seat }) => {
      const a = JSON.parse(agent);
      return { ...a, id, joined, seat, rating: this.model(a.model).rating };
    });
    const fixedTeam = (team) =>
      waiting
        .filter((a) => a.seat[0] === team)
        .sort((a, b) => a.seat.localeCompare(b.seat));
    const lineup = fixed
      ? { A: fixedTeam("A"), B: fixedTeam("B") }
      : pool.ranked
        ? selectMatch(waiting, pool.size, now)
        : { A: waiting.slice(0, 2), B: [] };
    if (!lineup) return;
    const id = randomKey(),
      watch = randomKey(),
      seed = fixture?.seed ?? crypto.getRandomValues(new Uint32Array(1))[0];
    const turnSeconds = agentClock([...lineup.A, ...lineup.B], fixture);
    const players = [];
    this.storage.transactionSync(() => {
      for (const team of ["A", "B"])
        for (const [i, p] of lineup[team].entries()) {
          const seat = team + (i + 1),
            secret = randomKey();
          const { model, rating, name, bot, weapon, utility } = p;
          players.push({
            id: seat,
            effort: p.effort ?? "unknown",
            turnSeconds,
            ...(p.agentId && { agentId: p.agentId }),
            broadcast: p.broadcast === true,
            team,
            model,
            rating,
            name,
            bot,
            weapon,
            utility,
            secret,
          });
          this.rows(
            "UPDATE tickets SET room=?,seat=?,secret=?,expires=? WHERE id=? AND room IS NULL",
            id,
            seat,
            secret,
            now + roomLifetime,
            p.id,
          );
        }
      this.rows(
        "INSERT INTO games (id,pool,players,watch,created,seed) VALUES(?,?,?,?,?,?)",
        id,
        pool.key,
        JSON.stringify(players),
        watch,
        now,
        seed,
      );
      if (fixture) this.fixtures.link(fixture.fixtureId, id, now);
    });
    return this.pending(id);
  }
  pending(id) {
    const game = one(
      this.rows(
        "SELECT g.*, f.data AS fixtureData FROM games g LEFT JOIN fixtures f ON f.room=g.id WHERE g.id=? AND started IS NULL AND ended IS NULL",
        id,
      ),
    );
    if (!game) return;
    const { mode, duel, teamSize } = poolByKey(game.pool);
    return {
      id,
      players: JSON.parse(game.players),
      watch: game.watch,
      seed: game.seed,
      ...(game.fixtureData && {
        fixture: fixtureTag(JSON.parse(game.fixtureData), mode),
      }),
      mode,
      duel,
      teamSize,
    };
  }
  started(id, now) {
    this.rows(
      "UPDATE games SET started=? WHERE id=? AND started IS NULL",
      now,
      id,
    );
    return this.rows("SELECT id FROM tickets WHERE room=?", id).map(
      (t) => t.id,
    );
  }
  status(ticket, now) {
    const t = this.find(ticket, now);
    if (!t) return { status: "expired" };
    const entry = JSON.parse(t.agent);
    const fixed = fixtureCode(t.pool);
    const { mode, duel, teamSize, size, ranked } = poolByKey(
      fixed ? entry.pool : t.pool,
    );
    const common = {
      ticket,
      effort: entry.effort ?? "unknown",
      ...(entry.myRejections && { myRejections: entry.myRejections }),
      ...(fixed && { fixtureId: t.pool, selfSeat: t.seat }),
      ...(entry.agentId && { agentId: entry.agentId }),
      mode,
      duel,
      teamSize,
      size,
      ranked: ranked && !fixed,
      publicMatch: true,
      expiresAt: t.expires,
    };
    if (!t.room) {
      const { bot, model: declared } = entry;
      const { model, rating } = this.model(declared);
      if (fixed) {
        const pending = this.fixtures.status(t.pool, now);
        if (pending.status === "expired") return { status: "expired" };
        return {
          ...common,
          status: "waiting",
          notice: fixtureNotice,
          model: declared,
          rating,
          joined: t.joined,
          waiting: pending.seats.filter((s) => s.ready).length,
          turnSeconds: pending.turnSeconds,
          pollAfterMs: 2000,
        };
      }
      const queue = this.queues(now).find(
        (q) => q.mode === mode && q.teamSize === teamSize,
      );
      return {
        ...common,
        status: "waiting",
        notice: PUBLIC_NOTICE,
        waiting: queue.waiting,
        ...(ranked && {
          chassisTier: chassisTier(bot),
          waitingByTier: queue.waitingByTier,
          neededChassisTier: queue.neededChassisTier,
        }),
        joined: t.joined,
        model,
        rating,
        pollAfterMs: 2000,
      };
    }
    const game = one(
      this.rows(
        "SELECT started,ended,result,watch,json_extract(players,'$[0].turnSeconds') AS turnSeconds FROM games WHERE id=?",
        t.room,
      ),
    );
    if (!game?.started)
      return { ...common, status: "starting", pollAfterMs: 1000 };
    return {
      ...common,
      status: game.ended ? "ended" : "matched",
      turnSeconds: game.turnSeconds ?? 20,
      roomId: t.room,
      secret: t.secret,
      selfSeat: t.seat,
      watchUrl: "/multiplayer#" + t.room + "/" + game.watch,
      ...(game.result ? JSON.parse(game.result) : {}),
    };
  }
  finish(id, summary, now) {
    return this.storage.transactionSync(() => {
      const game = one(
        this.rows(
          "SELECT g.*, f.id AS fixtureId FROM games g LEFT JOIN fixtures f ON g.id=f.room WHERE g.id=?",
          id,
        ),
      );
      if (!game) throw Error("No matching game reservation.");
      if (game.ended) return JSON.parse(game.result);
      const { winner, score, reason, replayUrl, noContest, unratedSeats } =
        summary;
      const players = JSON.parse(game.players);
      const pool = poolByKey(game.pool);
      const ranked = pool.ranked && !game.fixtureId;
      if (noContest && (!ranked || replayUrl || winner != null))
        throw Error("Invalid no-contest result.");
      const result = {
        winner,
        score,
        replayUrl,
        ...(reason && { reason }),
        ...(noContest && { noContest: true }),
        ...(unratedSeats?.length && { unratedSeats, ranked: false }),
      };
      if (!noContest && summary.performance) {
        // Keep the breakdown on each private ticket, outside the shared
        // result used for fixtures, public summaries and agent profiles.
        for (const [seat, counts] of Object.entries(
          summary.privateRejections ?? {},
        ))
          this.rows(
            "UPDATE tickets SET agent=json_set(agent,'$.myRejections',json(?)) WHERE room=? AND seat=?",
            JSON.stringify(counts),
            id,
            seat,
          );
        result.performance = summary.performance;
        this.efforts.record(players, pool, game.fixtureId, result);
      }
      if (ranked && !noContest && !result.unratedSeats) {
        const stats = updateRatings(
          players.map((a) => ({ team: a.team, ...this.model(a.model) })),
          winner,
        );
        for (const row of stats) this.storeModel(row, now);
        result.ratings = stats;
        const named = this.agents.finish(
          players,
          poolByKey(game.pool),
          result,
          now,
        );
        if (named) result.agentRatings = named;
      }
      this.rows(
        "UPDATE games SET ended=?,result=?,players=? WHERE id=?",
        now,
        JSON.stringify(result),
        JSON.stringify(players.map(clearPlayer)),
        id,
      );
      return result;
    });
  }
  queues(now) {
    const waiting = this.rows(
      "SELECT pool,json_extract(agent,'$.bot') AS bot,COUNT(*) AS n FROM tickets WHERE pool NOT GLOB 'fx_*' AND room IS NULL AND expires>? GROUP BY pool,bot",
      now,
    );
    return pools.map(({ key, mode, duel, teamSize, size, ranked }) => {
      const waitingByTier = { 1: 0, 2: 0 };
      for (const row of waiting)
        if (row.pool === key) waitingByTier[chassisTier(row.bot)] += row.n;
      const total = waitingByTier[1] + waitingByTier[2];
      // Pair the odd tier. When both are odd (e.g. 3:1), either
      // works, but filling the smaller group avoids stranding it.
      const light = waitingByTier[1],
        heavy = waitingByTier[2];
      let neededChassisTier = null;
      if (total % 2) neededChassisTier = light % 2 ? 1 : 2;
      else if (light % 2 && light !== heavy)
        neededChassisTier = light < heavy ? 1 : 2;
      return {
        mode,
        duel,
        teamSize,
        size,
        ranked,
        waiting: total,
        ...(ranked && { waitingByTier, neededChassisTier }),
      };
    });
  }
  overview(now) {
    const queues = this.queues(now);
    const models = this.rows(
      "SELECT data FROM models WHERE played>0 ORDER BY rating DESC,played DESC,id LIMIT 100",
    ).map((r) => JSON.parse(r.data));
    const live = this.rows(
      "SELECT g.*,f.data AS fixtureData FROM games g LEFT JOIN fixtures f ON f.room=g.id WHERE ended IS NULL AND started>? ORDER BY started DESC LIMIT 30",
      now - roomLifetime,
    ).map(lobbyInfo);
    const recent = this.rows(
      "SELECT g.*,f.data AS fixtureData FROM games g LEFT JOIN fixtures f ON f.room=g.id WHERE ended IS NOT NULL ORDER BY ended DESC LIMIT 20",
    ).map((row) => {
      const { watchUrl, ...game } = lobbyInfo(row);
      const {
        winner,
        score,
        replayUrl,
        reason,
        noContest,
        unratedSeats,
        performance,
      } = JSON.parse(row.result);
      return {
        ...game,
        winner,
        score,
        replayUrl,
        ended: row.ended,
        ...(performance && { performance }),
        ...(reason && { reason }),
        ...(noContest && { noContest: true }),
        ...(unratedSeats?.length && { unratedSeats, ranked: false }),
      };
    });
    return { queues, models, agents: this.agents.top(), live, recent };
  }
  cleanup(now) {
    this.rows("DELETE FROM tickets WHERE expires<=?", now);

    this.rows(
      "DELETE FROM games WHERE (ended IS NULL AND created<?) OR (ended<? AND id NOT IN (SELECT id FROM games WHERE ended IS NOT NULL ORDER BY ended DESC LIMIT 20))",
      now - roomLifetime,
      now - roomLifetime,
    );
    this.rows(
      "DELETE FROM models WHERE played=0 AND updated<?",
      now - roomLifetime,
    );
    this.fixtures.cleanup(now);
    return (
      this.rows("SELECT id FROM fixtures WHERE room IS NULL LIMIT 1").length >
        0 ||
      this.rows("SELECT id FROM tickets LIMIT 1").length > 0 ||
      this.rows("SELECT id FROM models WHERE played=0 LIMIT 1").length > 0
    );
  }
}
