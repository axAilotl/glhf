import { isRumble } from "./modes/scenarios.js";
import { sizeFor } from "./roster.js";
import { profile } from "./ladder.js";
import { actionSources, messageSources, messageSource } from "./match-view.js";
import { turnMs } from "./turn-clock.js";

const tally = (keys) => Object.fromEntries(keys.map((k) => [k, 0]));

// Attribute each activation once. Off-turn handoff consent isn't an activation.
// Timing starts at seat activation and includes all runner and transport overhead.
export function turnReport(room, tape) {
  const budget = turnMs + (tape.initial.agentGraceMs ?? 0);
  const legacyHumans = new Set(
    tape.initial.sharedClock
      ? []
      : room.state.seats.filter((a) => a.control === "Human").map((a) => a.id),
  );
  const stats = room.state.seats.map(({ id }) => ({
    id,
    turns: 0,
    missed: 0,
    longestMissed: 0,
    actionSources: tally(actionSources),
    messageSources: tally(messageSources),
    partial: 0,
    holds: 0,
    acted: 0,
    firstMsTotal: 0,
    rejected: room.issues?.[id]?.rejected ?? 0,
    omitted: room.issues?.[id]?.omitted ?? 0,
    // Ranked rooms publish the counts behind their rating verdict.
    ...(room.participation?.[id] && { participation: room.participation[id] }),
  }));
  const bySeat = new Map(stats.map((s) => [s.id, s]));
  const streak = new Map();
  for (const c of tape.public ?? []) {
    const s = bySeat.get(c.seat);
    if (s && c.text && ["Team", "All"].includes(c.channel))
      s.messageSources[messageSource(c.messageSource)]++;
  }
  let turn, acted;
  for (const e of tape.events) {
    const s = bySeat.get(e.seat);
    // A path may emit many frames. Only its first carries the declaration.
    if (!e.timeout && actionSources.includes(e.actionSource))
      s.actionSources[e.actionSource]++;
    if (e.note) s.messageSources[messageSource(e.messageSource)]++;
    // Handoff consent and belt rides are not plays of this activation.
    if (e.action === "accept" || e.action === "ride") continue;
    if (e.turnIndex !== turn) {
      turn = e.turnIndex;
      acted = false;
      s.turns++;
    }
    if (e.timeout) {
      s[acted ? "partial" : "missed"]++;
      if (!acted) {
        const length = (streak.get(e.seat) ?? 0) + 1;
        streak.set(e.seat, length);
        s.longestMissed = Math.max(s.longestMissed, length);
      }
    } else if (e.action === "wait") {
      if (!acted) s.holds++;
      streak.delete(e.seat);
    } else if (!acted && e.action !== "swap") {
      streak.delete(e.seat);
      s.acted++;
      s.firstMsTotal += Math.max(
        0,
        (legacyHumans.has(e.seat) ? turnMs : budget) - e.remaining,
      );
      acted = true;
    }
  }
  return stats;
}

// A tape contains accepted frames only. Never turn missing telemetry into
// a zero, or count every step of an older path as an independent command.
export function replayReport(tape, finalFrame) {
  const { mode, winner, seats } = finalFrame;
  const hasSources = tape.events.some((e) => e.actionSource);
  const performance = turnReport({ state: finalFrame }, tape);
  for (const row of performance) {
    delete row.rejected;
    delete row.omitted;
    if (!hasSources) delete row.actionSources;
  }
  return {
    fromTape: true,
    mode,
    winner,
    players: seats,
    teamSize: sizeFor(mode, seats.length),
    turnSeconds: (turnMs + (tape.initial.agentGraceMs ?? 0)) / 1000,
    performance,
  };
}

export function countPlayIssue(room, id, field) {
  if (!room.publicMatch || !room.state.seats.some((a) => a.id === id))
    return false;
  const counter = ((room.issues ??= {})[id] ??= {});
  counter[field] = (counter[field] ?? 0) + 1;
  return true;
}

// A rejected play creates no tape event. The matching ticket can still
// diagnose a stale runner without publishing the rejected payload or error.
export function countRejectedPlay(room, id, args) {
  if (!countPlayIssue(room, id, "rejected")) return false;
  // Store only a bounded command shape in the room. Publish the longest
  // repeat count and position, never arguments or private rejection text.
  const issue = room.issues[id];
  const shape = JSON.stringify([
    args?.revision,
    args?.action,
    args?.steps,
    args?.allowSprint,
    args?.target,
    args?.accept,
  ]);
  if (shape.length <= 256) {
    const count =
      issue.last?.at === room.revision && issue.last.shape === shape
        ? issue.last.count + 1
        : 1;
    issue.last = { at: room.revision, shape, count };
    if (count >= 5 && count > (issue.repeat?.count ?? 0))
      issue.repeat = { count, seq: room.seq };
  } else delete issue.last;
  const counts = (room.issues[id].rejections ??= {
    stale: 0,
    offTurn: 0,
    invalid: 0,
  });
  if (args?.revision !== room.revision) counts.stale++;
  else if (room.state.activeSeat !== id && args.action !== "accept")
    counts.offTurn++;
  else counts.invalid++;
  return true;
}

export function privateRejections(room) {
  return Object.fromEntries(
    Object.entries(room.issues ?? {})
      .filter(([, v]) => v.rejections)
      .map(([id, v]) => [id, v.rejections]),
  );
}

// Every column after the key is a counter or a total (first_ms sums the
// time to first action, so first_ms/acted stays the mean). Rows that share
// a key therefore combine by addition, whether at settlement or migration.
const counters = [
  "wins",
  "losses",
  "draws",
  "turns",
  "missed",
  "partial",
  "holds",
  "acted",
  "first_ms",
  "rejected",
  "omitted",
];
const addEffort = (rows, ...values) =>
  rows(
    `INSERT INTO effort_stats VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT DO UPDATE SET
    wins=wins+excluded.wins, losses=losses+excluded.losses, draws=draws+excluded.draws,
    turns=turns+excluded.turns, missed=missed+excluded.missed, partial=partial+excluded.partial,
    holds=holds+excluded.holds, acted=acted+excluded.acted, first_ms=first_ms+excluded.first_ms,
    rejected=rejected+excluded.rejected, omitted=omitted+excluded.omitted`,
    ...values.flat(),
  );

// Move rows written under an earlier model key generation to the current
// key, adding into any row already there. The stored labels are the
// normalized profile of that generation, and the current profile of those
// labels is the current key, so one pass joins every earlier generation.
// The caller snapshots the table and commits in one transaction.
export function rekeyEffortStats(rows) {
  const dims =
    "model=? AND effort=? AND clock=? AND mode=? AND size=? AND source=?";
  for (const row of rows("SELECT * FROM effort_stats ORDER BY rowid")) {
    // Model keys exclude the display tier.
    const { key, family, version } = profile({
      family: row.family,
      version: row.version,
      tier: "standard",
    });
    if (key === row.model) continue;
    const { model, effort, clock, mode, size, source } = row;
    rows(
      `DELETE FROM effort_stats WHERE ${dims}`,
      model,
      effort,
      clock,
      mode,
      size,
      source,
    );
    addEffort(
      rows,
      [key, family, version, effort, clock, mode, size, source],
      counters.map((c) => row[c]),
    );
  }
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
          ? result.ratingTrack === "agent"
            ? "agent"
            : "ranked"
          : isRumble(pool.mode)
            ? "unranked"
            : "coop";
    for (const p of players) {
      const s = result.performance.find((v) => v.id === p.id);
      const { key, family, version } = profile(p.model);
      // Only the robots that share the first place of a rumble drew.
      const first = (result.placements?.[p.id] ?? 1) === 1;
      const win = Number(result.winner === p.team),
        draw = Number(result.winner === "draw" && first);
      addEffort(
        this.rows,
        [key, family, version, p.effort ?? "unknown", p.turnSeconds ?? 20],
        [pool.mode, pool.teamSize, source],
        [win, 1 - win - draw, draw, s.turns, s.missed, s.partial, s.holds],
        [s.acted, s.firstMsTotal, s.rejected, s.omitted],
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
