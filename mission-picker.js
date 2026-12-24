import { ChevronRight } from "lucide";
import { stages } from "./board.js";
import { mapIdentity, savedMap } from "./map-library.js";
import { generateMission } from "./mission-generator.js";
import {
  bindSeed,
  covers,
  drawSketch,
  mapField,
  seedForm,
  sketch,
  themeField,
} from "./setup-map.js";
import { $, icon, safe, toast } from "./ui.js";

// The room stores the actual tiles. Only keep a generation hint while those
// tiles still match: another player can replace a board during setup.
const rollKey = "glhf-quick-mission";
function readRoll() {
  try {
    const options = JSON.parse(localStorage.getItem(rollKey));
    if (options)
      return { ...options, map: mapIdentity(generateMission(options)) };
  } catch {
    // Setup can still use the stored tiles if the generator or storage changed.
  }
}
let lastRoll = readRoll();

export function missionPicker(s, change) {
  const plan = lastRoll?.map === mapIdentity(s) ? lastRoll : undefined;
  const title =
    stages[s.layout]?.title ??
    savedMap(s)?.title ??
    (plan ? "Generated delivery" : "Custom delivery");
  const html = `<div class="mission-sketch">
    ${sketch(s)}
    <button id="map" title="Choose a stage">
      <div><small><span>${s.layout}</span> · ${s.width} × ${s.height}</small><strong>${safe(title)}</strong></div>
      ${icon(ChevronRight)}
    </button>
  </div>
  <div class="map-fields mission-fields">
    ${themeField(s)}
    ${mapField("floors", "Floors", { 1: "One", 2: "Two" }, s.floors)}
    ${mapField("density", "Cover", plan ? covers : { "": "As built", ...covers }, plan?.density ?? "")}
  </div>
  ${seedForm(plan?.seed)}`;

  function bind() {
    drawSketch(s);
    function roll(seed) {
      const options = {
        seed,
        theme: $("#quick-theme").value,
        floors: Number($("#quick-floors").value),
        density: $("#quick-density").value || "normal",
      };
      const board = generateMission(options);
      lastRoll = { ...options, map: mapIdentity(board) };
      try {
        localStorage.setItem(rollKey, JSON.stringify(options));
      } catch {
        // Keep the seed available for this visit.
      }
      change({ ...board, count: Math.min(s.count, board.spawns.length) });
    }
    bindSeed(plan?.seed, roll);
    for (const key of ["theme", "floors", "density"])
      $("#quick-" + key).onchange = (e) => {
        try {
          if (!plan && key === "theme")
            change({ layout: "Custom", theme: e.target.value });
          else
            roll(plan?.seed ?? crypto.getRandomValues(new Uint32Array(1))[0]);
        } catch (error) {
          e.target.value = s[key] ?? plan?.density ?? "";
          toast(error.message);
        }
      };
  }
  return { html, bind };
}
