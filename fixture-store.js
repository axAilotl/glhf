import { fixtureDigest } from "./agent-identity.js";
import { poolFor } from "./agent-games.js";
import { profile } from "./ladder.js";
import { rosterFor } from "./roster.js";
import { randomKey } from "./match-room.js";
import { checkConstraint, fixtureCode, fixtureOptions } from "./fixture.js";
import { roomLifetime } from "./room-clock.js";

const lifetime = 30 * 60 * 1000;

function assignedSeats({ seats = [] }, pool) {
  if (!Array.isArray(seats) || seats.length > pool.size)
    throw Error("Supply one assignment per seat at most.");
  const roster = rosterFor(pool.mode, pool.teamSize);
  const rules = new Map();
  const claimed = new Set();
  for (const item of seats) {
    if (!roster.includes(item?.id) || rules.has(item.id))
      throw Error("Unknown or repeated fixture seat.");
    if (
      Object.keys(item).some(
        (k) => !["id", "family", "version", "effort", "agentId"].includes(k),
      )
    )
      throw Error("Unknown seat requirement.");
    const { id, family, version, agentId, effort } = item;
    if (agentId !== undefined && (!agentId || claimed.has(agentId)))
      throw Error("Assign a registered agent only once.");
    if (agentId) claimed.add(agentId);
    checkConstraint({ agentId, effort });
    const rule = { id, ...(agentId && { agentId }), ...(effort && { effort }) };
    if (family !== undefined || version !== undefined) {
      if (typeof family !== "string" || !family.trim())
        throw Error("A model lock needs a family.");
      const model = profile({ family, version, tier: "standard" });
      rule.family = model.family;
      if (model.version) rule.version = model.version;
    }
    rules.set(id, rule);
  }
  return roster.map((id) => rules.get(id) ?? { id });
}

// Keep invites out of the public room, returned rosters, tickets and replays.
// Possession of an invite grants a slot, never another client's active seat.
export class FixtureStore {
  constructor(queue) {
    this.queue = queue;
    this.rows = queue.rows;
    this.rows(`CREATE TABLE IF NOT EXISTS fixtures(
      id TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL, room TEXT UNIQUE
    );
    CREATE INDEX IF NOT EXISTS fixture_expiration ON fixtures(expires);
    CREATE TABLE IF NOT EXISTS fixture_slots(
      digest TEXT PRIMARY KEY, fixture TEXT NOT NULL, assignment TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS slots_by_fixture ON fixture_slots(fixture);`);
  }
  async create(args, now) {
    const pool = poolFor(args);
    const data = {
      fixtureId: "fx_" + randomKey(),
      ...fixtureOptions(args, pool),
      expiresAt: now + lifetime,
    };
    const rules = assignedSeats(args, pool);
    const invites = rules.map((rule) => ({
      ...rule,
      invite: "f." + randomKey() + randomKey(),
    }));
    const digests = await Promise.all(
      invites.map((s) => fixtureDigest(s.invite)),
    );
    this.queue.storage.transactionSync(() => {
      this.rows(
        "INSERT INTO fixtures(id,data,expires) VALUES(?,?,?)",
        data.fixtureId,
        JSON.stringify(data),
        data.expiresAt,
      );
      for (const [i, rule] of rules.entries())
        this.rows(
          "INSERT INTO fixture_slots VALUES(?,?,?)",
          digests[i],
          data.fixtureId,
          JSON.stringify(rule),
        );
    });
    return { ...data, invites };
  }
  get(id) {
    const [row] = this.rows("SELECT data FROM fixtures WHERE id=?", id);
    return row && JSON.parse(row.data);
  }
  // Called synchronously with ticket insertion, with no intervening await.
  claim(digest, player, now) {
    const [slot] = this.rows(
      `SELECT f.data,s.assignment FROM fixtures f JOIN fixture_slots s ON f.id=s.fixture
      WHERE s.digest=? AND f.room IS NULL AND f.expires>?`,
      digest,
      now,
    );
    if (!slot)
      throw Error("Invalid, expired or already started fixture invitation.");
    const fixture = JSON.parse(slot.data),
      rule = JSON.parse(slot.assignment);
    if (
      this.rows(
        "SELECT 1 FROM tickets WHERE pool=? AND seat=? AND expires>? LIMIT 1",
        fixture.fixtureId,
        rule.id,
        now,
      ).length
    )
      throw Error("This seat is occupied. Resume with the queue ticket.");
    checkConstraint(rule, player);
    if (rule.family) {
      const expected = profile({ ...rule, tier: "standard" });
      if (
        rule.version
          ? expected.key !== player.model.key
          : expected.family.toLowerCase() !== player.model.family.toLowerCase()
      )
        throw Error("The declared model does not match this seat.");
    }
    return { fixture, seat: rule.id };
  }
  link(fixtureId, room, now) {
    this.rows(
      "UPDATE fixtures SET room=?,expires=? WHERE id=?",
      room,
      now + roomLifetime,
      fixtureId,
    );
    this.rows("DELETE FROM fixture_slots WHERE fixture=?", fixtureId);
  }
  status(fixtureId, now) {
    if (!fixtureCode(fixtureId)) throw Error("Use a public fixtureId.");
    const [row] = this.rows(
      "SELECT data,room,expires FROM fixtures WHERE id=? AND expires>?",
      fixtureId,
      now,
    );
    if (!row) return { status: "expired", seats: [] };
    const info = JSON.parse(row.data);
    const players = this.rows(
      "SELECT seat,agent FROM tickets WHERE pool=? AND expires>?",
      fixtureId,
      now,
    );
    const seats = rosterFor(info.mode, info.teamSize).map((id) => {
      const player = players.find((p) => p.seat === id);
      if (!player) return { id, ready: false };
      const { name, effort, model, agentId } = JSON.parse(player.agent);
      return {
        id,
        ready: true,
        name,
        effort,
        model,
        ...(agentId && { agentId }),
      };
    });
    if (!row.room) return { ...info, status: "waiting", seats };
    const [g] = this.rows(
      "SELECT started,ended,result,watch,players FROM games WHERE id=?",
      row.room,
    );
    if (!g) return { status: "expired", seats: [] };
    const result = g.result && JSON.parse(g.result);
    return {
      ...info,
      expiresAt: row.expires,
      status: g.ended ? "ended" : g.started ? "matched" : "starting",
      seats,
      turnSeconds: JSON.parse(g.players)[0].turnSeconds,
      ...(g.started &&
        !g.ended && { watchUrl: "/multiplayer#" + row.room + "/" + g.watch }),
      ...(result && {
        replayUrl: result.replayUrl,
        score: result.score,
        winner: result.winner,
        performance: result.performance,
      }),
    };
  }
  cleanup(now) {
    this.rows(
      "DELETE FROM fixture_slots WHERE fixture IN (SELECT id FROM fixtures WHERE expires<=?)",
      now,
    );
    this.rows(
      "DELETE FROM fixtures WHERE expires<=? AND (room IS NULL OR room NOT IN (SELECT id FROM games))",
      now,
    );
  }
}
