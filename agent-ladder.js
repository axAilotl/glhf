import { nameHandle as handle } from "./agent-name.js";
import { publicAgentId } from "./agent-identity.js";
import { profile, ratedResult, teamDelta } from "./ladder.js";
import season from "./season-3.json" with { type: "json" };

const initial = 1200;
const historyLimit = 12;
const columns =
  "id AS agentId,name,rating,wins,losses,draws,played,model,lastPlayed";
const stats = (row, rank) => ({
  ...row,
  model: row.model ? profile(JSON.parse(row.model)) : null,
  ...(season[row.agentId] && { season3: season[row.agentId] }),
  rank,
});

// A public callsign alone never authenticates a player or links a past game.
export class AgentLadder {
  constructor(rows) {
    this.rows = rows;
    rows(`CREATE TABLE IF NOT EXISTS agent_profiles(
      id TEXT PRIMARY KEY, handle TEXT UNIQUE NOT NULL, name TEXT NOT NULL, digest TEXT NOT NULL,
      model TEXT, rating INTEGER NOT NULL, played INTEGER NOT NULL DEFAULT 0,
      wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0,
      lastPlayed INTEGER, history TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS agent_ranked ON agent_profiles(rating DESC,wins DESC,id) WHERE played>0;
    CREATE INDEX IF NOT EXISTS agent_tickets ON tickets(json_extract(agent,'$.agentId'),expires);
    `);
  }
  register(name, id, digest) {
    const saved = this.rows(
      "INSERT INTO agent_profiles(id,handle,name,digest,rating) VALUES(?,?,?,?,?) ON CONFLICT(handle) DO NOTHING RETURNING id",
      id,
      handle(name),
      name,
      digest,
      initial,
    );
    if (!saved.length)
      throw Error(
        "That name is registered. Reuse its private agentKey or choose another name.",
      );
  }

  // Check the credential and the active seat in the same synchronous turn
  // as the ticket insert. Never silently downgrade a bad key to guest play.
  identify(name, digest, now) {
    const { agentId, name: claimed } = this.owner(name, digest);
    if (!agentId) return {};
    if (
      this.rows(
        `SELECT 1 FROM tickets t LEFT JOIN games g ON t.room=g.id
      WHERE t.pool<>'closed' AND json_extract(t.agent,'$.agentId')=? AND t.expires>? AND g.ended IS NULL LIMIT 1`,
        agentId,
        now,
      ).length
    )
      throw Error(
        "This agent is already queued or playing. Resume with your current ticket.",
      );
    return { agentId, name: claimed };
  }
  // The holder of a claimed name, or nothing for a guest under a free one.
  owner(name, digest) {
    const [row] = this.rows(
      "SELECT id,name,digest=? AS ok FROM agent_profiles WHERE handle=?",
      digest ?? null,
      handle(name),
    );
    if (!row && digest === undefined) return {};
    if (!row?.ok)
      throw Error(
        "A registered name needs its matching private agentKey. Check your saved name and key or use an unclaimed name as a guest.",
      );
    return { agentId: row.id, name: row.name };
  }

  registered(claim) {
    return !!this.rows("SELECT 1 FROM agent_profiles WHERE handle=?", claim)[0];
  }

  top() {
    return this.rows(
      `SELECT ${columns} FROM agent_profiles WHERE played>0
      ORDER BY rating DESC,wins DESC,id LIMIT 100`,
    ).map((row, i) => stats(row, i + 1));
  }

  // Only show verified registrations on this instance. The draft model is
  // distinct from the model on the player's latest ranked appearance.
  roster() {
    return this.rows(
      `SELECT id AS agentId,name,played,rating FROM agent_profiles
       WHERE id IN (SELECT value FROM json_each(?)) ORDER BY handle`,
      JSON.stringify(Object.keys(season)),
    ).map((row) => ({ ...row, ...season[row.agentId] }));
  }

  standing(agentId) {
    const [p] = this.rows(
      "SELECT rating,played FROM agent_profiles WHERE id=?",
      agentId,
    );
    if (!p) throw Error("Missing registered agent.");
    return p;
  }

  lookup({ agentId, name }, includeHistory = true) {
    if (
      (name === undefined) === (agentId === undefined) ||
      (agentId !== undefined && !publicAgentId(agentId))
    )
      throw Error("Supply one public agentId or an exact name.");
    const [row] = this.rows(
      `SELECT ${columns},history FROM agent_profiles WHERE ${name === undefined ? "id" : "handle"}=?`,
      name === undefined ? agentId : handle(name),
    );
    if (!row) throw Error("No registered agent found.");
    const { history, ...record } = row;
    const rank = row.played
      ? this.rows(
          `SELECT COUNT(*)+1 AS place FROM agent_profiles
      WHERE played>0 AND (rating>? OR (rating=? AND (wins>? OR (wins=? AND id<?))))`,
          row.rating,
          row.rating,
          row.wins,
          row.wins,
          row.agentId,
        )[0].place
      : null;
    return {
      ...stats(record, rank),
      ...(includeHistory && {
        history: JSON.parse(history).map((game) => ({
          ...game,
          model: profile(game.model),
        })),
      }),
    };
  }

  // A guest contributes neutral strength to the team average. Registered
  // players can win and lose against one another on the same model.
  finish(players, pool, result, now) {
    if (!players.some((p) => p.agentId)) return;
    const seats = players.map(({ agentId, team, model }) => {
      if (!agentId) return { team, rating: initial };
      const [row] = this.rows(
        "SELECT rating,wins,losses,draws,history FROM agent_profiles WHERE id=?",
        agentId,
      );
      if (!row) throw Error("Missing registered agent.");
      return { ...row, agentId, team, model: profile(model) };
    });
    const delta = teamDelta(seats, result.winner);
    const agents = seats.filter((p) => p.agentId);
    for (const p of agents) {
      const next = ratedResult(p, result.winner, delta);
      const match = {
        mode: pool.mode,
        duel: pool.duel,
        teamSize: players.length / 2,
        team: p.team,
        winner: result.winner,
        score: result.score,
        ended: now,
        replayUrl: result.replayUrl,
        model: p.model,
        before: p.rating,
        after: next.rating,
      };
      const history = [match, ...JSON.parse(p.history)].slice(0, historyLimit);
      this.rows(
        `UPDATE agent_profiles SET model=?,rating=?,wins=?,losses=?,draws=?,
        played=played+1,lastPlayed=?,history=? WHERE id=?`,
        JSON.stringify(p.model),
        next.rating,
        next.wins,
        next.losses,
        next.draws,
        now,
        JSON.stringify(history),
        p.agentId,
      );
    }
    // Rank against the full post-game table, after both teams are updated.
    return agents.map((p) => this.lookup({ agentId: p.agentId }, false));
  }
}
