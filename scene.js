import {
  inBounds,
  WIDTH,
  HEIGHT,
  CONNECTORS,
  floorOf,
  atFloor,
  same,
  has,
  connectorAt,
  canRide,
} from "./board.js";
import {
  connector,
  dropPin,
  landing,
  linkLabels,
  openClearance,
  upperRim,
} from "./decks.js";
import {
  BOTH,
  alphaSeal,
  coveredAbove,
  createFade,
  deckHits,
  fadedPiece,
  fadedTerrain,
  level,
  onDeck,
  paleShadow,
  pieceHit,
} from "./deck-fade.js";
import { boardGuide } from "./board-guide.js";
import {
  Bot,
  Copy,
  Flag,
  HardHat,
  Megaphone,
  Package,
  createElement,
} from "lucide";
import { aimedArea, soloChoices, targetLabel, aimPanel } from "./solo-aim.js";
import { toast } from "./ui.js";
import { tiers } from "./patrol.js";
import { boardOrbit } from "./orbit.js";
import {
  breakable,
  carton as crate,
  pickup,
  worker,
  picketer,
  healthBar,
} from "./pieces.js";
import { batchTerrain } from "./terrain-batch.js";
import { movementRoutes } from "./move-path.js";
import { blastTiles, greaseTiles } from "./blast.js";
import { markTile } from "./tile-paint.js";
import {
  drawBlast,
  drawPath,
  routeText,
  keyboardRoutes,
} from "./route-layer.js";
import { animateTurn, stopEffects } from "./motion.js";
import { bubbleShell, buildOf, slimeCoat } from "./gadget-models.js";
import { slimed } from "./slime-coat.js";
import { loosePositions } from "./units.js";
import {
  gadgetLayer,
  gadgetAt,
  effectLabel,
  carriedPiece,
} from "./gadget-layers.js";
import { bots, soloTools, landsSafely, soloSpecial } from "./catalog.js";
import { chassisLabel, customBots, isCustom } from "./drives.js";
import { specialKind } from "./mobility.js";
import { floorDetail, prop, scenery } from "./environments.js";
import { floorColor, isTheme, themeIds, themes } from "./themes.js";
import * as T from "three";
import { createRenderer, lightScene } from "./look.js";
import { robot, gear, group, box, cyl } from "./models.js";
const renderer = createRenderer();
const canvas = renderer.domElement;
const scene = new T.Scene(),
  cam = new T.OrthographicCamera();
lightScene(scene, "solo", { reach: 10 });
const world = group(scene);
const floor = new T.Mesh(
  new T.PlaneGeometry(50, 50),
  new T.ShadowMaterial({ opacity: 0.15 }),
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const gl = renderer.getContext(),
  fade = createFade(gl.getParameter(gl.SAMPLES)),
  pale = paleShadow(),
  toward = new T.Vector3(),
  seal = alphaSeal();
seal.visible = false;
scene.add(seal);
function view(camera, w, h, size, at, from) {
  if (canvas.width !== Math.floor(w) || canvas.height !== Math.floor(h))
    renderer.setSize(w, h, false);
  camera.position.set(...from);
  camera.lookAt(...at);
  if (camera.isOrthographicCamera) {
    camera.left = -(camera.right = (size * w) / h / 2);
    camera.bottom = -(camera.top = size / 2);
  } else camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (camera === cam && board) {
    for (const bar of meters) bar.quaternion.copy(cam.quaternion);
    const yaw = Math.atan2(
      camera.position.x - at[0],
      camera.position.z - at[2],
    );
    for (const { sign } of walkers) {
      sign.rotation.y = yaw;
      sign.position.x = 0.379 * Math.cos(yaw);
      sign.position.z = -0.379 * Math.sin(yaw);
    }
    cutaway(yaw);
    if (last.floors === 2) {
      camera.getWorldDirection(toward).negate();
      fade.update(
        pieces
          .filter(({ node }) => node)
          .map(({ node }, id) => ({
            id,
            at: node.getWorldPosition(new T.Vector3()),
          })),
        0,
        Infinity,
        selectedFloor,
      );
      fade.look(toward);
      for (const { node, marker, pos } of pieces) {
        const p = node
          ? node.getWorldPosition(new T.Vector3())
          : new T.Vector3(pos[0] - midX, level(pos), pos[1] - midZ);
        if (node) p.y += 0.55;
        marker.hidden = node?.visible === false || !roofed(p);
        if (marker.hidden) continue;
        if (!marker.firstChild) {
          const shape = markerIcons[marker.dataset.piece];
          marker.append(shape ? createElement(shape) : "You");
        }
        p.project(camera);
        marker.style.left = (p.x + 1) * 50 + "%";
        marker.style.top = (1 - p.y) * 50 + "%";
      }
    }
  }
  renderer.render(scene, camera);
}
let board = false,
  selectedFloor = 0;
const shown = (p) => onDeck(selectedFloor, p);
const markerIcons = {
  worker: HardHat,
  picketer: Megaphone,
  bot: Bot,
  double: Copy,
  parcel: Package,
  dock: Flag,
};
// A camera size and height that hold a whole robot, however its parts add up.
function frameOf(node) {
  const { min, max } = new T.Box3().setFromObject(node);
  const wide = Math.hypot(max.x - min.x, max.z - min.z);
  return {
    size: Math.max(max.y - min.y + wide * 0.35, wide) * 1.05,
    wide,
    center: (min.y + max.y) / 2,
  };
}
const pieces = [],
  walkers = [],
  meters = [],
  targets = [];
export const thumbs = {};
// Every custom chassis shares one picture.
const pictured = chassisLabel(customBots[0]);
for (const name of [...bots, pictured, ...soloTools, ...themeIds]) {
  world.clear();
  if (isTheme(name)) {
    scene.background = new T.Color(themes[name].sky);
    scenery(world, name);
    view(
      new T.PerspectiveCamera(31, 4, 0.1, 80),
      920,
      216,
      0,
      [0, 1.75, -4],
      [0.5, 2.25, 6],
    );
  } else if (name === pictured) {
    const { size, center } = frameOf(
      robot(world, "Custom:quad:medium:light", "Glock"),
    );
    view(cam, 240, 200, size, [0, center, 0], [4, 4.6, 8]);
  } else if (bots.includes(name)) {
    robot(world, name, "Glock");
    const quadruped = name === "Biscuit";
    view(
      cam,
      240,
      200,
      name === "Stampede" ? 4.28 : quadruped ? 4.44 : 3.75,
      [0, name === "Stampede" ? 1.58 : quadruped ? 1.77 : 1.39, 0],
      [4, 4.6, 8],
    );
  } else {
    const obj = gear(world, name);
    obj.rotation.z = 0.38;
    view(
      cam,
      240,
      200,
      name === "Glock" ? 1.48 : 2.26,
      [name === "Glock" ? 0 : 0.48, 0.13, 0],
      [2, 2, 8],
    );
  }
  thumbs[name] = canvas.toDataURL();
}
scene.background = null;
const el = document.querySelector("#stage");
el.append(canvas);
canvas.setAttribute("aria-label", "Isometric mission board");
const guide = boardGuide(el, WIDTH, HEIGHT);
const midX = (WIDTH - 1) / 2,
  midZ = (HEIGHT - 1) / 2,
  center = [midX, midZ];
const roofed = (p) => coveredAbove(p, toward, center, fade, last, last.crates);
let frame,
  pawn,
  pawnParts,
  angle = 0,
  model,
  last,
  activeCaption;
const orbit = boardOrbit(canvas, {
  refresh: render,
  active: () => board,
  spinPreview: (delta) => rotate(delta),
  inspect: tap,
});

function render() {
  const { clientWidth: w, clientHeight: h } = el;
  if (!w || !h) return;
  const ratio = Math.min(devicePixelRatio, 2);
  if (board) {
    const { size, at, from } = orbit.frame(
      w,
      h,
      last.pos[0] - midX + (pawn?.position.x ?? 0),
      last.pos[1] - midZ + (pawn?.position.z ?? 0),
      {
        above: last.floors === 2 ? openClearance : 0,
        playerY: level(last.pos) + (pawn?.position.y ?? 0),
      },
    );
    view(cam, w * ratio, h * ratio, size, at, from);
    guide.draw(cam, w, h, selectedFloor, last.pos);
    if (activeCaption) placeCaption();
  } else if (model) {
    model.rotation.y = angle;
    if (isCustom(last.bot)) {
      const { size, wide, center } = frameOf(model);
      view(
        cam,
        w * ratio,
        h * ratio,
        Math.max(size * 1.25, (wide * 1.4 * h) / w),
        [0.12, center, 0],
        [4, center + 3.2, 8],
      );
      return;
    }
    const quadruped = last.bot === "Biscuit";
    const heavy = last.bot === "Stampede";
    view(
      cam,
      w * ratio,
      h * ratio,
      Math.max(
        heavy ? 5.6 : quadruped ? 5.3 : 4.65,
        ((heavy ? 7.12 : 5.7) * h) / w,
      ),
      [0.12, heavy ? 1.9 : quadruped ? 1.86 : 1.73, 0],
      [4, 4.95, 8],
    );
  }
}
new ResizeObserver(render).observe(el);
export function rotate(n) {
  if (board) return orbit.rotate(n);
  angle = n ? angle + n : 0;
  render();
}
export function zoom(factor) {
  if (board) orbit.zoom(factor);
}

// Group repeated floor, trim and prop geometry into a few draw calls. Dynamic
// pieces stay separate so they can move, face the camera and receive clicks.
const batches = [],
  walls = [];
// Lower obstacles only where the active camera would hide a person, pickup,
// player or objective. Rotation changes the view only, never the board state.
function cutaway(yaw) {
  const sine = Math.sin(yaw),
    cosine = Math.cos(yaw);
  const transform = new T.Matrix4();
  for (const wall of walls) {
    let height = 1;
    for (const [x, z] of wall.neighbors) {
      if (x * sine + z * cosine <= 0) continue;
      const offset = Math.abs(x * cosine - z * sine);
      height = Math.min(
        height,
        0.38 + 0.62 * T.MathUtils.smoothstep(offset, 0.51, 0.92),
      );
    }
    if (height === wall.height) continue;
    wall.height = height;
    for (const { batch, index, matrix } of wall.instances) {
      transform.makeScale(1, height, 1).multiply(matrix);
      // Shrink a wall toward the floor it stands on.
      transform.elements[13] += wall.base * (1 - height);
      batch.setMatrixAt(index, transform);
      batch.instanceMatrix.needsUpdate = true;
    }
  }
}

function mark(object, name, tile, label) {
  object.userData.target = { name, tile, label };
  targets.push(object);
}

export function viewFloor() {
  return selectedFloor;
}

export function setFloor(z) {
  if (
    !board ||
    z === selectedFloor ||
    (z !== 0 && !((z === 1 || z === BOTH) && last.floors === 2))
  )
    return;
  selectedFloor = z;
  draw(last);
}

// Keep map inspection separate from action dispatch. The game, replay and
// keyboard controls all get the same camera, including its manual floor choice.
function landingAt(s, p) {
  if (aim) return;
  const gadget = gadgetAt(s, p);
  if (gadget) return gadget;
  if (
    !s.cooldown &&
    ["Portal", "Jetpack", "Grapple"].includes(s.gear) &&
    has(s.exits ?? [], p)
  )
    return { name: "portal", kind: s.gear, label: s.gear + " landing" };
  if (has(s.specialExits ?? [], p) && !has(s.workers, p)) {
    const kind = specialKind(s.bot);
    return {
      name: "special",
      kind,
      label:
        kind === "trample"
          ? "Trample"
          : kind === "Grapple"
            ? "Built-in grapple"
            : soloSpecial(s.bot).title,
    };
  }
}
function inspect(e) {
  const marked = guide.pick(e);
  if (marked) return { tile: marked };
  const b = canvas.getBoundingClientRect(),
    ray = new T.Raycaster();
  ray.setFromCamera(
    {
      x: ((e.clientX - b.left) * 2) / b.width - 1,
      y: 1 - ((e.clientY - b.top) * 2) / b.height,
    },
    cam,
  );
  const hit = pieceHit(
    ray,
    targets,
    selectedFloor,
    roofed,
    aim ? choiceAt : undefined,
  );
  if (hit) {
    if (choiceAt(hit.tile)) return hit;
    const destination = landingAt(last, hit.tile);
    if (destination)
      return {
        ...hit,
        name: destination.name,
        label: [destination.label, hit.label].filter(Boolean).join(" · "),
      };
    return hit;
  }
  const tiles = deckHits(ray.ray, center, selectedFloor, last, roofed);
  const home = (p) => floorOf(p) === floorOf(last.pos);
  const active = tiles.filter(
    (p) => choiceAt(p) || routeAt(p) || landingAt(last, p),
  );
  const tile = active.find(home) ?? active[0] ?? tiles.find(home) ?? tiles[0];
  if (choiceAt(tile)) return { tile };
  const at = (q) => same(q, tile);
  const destination = landingAt(last, tile);
  if (destination) return { tile, ...destination };
  const lower = atFloor(tile, 0);
  if (floorOf(tile) && has(last.drops ?? [], lower)) {
    const cost = has(last.visitors, lower)
      ? "Trample"
      : landsSafely(last.bot)
        ? "Safe landing"
        : "−1 HP";
    return { tile, label: "Drop to L0 · " + cost };
  }
  const link = connectorAt(last, tile);
  if (link) {
    const allowed = canRide(last.bot, link);
    const direction = floorOf(tile) ? "L0" : "L1";
    const detail = !allowed
      ? "Unavailable for " + chassisLabel(last.bot)
      : at(last.pos) && last.connector?.allowed === false
        ? "Landing blocked"
        : "to " + direction;
    return {
      tile,
      label: linkLabels[link] + " · " + detail,
      name: allowed && at(last.pos) ? "climb" : undefined,
    };
  }
  const label = last.pickups.some(at)
    ? `Disguise · ${last.boxSteps ?? 2} hidden steps`
    : last.repairs.some(at)
      ? "Repair · +2 integrity"
      : last.boosts.some(at)
        ? "Overdrive · +2 moves"
        : last.ammoPacks?.some(at)
          ? "Ammo refill"
          : at(last.parcel)
            ? "Parcel"
            : at(last.dock)
              ? "Delivery dock"
              : null;
  return { tile, label };
}
let choices = [],
  aim;
const choiceAt = (p) => choices.find((choice) => same(choice.at, p));
export function aimAt(action) {
  if (aim === action || !action) aim = null;
  else {
    const available = soloChoices(last, action);
    if (!available.length) return toast("No targets in range.");
    aim = action;
    if (!available.some(({ at }) => shown(at)))
      selectedFloor = floorOf(available[0].at);
  }
  draw(last);
}

let routes = [],
  previewed,
  pending;
const pathLayer = new T.Group();
pathLayer.position.set(-midX, 0, -midZ);
const routeAt = (tile) => routes.find((r) => same(r.to, tile));

function highlight(route) {
  if (route === previewed) return;
  previewed = route;
  drawPath(pathLayer, last.pos, route, shown, level);
  render();
}
// Some gear hits more than the tile it is aimed at, so show that first. A unit
// deep in a cone is picked on its own tile and aimed at through another.
function areaAt({ name, tile }) {
  const choice = choiceAt(tile);
  if (name !== "gadget" && choice?.action !== "use") return null;
  const area = aimedArea(last, choice?.target ?? tile);
  return area && { ...area, at: tile };
}
function highlightArea(area) {
  if (same(previewed?.at, area.at)) return;
  previewed = area;
  drawBlast(pathLayer, area.tiles, shown, level);
  render();
}
function preview(route) {
  if (!document.querySelector("#route-preview")) return;
  pending = route;
  highlight(route);
  offer(
    route && route.to.slice(0, 2) + " · " + routeText(last, route),
    (route?.sprint ? "Sprint" : "Walk") + " here",
    () => submitRoute(route),
  );
}
function previewArea(area) {
  pending = area;
  highlightArea(area);
  offer(area.at.slice(0, 2) + " · " + area.text, "Fire here", () =>
    act("use", area.target),
  );
}
// What is about to happen, with a button to go ahead.
function offer(text, label, submit) {
  const panel = document.querySelector("#route-preview");
  if (!panel) return;
  panel.replaceChildren();
  if (!text) return;
  panel.textContent = text;
  const commit = document.createElement("button");
  commit.textContent = label;
  commit.onpointerdown = (event) => event.preventDefault();
  commit.onclick = submit;
  panel.append(commit);
}
const act = (action, target) =>
  document.dispatchEvent(
    new CustomEvent("tile-action", { detail: { action, target } }),
  );
function submitRoute(route) {
  if (!routes.includes(route)) return;
  document.dispatchEvent(
    new CustomEvent("move-route", {
      detail: { steps: route.steps, allowSprint: route.sprint },
    }),
  );
}
function prepareRoutes(s) {
  routes = [];
  choices = [];
  guide.root.hidden = !board;
  guide.highlight(null);
  guide.targets([]);
  pending = previewed = null;
  pathLayer.clear();
  const button = document.querySelector("#route-focus");
  if (
    !button ||
    s.phase !== "playing" ||
    !document.querySelector("#route-preview")
  )
    return;
  document.querySelector("#route-preview").replaceChildren();
  choices = soloChoices(s, aim);
  if (!aim) routes = movementRoutes(s).filter((r) => shown(r.to));
  guide.targets(choices.map(({ at }) => at));
  for (const { at } of choices)
    if (shown(at))
      markTile(world, "target", at[0] - midX, at[1] - midZ, level(at) + 0.15);
  aimPanel(
    s,
    aim,
    choices,
    ({ action, at, target }) => {
      const area = areaAt({ tile: at });
      if (area) previewArea(area);
      else act(action, target);
    },
    () => aimAt(null),
  );
  keyboardRoutes(button, routes, preview, submitRoute);
  world.add(pathLayer);
}

function tap(e) {
  if (last.phase !== "playing" || document.querySelector("#seek")) return;
  const { tile, name } = inspect(e);
  const route = routeAt(tile);
  if (route) {
    if (e.pointerType !== "mouse" && pending !== route) return preview(route);
    return submitRoute(route);
  }
  const area = areaAt({ name, tile });
  if (area && e.pointerType !== "mouse" && !same(pending?.at, tile))
    return previewArea(area);
  if (pending) preview(null);
  const choice = choiceAt(tile);
  if (choice) return act(choice.action, choice.target);
  if (aim) return toast("Pick a red tile or cancel to move.");
  if (name === "climb")
    return document.querySelector('[data-action="climb"]')?.click();
  if (name === "special") return act("special", tile);
  if (name === "portal" || name === "gadget") return act("use", tile);
  if (name === "toss") return act("throw", tile);
  if (name) return toast("No action in range with this gear.");
  if (floorOf(tile) !== floorOf(last.pos)) return;
  const x = tile[0] - last.pos[0],
    y = tile[1] - last.pos[1];
  if (Math.abs(x) + Math.abs(y) === 1) {
    const dir = x ? (x > 0 ? "east" : "west") : y > 0 ? "south" : "north";
    document.querySelector('[data-action="' + dir + '"]')?.click();
  }
}

const tooltip = document.createElement("span");
tooltip.setAttribute("role", "tooltip");
tooltip.className = "route-tip";
canvas.addEventListener("pointerleave", () => {
  guide.highlight(null);
  if (board && !pending) highlight(null);
});
Object.assign(tooltip.style, {
  position: "absolute",
  zIndex: 3,
  pointerEvents: "none",
  borderRadius: "5px",
  background: "#1c2133",
  color: "#fff",
  font: "var(--mono)",
  padding: "7px 10px",
});
el.append(tooltip);
tooltip.hidden = true;
for (const event of ["pointerleave", "pointerdown", "wheel"])
  canvas.addEventListener(event, () => (tooltip.hidden = true));
canvas.addEventListener("pointermove", (e) => {
  if (!board || e.buttons || e.pointerType !== "mouse") return;
  const hit = inspect(e);
  const { tile } = hit;
  guide.highlight(inBounds(tile) ? tile : null);
  const choice = choiceAt(tile);
  const effect = effectLabel(last, tile);
  const route = routeAt(tile);
  const area = route ? null : areaAt(hit);
  if (area) highlightArea(area);
  else highlight(route);
  const label = [
    route
      ? routeText(last, route)
      : choice
        ? targetLabel(last, choice, hit.label)
        : aim
          ? "Out of range"
          : null,
    !choice &&
      (route && landingAt(last, tile)
        ? "Select an action for " + hit.label
        : hit.label),
    area ? area.text : null,
    effect,
  ]
    .filter(Boolean)
    .join(" · ");
  canvas.style.cursor =
    choice || route || (!aim && landingAt(last, tile)) || hit.name === "climb"
      ? "pointer"
      : "";
  tooltip.hidden = !inBounds(tile);
  if (tooltip.hidden) return;
  tooltip.textContent = [
    last.floors === 2 ? "L" + floorOf(tile) : "",
    tile.slice(0, 2).join(","),
    label,
  ]
    .filter(Boolean)
    .join(" · ");
  tooltip.style.left =
    Math.max(
      0,
      Math.min(e.offsetX + 12, el.clientWidth - tooltip.offsetWidth),
    ) + "px";
  tooltip.style.top = Math.max(0, e.offsetY - tooltip.offsetHeight - 12) + "px";
});

function player(g, s) {
  pawn = group(g);
  pawnParts = { bubble: s.shield ? bubbleShell(pawn) : null };
  cyl(pawn, s.threat ? 0xff2015 : 0xff5212, 0, 0.025, 0, 0.49, 0.048);
  if (s.cover) {
    crate(pawn, 0, 0, 0, 0.75);
    box(pawn, 0x161618, 0, 0.5, 0.39, 0.49, 0.16, 0.04);
    for (let j of [-1, 1])
      box(pawn, 0x00ffff, j * 0.12, 0.5, 0.416, 0.06, 0.1, 0.02);
  } else {
    model = robot(pawn, s.bot, s.gear);
    model.scale.setScalar(0.34);
    model.rotation.y = Math.atan2(s.heading[0], s.heading[1]);
  }
  if (s.carry) pawnParts.cargo = carriedPiece(pawn, s.carry);
  if (!s.parcel)
    pawnParts.held = box(
      pawn,
      0xffb000,
      -0.22,
      0.86,
      0,
      0.34,
      0.34,
      0.34,
      0.02,
    );
}

function memoryLabel(unit) {
  if (unit.stun) return "";
  if (!unit.memory) return unit.mode === "search" ? " · Searching" : "";
  const { visible, target, remaining } = unit.memory;
  return (
    (visible ? " · Tracking " : " · Searching ") +
    target +
    " · " +
    remaining +
    (remaining === 1 ? " round" : " rounds")
  );
}

function buildDeck(s, z, terrain, layer) {
  const { deck } = themes[s.theme];
  if (z) {
    for (const [x, y] of s.drops ?? [])
      dropPin(group(terrain, x - midX, 0, y - midZ), landsSafely(s.bot));
  }
  const loose = loosePositions(s);
  const workers = [];
  const protectedTiles = [
    ...routes.map((r) => r.to),
    ...loose,
    ...(s.fires ?? []).map((f) => f.at),
    ...(s.marks ?? []).flatMap((m) => blastTiles(s, m).map((t) => t.at)),
    ...greaseTiles({ board: s, grease: s.grease }),
    ...(s.targets ?? []),
    ...(s.throwTargets ?? []),
    s.pos,
    s.parcel,
    s.dock,
    ...s.visitors,
    ...s.workers,
    ...s.pickups,
    ...s.boosts,
    ...s.repairs,
    ...(s.ammoPacks ?? []),
    ...(s.exits ?? []),
    ...(s.specialExits ?? []),
    ...CONNECTORS.flatMap((key) => s[key] ?? []).map((p) => atFloor(p, z)),
  ].filter((p) => p && floorOf(p) === z);
  for (let x = 0; x < WIDTH; x++)
    for (let y = 0; y < HEIGHT; y++) {
      const point = atFloor([x, y], z);
      const at = (p) => same(p, point);
      if (s.voids.some(at)) continue;
      const tile = group(terrain, x - midX, 0, y - midZ);
      if (z) upperRim(tile, point, s.voids, deck);
      const danger = at(s.threat?.tile) || at(s.threat?.source);
      const watched = s.sight.some(at);
      const color = danger
        ? 0xff4433
        : at(s.dock)
          ? 0x47dc9b
          : at(s.parcel)
            ? 0xffcc24
            : watched
              ? 0xff9d60
              : floorColor(s.theme, point);
      // Separate foundations allow exposed edges and real cut-outs.
      box(tile, deck.base, 0, -0.214, 0, 1, 0.342, 1);
      box(tile, color, 0, -0.034, 0, 0.979, 0.068, 0.979);
      if (danger)
        for (const side of [-1, 1]) {
          box(tile, 0xff2617, side * 0.47, 0.067, 0, 0.062, 0.065, 0.98);
          box(tile, 0xff2617, 0, 0.067, side * 0.47, 0.98, 0.065, 0.062);
        }
      if (watched)
        for (const i of [-1, 0, 1])
          box(
            tile,
            0xcc5311,
            0.22 * i,
            0.013,
            0,
            0.065,
            0.02,
            0.43,
          ).rotation.y = 0.42;
      if (at(s.dock))
        for (const j of [-1, 1])
          box(tile, 0xffffff, 0.13 * j, 0.02, 0, 0.38, 0.04, 0.11).rotation.y =
            -j * 0.7;
      if (s.walls.some(at)) {
        const obstacle = group(tile);
        const neighbors = protectedTiles
          .filter(([px, py]) => Math.abs(x - px) <= 1 && Math.abs(y - py) <= 1)
          .map(([px, py]) => [x - px, y - py]);
        if (neighbors.length) {
          obstacle.userData.wall = {
            neighbors,
            instances: [],
            height: 1,
            base: z * openClearance,
          };
          walls.push(obstacle.userData.wall);
        }
        prop(obstacle, s.theme, x, y, z);
        // Tilted and nested parts lower with the rest of their obstacle.
        const { wall } = obstacle.userData;
        if (wall)
          obstacle.traverse((part) => {
            if (part.isGroup) part.userData.wall = wall;
          });
      } else if (!danger && !watched && !at(s.dock) && !at(s.parcel))
        floorDetail(tile, s.theme, point);
      if (at(s.parcel)) {
        box(tile, 0xffb000, 0, 0.31, 0, 0.64, 0.62, 0.64, 0.035);
        box(tile, 0xfff7c7, 0, 0.31, 0, 0.13, 0.64, 0.65);
        cyl(tile, 0xffa000, 0, 1, 0, 0.19, 0.26, "y", 3).rotation.z = Math.PI;
      }
      const idx = s.visitors.findIndex(at);
      const item = s.pickups.some(at)
        ? "box"
        : s.repairs.some(at)
          ? "repair"
          : s.boosts.some(at)
            ? "boost"
            : s.ammoPacks?.some(at)
              ? "ammo"
              : null;
      const occupied = idx !== -1 || at(s.pos) || loose.some(at);
      if (item) pickup(tile, item, occupied);
      const link = connectorAt(s, point);
      if (link)
        connector(tile, link, point, occupied, danger, watched, openClearance);
      const destination = landingAt(s, point);
      if (
        shown(point) &&
        destination &&
        !["gadget", "toss"].includes(destination.name)
      )
        landing(
          tile,
          destination.kind,
          link || item || idx !== -1 || at(s.parcel) || at(s.dock),
        );
      const route = routeAt(point);
      if (route)
        markTile(
          tile,
          route.sprint ? "sprint" : "walk",
          0,
          0,
          link ? 0.12 : 0.034,
        );
      const boxIndex = s.crates.findIndex(at);
      if (boxIndex !== -1) {
        const g = group(layer, x - midX, 0, y - midZ);
        mark(
          breakable(g),
          "crate",
          s.crates[boxIndex],
          "Breakable crate · " + s.crateHP[boxIndex] + "/3 HP",
        );
        meters.push(healthBar(g, 0.967, s.crateHP[boxIndex], 3, 0xffb43a));
      }
      const helper = s.workers.findIndex(at);
      if (helper !== -1) {
        const g = group(layer, x - midX, 0, y - midZ);
        const { crew, bar } = worker(g, s.workerHP[helper]);
        workers.push({ node: g, pos: point, kind: "worker" });
        mark(
          crew,
          "worker",
          s.workers[helper],
          "Worker · " + s.workerHP[helper] + "/4 HP",
        );
        meters.push(bar);
      }
      if (idx !== -1) {
        const g = group(layer, x - midX, 0, y - midZ);
        const unit = s.patrol[idx],
          pos = s.visitors[idx];
        const { person, sign, bar } = picketer(
          g,
          unit,
          unit.id === s.threat?.id,
          s.alert,
        );
        const tier = tiers[unit.tier];
        mark(
          person,
          "picketer",
          pos,
          tier.name +
            " · " +
            unit.hp +
            "/" +
            unit.maxHP +
            " HP · " +
            (unit.stun
              ? "Distracted"
              : (tier.cone ? "Cone " : "Sight ") + tier.range) +
            memoryLabel(unit),
        );
        meters.push(bar);
        const build = slimed(s, unit) && buildOf(person.children[0], g);
        const goo = build ? slimeCoat(group(person), build) : null;
        walkers.push({ person, sign, unit, pos, goo, build });
      }
      if (at(s.pos)) player(group(layer, x - midX, 0, y - midZ), s);
    }
  const actors = gadgetLayer(
    s,
    z,
    terrain,
    layer,
    midX,
    midZ,
    mark,
    meters,
    !aim && (selectedFloor === BOTH || selectedFloor === z),
  );
  return [...actors, ...workers];
}

function buildBoard(s) {
  const stacked = s.floors === 2;
  seal.visible = stacked;
  const terrain = new T.Group(),
    actors = [];
  for (const z of stacked ? [0, 1] : [0]) {
    const base = z * openClearance;
    const layer = group(world, 0, base, 0);
    actors.push(...buildDeck(s, z, group(terrain, 0, base, 0), layer));
    if (stacked)
      layer.traverse((node) => {
        if (node.isMesh) node.material = fadedPiece(node.material);
      });
  }
  batchTerrain(terrain, world, batches, stacked ? fadedTerrain : undefined);
  if (stacked) {
    for (const batch of batches) batch.customDepthMaterial = pale;
    // A covered objective stays locatable without lighting the floor above it.
    for (const { node, kind, pos } of [
      { node: pawn, kind: "you" },
      ...walkers.map((w) => ({ node: w.person, kind: "picketer" })),
      ...actors,
      { kind: "parcel", pos: s.parcel },
      { kind: "dock", pos: s.dock },
    ]) {
      if (!node && !pos) continue;
      const marker = document.createElement("i");
      marker.className = "deck-covered";
      marker.dataset.piece = kind;
      marker.setAttribute("aria-hidden", "true");
      marker.hidden = true;
      el.insertBefore(marker, guide.root);
      pieces.push({ node, marker, pos });
    }
  }
  return actors;
}

export function draw(s, speed = 1) {
  const before = last;
  tooltip.hidden = true;
  if (s.phase === "setup" || !board) orbit.reset();
  board = s.phase !== "setup";
  if (before !== s || !document.querySelector("#solo-aim")) {
    aim = null;
    if (
      s.phase === "playing" &&
      before?.runId === s.runId &&
      s.lastEvent?.actor === "Human" &&
      s.lastEvent.action === "swap" &&
      document.querySelector("#solo-aim")
    ) {
      const options = soloChoices(s, "gear");
      if (options.length) {
        aim = "gear";
        if (!options.some(({ at }) => shown(at)))
          selectedFloor = floorOf(options[0].at);
      }
    }
  }
  if (!board || s.floors !== 2) selectedFloor = 0;
  else if (
    before?.runId !== s.runId ||
    (before?.seq && !s.seq) ||
    (selectedFloor !== BOTH && floorOf(before?.pos) !== floorOf(s.pos))
  )
    selectedFloor = floorOf(s.pos);
  document.querySelectorAll("[data-floor-view]").forEach((button) => {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.floorView === String(selectedFloor)),
    );
  });
  floor.visible = !board;
  seal.visible = false;
  for (const { marker } of pieces) marker.remove();
  pieces.length = 0;
  cancelAnimationFrame(frame);
  stopEffects();
  world.clear();
  pawn = model = pawnParts = null;
  for (const b of batches) b.dispose();
  walls.length =
    batches.length =
    meters.length =
    walkers.length =
    targets.length =
      0;
  last = s;
  canvas.style.cursor = "";
  prepareRoutes(s);
  let actors;
  if (!board) model = robot(world, s.bot, s.gear);
  else actors = buildBoard(s);
  if (
    board &&
    pawn &&
    before?.phase === "playing" &&
    before.runId === s.runId &&
    s.tick === before.tick + 1 &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    const tick = animateTurn(before, s, {
      world,
      midX,
      midZ,
      walkers,
      actors,
      pawn,
      model,
      parts: pawnParts,
      facing: (node) => node.quaternion.copy(cam.quaternion),
      speed,
    });
    function advance(now) {
      const more = tick(now);
      render();
      if (more) frame = requestAnimationFrame(advance);
    }
    advance(performance.now());
  } else render();
}

let bubbleTimer;
function placeCaption() {
  const node = el.querySelector(".bubble");
  if (!node || !activeCaption) return;
  const { bot, id, at } = activeCaption;
  const walker = id == null ? null : walkers.find((w) => w.unit.id === id);
  const origin = bot ? last.pos : (walker?.pos ?? at);
  if (!origin) return;
  const offDeck = !shown(origin);
  const text =
    (offDeck ? "L" + floorOf(origin) + " · " : "") + activeCaption.text;
  if (node.textContent !== text) node.textContent = text;
  if (offDeck) {
    node.style.left =
      Math.max(0, (el.clientWidth - node.offsetWidth) / 2) + "px";
    node.style.top = "12px";
    return;
  }
  const [x, z] = origin;
  const moving = bot ? pawn : walker?.person;
  const p = new T.Vector3(
    x - midX + (moving?.position.x ?? 0),
    level(origin) + 1.58 + (moving?.position.y ?? 0),
    z - midZ + (moving?.position.z ?? 0),
  ).project(cam);
  node.style.left =
    Math.max(
      0,
      Math.min(
        el.clientWidth - node.offsetWidth,
        ((p.x + 1) * el.clientWidth) / 2 - node.offsetWidth / 2,
      ),
    ) + "px";
  node.style.top =
    Math.max(
      0,
      Math.min(
        el.clientHeight - node.offsetHeight,
        ((1 - p.y) * el.clientHeight) / 2 - node.offsetHeight - 8,
      ),
    ) + "px";
}
export function clearCaption() {
  clearTimeout(bubbleTimer);
  activeCaption = null;
  el.querySelector(".bubble")?.remove();
}
export function caption(line, hold = false) {
  let node = el.querySelector(".bubble");
  if (!node) {
    node = document.createElement("div");
    el.append(node);
  }
  clearTimeout(bubbleTimer);
  activeCaption = line;
  node.className = line.bot
    ? "bubble radio"
    : line.clip == null
      ? "bubble picketer"
      : "bubble";
  node.textContent = line.text;
  placeCaption();
  if (!hold)
    bubbleTimer = setTimeout(
      clearCaption,
      line.clip == null ? Math.max(3500, line.text.length * 65) : 2200,
    );
}
