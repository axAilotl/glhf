import { profile, updateRatings, v1ModelKey } from "./ladder.js";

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

export function rebuildLadder(
  legacy,
  games,
  previousKey = (model) => model.key,
) {
  const rows = new Map();
  const coverage = new Map();
  for (const { players } of games) {
    for (const id of new Set(players.map((p) => previousKey(p.model))))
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
  const tables = new Set(
    rows(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('model_snapshot_v1','model_snapshot_v2','fixtures','rounds')",
    ).map((r) => r.name),
  );
  const v1 = tables.has("model_snapshot_v1");
  if (v1 && tables.has("model_snapshot_v2")) return;
  storage.transactionSync(() => {
    // Snapshots are both backups and completion markers. Never overwrite
    // the original pre-v1 backup when adding the release-name migration.
    if (!v1) rows("CREATE TABLE model_snapshot_v1 AS SELECT * FROM models");
    rows(
      "CREATE TABLE IF NOT EXISTS model_snapshot_v2 AS SELECT * FROM models",
    );
    const legacy = rows("SELECT * FROM models ORDER BY updated,id");
    if (!legacy.length) return;
    if (
      v1 &&
      !legacy.some(({ id, data }) => id !== profile(JSON.parse(data).model).key)
    )
      return;
    const skipFixtures = tables.has("fixtures")
      ? " AND NOT EXISTS (SELECT 1 FROM fixtures WHERE room=games.id)" +
        (tables.has("rounds")
          ? " AND NOT EXISTS (SELECT 1 FROM rounds WHERE game=games.id)"
          : "")
      : "";
    const games = rows(
      "SELECT players,result FROM games WHERE ended IS NOT NULL AND pool!='escort'" +
        skipFixtures +
        " ORDER BY ended,rowid",
    )
      .map(({ players, result }) => ({
        players: JSON.parse(players),
        result: JSON.parse(result),
      }))
      .filter(
        ({ result }) =>
          result.winner && result.ranked !== false && !result.unratedSeats,
      )
      .map(({ players, result }) => ({ players, winner: result.winner }));
    const ratings = rebuildLadder(legacy, games, v1 ? v1ModelKey : undefined);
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
