import { goals } from "./game.js";
import { modes } from "./foundry/recipes.js";
import { $ } from "./ui.js";

const names = {
  hill: "King of the Hill",
  ctf: "Capture the Flag",
  dom: "Domination",
  escort: "Escort",
};
export function replayFilters(apply) {
  const players = $("#players"),
    mode = $("#mode"),
    family = $("#family");
  const clear = $("#clear-filters");
  const controls = { players, mode, family };
  let families = [];

  function group(label, entries) {
    const node = document.createElement("optgroup");
    node.label = label;
    for (const [key, text] of entries) node.append(new Option(text, key));
    mode.append(node);
  }
  function choices(selected, model) {
    mode.replaceChildren(new Option("All game modes", ""));
    if (players.value !== "multi")
      group(
        "Single player",
        goals.map((g) => [g, g]),
      );
    if (players.value !== "solo")
      group(
        "Multiplayer",
        Object.entries(modes).map(([key, title]) => [
          key,
          names[key] + " · " + title,
        ]),
      );
    mode.value = selected;
    if (!mode.value) mode.value = "";
    family.disabled = players.value === "solo" || goals.includes(mode.value);
    updateFamilies(families, family.disabled ? "" : model);
    clear.hidden =
      !Object.values(controls).some((el) => el.value) &&
      $("#sort").value === "new" &&
      !$("#query").value.trim();
  }
  function updateFamilies(list, selected = family.value) {
    families = list;
    const options =
      selected && !list.includes(selected) ? [selected, ...list] : list;
    family.replaceChildren(
      new Option("All model families", ""),
      ...options.map((f) => new Option(f, f)),
    );
    family.value = selected;
  }
  function restore(params) {
    players.value = params.get("players") || "";
    if (!players.value) players.value = "";
    choices(params.get("mode") || "", params.get("family") || "");
  }
  function write(params) {
    for (const [key, control] of Object.entries(controls))
      if (control.value) params.set(key, control.value);
  }
  for (const control of Object.values(controls))
    control.onchange = () => {
      choices(mode.value, family.value);
      apply();
    };
  clear.onclick = () => {
    $("#query").value = "";
    $("#sort").value = "new";
    restore(new URLSearchParams());
    apply();
  };
  return {
    restore,
    write,
    updateFamilies,
    active: () => Object.values(controls).some((el) => el.value),
  };
}
