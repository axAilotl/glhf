import { generate, canonicalize } from "./foundry/generate.js";
import { validateShape } from "./foundry/validate.js";
import { optionsFor, roomId } from "./foundry/recipes.js";
import { priceArena } from "./route-budget.js";
export { recipes, modes, sizes, themes } from "./foundry/recipes.js";

export function normalizeArena(board) {
  const b = validateShape(board);
  const { roundCap, price, schedule } = priceArena(b);
  return canonicalize({ ...b, roundCap, price, schedule });
}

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
  for (let attempt = 0; attempt < 32; attempt++) {
    try {
      return normalizeArena(generate({ ...spec, base }, attempt));
    } catch (e) {
      last = e;
      if (base && e.at && spec.locks.includes(roomId(base, e.at))) {
        e.message = "Locked room conflict. " + e.message;
        throw e;
      }
    }
  }
  if (base) last.message = "Locked room conflict. " + last.message;
  throw last;
}
