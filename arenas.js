import { generate, canonicalize } from "./foundry/generate.js";
import { validateShape } from "./foundry/validate.js";
import { draft } from "./foundry/draft.js";
import { generator, optionsFor, recipes, starter } from "./foundry/recipes.js";
import { priceArena } from "./route-budget.js";
export { generator, recipes, modes, sizes, themes } from "./foundry/recipes.js";

export function normalizeArena(board) {
  const b = validateShape(board);
  const { roundCap, price, schedule } = priceArena(b);
  return canonicalize({ ...b, roundCap, price, schedule });
}

// Last Bus and the seed 1 presets have one generator. Everything else follows
// the version asked for, and a locked reroll follows the board it started from.
function currentPlan(spec, version = 2) {
  if (!Number.isInteger(version) || version < 0 || version > generator)
    throw Error("Choose generator version 2 or " + generator + ".");
  if (spec.mode === "escort" || starter(spec)) return false;
  return Math.max(version, recipes[spec.recipe].since ?? 0) >= 3;
}

// `generatorVersion` picks the generator. Leave it out for the original.
export function makeArena(options = {}) {
  const spec = optionsFor(options);
  let base, last;
  if (spec.locks.length) {
    try {
      base = validateShape(options.base);
      if (
        base.recipe !== spec.recipe ||
        base.width !== spec.width ||
        base.mode !== spec.mode
      )
        throw Error("Keep the original recipe, mode and size.");
    } catch (e) {
      e.message = "Locked room conflict. " + e.message;
      throw e;
    }
  }
  const build = currentPlan(spec, (base ?? options).generatorVersion)
    ? draft
    : generate;
  // The current generator picks a theme to suit the layout when none is named.
  if (build === draft && !options.theme) delete spec.theme;
  for (let attempt = 0; attempt < 32; attempt++) {
    try {
      return normalizeArena(build({ ...spec, base }, attempt));
    } catch (e) {
      last = e;
      // A failure at a locked landing can still originate in the approach
      // from a neighbouring room. Give those approaches a chance to refit.
    }
  }
  if (base) last.message = "Locked room conflict. " + last.message;
  throw last;
}
