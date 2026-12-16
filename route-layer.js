// Movement previews use the destinations supplied by the simulation. The same
// layer works with local state and with an authoritative multiplayer room.
import * as T from "three";
import { ChevronsRight, Footprints } from "lucide";
import { floorOf, same } from "./board.js";
import { markTile, plane } from "./tile-paint.js";
import { icon, safe } from "./ui.js";
import "./routes.css";

// What a shell aimed here would hit, with the damage on every tile.
// `shown` and `level` are the same as for a path below.
export function drawBlast(group, tiles, shown, level = () => 0) {
  group.clear();
  for (const [i, { at, damage }] of tiles.entries())
    if (shown(at))
      markTile(
        group,
        (i ? "damage " : "core ") + damage,
        at[0],
        at[1],
        level(at) + 0.17,
      );
  for (const tile of group.children) tile.renderOrder = 20;
}
const pen = (color) =>
  new T.MeshBasicMaterial({
    color,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
const dark = pen(0x161c30),
  light = pen(0xffffff),
  tail = pen(0xffcf2e);
const circle = new T.CircleGeometry(0.5, 24).rotateX(-Math.PI / 2);

// `shown` says whether a tile's floor is in view and `level` how high it sits.
export function drawPath(group, origin, route, shown, level = () => 0) {
  group.clear();
  if (!route) return;
  let height = 0;
  function add(shape, ink, x, y, w, h, order) {
    const marker = new T.Mesh(shape, ink);
    marker.position.set(x, height + 0.16, y);
    marker.scale.set(w, 1, h);
    marker.renderOrder = 20 + order;
    group.add(marker);
  }
  let prev = origin;
  for (const p of route.path) {
    if (shown(p)) {
      height = level(p);
      const [x, y] = p,
        dx = Math.abs(x - prev[0]),
        dy = Math.abs(y - prev[1]);
      if (floorOf(prev) === floorOf(p) && dx + dy === 1) {
        for (const [i, width] of [0.22, 0.1].entries())
          add(
            plane,
            i ? light : dark,
            (x + prev[0]) / 2,
            (y + prev[1]) / 2,
            dx || width,
            dy || width,
            i,
          );
      }
      const size = same(p, route.to) ? 0.64 : 0.32;
      add(circle, dark, x, y, size, size, 2);
      add(circle, light, x, y, size - 0.13, size - 0.13, 3);
      if (size > 0.5) add(circle, dark, x, y, 0.23, 0.23, 4);
    }
    prev = p;
  }
  // Small gold dots trace the final worker around corners and across decks.
  for (const row of route.tailPath ?? []) {
    const p = row.at(-1);
    if (!p || !shown(p)) continue;
    height = level(p);
    add(circle, tail, p[0], p[1], 0.16, 0.16, 5);
  }
  for (const p of route.tail ?? []) {
    if (!shown(p)) continue;
    height = level(p);
    add(circle, dark, p[0], p[1], 0.5, 0.5, 5);
    add(circle, tail, p[0], p[1], 0.34, 0.34, 6);
  }
}
const count = (n, unit) => n + " " + unit + (n === 1 ? "" : "s");
export function routeText(s, r) {
  const levels = [floorOf(s.pos)];
  for (const p of r.path)
    if (levels.at(-1) !== floorOf(p)) levels.push(floorOf(p));
  const action = r.sprint
    ? s.sprintLeft
      ? "already paid"
      : "spend action"
    : r.actionsLeft
      ? "keep action"
      : "action spent";
  const cost = r.cost ?? r.steps.length;
  const detail = [
    (r.sprint ? "Sprint" : "Walk") + " · " + action,
    count(r.steps.length, "step"),
    cost === r.steps.length ? "" : count(cost, "move") + " over rubble",
    levels.length > 1 ? levels.map((z) => "L" + z).join(" → ") : "",
    r.movesLeft +
      (r.sprintLeft ? " + " + r.sprintLeft + " sprint" : "") +
      " left",
    r.tail?.length
      ? "Tail → " +
        r.tail.map((p) => "L" + floorOf(p) + " " + p.slice(0, 2)).join(" / ")
      : "",
    r.split?.length ? "Parks " + r.split.join(", ") : "",
    r.fallDamage != null
      ? (r.fallDamage ? "Fall −1 HP" : "Safe drop") +
        (r.wouldDisable ? " · DISABLED on landing" : "")
      : r.stop?.replaceAll("_", " "),
  ];
  return detail.filter(Boolean).join(" · ");
}
export function routeKey(s) {
  const paid = s.sprintLeft > 0;
  const available = paid || (!s.sprintReason && s.actionsLeft);
  return `<div class="route-legend">
   <span class="walk-key">${icon(Footprints)}Walk · ${s.movesLeft}</span>
   ${s.sprintEnabled ? `<span class="sprint-key ${available ? "" : "blocked"}">${icon(ChevronsRight)}Sprint · ${paid ? s.sprintLeft + " left" : available ? "+2 for 1 action" : safe(s.sprintReason || "Action spent")}</span>` : ""}
  </div>`;
}

// One tab stop for the board. Left/right inspect each legal destination on
// the viewed deck and Enter commits it without trapping Tab or remapping WASD.
export function keyboardRoutes(button, routes, preview, commit) {
  let i = 0;
  button.disabled = !routes.length;
  button.dataset.routeControl = "";
  button.title = "Preview routes with ← and →. Press Enter to move.";
  button.onfocus = () => preview(routes[i]);
  button.onblur = () => preview(null);
  button.onkeydown = (e) => {
    if (!["ArrowLeft", "ArrowRight", "Enter", " "].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Enter" || e.key === " ") {
      if (!e.repeat) commit(routes[i]);
      return;
    }
    i = (i + routes.length + (e.key === "ArrowLeft" ? -1 : 1)) % routes.length;
    preview(routes[i]);
  };
  button.onclick = () => {
    button.focus();
    i = (i + 1) % routes.length;
    preview(routes[i]);
  };
}
