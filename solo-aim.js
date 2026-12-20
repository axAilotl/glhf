import { floorOf, same } from "./board.js";
import { soloSpecials } from "./catalog.js";
import { surface, unitAt } from "./units.js";
import { soloTargets } from "./interactions.js";
import { boardTargets, pushLabel } from "./board-targets.js";
import { $, safe } from "./ui.js";

export function soloChoices(s, aim) {
  const units = [
    ...s.workers.map((pos) => ({ pos })),
    ...s.visitors.map((pos) => ({ pos })),
    ...(s.drones ?? []),
    s.double,
  ].filter(Boolean);
  return boardTargets(s, { targets: soloTargets(s) }, units, aim);
}

function actionLabel(s, key) {
  if (key === "gear") return s.gear;
  if (key === "use")
    return s.gear === "Forklift" ? (s.carry ? "Drop" : "Lift") : s.gear;
  if (key === "special") return soloSpecials[s.bot].title;
  return key[0].toUpperCase() + key.slice(1);
}
export function targetLabel(s, { action, at }, detail) {
  const landing = surface(s, at);
  const unit = unitAt(s, landing);
  const crate = s.crates.findIndex((p) => same(p, landing));
  const hp = unit?.unit.hp;
  return [
    actionLabel(s, action),
    !same(at, landing) && "↓ L0",
    action === "throw" && unit && pushLabel(s, s.pos, landing),
    detail || (unit && unit.kind + (hp ? " · " + hp + " HP" : "")),
    !detail && crate >= 0 && "Crate · " + s.crateHP[crate] + " HP",
    action === "throw" &&
      s.throwDamage > 0 &&
      (unit ? "both" : "passenger") + " −" + s.throwDamage + " HP",
  ]
    .filter(Boolean)
    .join(" · ");
}

// The list is a keyboard alternative. Pointer users stay on the board.
export function aimPanel(s, aim, choices, select, cancel) {
  const panel = $("#solo-aim");
  if (!panel) return;
  panel.replaceChildren();
  for (const b of document.querySelectorAll("[data-action]"))
    if (b.dataset.action === aim) b.setAttribute("aria-pressed", "true");
    else b.removeAttribute("aria-pressed");
  for (const b of document.querySelectorAll("[data-floor-view]")) {
    const n = choices.filter(
      ({ at }) => floorOf(at) === Number(b.dataset.floorView),
    ).length;
    b.querySelector("small")?.remove();
    if (aim && n) b.insertAdjacentHTML("beforeend", `<small> · ${n}</small>`);
  }
  if (!aim) return;
  panel.innerHTML = `<b>${safe(actionLabel(s, aim))} · Pick a red tile</b>
    <select aria-label="Choose target"><option value="">${choices.length} targets</option>
      ${choices.map((c, i) => `<option value="${i}">L${floorOf(c.at)} · ${c.at.slice(0, 2)} · ${safe(targetLabel(s, c))}</option>`).join("")}
    </select><button id="cancel-aim">Cancel</button>`;
  $("#cancel-aim").onclick = cancel;
  panel.querySelector("select").onchange = (e) => {
    if (e.target.value) select(choices[Number(e.target.value)]);
  };
}
