import { profile, updateRatings } from "./ladder.js";

// Re-score completed matches in settlement order, with one result per
// canonical model. Multiple teammates count once. Opposing aliases draw.
function rescore(games) {
  const models = new Map();
  for (const { players, winner } of games) {
    const seats = players.map(({ team, model: declared }) => {
      const model = profile(declared);
      return { team, model, ...models.get(model.key) };
    });
    for (const row of updateRatings(seats, winner))
      models.set(row.model.key, row);
  }
  return models;
}

export function rebuildLadder(legacy, games) {
  const rows = new Map();
  const coverage = new Map();
  for (const { players } of games) {
    for (const id of new Set(players.map((p) => p.model.key)))
      coverage.set(id, (coverage.get(id) ?? 0) + 1);
  }
  let complete = true;
  for (const { id, data, updated, played } of legacy) {
    const stats = JSON.parse(data);
    const model = profile(stats.model);
    const bucket = rows.get(model.key) ?? {
      model,
      rating: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      updated: 0,
    };
    if ((coverage.get(id) ?? 0) !== played) complete = false;
    coverage.delete(id);
    bucket.updated = Math.max(bucket.updated, updated);
    bucket.rating += stats.rating * played;
    for (const key of ["wins", "losses", "draws"]) bucket[key] += stats[key];
    rows.set(model.key, bucket);
  }
  const exact = complete && !coverage.size ? rescore(games) : null;
  // Some self-hosted instances have already expired their older games.
  // In that case preserve totals and weight existing ratings by games played.
  return [...rows.values()]
    .map(({ updated, ...stats }) => {
      const played = stats.wins + stats.losses + stats.draws;
      if (!played) return null; // Pending tickets still need their original seed.
      const result = exact?.get(stats.model.key) ?? {
        ...stats,
        rating: Math.round(stats.rating / played),
      };
      return { updated, stats: result };
    })
    .filter(Boolean);
}

export function upgradeLadder(store) {
  const { rows, storage } = store;
  if (
    rows(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='model_snapshot_v1'",
    ).length
  )
    return;
  storage.transactionSync(() => {
    // The snapshot is both the pre-migration backup and the completion
    // marker. A restart cannot apply a partial upgrade or rescore twice.
    rows("CREATE TABLE model_snapshot_v1 AS SELECT * FROM models");
    const legacy = rows("SELECT * FROM model_snapshot_v1 ORDER BY updated,id");
    if (!legacy.length) return;
    const games = rows(
      "SELECT players,result FROM games WHERE ended IS NOT NULL AND pool!='escort' ORDER BY ended,rowid",
    )
      .map(({ players, result }) => ({
        players: JSON.parse(players),
        winner: JSON.parse(result).winner,
      }))
      .filter((g) => g.winner);
    const ratings = rebuildLadder(legacy, games);
    rows("DELETE FROM models");
    for (const { stats, updated } of ratings) store.storeModel(stats, updated);
    for (const row of legacy) {
      if (row.played) continue;
      const { model } = JSON.parse(row.data);
      const stats = store.model(model);
      if (!stats.wins && !stats.losses && !stats.draws)
        store.storeModel(stats, row.updated);
    }
  });
}
