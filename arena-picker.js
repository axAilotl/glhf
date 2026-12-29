import { isRumble, isScenario, rumbleRoom } from "./modes/scenarios.js";
import { $, toast, icon } from "./ui.js";
import { RotateCcw } from "lucide";
import { normalizeArena, recipes } from "./arenas.js";
import { sizeTitles } from "./foundry/recipes.js";
import { formatProblem, teamSizeOf } from "./roster.js";
import { savedArenas } from "./foundry.js";
import {
  arenaRecipes,
  boardForFormat,
  changeArena,
  presetArena,
} from "./arena-setup.js";
import {
  bindSeed,
  seedForm,
  covers,
  mapField,
  themeField,
} from "./setup-map.js";

const footprints = Object.fromEntries(
  Object.entries(sizeTitles).map(([id, size]) => [
    id,
    `${id[0].toUpperCase() + id.slice(1)} · ${size}`,
  ]),
);

export function arenaPicker({ board, teamSize, customBoard }, select) {
  const { mode, recipe, size, density, seed } = board;
  const scenario = isScenario(mode);
  const choices =
    mode === "overtime" ? arenaRecipes("hill") : arenaRecipes(mode);
  const converted = !scenario && !Object.hasOwn(choices, recipe);
  const saved = savedArenas().filter((b) => b?.mode === mode);
  const labels = Object.fromEntries(
    saved.map((b, i) => ["saved-" + i, b.title]),
  );
  const html = `<div class="arena-picker">
    <div class="map-fields">
      ${scenario && mode !== "overtime" ? "" : mapField("recipe", "Recipe", converted ? { [recipe]: recipes[recipe].title + " (converted)", ...choices } : choices, recipe)}
      ${mapField("size", "Map size", footprints, size, converted)}
      ${themeField(board)}
      ${scenario && mode !== "overtime" ? "" : mapField("density", "Cover", covers, density, converted)}
    </div>
    ${seedForm(seed, converted)}
    ${converted ? "<p>Choose a compatible recipe to generate new layouts.</p>" : ""}
    ${customBoard && !converted ? "<p>Theme keeps the tiles. Changing the recipe, size or cover rebuilds the layout.</p>" : ""}
    ${board.locks.length ? "<p>New layout keeps locked rooms. Changing size or recipe clears locks.</p>" : ""}
    ${saved.length ? `<div class="map-fields saved-arenas">${mapField("saved", "Saved maps", { "": "Load map…", ...labels }, "")}</div>` : ""}
  </div>`;

  function bind() {
    const choose = (build, n = teamSize, manual = false) => {
      try {
        const next = build();
        select(next, n, manual);
        if (
          n === 1 &&
          !isScenario(next.mode) &&
          next.mode !== "escort" &&
          formatProblem(next, n)
        )
          toast("Switched to 2v2. Duels use compact Packing Slip.");
      } catch (e) {
        toast(e.message);
        for (const field of ["recipe", "size", "density", "theme", "saved"]) {
          const input = $("#quick-" + field);
          if (input) input.value = board[field] ?? "";
        }
      }
    };
    if (isRumble(mode)) {
      for (const option of $("#quick-size").options)
        option.disabled = rumbleRoom[option.value] < teamSize;
    } else if (scenario || (teamSize === 3 && size !== "compact"))
      $('#quick-size option[value="compact"]').disabled = true;
    for (const key of ["recipe", "size", "density", "theme"])
      if ($("#quick-" + key))
        $("#quick-" + key).onchange = (e) =>
          choose(
            () => changeArena(board, key, e.target.value),
            teamSize,
            customBoard && key === "theme",
          );
    bindSeed(seed, (value) => choose(() => changeArena(board, "seed", value)));
    if (saved.length)
      $("#quick-saved").onchange = (e) => {
        const ref = e.target.value;
        if (ref)
          choose(
            () => normalizeArena(saved[Number(ref.slice(6))]),
            teamSize,
            true,
          );
      };
    $("#arena-preset").onclick = () =>
      choose(() => presetArena(mode, teamSize, converted ? undefined : recipe));
    for (const button of document.querySelectorAll("[data-mode]"))
      button.onclick = () => {
        const next = button.dataset.mode;
        if (next === mode) return;
        // A rumble counts players, every other mode a side. Neither number means
        // anything in the other.
        const n =
          isRumble(next) || isRumble(mode)
            ? teamSizeOf({ mode: next })
            : teamSize;
        choose(() => presetArena(next, n), n);
      };
    for (const button of document.querySelectorAll("[data-format]"))
      button.onclick = () => {
        const n = Number(button.dataset.format);
        choose(() => boardForFormat(board, n, customBoard), n, customBoard);
      };
    if ($("#player-count"))
      $("#player-count").onchange = (e) => {
        const n = Number(e.target.value);
        choose(() => boardForFormat(board, n, customBoard), n, customBoard);
      };
    if ($("#use-room"))
      $("#use-room").onclick = () =>
        choose(() => boardForFormat(board, teamSize));
    if ($("#use-large"))
      $("#use-large").onclick = () =>
        choose(() =>
          converted
            ? presetArena(mode, teamSize)
            : changeArena(board, "size", "large"),
        );
  }
  const preset = `<button class="textbtn" id="arena-preset">${icon(RotateCcw)} Load preset</button>`;
  return { html, preset, bind };
}
