import {
  profile,
  updateRatings,
  v1ModelKey,
  v2ModelKey,
  v3ModelKey,
  v4ModelKey,
  v5ModelKey,
  v6ModelKey,
  v7ModelKey,
} from "./ladder.js";
import { rekeyEffortStats } from "./turn-report.js";

// Re-score completed matches in settlement order, with one result per
// canonical model. Multiple teammates count once. Opposing aliases draw.
export function rescore(games) {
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
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('model_snapshot_v1','model_snapshot_v2','model_snapshot_v3','model_snapshot_v4','effort_stats','effort_snapshot_v4','model_snapshot_v5','effort_snapshot_v5','model_snapshot_v6','effort_snapshot_v6','model_snapshot_v7','effort_snapshot_v7','model_snapshot_v8','effort_snapshot_v8','fixtures','rounds')",
    ).map((r) => r.name),
  );
  const v1 = tables.has("model_snapshot_v1");
  const v2 = tables.has("model_snapshot_v2");
  const v3 = tables.has("model_snapshot_v3");
  const v4 = tables.has("model_snapshot_v4");
  const v5 = tables.has("model_snapshot_v5");
  const v6 = tables.has("model_snapshot_v6");
  const v7 = tables.has("model_snapshot_v7");
  // Effort stats share the model key, so each step re-keys them as well.
  // A new database creates the table only after this step.
  const efforts =
    tables.has("effort_stats") &&
    [
      "effort_snapshot_v4",
      "effort_snapshot_v5",
      "effort_snapshot_v6",
      "effort_snapshot_v7",
      "effort_snapshot_v8",
    ].some((name) => !tables.has(name));
  if (
    v1 &&
    v2 &&
    v3 &&
    v4 &&
    v5 &&
    v6 &&
    v7 &&
    tables.has("model_snapshot_v8") &&
    !efforts
  )
    return;
  storage.transactionSync(() => {
    // Snapshots are both backups and completion markers. Never overwrite
    // an earlier backup when adding a migration. v2 joined release names,
    // v3 joined provider routes and v4 dropped a leading v on versions.
    // v5 unifies Amazon 1.0 with Ergo 1.0. v6 joins separated minor
    // versions (sonnet-5-5) and a family repeated in the version.
    if (!v1) rows("CREATE TABLE model_snapshot_v1 AS SELECT * FROM models");
    for (const name of [
      "model_snapshot_v2",
      "model_snapshot_v3",
      "model_snapshot_v4",
      "model_snapshot_v5",
      "model_snapshot_v6",
      "model_snapshot_v7",
      "model_snapshot_v8",
    ])
      rows(`CREATE TABLE IF NOT EXISTS ${name} AS SELECT * FROM models`);
    if (efforts) {
      // Effort stats predate any snapshot of their own, so this one also
      // holds the rows the v3 step left under provider-route keys.
      for (const name of [
        "effort_snapshot_v4",
        "effort_snapshot_v5",
        "effort_snapshot_v6",
        "effort_snapshot_v7",
        "effort_snapshot_v8",
      ])
        rows(
          `CREATE TABLE IF NOT EXISTS ${name} AS SELECT * FROM effort_stats`,
        );
      rekeyEffortStats(rows);
    }
    const legacy = rows("SELECT * FROM models ORDER BY updated,id");
    if (!legacy.length) return;
    if (
      v1 &&
      !legacy.some(({ id, data }) => id !== profile(JSON.parse(data).model).key)
    )
      return;
    // A one-to-one provider rename changes no matchup. Preserve even
    // manually corrected Elo and leave unrelated rows byte-for-byte intact.
    if (v1 && v2) {
      const existing = new Set(legacy.map((row) => row.id));
      const renames = legacy
        .map(({ id, data }) => {
          const stats = JSON.parse(data);
          return { id, stats, model: profile(stats.model) };
        })
        .filter(({ id, model }) => id !== model.key);
      const targets = new Set(renames.map(({ model }) => model.key));
      if (
        targets.size === renames.length &&
        renames.every(({ model }) => !existing.has(model.key))
      ) {
        for (const { id, stats, model } of renames)
          rows(
            "UPDATE models SET id=?,data=? WHERE id=?",
            model.key,
            JSON.stringify({ ...stats, model }),
            id,
          );
        return;
      }
    }
    const skipFixtures = tables.has("fixtures")
      ? " AND NOT EXISTS (SELECT 1 FROM fixtures WHERE room=games.id)" +
        (tables.has("rounds")
          ? " AND NOT EXISTS (SELECT 1 FROM rounds WHERE game=games.id)"
          : "")
      : "";
    const games = rows(
      "SELECT players,result FROM games WHERE ended IS NOT NULL AND pool!='escort' AND pool NOT GLOB 'rumble*'" +
        skipFixtures +
        " ORDER BY ended,rowid",
    )
      .map(({ players, result }) => ({
        players: JSON.parse(players),
        result: JSON.parse(result),
      }))
      .filter(
        ({ result }) =>
          result.winner &&
          result.ranked !== false &&
          !result.unratedSeats &&
          result.ratingTrack !== "agent",
      )
      .map(({ players, result }) => ({ players, winner: result.winner }));
    // Rows were last written under the identity of the latest completed step.
    const previousKey = !v1
      ? undefined
      : !v2
        ? v1ModelKey
        : !v3
          ? v2ModelKey
          : !v4
            ? v3ModelKey
            : !v5
              ? v4ModelKey
              : !v6
                ? v5ModelKey
                : !v7
                  ? v6ModelKey
                  : v7ModelKey;
    const ratings = rebuildLadder(legacy, games, previousKey);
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
