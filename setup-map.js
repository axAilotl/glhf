import { Shuffle } from "lucide";
import { floorOf } from "./board.js";
import { previewBoard } from "./community-board.js";
import { mapThemes } from "./shared-map.js";
import { $, icon, safe, toast } from "./ui.js";
import "./setup-map.css";

export const covers = { light: "Light", normal: "Normal", dense: "Dense" };
export function mapField(key, label, values, selected, disabled = false) {
  return `<label>${label}<select id="quick-${key}" ${disabled ? "disabled" : ""}>${Object.entries(
    values,
  )
    .map(
      ([id, name]) =>
        `<option value="${id}" ${id === String(selected) ? "selected" : ""}>${safe(name)}</option>`,
    )
    .join("")}</select></label>`;
}
export const themeField = (board) =>
  mapField("theme", "Theme", mapThemes, board.theme);

export function seedForm(seed, disabled = false) {
  const off = disabled ? "disabled" : "";
  return `<form class="map-seed"><label>Seed<input type="number" id="quick-seed" min="0" max="4294967295" step="1" placeholder="Random" value="${seed ?? ""}" ${off}></label>
    <button id="roll-map" class="dark" ${off}>${icon(Shuffle)}<span>New layout</span></button></form>`;
}

export function bindSeed(seed, generate) {
  const field = $("#quick-seed");
  const edited = () => field.value !== "" && field.valueAsNumber !== seed;
  field.oninput = () => {
    $("#roll-map span").textContent = edited() ? "Use seed" : "New layout";
  };
  field.form.onsubmit = (event) => {
    event.preventDefault();
    const random = crypto.getRandomValues(new Uint32Array(1))[0];
    const next = edited()
      ? field.valueAsNumber
      : random === seed
        ? (random + 1) >>> 0
        : random;
    try {
      generate(next);
    } catch (e) {
      toast(e.message);
    }
  };
}

export function sketch(board) {
  const controls =
    board.floors === 2
      ? `<div class="sketch-floors" role="group" aria-label="Preview floor">${[
          0, 1,
        ]
          .map(
            (z) =>
              `<button type="button" data-sketch="${z}" aria-pressed="${z === floorOf(board.start)}">L${z}</button>`,
          )
          .join("")}</div>`
      : "";
  return `<canvas id="map-sketch" width="520" height="284" role="img"></canvas>${controls}`;
}
export function drawSketch(board) {
  const canvas = $("#map-sketch");
  const buttons = document.querySelectorAll("[data-sketch]");
  function draw(level) {
    for (const button of buttons)
      button.setAttribute(
        "aria-pressed",
        Number(button.dataset.sketch) === level,
      );
    canvas.setAttribute(
      "aria-label",
      `${mapThemes[board.theme]} map, level ${level}`,
    );
    canvas.width = 520;
    previewBoard(canvas, board, level);
  }
  for (const button of buttons)
    button.onclick = () => draw(Number(button.dataset.sketch));
  draw(floorOf(board.start));
}
