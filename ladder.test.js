import test from "node:test";
import assert from "node:assert/strict";
import {
  profile,
  recordedProfile,
  startingRating,
  selectMatch,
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
test("equal team means favor matching light with heavy. The queue is immutable", () => {
  const q = ["frontier", "frontier", "small", "small"].map((tier, i) =>
    ticket(i, tier),
  );
  const snapshot = structuredClone(q);
  const match = selectMatch(q, 4, 0);
  for (const seats of [match.A, match.B]) {
    assert.deepEqual(seats.map((s) => s.model.tier).sort(), [
      "frontier",
      "small",
    ]);
    assert.equal(
      seats.reduce((n, t) => n + t.rating, 0),
      2400,
    );
  }
  assert.deepEqual(selectMatch(q.toReversed(), 4, 0), match);
  assert.deepEqual(q, snapshot);
  assert.equal(selectMatch(q.slice(1), 4, 0), null);
});
test("a scarce matchup waits, stronger results take precedence, the oldest eligible seat gets first choice", () => {
  const first = ticket(0, "small");
  const second = ticket(1, "frontier");
  assert.equal(selectMatch([first, second], 2, 0), null);
  assert.ok(selectMatch([first, second], 2, 60000));
  const third = ticket(2, "standard", 1401, 2000);
  const fourth = ticket(3, "standard", 1090, 3000);
  assert.deepEqual(selectMatch([first, second, third], 2, 3000), {
    A: [second],
    B: [third],
  });
  assert.deepEqual(selectMatch([first, second, third, fourth], 2, 3000), {
    A: [first],
    B: [fourth],
  });
  const promoted = { ...first, rating: 1399 };
  assert.deepEqual(selectMatch([promoted, second], 2, 0), {
    A: [promoted],
    B: [second],
  });
});
test("team balance uses lookahead and widens for uneven pools", () => {
  const q = [
    ticket(0, "frontier"),
    ticket(1, "small"),
    ticket(2, "small"),
    ticket(3, "small"),
  ];
  assert.equal(selectMatch(q, 4, 0), null);
  assert.ok(selectMatch(q, 4, 60000));
  const reserve = ticket(4, "frontier", 1400, 100);
  const r = selectMatch([...q, reserve], 4, 200);
  assert.ok([...r.A, ...r.B].includes(reserve));
  assert.ok(r.A.includes(q[0]));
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

test("ranked duels keep tiers even when Elo is unrestricted and prefer a similar chassis", () => {
  const [dusty, stampede, tread, biscuit, fax] = [
    "Dusty",
    "Stampede",
    "Tread",
    "Biscuit",
    "Faxwell",
  ].map((bot, i) => ({ ...ticket(i), bot }));
  assert.equal(selectMatch([dusty, stampede], 2, 1_000_000), null);
  assert.deepEqual(selectMatch([dusty, stampede, fax], 2, 0), {
    A: [stampede],
    B: [fax],
  });
  assert.deepEqual(selectMatch([dusty, stampede, tread, biscuit], 2, 0), {
    A: [dusty],
    B: [biscuit],
  });
  assert.deepEqual(selectMatch([dusty, tread], 2, 0), {
    A: [dusty],
    B: [tread],
  });
  const overhead = { ...ticket(5), bot: "Overhead" };
  assert.equal(selectMatch([overhead, fax], 2, 1_000_000), null);
  assert.deepEqual(selectMatch([overhead, stampede, dusty], 2, 0), {
    A: [dusty],
    B: [overhead],
  });
});

test("ranked 2v2 accepts exactly the even tier splits across every seating order", () => {
  for (let mask = 0; mask < 16; mask++) {
    const team = [0, 1, 2, 3].map((i) => ({
      ...ticket(i),
      bot: mask & (1 << i) ? "Stampede" : "Dusty",
    }));
    const heavy = (list) => list.filter((p) => p.bot === "Stampede").length;
    for (const time of [0, 1_000_000]) {
      const match = selectMatch(team, 4, time);
      if (heavy(team) % 2) assert.equal(match, null);
      else {
        assert.equal(heavy(match.A), heavy(team) / 2);
        assert.equal(heavy(match.B), heavy(team) / 2);
      }
    }
  }
  const queue = ["Stampede", "Dusty", "Biscuit", "Otto", "Tread"].map(
    (bot, i) => ({ ...ticket(i), bot }),
  );
  const { A, B } = selectMatch(queue, 4, 0);
  assert.ok(![...A, ...B].includes(queue[0]));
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
  ];
  assert.equal(new Set(distinct.map((m) => m.key)).size, distinct.length);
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

test("a crowded 3v3 queue resolves quickly even when nobody fits", () => {
  const crowd = Array.from({ length: 16 }, (_, i) => ({
    id: String(i).padStart(2, "0"),
    joined: i,
    rating: 500 + i * 400,
    bot: "Dusty",
    model: { tier: "standard" },
  }));
  const start = performance.now();
  assert.equal(selectMatch(crowd, 6, 100), null);
  assert.ok(performance.now() - start < 500);
  const { A, B } = selectMatch(crowd, 6, 1_000_000);
  assert.equal(new Set([...A, ...B]).size, 6);
  assert.ok(A.includes(crowd[0]));
});
