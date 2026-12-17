import test from "node:test";
import assert from "node:assert/strict";
import {
  profile,
  recordedProfile,
  startingRating,
  updateRatings,
} from "./ladder.js";
import { modelLabel } from "./arena-public.js";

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
    [name("DeepSeek", "4.1 Flash"), name("deepseek/deepseek-4.1-flash")],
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
    [name("Amazon", "Ergo 1.0"), name("openrouter/amazon/ergo-1.0")],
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
    name("DeepSeek", "Flash"),
    name("DeepSeek", "4.1 Flash"),
    name("MiniMax", "M3.1"),
    name("MiniMax", "M3.1 Flash"),
    name("Nemotron", "3 Ultra"),
    name("NVIDIA", "Nemotron-3-Ultra-550B-A55B"),
    // A family without a model name stays apart from a named one.
    name("Amazon", "1.0"),
    name("Amazon", "Ergo 1.0"),
    name("Meta", "Muse-Spark-1.1"),
    name("Meta", "Muse-Ember-1.1"),
  ];
  assert.equal(new Set(distinct.map((m) => m.key)).size, distinct.length);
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
