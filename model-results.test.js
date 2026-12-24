import assert from "node:assert/strict";
import test from "node:test";
import { profile } from "./ladder.js";
import { QueueStore } from "./matchmaking-store.js";
import { memoryStorage } from "./test-storage.js";
import archive from "./migrations/elo-2026-12-19.json" with { type: "json" };

// The public board on build b2630334, with the independently replayed Elo
// in the last column. These scores only serve as test expectations.
const standings = [
  ["gemini|4-neon", "frontier", 16, 10, 0, 1468, 1297],
  ["claude|5.5-opus", "frontier", 19, 10, 1, 1462, 1320],
  ["gemini|4-hydrogen", "standard", 28, 11, 2, 1428, 1406],
  ["claude|5.2-fable", "frontier", 7, 8, 1, 1396, 1188],
  ["gpt|6.3-astra", "frontier", 18, 15, 3, 1382, 1249],
  ["minimax|m4", "frontier", 4, 5, 1, 1379, 1189],
  ["gemini|4-carbon", "standard", 13, 1, 0, 1353, 1352],
  ["kimi|k3.1-pro", "frontier", 2, 7, 1, 1310, 1126],
  ["deepseek|4.1-flash", "standard", 15, 9, 1, 1257, 1283],
  ["gpt|6.1-terra", "standard", 14, 15, 2, 1209, 1195],
  ["claude|5.5-sonnet", "standard", 14, 14, 0, 1208, 1229],
  ["glm|5.3-flash", "standard", 5, 5, 0, 1198, 1197],
  ["glm|5.3", "frontier", 4, 5, 1, 1197, 1189],
  ["amazon|ergo-1.0", "frontier", 5, 6, 0, 1193, 1173],
  ["muse ember|1.1", "standard", 6, 7, 0, 1184, 1178],
  ["qwen|4-35b-a3b", "standard", 4, 6, 0, 1177, 1171],
  ["glm|5.4", "standard", 8, 14, 0, 1158, 1123],
  ["mistral|5-flash", "standard", 4, 6, 0, 1150, 1159],
  ["gpt|6.2-sol", "standard", 12, 17, 1, 1148, 1141],
  ["tencent hy|4-flash", "standard", 4, 8, 0, 1129, 1140],
  ["minimax|m3.1-flash", "standard", 2, 8, 0, 1110, 1117],
  ["mistral|5-nano", "small", 5, 4, 1, 1040, 1204],
  ["gpt|6-luna", "small", 5, 7, 0, 997, 1168],
  ["claude|5.5-haiku", "small", 11, 25, 1, 938, 1038],
  ["minimax|m3.1", "frontier", 0, 1, 0, 1377, 1184],
];

function legacy(t) {
  const q = new QueueStore(memoryStorage(t));
  q.rows("DROP TABLE model_snapshot_v9");
  q.rows("DROP TABLE model_results");
  return q;
}

function saveGame(q, n, players, summary) {
  q.rows(
    "INSERT INTO games VALUES(?,?,?,?,?,?,?,?,?)",
    "room-" + n,
    players.length === 2 ? "duel" : players.length === 4 ? "hill" : "dom3",
    JSON.stringify(players),
    "watch",
    1,
    1,
    1,
    n,
    JSON.stringify(summary),
  );
}

function production(t) {
  const q = legacy(t);
  const roster = new Map();
  for (const [key, tier, wins, losses, draws, rating] of standings) {
    const [family, version] = key.split("|");
    const model = profile({ family, version, tier });
    roster.set(key, model);
    q.storeModel({ model, rating, wins, losses, draws }, 77);
  }
  // Only 15 of the last 20 room results were rated. Older matches expired.
  for (const [i, game] of archive.slice(-15).entries()) {
    const players = ["A", "B"].flatMap((team) =>
      game[team].map((key) => ({ team, model: roster.get(key) })),
    );
    saveGame(q, i + 1, players, {
      replayUrl: "/replay/" + game.id,
      winner: game.winner,
      ratings: players,
    });
  }
  return q;
}

test("the 1200 upgrade restores 132 rated results, preserving all 465 records and the qualification cutoff", (t) => {
  const q = production(t);
  const before = q.rows("SELECT * FROM models ORDER BY id");
  const rooms = q.rows("SELECT * FROM games ORDER BY id");
  const upgraded = new QueueStore(q.storage);
  const view = upgraded.overview(80);
  assert.equal(view.modelRebasePending, undefined);
  assert.deepEqual(
    upgraded.rows("SELECT * FROM model_snapshot_v9 ORDER BY id"),
    before,
  );
  assert.deepEqual(upgraded.rows("SELECT * FROM games ORDER BY id"), rooms);
  assert.equal(upgraded.rows("SELECT SUM(played) AS n FROM models")[0].n, 465);
  assert.deepEqual(
    upgraded
      .rows("SELECT replay FROM model_results ORDER BY n")
      .map((r) => r.replay),
    archive.map((g) => g.id),
  );
  assert.equal(view.models.length, 24);
  assert.equal(view.provisionalModels.length, 1);
  assert.equal(view.models[0].model.key, "gemini|4-hydrogen");
  assert.equal(view.models[7].model.key, "mistral|5-nano");
  assert.equal(view.models[20].model.key, "kimi|k3.1-pro");
  for (const [id, tier, wins, losses, draws, , rating] of standings) {
    const [row] = upgraded.rows("SELECT * FROM models WHERE id=?", id);
    assert.deepEqual([row.rating, row.updated], [rating, 77]);
    const m = JSON.parse(row.data);
    assert.deepEqual(
      [m.model.tier, m.wins, m.losses, m.draws, m.rating],
      [tier, wins, losses, draws, rating],
    );
  }
  // Another match or a manual correction after migration must survive restart.
  const next = { ...view.models[0], rating: 1420, wins: 29 };
  upgraded.storeModel(next, 90);
  const restart = new QueueStore(q.storage);
  assert.deepEqual(restart.model(next.model), next);
  assert.deepEqual(
    restart.rows("SELECT * FROM model_snapshot_v9 ORDER BY id"),
    before,
  );
});

test("retained settlements take precedence over old tier scores, insertion order and unrated outcomes", (t) => {
  const q = legacy(t);
  const small = profile({ family: "Little", tier: "small" });
  const large = profile({ family: "Big", tier: "frontier" });
  const waiting = profile({ family: "Waiting", tier: "frontier" });
  for (const [model, rating] of [
    [small, 1025],
    [large, 1375],
    [waiting, 1400],
  ])
    q.storeModel(
      {
        model,
        rating,
        wins: +(model !== waiting),
        losses: +(model !== waiting),
        draws: 0,
      },
      9,
    );
  const players = [
    { team: "A", model: small, rating: 1000 },
    { team: "B", model: large, rating: 1400 },
  ];
  saveGame(q, 2, players, { winner: "B", ratings: players });
  saveGame(q, 1, players, { winner: "A", ratings: players });
  saveGame(q, 3, players, { winner: "A", unratedSeats: ["B1"], ranked: false });
  saveGame(q, 4, players, { winner: "B" });
  saveGame(q, 5, players, { winner: null, noContest: true });
  const upgraded = new QueueStore(q.storage);
  assert.deepEqual(
    upgraded
      .rows("SELECT winner FROM model_results ORDER BY n")
      .map((r) => r.winner),
    ["A", "B"],
  );
  assert.deepEqual(
    [small, large, waiting].map((model) => upgraded.model(model).rating),
    [1199, 1201, 1200],
  );
});

test("a partial archive or mismatched result never overwrites ladder scores", (t) => {
  const q = production(t);
  const old = q.rows("SELECT * FROM models ORDER BY id");
  q.rows(
    "UPDATE games SET result=json_set(result,'$.winner','B') WHERE ended=15",
  );
  const incomplete = new QueueStore(q.storage);
  assert.equal(incomplete.overview(80).modelRebasePending, true);
  assert.deepEqual(incomplete.rows("SELECT * FROM models ORDER BY id"), old);
  assert.equal(
    incomplete.rows("SELECT count(*) AS n FROM model_results")[0].n,
    15,
  );
  assert.equal(
    incomplete.rows(
      "SELECT name FROM sqlite_master WHERE name='model_snapshot_v9'",
    ).length,
    0,
  );
});

test("matching game counts cannot hide a win recorded as a loss", (t) => {
  const q = production(t);
  q.rows(
    "UPDATE models SET data=json_set(data,'$.wins',1,'$.losses',8) WHERE id='kimi|k3.1-pro'",
  );
  const old = q.rows("SELECT * FROM models ORDER BY id");
  const pending = new QueueStore(q.storage);
  assert.equal(pending.overview(80).modelRebasePending, true);
  assert.deepEqual(pending.rows("SELECT * FROM models ORDER BY id"), old);
  assert.equal(pending.rows("SELECT * FROM model_results").length, 15);
});

test("a failed Elo write rolls back the backup, the result ledger and every rating", (t) => {
  const q = production(t);
  const old = q.rows("SELECT * FROM models ORDER BY id");
  q.rows(
    "CREATE TRIGGER abort_change BEFORE UPDATE ON models WHEN NEW.id='gpt|6.2-sol' BEGIN SELECT RAISE(ABORT, 'interrupted'); END",
  );
  assert.throws(() => new QueueStore(q.storage), /interrupted/);
  assert.deepEqual(q.rows("SELECT * FROM models ORDER BY id"), old);
  assert.equal(
    q.rows(
      "SELECT name FROM sqlite_master WHERE name IN ('model_snapshot_v9','model_results')",
    ).length,
    0,
  );
  q.rows("DROP TRIGGER abort_change");
  assert.equal(new QueueStore(q.storage).overview(80).models[0].rating, 1406);
});
