import assert from "node:assert/strict";
import { makeArena, normalizeArena, recipes, sizes } from "../arenas.js";

// Reproducible seeds over every declared overlay, footprint and density.
// Accepted maps must round-trip through the same gate used on public import.
export function sweep(recipe, mode, size, count) {
  const result = { accepted: 0, repaired: 0, refused: 0, caps: {} };
  let slowest = 0,
    total = 0;
  for (let seed = 0; seed < count; seed++) {
    const opts = {
      recipe,
      mode,
      seed,
      size,
      density: ["light", "normal", "dense"][seed % 3],
    };
    let b;
    const began = performance.now();
    try {
      b = makeArena(opts);
    } catch (e) {
      console.warn(recipe, mode, size, "seed", seed, e.message);
      result.refused++;
      continue;
    } finally {
      const spent = performance.now() - began;
      total += spent;
      slowest = Math.max(slowest, spent);
    }
    const key = b.attempt ? "repaired" : "accepted";
    result[key]++;
    result.caps[b.roundCap] = (result.caps[b.roundCap] ?? 0) + 1;
    assert.ok(b.attempt < 32);
    assert.deepEqual(
      normalizeArena(JSON.parse(JSON.stringify(b))),
      b,
      JSON.stringify(opts),
    );
  }
  result.meanMs = Math.round((total / count) * 10) / 10;
  result.slowestMs = Math.round(slowest);
  return result;
}

export const overlays = Object.entries(recipes).flatMap(([recipe, r]) =>
  r.modes.flatMap((mode) =>
    Object.keys(sizes).map((size) => [recipe, mode, size]),
  ),
);
