import test from "node:test";
import assert from "node:assert/strict";
import {
  profile,
  startingRating,
  selectMatch,
  updateRatings,
} from "./ladder.js";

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
