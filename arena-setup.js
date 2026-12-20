import { isScenario } from "./modes/scenarios.js";
import { generator, makeArena, normalizeArena, recipes } from "./arenas.js";
import { defaultRecipe } from "./foundry/recipes.js";
import { formatProblem } from "./roster.js";

export function arenaRecipes(mode) {
  return Object.fromEntries(
    Object.entries(recipes)
      .filter(([, recipe]) => recipe.modes.includes(mode))
      .map(([id, recipe]) => [id, recipe.title]),
  );
}

export function presetArena(mode, teamSize, recipe = defaultRecipe[mode]) {
  if (isScenario(mode)) return makeArena({ mode, recipe });
  const { size } = recipes[recipe];
  return makeArena({
    mode,
    recipe,
    size: teamSize === 3 && size === "compact" ? "large" : size,
    generatorVersion: generator,
  });
}

// Repainting a hand-edited board must not re-roll its geometry. Room locks
// refer to a specific footprint, so carry them only across compatible rolls.
export function changeArena(board, key, value) {
  if (key === "theme") return normalizeArena({ ...board, theme: value });
  const { mode, recipe, density, seed, size, theme } = board;
  const keep = key === "seed" || key === "density";
  return makeArena({
    mode,
    recipe,
    density,
    seed,
    size,
    theme,
    [key]: value,
    ...(keep && { base: board, locks: board.locks }),
    generatorVersion: generator,
  });
}

// Never silently replace an imported map or a hand-built layout when the
// host changes team size. The size picker can explicitly rebuild it.
export function boardForFormat(board, teamSize, edited) {
  return teamSize === 3 &&
    formatProblem(board, teamSize) &&
    !edited &&
    !board.locks.length
    ? changeArena(board, "size", "large")
    : board;
}
