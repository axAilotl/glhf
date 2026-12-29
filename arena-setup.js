import { isCoop, isRumble, isScenario } from "./modes/scenarios.js";
import { makeArena, newMap, normalizeArena, recipes } from "./arenas.js";
import { defaultRecipe } from "./foundry/recipes.js";
import { footprintFor, formatProblem, teamSizeOf } from "./roster.js";

export function arenaRecipes(mode) {
  return Object.fromEntries(
    Object.entries(recipes)
      .filter(([, recipe]) => recipe.modes.includes(mode))
      .map(([id, recipe]) => [id, recipe.title]),
  );
}

export function presetArena(mode, teamSize, recipe = defaultRecipe[mode]) {
  if (isScenario(mode))
    return makeArena({ mode, recipe, size: footprintFor(mode, teamSize) });
  const { size } = recipes[recipe];
  return makeArena(
    newMap({
      mode,
      recipe,
      size: teamSize === 3 && size === "compact" ? "large" : size,
    }),
  );
}

// Repainting a hand-edited board must not re-roll its geometry. Room locks
// refer to a specific footprint, so carry them only across compatible rolls.
export function changeArena(board, key, value) {
  if (key === "theme") return normalizeArena({ ...board, theme: value });
  const { mode, recipe, density, seed, size, theme } = board;
  const keep = key === "seed" || key === "density";
  return makeArena(
    newMap({
      mode,
      recipe,
      density,
      seed,
      size,
      theme,
      [key]: value,
      ...(keep && { base: board, locks: board.locks }),
    }),
  );
}

// Never silently replace an imported map or a hand-built layout when the
// host changes team size. The size picker can explicitly rebuild it.
export function boardForFormat(board, teamSize, edited) {
  // A rumble moves to the footprint that suits its players, up or down.
  if (isRumble(board.mode)) {
    if (edited) return board;
    const size = footprintFor(board.mode, teamSize);
    return board.size === size ? board : changeArena(board, "size", size);
  }
  return teamSize === 3 &&
    formatProblem(board, teamSize) &&
    !edited &&
    !board.locks.length
    ? changeArena(board, "size", "large")
    : board;
}

// Keep the chosen format across map changes. The lobby explains a 3v3 that
// needs a bigger map. A duel or a co-op map falls back to its own roster.
export const sizeOn = (board, teamSize) =>
  (teamSize === 3 && !isCoop(board.mode)) ||
  isRumble(board.mode) ||
  !formatProblem(board, teamSize)
    ? teamSize
    : teamSizeOf({ board });
