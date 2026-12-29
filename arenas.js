import { scenarioMap } from "./modes/maps.js";
import { isScenario, scenarios } from "./modes/scenarios.js";
import {
  modes as foundryModes,
  genres as foundryGenres,
} from "./foundry/recipes.js";
export const matchGenres = {
  ...foundryGenres,
  drill: "Extraction",
  flights: "Scheduled deliveries",
  overtime: "Wave survival",
  rumble: "Free for all",
};
export const matchModes = { ...foundryModes, ...scenarios };
import { generate, canonicalize } from "./foundry/generate.js";
import { validateShape } from "./foundry/validate.js";
import { draft } from "./foundry/draft.js";
import {
  generator,
  optionsFor,
  recipes,
  requestedMovement,
  starter,
} from "./foundry/recipes.js";
import { clockOf } from "./arena-clock.js";
import { priceArena } from "./route-budget.js";
import { placeReturns } from "./foundry/returns.js";
export {
  generator,
  newMap,
  recipes,
  modes,
  sizes,
  themes,
} from "./foundry/recipes.js";

export function normalizeArena(board) {
  if (isScenario(board?.mode)) return scenarioMap(board, makeArena);
  const b = validateShape(board);
  const { roundCap, price, schedule } = priceArena(b);
  const returns = placeReturns(b);
  return canonicalize({
    ...b,
    roundCap,
    price,
    schedule,
    ...(returns && { returns }),
  });
}

// Last Bus and the seed 1 presets have one generator. Everything else follows
// the version asked for, and a locked reroll follows the board it started from.
function currentPlan(spec, version = 2) {
  if (!Number.isInteger(version) || version < 0 || version > generator)
    throw Error("Choose a generator version from 2 to " + generator + ".");
  if (spec.mode === "escort" || starter(spec)) return 0;
  const since = Math.max(version, recipes[spec.recipe].since ?? 0);
  return since >= 3 ? since : 0;
}

// `generatorVersion` picks the generator. Leave it out for the original.
export function makeArena(options = {}) {
  if (isScenario(options?.mode)) return scenarioMap(options, makeArena);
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
  const version = currentPlan(spec, (base ?? options).generatorVersion);
  // A locked reroll also keeps the pace its base was made for.
  spec.movementVersion =
    base?.movementVersion ?? requestedMovement({ ...options, ...spec });
  // And its clock, which a board from before clock versions does not name.
  const { clockVersion } = base ?? options;
  Object.assign(spec, clockOf({ mode: spec.mode, clockVersion }));
  const build = version ? draft : generate;
  // These versions pick a theme to suit the layout when none is named.
  if (build === draft && !options.theme) delete spec.theme;
  for (let attempt = 0; attempt < 32; attempt++) {
    try {
      return normalizeArena(build({ ...spec, base }, attempt, version));
    } catch (e) {
      last = e;
      // A failure at a locked landing can still originate in the approach
      // from a neighbouring room. Give those approaches a chance to refit.
    }
  }
  if (base) last.message = "Locked room conflict. " + last.message;
  throw last;
}
