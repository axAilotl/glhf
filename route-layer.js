// Movement previews use the destinations supplied by the simulation. The same
// layer works with local state and with an authoritative multiplayer room.
import * as T from "three";
import { ChevronsRight, Footprints } from "lucide";
import { floorOf, same } from "./board.js";
import { icon, safe } from "./ui.js";
import "./routes.css";

const plane = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const paints = new Map();
function paint(kind) {
  if (paints.has(kind)) return paints.get(kind);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext("2d");
  const sprint = kind === "sprint";
  const target = kind === "target";
  const color = target ? "#e42a10" : sprint ? "#7313bd" : "#006d91";
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.28;
  ctx.fillRect(3, 3, 90, 90);
  if (sprint) {
    ctx.globalAlpha = 0.65;
    for (let i = -96; i < 96; i += 24) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 11, 0);
      ctx.lineTo(i + 107, 96);
      ctx.lineTo(i + 96, 96);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = 9;
  ctx.strokeStyle = color;
  ctx.strokeRect(6, 6, 84, 84);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "white";
  ctx.strokeRect(12, 12, 72, 72);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const material = new T.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
  });
  paints.set(kind, material);
  return material;
}

// Shared geometry/materials are instanced with the rest of the board.
export function markTile(parent, kind, x = 0, z = 0, height = 0.045) {
  const tile = new T.Mesh(plane, paint(kind));
  tile.position.set(x, height, z);
  parent.add(tile);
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
    cost + (cost === 1 ? " step" : " steps"),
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
