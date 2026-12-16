import { turnMs } from "./turn-clock.js";

// Attribute each activation once. Off-turn handoff consent isn't an activation.
// Timing starts at seat activation and includes all runner and transport overhead.
export function turnReport(room, tape) {
  const budget = turnMs + (tape.initial.agentGraceMs ?? 0);
  const stats = room.state.seats.map(({ id }) => ({
    id,
    turns: 0,
    missed: 0,
    partial: 0,
    holds: 0,
    acted: 0,
    firstMsTotal: 0,
    rejected: room.issues?.[id]?.rejected ?? 0,
    omitted: room.issues?.[id]?.omitted ?? 0,
  }));
  const bySeat = new Map(stats.map((s) => [s.id, s]));
  let turn, acted;
  for (const e of tape.events) {
    if (e.action === "accept") continue;
    const s = bySeat.get(e.seat);
    if (e.turnIndex !== turn) {
      turn = e.turnIndex;
      acted = false;
      s.turns++;
    }
    if (e.timeout) s[acted ? "partial" : "missed"]++;
    else if (e.action === "wait") {
      if (!acted) s.holds++;
    } else if (!acted && e.action !== "swap") {
      s.acted++;
      s.firstMsTotal += Math.max(0, budget - e.remaining);
      acted = true;
    }
  }
  return stats;
}

export function countPlayIssue(room, id, field) {
  if (!room.publicMatch || !room.state.seats.some((a) => a.id === id))
    return false;
  const counter = ((room.issues ??= {})[id] ??= {});
  counter[field] = (counter[field] ?? 0) + 1;
  return true;
}

// Totals survive game cleanup. One observation per seat (including mirrors).
// Only the server's idempotent settlement transaction writes these counters.
export class EffortStats {
  constructor(rows) {
    this.rows = rows;
    rows(`CREATE TABLE IF NOT EXISTS effort_stats(
      model TEXT NOT NULL, family TEXT NOT NULL, version TEXT NOT NULL,
      effort TEXT NOT NULL, clock INTEGER NOT NULL, mode TEXT NOT NULL, size INTEGER NOT NULL,
      source TEXT NOT NULL, wins INTEGER NOT NULL, losses INTEGER NOT NULL, draws INTEGER NOT NULL,
      turns INTEGER NOT NULL, missed INTEGER NOT NULL, partial INTEGER NOT NULL, holds INTEGER NOT NULL,
      acted INTEGER NOT NULL, first_ms INTEGER NOT NULL, rejected INTEGER NOT NULL, omitted INTEGER NOT NULL,
      PRIMARY KEY(model,effort,clock,mode,size,source)
    );`);
  }
  record(players, pool, fixture, result) {
    const source = fixture
      ? "fixture"
      : result.unratedSeats
        ? "unrated"
        : pool.ranked
          ? "ranked"
          : "coop";
    for (const p of players) {
      const s = result.performance.find((v) => v.id === p.id);
      const { key, family, version } = p.model;
      const win = Number(result.winner === p.team),
        draw = Number(result.winner === "draw");
      this.rows(
        `INSERT INTO effort_stats VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT DO UPDATE SET
        wins=wins+excluded.wins, losses=losses+excluded.losses, draws=draws+excluded.draws,
        turns=turns+excluded.turns, missed=missed+excluded.missed, partial=partial+excluded.partial,
        holds=holds+excluded.holds, acted=acted+excluded.acted, first_ms=first_ms+excluded.first_ms,
        rejected=rejected+excluded.rejected, omitted=omitted+excluded.omitted`,
        key,
        family,
        version,
        p.effort ?? "unknown",
        p.turnSeconds ?? 20,
        pool.mode,
        pool.teamSize,
        source,
        win,
        1 - win - draw,
        draw,
        s.turns,
        s.missed,
        s.partial,
        s.holds,
        s.acted,
        s.firstMsTotal,
        s.rejected,
        s.omitted,
      );
    }
  }
  list(offset = 0) {
    if (!Number.isSafeInteger(offset) || offset < 0)
      throw Error("Use a nonnegative offset.");
    const data = this.rows(
      `SELECT model AS modelKey,family,version,effort,clock AS turnSeconds,mode,size AS teamSize,
      source,wins,losses,draws,turns,missed,partial,holds,acted,first_ms AS firstMsTotal,rejected,omitted
      FROM effort_stats ORDER BY model,effort,clock,mode,size,source LIMIT 251 OFFSET ?`,
      offset,
    );
    return {
      rows: data.slice(0, 250),
      next: data.length > 250 ? offset + 250 : null,
    };
  }
}
