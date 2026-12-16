import test from "node:test";
import assert from "node:assert/strict";
import { sweep, overlays } from "./foundry/sweep.js";

// npm test runs 50 per overlay and footprint. For the longer local pass:
// GLHF_SWEEP=1000 node --test foundry-seeds.test.js
const count = process.env.GLHF_SWEEP === "1000" ? 1000 : 50;
for (const [recipe, mode, size] of overlays)
  test(`Foundry · ${recipe}/${mode}/${size} · ${count} fixed seeds`, (t) => {
    const result = sweep(recipe, mode, size, count);
    t.diagnostic(JSON.stringify(result));
    assert.equal(result.refused, 0);
    assert.equal(result.accepted + result.repaired, count);
  });
