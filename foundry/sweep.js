import assert from "node:assert/strict";
import { makeArena, normalizeArena, recipes } from "../arenas.js";

// Reproducible compact/large, all densities, every declared overlay.
// Accepted maps must round-trip through the same gate used on public import.
export function sweep(recipe, mode, count) {
  const result = { accepted: 0, repaired: 0, refused: 0 };
  for (let seed = 0; seed < count; seed++) {
    const opts = {
      recipe,
      mode,
      seed,
      size: seed % 2 ? "large" : "compact",
      density: ["light", "normal", "dense"][seed % 3],
    };
    let b;
    try {
      b = makeArena(opts);
    } catch (e) {
      console.warn(recipe, mode, "seed", seed, e.message);
      result.refused++;
      continue;
    }
    const key = b.attempt ? "repaired" : "accepted";
    result[key]++;
    assert.ok(b.attempt < 32);
    assert.deepEqual(
      normalizeArena(JSON.parse(JSON.stringify(b))),
      b,
      JSON.stringify(opts),
    );
  }
  return result;
}

export const overlays = Object.entries(recipes).flatMap(([recipe, r]) =>
  r.modes.map((mode) => [recipe, mode]),
);
