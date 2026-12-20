import test from "node:test";
import assert from "node:assert/strict";
import { memoryStorage } from "./test-storage.js";
import { QueueStore } from "./matchmaking-store.js";
import { recordedProfile } from "./ladder.js";

// Seat models exactly as the 2026-12-17 evaluation replays recorded them.
const tape = {
  vee: {
    family: "DeepSeek",
    version: "v4.1 Flash",
    tier: "standard",
    key: "deepseek|v4.1-flash",
  },
  plain: {
    family: "DeepSeek",
    version: "4.1 Flash",
    tier: "standard",
    key: "deepseek|4.1-flash",
  },
  terra: {
    family: "GPT",
    version: "6.1 Terra",
    tier: "standard",
    key: "gpt|6.1-terra",
  },
  sol: {
    family: "GPT",
    version: "6.2 Sol",
    tier: "standard",
    key: "gpt|6.2-sol",
  },
};
const record = (q, id, a, b, winner) =>
  q.rows(
    "INSERT INTO games VALUES(?,?,?,?,?,?,?,?,?)",
    String(id),
    "duel",
    JSON.stringify([
      { team: "A", model: a },
      { team: "B", model: b },
    ]),
    "watch",
    1,
    1,
    1,
    id,
    JSON.stringify({ winner }),
  );
const stored = (q) =>
  q
    .rows("SELECT id,rating,played FROM models ORDER BY id")
    .map((row) => ({ ...row }));

test("v4 joins a leading v spelling once, rescoring the v3 ledger", (t) => {
  const q = new QueueStore(memoryStorage(t));
  // The v3 ledger after these three games, under the spellings they used.
  const seed = (model, rating, wins, losses) =>
    q.storeModel({ model, rating, wins, losses, draws: 0 }, 3);
  seed(tape.vee, 1231, 2, 0);
  seed(tape.plain, 1169, 0, 2);
  seed(tape.terra, 1184, 0, 1);
  seed(tape.sol, 1216, 1, 0);
  record(q, 1, tape.vee, tape.terra, "A");
  record(q, 2, tape.plain, tape.sol, "B");
  record(q, 3, tape.vee, tape.plain, "A");
  const games = q.rows("SELECT * FROM games ORDER BY id");
  // Databases deployed before this migration hold the first three snapshots.
  q.rows("DROP TABLE IF EXISTS model_snapshot_v4");
  for (let restart = 0; restart < 2; restart++) {
    const migrated = new QueueStore(q.storage);
    // An exact rescore: a win, a loss to an equal rating, then a mirror
    // draw. Weighting the old rows by games would give 1200 instead.
    assert.deepEqual(stored(migrated), [
      { id: "deepseek|4.1-flash", rating: 1199, played: 3 },
      { id: "gpt|6.1-terra", rating: 1184, played: 1 },
      { id: "gpt|6.2-sol", rating: 1217, played: 1 },
    ]);
    const stats = migrated.model(tape.vee);
    assert.deepEqual(migrated.model(tape.plain), stats);
    assert.deepEqual(stats.model, tape.plain);
    assert.deepEqual([stats.wins, stats.losses, stats.draws], [1, 1, 1]);
    assert.deepEqual(
      migrated
        .rows("SELECT id FROM model_snapshot_v4 ORDER BY id")
        .map((r) => r.id),
      [
        "deepseek|4.1-flash",
        "deepseek|v4.1-flash",
        "gpt|6.1-terra",
        "gpt|6.2-sol",
      ],
    );
    assert.deepEqual(migrated.rows("SELECT * FROM games ORDER BY id"), games);
  }
  const next = { ...new QueueStore(q.storage).model(tape.vee), rating: 1230 };
  q.storeModel(next, 6);
  assert.deepEqual(new QueueStore(q.storage).model(tape.vee), next);
});

test("a lone leading v row is renamed with its corrected rating intact", (t) => {
  const q = new QueueStore(memoryStorage(t));
  q.storeModel(
    { model: tape.vee, rating: 1377, wins: 1, losses: 0, draws: 0 },
    7,
  );
  q.rows("DROP TABLE IF EXISTS model_snapshot_v4");
  const migrated = new QueueStore(q.storage);
  assert.deepEqual(
    migrated
      .rows("SELECT id,rating,played,updated FROM models")
      .map((row) => ({ ...row })),
    [{ id: "deepseek|4.1-flash", rating: 1377, played: 1, updated: 7 }],
  );
  assert.deepEqual(migrated.model(tape.plain).model, tape.plain);
  assert.equal(
    migrated.rows("SELECT id FROM model_snapshot_v4")[0].id,
    tape.vee.key,
  );
});

test("tapes recorded before v4 keep their recorded keys", () => {
  assert.deepEqual(recordedProfile(tape.vee), tape.vee);
  // A route only v3 recognized, spelled with a leading v.
  const routed = {
    family: "z-ai",
    version: "glm-v5.3",
    tier: "standard",
    key: "glm|v5.3",
  };
  assert.deepEqual(recordedProfile(routed), routed);
});

// Effort stats rows as the settlement wrote them under each key generation.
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
const storeEffort = (q, [model, family, version], dims, counts) =>
  q.rows(
    "INSERT INTO effort_stats VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    model,
    family,
    version,
    ...dims,
    ...counters.map((c) => counts[c] ?? 0),
  );
const effortRows = (q, table = "effort_stats") =>
  q
    .rows(`SELECT * FROM ${table} ORDER BY model,effort,clock,mode,size,source`)
    .map((row) => ({ ...row }));
const ranked = ["high", 20, "hill", 1, "ranked"];
const coop = ["high", 20, "escort", 2, "coop"];
const glm = ["glm|5.3", "GLM", "5.3"];
const plain = ["deepseek|4.1-flash", "DeepSeek", "4.1 Flash"];
// v2 left provider routes as declared; v3 joined them but kept a leading v.
const routed = ["openrouter/z-ai/glm-5.3", "openrouter/z-ai/glm-5.3", ""];
const zai = ["z-ai|glm-5.3", "z-ai", "glm-5.3"];
const routedVee = ["openrouter|z-ai/glm-v5.3", "openrouter", "z-ai/glm-v5.3"];
const glmVee = ["glm|v5.3", "GLM", "v5.3"];
const vee = ["deepseek|v4.1-flash", "DeepSeek", "v4.1 Flash"];
const sol = ["gpt|6.2-sol", "GPT", "6.2 Sol"];

function seedEfforts(q) {
  const turns = (n, extra) => ({
    turns: n,
    acted: n - 1,
    first_ms: 4000 * (n - 1),
    missed: 1,
    ...extra,
  });
  storeEffort(q, glm, ranked, turns(10, { wins: 2, holds: 1 }));
  storeEffort(q, routed, ranked, turns(6, { losses: 1, rejected: 2 }));
  storeEffort(q, routedVee, ranked, turns(4, { draws: 1, partial: 1 }));
  storeEffort(q, glmVee, ranked, turns(8, { wins: 1, omitted: 3 }));
  storeEffort(q, zai, coop, turns(5, { wins: 1 }));
  storeEffort(q, plain, ranked, turns(12, { wins: 1, losses: 1 }));
  storeEffort(q, vee, ranked, turns(9, { losses: 1, holds: 2 }));
  storeEffort(q, vee, ["low", 20, "hill", 1, "ranked"], turns(3, { wins: 1 }));
  storeEffort(q, sol, ranked, turns(7, { draws: 1 }));
}

test("effort stats join the rows earlier key generations left apart", (t) => {
  const q = new QueueStore(memoryStorage(t));
  seedEfforts(q);
  const before = effortRows(q);
  // A database deployed with the v3 ladder step and no effort migration.
  q.rows("DROP TABLE IF EXISTS model_snapshot_v4");
  q.rows("DROP TABLE IF EXISTS effort_snapshot_v4");
  const row = (key, dims, counts) => ({
    model: key[0],
    family: key[1],
    version: key[2],
    effort: dims[0],
    clock: dims[1],
    mode: dims[2],
    size: dims[3],
    source: dims[4],
    ...Object.fromEntries(counters.map((c) => [c, counts[c] ?? 0])),
  });
  const expected = [
    // Four generations of one model and match shape: every column is a
    // counter or a total, so the rows add. first_ms/acted stays the mean.
    row(plain, ranked, {
      wins: 1,
      losses: 2,
      turns: 21,
      missed: 2,
      holds: 2,
      acted: 19,
      first_ms: 76000,
    }),
    row(plain, ["low", 20, "hill", 1, "ranked"], {
      wins: 1,
      turns: 3,
      missed: 1,
      acted: 2,
      first_ms: 8000,
    }),
    row(glm, coop, {
      wins: 1,
      turns: 5,
      missed: 1,
      acted: 4,
      first_ms: 16000,
    }),
    row(glm, ranked, {
      wins: 3,
      losses: 1,
      draws: 1,
      turns: 28,
      missed: 4,
      partial: 1,
      holds: 1,
      acted: 24,
      first_ms: 96000,
      rejected: 2,
      omitted: 3,
    }),
    before.find((r) => r.model === sol[0]),
  ];
  for (let restart = 0; restart < 2; restart++) {
    const migrated = new QueueStore(q.storage);
    assert.deepEqual(effortRows(migrated), expected);
    assert.deepEqual(effortRows(migrated, "effort_snapshot_v4"), before);
  }
  // Later settlements add to the joined row and never touch the backup.
  const later = new QueueStore(q.storage);
  later.rows("UPDATE effort_stats SET wins=wins+1 WHERE model=?", glm[0]);
  const after = effortRows(later);
  assert.deepEqual(effortRows(new QueueStore(q.storage)), after);
  assert.deepEqual(effortRows(q, "effort_snapshot_v4"), before);
});

test("v6 joins the separated Claude spellings and their effort stats", (t) => {
  const q = new QueueStore(memoryStorage(t));
  // Seat models as the 2026-12-18 replays recorded them.
  const claude = (version, tier, key) => ({
    family: "Claude",
    version,
    tier,
    key,
  });
  const sonnet = claude("5.5 Sonnet", "standard", "claude|5.5-sonnet");
  const split = claude("5 Sonnet 5", "standard", "claude|5-sonnet-5");
  const haiku = claude("5.5 Haiku", "small", "claude|5.5-haiku");
  const repeated = claude(
    "Haiku Claude Haiku 5 5",
    "small",
    "claude|haiku-claude-haiku-5-5",
  );
  const seed = (model, rating, wins, losses) =>
    q.storeModel({ model, rating, wins, losses, draws: 0 }, 3);
  // The v5 ledger after these games, under the keys they were scored with.
  seed(sonnet, 1206, 2, 1);
  seed(split, 1216, 1, 0);
  seed(tape.terra, 1169, 0, 2);
  seed(repeated, 1016, 1, 0);
  seed(haiku, 984, 0, 1);
  record(q, 1, sonnet, tape.terra, "A");
  record(q, 2, split, tape.terra, "A");
  record(q, 3, repeated, sonnet, "A");
  record(q, 4, sonnet, haiku, "B");
  const games = q.rows("SELECT * FROM games ORDER BY id");
  const ranked = ["medium", 30, "hill", 1, "ranked"];
  storeEffort(q, ["claude|5.5-sonnet", "Claude", "5.5 Sonnet"], ranked, {
    wins: 1,
    losses: 1,
    turns: 20,
    acted: 19,
  });
  storeEffort(q, ["claude|5-sonnet-5", "Claude", "5 Sonnet 5"], ranked, {
    wins: 1,
    turns: 16,
    acted: 16,
  });
  const efforts = effortRows(q);
  // Databases deployed with the Amazon step hold snapshots up to v5.
  q.rows("DROP TABLE model_snapshot_v6");
  for (const name of ["effort_snapshot_v4", "effort_snapshot_v5"])
    q.rows(`CREATE TABLE ${name} AS SELECT * FROM effort_stats`);
  for (let restart = 0; restart < 2; restart++) {
    const migrated = new QueueStore(q.storage);
    // An exact rescore under the joined keys, from the first seeds.
    assert.deepEqual(stored(migrated), [
      { id: "claude|5.5-haiku", rating: 1049, played: 2 },
      { id: "claude|5.5-sonnet", rating: 1182, played: 4 },
      { id: "gpt|6.1-terra", rating: 1169, played: 2 },
    ]);
    assert.deepEqual(migrated.model(split), migrated.model(sonnet));
    assert.deepEqual(migrated.model(split).model, {
      ...sonnet,
      key: "claude|5.5-sonnet",
    });
    assert.deepEqual(migrated.model(repeated), migrated.model(haiku));
    assert.deepEqual(
      migrated
        .rows("SELECT id FROM model_snapshot_v6 ORDER BY id")
        .map((r) => r.id),
      [
        "claude|5-sonnet-5",
        "claude|5.5-haiku",
        "claude|5.5-sonnet",
        "claude|haiku-claude-haiku-5-5",
        "gpt|6.1-terra",
      ],
    );
    assert.deepEqual(effortRows(migrated), [
      {
        model: "claude|5.5-sonnet",
        family: "Claude",
        version: "5.5 Sonnet",
        effort: "medium",
        clock: 30,
        mode: "hill",
        size: 1,
        source: "ranked",
        ...Object.fromEntries(counters.map((c) => [c, 0])),
        wins: 2,
        losses: 1,
        turns: 36,
        acted: 35,
      },
    ]);
    assert.deepEqual(effortRows(migrated, "effort_snapshot_v6"), efforts);
    assert.deepEqual(migrated.rows("SELECT * FROM games ORDER BY id"), games);
  }
  // Replays keep the keys they were recorded with.
  for (const model of [split, repeated])
    assert.deepEqual(recordedProfile(model), model);
});

test("v5 combines Amazon 1.0 and Ergo, keeping the original first seed and replay", (t) => {
  const q = new QueueStore(memoryStorage(t));
  const bare = {
    family: "Amazon",
    version: "1.0",
    tier: "frontier",
    key: "amazon|1.0",
  };
  const ergo = {
    family: "Amazon",
    version: "Ergo 1.0",
    tier: "standard",
    key: "amazon|ergo-1.0",
  };
  for (const model of [bare, ergo])
    q.storeModel({ model, rating: 1300, wins: 1, losses: 0, draws: 0 }, 3);
  q.storeModel(
    { model: tape.terra, rating: 1170, wins: 0, losses: 2, draws: 0 },
    3,
  );
  record(q, 1, ergo, tape.terra, "A");
  record(q, 2, bare, tape.terra, "A");
  q.rows("DROP TABLE model_snapshot_v5");
  for (let i = 0; i < 2; i++) {
    const migrated = new QueueStore(q.storage);
    assert.deepEqual(migrated.model(bare), migrated.model(ergo));
    assert.equal(migrated.model(ergo).wins, 2);
    assert.equal(migrated.model(ergo).rating, 1231);
    assert.equal(migrated.rows("SELECT * FROM model_snapshot_v5").length, 3);
    assert.deepEqual(recordedProfile(bare), bare);
  }
});

test("v7 joins Direct Flash with 4.1 Flash once and preserves raw tape identity", (t) => {
  const q = new QueueStore(memoryStorage(t));
  const bare = {
    family: "DeepSeek",
    version: "Flash",
    tier: "standard",
    key: "deepseek|flash",
  };
  for (const model of [bare, tape.plain])
    q.storeModel({ model, rating: 1216, wins: 1, losses: 0, draws: 0 }, 3);
  q.storeModel(
    { model: tape.terra, rating: 1170, wins: 0, losses: 2, draws: 0 },
    3,
  );
  record(q, 1, bare, tape.terra, "A");
  record(q, 2, tape.plain, tape.terra, "A");
  q.rows("DROP TABLE model_snapshot_v7");
  for (let i = 0; i < 2; i++) {
    const db = new QueueStore(q.storage);
    assert.deepEqual(db.model(bare), db.model(tape.plain));
    assert.equal(db.model(bare).rating, 1231);
    assert.equal(db.model(bare).wins, 2);
    assert.deepEqual(recordedProfile(bare), bare);
    assert.equal(db.rows("SELECT * FROM model_snapshot_v7").length, 3);
  }
});

test("v8 renames Nemotron Ultra once without changing Elo or the original recording", (t) => {
  const q = new QueueStore(memoryStorage(t));
  const short = {
    family: "Nemotron",
    version: "3 Ultra",
    key: "nemotron|3-ultra",
    tier: "standard",
  };
  q.storeModel({ model: short, rating: 1217, wins: 1, losses: 0, draws: 0 }, 3);
  q.rows("DROP TABLE model_snapshot_v8");
  for (let i = 0; i < 2; i++) {
    const db = new QueueStore(q.storage);
    const row = db.model(short);
    assert.equal(row.model.key, "nemotron|3-ultra-550b-a55b");
    assert.equal(row.rating, 1217);
    assert.deepEqual(recordedProfile(short), short);
    assert.equal(db.rows("SELECT id FROM model_snapshot_v8")[0].id, short.key);
  }
});
