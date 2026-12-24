import test from "node:test";
import assert from "node:assert/strict";
import {
  profile,
  recordedProfile,
  startingRating,
  updateRatings,
  v5ModelKey,
} from "./ladder.js";
import { modelLabel } from "./arena-public.js";
import { memoryStorage } from "./test-storage.js";
import { QueueStore } from "./matchmaking-store.js";
import { registration } from "./agent-games.js";
import { anyKit } from "./any-kit.js";

const ticket = (
  id,
  tier = "standard",
  rating = startingRating(tier),
  joined = 0,
) => ({
  id: String(id),
  joined,
  model: profile({ family: "Model " + id, tier }),
  rating,
});
const row = (id, team, rating) => ({
  ...ticket(id, "standard", rating),
  team,
  wins: 2,
  losses: 3,
  draws: 1,
});

test("model identity normalizes declarations while retaining display labels", () => {
  const a = profile({
    family: " Qwen  3 ",
    version: " ４B:Q4_K_M ",
    tier: "small",
    key: "fake",
  });
  assert.deepEqual(a, {
    family: "Qwen 3",
    version: "4B:Q4_K_M",
    tier: "small",
    key: "qwen 3|4b:q4_k_m",
  });
  assert.equal(
    profile({ ...a, tier: "frontier", family: "QWEN 3", version: "4b:q4_k_m" })
      .key,
    a.key,
  );
  assert.equal(
    profile({ version: "@cf/vendor/inkling-2-small", tier: "standard" }).family,
    "@cf/vendor/inkling-2-small",
  );
  for (const family of [
    null,
    "",
    "<Bob>",
    "A\nB",
    "a|b",
    "a\u200db",
    "https://site/room",
    "a".repeat(49),
    ["A"],
  ])
    assert.throws(() => profile({ family, tier: "small" }));
  assert.throws(() =>
    profile({ family: "Y", tier: "small", version: "x".repeat(65) }),
  );
  assert.throws(() =>
    profile({ family: "Agent", version: "f".repeat(48), tier: "small" }),
  );
  assert.throws(() => profile({ family: "Y", tier: "constructor" }));
  assert.throws(() => profile({ family: "Y" }));
  assert.throws(() => startingRating("toString"));
});
test("all model tiers have the same prior, including when no rating is supplied", () => {
  for (const tier of ["small", "standard", "frontier"]) {
    assert.equal(startingRating(tier), 1200);
    assert.deepEqual(
      updateRatings(
        [
          { team: "A", model: { family: "Alpha", tier } },
          { team: "B", model: { family: "Beta", tier: "frontier" } },
        ],
        "A",
      ).map((m) => m.rating),
      [1216, 1184],
    );
  }
});

test("equal ratings shift by sixteen and a lower rated team gains more in an upset", () => {
  const ratings = [row(1, "A"), row(2, "B")];
  const snap = structuredClone(ratings);
  const [a, b] = updateRatings(ratings, "A");
  assert.deepEqual(a, {
    model: ratings[0].model,
    rating: 1216,
    wins: 3,
    losses: 3,
    draws: 1,
  });
  assert.deepEqual(b, {
    model: ratings[1].model,
    rating: 1184,
    wins: 2,
    losses: 4,
    draws: 1,
  });
  assert.deepEqual(ratings, snap);
  const underdogs = [
    row(1, "A", 1000),
    row(2, "A", 1000),
    row(3, "B", 1400),
    row(4, "B", 1400),
  ];
  const result = updateRatings(underdogs, "A");
  assert.ok(result[0].rating > 1016);
  assert.equal(
    result.reduce((sum, r) => sum + r.rating, 0),
    4800,
  );
  const draw = updateRatings(underdogs, "draw");
  assert.ok(draw[0].rating > 1000);
  assert.ok(draw[2].rating < 1400);
  assert.ok(draw.every((r) => r.draws === 2));
});
test("a match counts once per model, mirror seats are neutral", () => {
  const result = updateRatings(
    [row(1, "A"), row(1, "A"), row(2, "B"), row(3, "B")],
    "A",
  );
  assert.equal(result.length, 3);
  assert.equal(result[0].wins, 3);
  assert.equal(result[0].rating, 1216);
  const mirrored = updateRatings([row(1, "A"), row(1, "B")], "B");
  assert.deepEqual(mirrored, [
    { model: row(1, "A").model, rating: 1200, wins: 2, losses: 3, draws: 2 },
  ]);
  assert.throws(() => updateRatings([row(1, "A"), row(2, "B")], "loss"));
});

test("ranked identities unify common runner and vendor aliases without combining releases", () => {
  const name = (family, version) =>
    profile({ family, version, tier: "frontier" });
  for (const [canonical, ...variants] of [
    [
      name("GPT", "6.3 Astra"),
      name("GPT", "6.3-astra-bot"),
      name("openai/gpt-6.3-astra"),
      name("GPT", "GPT_6.3_ASTRA"),
    ],
    [
      name("Claude", "Opus 5.5"),
      name("Claude", "5.5-opus-bot"),
      name("anthropic/claude-opus-5.5"),
    ],
    [
      name("Gemini", "4 Neon"),
      name("google/gemini-neon-4"),
      name("gemini", "4-neon-BOT"),
    ],
    [name("GLM", "5"), name("z.ai/GLM-5")],
    [
      name("GLM", "5.3"),
      name("z-ai", "glm-5.3"),
      name("openrouter/z-ai", "glm-5.3"),
      name("openrouter/z-ai/glm-5.3"),
      name("zai-org/GLM-5.3"),
      name("zhipuai/glm-5.3"),
      name("GLM", "z-ai/glm-5.3"),
      name("glm5.3"),
    ],
    [
      name("GLM", "5.3 Flash"),
      name("z-ai", "glm-5.3-flash"),
      name("openrouter/z-ai", "glm-5.3-flash"),
    ],
    [
      name("Claude", "Fable 5.2"),
      name("openrouter/anthropic/claude-fable-5.2"),
    ],
    [
      name("DeepSeek", "4.1 Flash"),
      name("deepseek/deepseek-4.1-flash"),
      // A leading v before the version number is spelling, not a release.
      name("DeepSeek", "v4.1 Flash"),
      name("DeepSeek", "Flash"),
      name("deepseek/deepseek-flash"),
      name("deepseek", "V4.1-Flash"),
      name("deepseek/deepseek-v4.1-flash"),
    ],
    [name("GPT", "6.2 Sol"), name("GPT", "v6.2"), name("openai/gpt-v6.2-sol")],
    [name("Claude", "5.5 Opus"), name("Claude", "Opus v5.5")],
    [name("MiniMax", "M3.1"), name("openrouter/minimax", "MiniMax-M3.1")],
    [
      name("Muse Ember", "1.1"),
      name("Meta", "Muse-Ember-1.1"),
      name("Meta Muse Ember", "1.1"),
      name("openrouter/meta/muse-ember-1.1"),
    ],
    [name("Nemotron", "3 Ultra"), name("nvidia/nemotron-3-ultra")],
    [
      name("Tencent HY", "hy4-flash"),
      name("Tencent", "HY4-Flash"),
      name("openrouter/tencent/hy4-flash"),
    ],
    [
      name("Amazon", "Ergo 1.0"),
      name("openrouter/amazon/ergo-1.0"),
      name("Amazon", "1.0"),
      name("ergo", "v1.0"),
      name("AMAZON", "ERGO-v1.0"),
    ],
  ])
    for (const variant of variants) {
      assert.deepEqual(variant, canonical);
      assert.deepEqual(profile(variant), variant);
    }
  const distinct = [
    name("GPT", "6.3 Astra"),
    name("GPT", "6.3 Astra mini"),
    name("GPT", "6.4 Astra"),
    name("Claude", "6.3 Astra"),
    name("Qwen", "4B:Q4_K_M"),
    name("Qwen", "4B:Q8"),
    name("GPT", "6.3 Astra 20261215"),
    name("z-ai", "glm-5.3"),
    name("z-ai", "glm-5.3-flash"),
    name("z-ai", "glm-5.3-air"),
    name("z-ai", "glm-5.3-fp8"),
    name("z-ai", "glm-5.3:free"),
    name("z-ai", "glm-5.3 20261201"),
    name("z-ai", "glm-5.4"),
    name("DeepSeek", "4 Flash"),
    name("DeepSeek", "4.1 Flash"),
    // Only a v that opens a version number is dropped.
    name("z-ai", "glm-4.5"),
    name("z-ai", "glm-4.5v"),
    name("GLM", "5.3 v2"),
    name("GLM", "5.3 2"),
    name("GPT", "6.3 Astra v2"),
    name("Qwen", "2.5"),
    name("Qwen", "v2.5"),
    name("MiniMax", "M3.1"),
    name("MiniMax", "M3.1 Flash"),
    name("Nemotron", "3 Nano"),
    name("NVIDIA", "Nemotron-3-Ultra-550B-A55B"),
    name("Amazon", "Nova 1.0"),
    name("Amazon", "1.1"),
    name("Amazon", "Ergo 1.0 Lite"),
    name("Amazon", "Ergo 1.0"),
    name("Meta", "Muse-Spark-1.1"),
    name("Meta", "Muse-Ember-1.1"),
  ];
  assert.equal(new Set(distinct.map((m) => m.key)).size, distinct.length);
});

test("separated minor versions and a repeated family join their release", () => {
  const name = (family, version) =>
    profile({ family, version, tier: "standard" });
  // Exact ids the 2026-12-18 players were given, as they sent them, and the
  // labels the earlier splitter stored for them.
  for (const [canonical, ...variants] of [
    [
      name("Claude", "5.5 Sonnet"),
      name("Claude", "claude-sonnet-5-5"),
      name("claude-sonnet-5-5"),
      name("Claude", "sonnet_5_5"),
      name("Claude", "5-5-sonnet"),
      name("Claude Sonnet", "claude-sonnet-5-5"),
      name("Claude", "5 Sonnet 5"),
    ],
    [
      name("Claude", "5.2 Fable"),
      name("Claude", "claude-fable-5-2"),
      name("Claude", "5 Fable 2"),
    ],
    [
      name("Claude", "5.5 Haiku"),
      name("Claude Haiku", "claude-haiku-5-5"),
      name("Claude Haiku", "5-5"),
      name("claude-haiku-5-5"),
      name("Claude", "Haiku Claude Haiku 5 5"),
    ],
    [name("DeepSeek", "4.1 Flash"), name("deepseek", "deepseek-4-1-flash")],
    [
      name("Claude", "3.5 Sonnet 20241022"),
      name("Claude", "claude-3-5-sonnet-20241022"),
    ],
    [
      name("Claude", "4.5 Sonnet 20250929"),
      name("Claude", "claude-sonnet-4-5-20250929"),
    ],
  ])
    for (const variant of variants) {
      assert.deepEqual(variant, canonical);
      assert.deepEqual(profile(variant), variant);
    }
  // Dates, parameter counts and long digit runs keep every digit.
  for (const [family, version, key] of [
    ["Claude", "claude-sonnet-4-20250514", "claude|4-sonnet-20250514"],
    ["GPT", "mini-2025-04-16", "gpt|2025-mini-04-16"],
    ["GPT", "gpt-4o-mini-2024-07-18", "gpt|4o-mini-2024-07-18"],
    ["Claude", "5 Sonnet 2024", "claude|5-sonnet-2024"],
    ["Gemini", "2.5 Flash 8", "gemini|2.5-flash-8"],
    ["Qwen", "4-35b-a3b", "qwen|4-35b-a3b"],
    ["MiniMax", "minimax-m3-1", "minimax|m3-1"],
    ["Gemini", "flash-04-17", "gemini|04-flash-17"],
    // A family release that the version contradicts or omits stays visible.
    ["Claude Haiku", "claude-sonnet-5-5", "claude|haiku-claude-sonnet-5-5"],
    ["Claude Haiku", "claude-5-5", "claude|haiku-claude-5-5"],
    ["GPT Luna", "gpt-6.2", "gpt|luna-gpt-6.2"],
  ])
    assert.equal(name(family, version).key, key);
});

test("every recorded declaration keeps its row except confirmed aliases", () => {
  // Each distinct model in the run records to 2026-12-18 and the live
  // standings, as stored, with the row it belongs to.
  const merged = new Set([
    "Nemotron|3 Ultra",
    "NVIDIA|Nemotron-3-Ultra",
    "DeepSeek|Flash",
    "Claude|5 Fable 2",
    "Claude|5 Sonnet 5",
    "Claude|Haiku Claude Haiku 5 5",
  ]);
  for (const [family, version, key] of [
    ["Amazon", "1.0", "amazon|ergo-1.0"],
    ["Amazon", "Ergo 1.0", "amazon|ergo-1.0"],
    ["Claude", "5.2 Fable", "claude|5.2-fable"],
    ["Claude", "5.5 Haiku", "claude|5.5-haiku"],
    ["Claude", "5.5 Opus", "claude|5.5-opus"],
    ["Claude", "5.5 Sonnet", "claude|5.5-sonnet"],
    ["Claude", "5 Fable 2", "claude|5.2-fable"],
    ["Claude", "5 Sonnet 5", "claude|5.5-sonnet"],
    ["Claude", "Fable 5.2", "claude|5.2-fable"],
    ["Claude", "Haiku 5.5", "claude|5.5-haiku"],
    ["Claude", "Haiku Claude Haiku 5 5", "claude|5.5-haiku"],
    ["Claude", "Sonnet 5.5", "claude|5.5-sonnet"],
    ["DeepSeek", "4.1 Flash", "deepseek|4.1-flash"],
    // Bare Flash is not confirmed to be 4.1.
    ["DeepSeek", "Flash", "deepseek|4.1-flash"],
    ["DeepSeek", "v4.1 Flash", "deepseek|4.1-flash"],
    ["DeepSeek", "V4.1 Flash", "deepseek|4.1-flash"],
    ["Gemini", "4 Carbon", "gemini|4-carbon"],
    ["Gemini", "4 Hydrogen", "gemini|4-hydrogen"],
    ["Gemini", "4 Neon", "gemini|4-neon"],
    ["GLM", "5.3 Flash", "glm|5.3-flash"],
    ["GLM", "5.3", "glm|5.3"],
    ["GLM", "5.4", "glm|5.4"],
    ["GPT", "6.1 Terra", "gpt|6.1-terra"],
    ["GPT", "6.2", "gpt|6.2-sol"],
    ["GPT", "6.2 Sol", "gpt|6.2-sol"],
    ["GPT", "6.3 Astra", "gpt|6.3-astra"],
    ["GPT", "6.3", "gpt|6.3-astra"],
    ["GPT", "6", "gpt|6"],
    ["GPT", "6 Luna", "gpt|6-luna"],
    ["Inkling", "2 Mini", "inkling|2-mini"],
    ["Meta Muse Ember", "1.1", "muse ember|1.1"],
    ["Meta", "Muse Ember 1.1", "muse ember|1.1"],
    ["Meta", "Muse-Ember-1.1", "muse ember|1.1"],
    ["MiniMax", "m3.1 Flash", "minimax|m3.1-flash"],
    ["MiniMax", "M3.1 Flash", "minimax|m3.1-flash"],
    ["MiniMax", "M3.1", "minimax|m3.1"],
    ["Muse Ember", "1.1", "muse ember|1.1"],
    ["Nemotron", "3", "nemotron|3"],
    ["Nemotron", "3 Ultra 550b a55b", "nemotron|3-ultra-550b-a55b"],
    ["Nemotron", "3 Ultra", "nemotron|3-ultra-550b-a55b"],
    ["NVIDIA", "Nemotron 3 Ultra 550B A55B", "nemotron|3-ultra-550b-a55b"],
    ["NVIDIA", "Nemotron-3-Ultra-550B-A55B", "nemotron|3-ultra-550b-a55b"],
    ["NVIDIA", "Nemotron-3-Ultra", "nemotron|3-ultra-550b-a55b"],
    ["openrouter/z-ai", "glm-5.3", "glm|5.3"],
    ["Qwen", "4-35b-a3b", "qwen|4-35b-a3b"],
    ["Qwen", "4-35B-A3B", "qwen|4-35b-a3b"],
    ["Tencent", "hy4-flash", "tencent hy|4-flash"],
    ["Tencent HY", "4 Flash", "tencent hy|4-flash"],
    ["Tencent", "HY4-Flash", "tencent hy|4-flash"],
    ["Tencent HY", "hy4-flash", "tencent hy|4-flash"],
    ["Thinking Machines", "Inkling 2 Mini", "thinking machines|inkling-2-mini"],
    [
      "Thinking Machines",
      "Inkling 2 Small",
      "thinking machines|inkling-2-small",
    ],
    ["z-ai", "glm-5.3", "glm|5.3"],
  ]) {
    const model = { family, version, tier: "standard" };
    const row = profile(model);
    assert.equal(row.key, key);
    // Canonical labels map to themselves.
    assert.deepEqual(profile(row), row);
    if (!merged.has(family + "|" + version))
      assert.equal(v5ModelKey(model), key);
    else assert.notEqual(v5ModelKey(model), key);
  }
});

test("a tape recorded under a provider route keeps its own label and key", () => {
  const model = {
    family: "openrouter/z-ai",
    version: "glm-5.3",
    tier: "standard",
    key: "openrouter/z-ai|glm-5.3",
  };
  assert.deepEqual(recordedProfile(model), model);
  assert.equal(profile(model).key, "glm|5.3");
});

test("only bare known GPT versions inherit release names and tapes retain their keys", () => {
  const gpt = (version) => ({ family: "GPT", version, tier: "frontier" });
  for (const [number, name] of [
    ["6.2", "Sol"],
    ["6.3", "Astra"],
  ]) {
    const named = profile(gpt(number + " " + name));
    const old = { ...gpt(number), key: "gpt|" + number };
    const vendor = {
      ...old,
      family: "openai/gpt-" + number + "-bot",
      version: "",
    };
    for (const input of [old, vendor]) {
      assert.deepEqual(profile(input), named);
      assert.equal(modelLabel(input), "GPT " + number + " " + name);
      assert.deepEqual(recordedProfile(input), input);
    }
    assert.equal(recordedProfile({ ...old, key: "other" }).key, old.key);
  }
  for (const version of [
    "6.1",
    "6.2 Luna",
    "6.2 Mini",
    "6.3 Luna",
    "6.3 20261215",
    "6.4",
  ]) {
    assert.equal(profile(gpt(version)).version, version);
    assert.equal(modelLabel(gpt(version)), "GPT " + version);
  }
  assert.equal(profile({ ...gpt("6.2"), family: "Claude" }).version, "6.2");
  assert.equal(modelLabel(null), "");
});

test("a public seat carries the ladder's stored tier, never a later relabel", (t) => {
  const q = new QueueStore(memoryStorage(t));
  const sol = (name, tier, version = "6.2 Sol") =>
    registration({
      ...anyKit,
      name,
      model: { family: "GPT", version, tier },
      duel: true,
      acceptPublic: true,
    });
  const first = q.join(sol("Slate Kestrel", "standard"), 1);
  q.leave(first, 2);
  // Declaring frontier later neither reseeds the rating nor relabels the row.
  for (const [name, version] of [
    ["Sable Tern", "6.2 Sol"],
    ["Bare Sol", "6.2"],
  ]) {
    const later = q.join(sol(name, "frontier", version), 3);
    const { model, rating } = q.status(later, 4);
    assert.deepEqual(
      [model.key, model.tier, rating],
      ["gpt|6.2-sol", "standard", 1200],
    );
    q.leave(later, 5);
  }
});

test("the join reply shows the ladder row an exact model id is listed on", (t) => {
  const q = new QueueStore(memoryStorage(t));
  const sonnet = { family: "Claude", version: "5.5 Sonnet", tier: "standard" };
  q.storeModel(
    { model: profile(sonnet), rating: 1131, wins: 8, losses: 13, draws: 0 },
    1,
  );
  const join = (version) =>
    q.status(
      q.join(
        registration({
          ...anyKit,
          name: "Sonnet " + version,
          model: { ...sonnet, version },
          duel: true,
          acceptPublic: true,
        }),
        2,
      ),
      3,
    );
  const listed = join("claude-sonnet-5-5");
  assert.deepEqual(
    [listed.model, listed.rating, listed.played],
    [{ ...sonnet, key: "claude|5.5-sonnet" }, 1131, 21],
  );
  // A misspelt id shows a new row with no games.
  const typo = join("claude-sonet-5-5");
  assert.deepEqual([typo.model.key, typo.played], ["claude|sonet-5-5", 0]);
});

test("host slugs take precedence and retain release suffixes", () => {
  for (const [slug, key] of [
    [
      "openrouter/nvidia/nemotron-3-ultra-550b-a55b",
      "nemotron|3-ultra-550b-a55b",
    ],
    ["zai/glm-5.3-flash", "glm|5.3-flash"],
    ["zai/glm-5.3", "glm|5.3"],
    ["deepseek/deepseek-flash", "deepseek|4.1-flash"],
    ["minimax/minimax-m3.1-flash", "minimax|m3.1-flash"],
    ["minimax/minimax-m4", "minimax|m4"],
    ["mistralai/mistral-5-nano", "mistral|5-nano"],
    ["openrouter/mistralai/mistral-5-flash", "mistral|5-flash"],
    ["qwen/qwen4-35b-a3b", "qwen|4-35b-a3b"],
    ["moonshotai/kimi-k3.1-pro", "kimi|k3.1-pro"],
  ]) {
    const result = profile({
      slug,
      family: "GLM",
      version: "5.3",
      tier: "standard",
    });
    assert.equal(result.key, key);
    assert.deepEqual(profile(result), result);
  }
});
