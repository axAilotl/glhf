import { modelStartElo, profile } from "./ladder.js";
import { rescore } from "./ladder-upgrade.js";
import archive from "./migrations/elo-2026-12-19.json" with { type: "json" };

// Keep only the inputs to model Elo, in settlement order. Room cleanup can
// still expire player details, tickets, replay-time ratings and turn reports.
function outcome(players, result) {
  const side = (team) =>
    players.filter((p) => p.team === team).map((p) => profile(p.model).key);
  return {
    id: result.replayUrl?.match(/^\/replay\/([a-f0-9]{32})$/)?.[1] ?? null,
    winner: result.winner,
    A: side("A"),
    B: side("B"),
  };
}

function insert(rows, game, n = null) {
  rows(
    "INSERT INTO model_results(n,replay,winner,sideA,sideB) VALUES(?,?,?,?,?)",
    n,
    game.id,
    game.winner,
    JSON.stringify(game.A),
    JSON.stringify(game.B),
  );
}

export function recordModelResult(rows, players, result) {
  insert(rows, outcome(players, result));
}

function retainedResults(rows) {
  const existing = rows(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='model_results'",
  );
  if (!existing.length) {
    rows(`CREATE TABLE model_results (
      n INTEGER PRIMARY KEY, replay TEXT UNIQUE, winner TEXT NOT NULL,
      sideA TEXT NOT NULL, sideB TEXT NOT NULL
    )`);
    // Only the ranked settlement path writes result.ratings. Read the
    // actual decision, even if today's participation rules would differ.
    for (const game of rows(
      "SELECT players,result FROM games WHERE ended IS NOT NULL AND json_type(result,'$.ratings')='array' ORDER BY ended,rowid",
    ))
      recordModelResult(
        rows,
        JSON.parse(game.players),
        JSON.parse(game.result),
      );
  }
  return rows("SELECT * FROM model_results ORDER BY n").map((r) => ({
    id: r.replay,
    winner: r.winner,
    A: JSON.parse(r.sideA),
    B: JSON.parse(r.sideB),
  }));
}

// Only use the public archive on a database with matching replay IDs and
// teams. The matchmaker retains a suffix of games in true settlement order.
// For expired games the closest surviving ordering is publication time.
function expiredResults(retained) {
  const byId = new Map(retained.map((g) => [g.id, g]));
  const expired = [];
  for (const game of archive) {
    const saved = byId.get(game.id);
    if (!saved) expired.push(game);
    else if (
      game.winner !== saved.winner ||
      JSON.stringify(game.A) !== JSON.stringify(saved.A) ||
      JSON.stringify(game.B) !== JSON.stringify(saved.B)
    )
      return [];
  }
  return expired.length < archive.length ? expired : [];
}

// Prove complete coverage for every canonical model before changing any
// score. Do not apply a tier offset or extrapolate from a partial history.
function replay(models, results) {
  const games = [];
  for (const game of results) {
    const players = [];
    for (const team of ["A", "B"])
      for (const key of game[team]) {
        const model = models.get(key)?.model;
        if (!model) return null;
        players.push({ team, model });
      }
    games.push({ players, winner: game.winner });
  }
  const scores = rescore(games);
  for (const [key, before] of models) {
    const after = scores.get(key);
    if (
      before.model.key !== key ||
      before.played !== before.wins + before.losses + before.draws ||
      ["wins", "losses", "draws"].some((k) => before[k] !== (after?.[k] ?? 0))
    )
      return null;
  }
  return scores;
}

export function upgradeModelElo({ rows, storage }) {
  if (
    rows(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='model_snapshot_v9'",
    ).length
  )
    return true;
  return storage.transactionSync(() => {
    const models = new Map(
      rows("SELECT id,data,played FROM models").map((row) => [
        row.id,
        { ...JSON.parse(row.data), played: row.played },
      ]),
    );
    const retained = retainedResults(rows);
    let scores = replay(models, retained);
    if (!scores) {
      const expired = expiredResults(retained);
      if (expired.length) scores = replay(models, [...expired, ...retained]);
      if (!scores) {
        // A self-hosted instance may lack old matches. Keep recording new
        // outcomes and leave the migration open for an archive restore.
        console.warn("Model Elo migration deferred: incomplete ranked history");
        return false;
      }
      expired.forEach((game, i) => insert(rows, game, i - expired.length));
    }
    rows("CREATE TABLE model_snapshot_v9 AS SELECT * FROM models");
    for (const key of models.keys()) {
      const rating = scores.get(key)?.rating ?? modelStartElo;
      rows(
        "UPDATE models SET rating=?, data=json_set(data,'$.rating',?) WHERE id=?",
        rating,
        rating,
        key,
      );
    }
    return true;
  });
}
