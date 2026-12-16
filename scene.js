import {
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
  underlay,
  upperRim,
} from "./decks.js";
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
import {
  drawPath,
  markTile,
  routeText,
  keyboardRoutes,
} from "./route-layer.js";
import { animateTurn } from "./motion.js";
import { loosePositions } from "./units.js";
import {
  gadgetLayer,
  gadgetAt,
  effectLabel,
  carriedPiece,
} from "./gadget-layers.js";
import { bots, tools, upgrades } from "./catalog.js";
import { floorColors, prop, scenery } from "./environments.js";
import * as T from "three";
import { robot, gear, group, box, cyl } from "./models.js";
const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
const canvas = renderer.domElement;
const scene = new T.Scene(),
  cam = new T.OrthographicCamera();
const sun = new T.DirectionalLight(0xfff6e6, 2.18);
sun.position.set(-4.5, 15, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, {
  left: -10,
  right: 10,
  top: 10,
  bottom: -10,
  near: 0.1,
  far: 24,
});
sun.shadow.normalBias = 0.012;
const rim = new T.DirectionalLight(0xfff4dd, 2.5);
rim.position.set(2, 4, -5);
scene.add(sun, rim, new T.HemisphereLight(0xfffaff, 0xe4d9cd, 1.65));
const world = group(scene);
const bubble = new T.Mesh(
  new T.SphereGeometry(0.68, 24, 16),
  new T.MeshBasicMaterial({
    color: 0x15ccff,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
  }),
);
bubble.position.y = 0.53;

const floor = new T.Mesh(
  new T.PlaneGeometry(50, 50),
  new T.ShadowMaterial({ opacity: 0.15 }),
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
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
  }
  renderer.render(scene, camera);
}
function warehouse() {
  scene.background = new T.Color(0x849198);
  box(world, 0x93999c, 0, -0.1, 0, 24, 0.2, 24);
  box(world, 0x60676e, 0, 3, -7, 24, 6, 0.2);
  for (let i = -9; i < 10; i++) box(world, 0x444e56, i, 3, -6.86, 0.08, 6, 0.1);
  box(world, 0x232931, 0, 1.6, -6.6, 4, 3.2, 0.3);
  for (let i = 0; i < 12; i++)
    box(world, 0xb8bdba, 0, 1.7 + i * 0.13, -6.4, 3.65, 0.11, 0.16);
  for (let j of [-1, 1]) {
    box(world, 0xffb322, 1.6 * j, 0.01, 0, 0.12, 0.02, 14);
    for (let z = -5; z <= 6; z += 2) {
      for (let x of [2.6, 4.6])
        box(world, 0x263d50, x * j, 2.5, z, 0.13, 5, 0.13);
      for (let y = 0; y < 5; y += 1.5) {
        box(world, 0xf46719, j * 3.6, y + 0.1, z, 2.19, 0.18, 2);
        for (let i = 0; i < 2; i++)
          for (let k = 0; k < 2; k++)
            crate(world, j * (3 + i), y + 0.2, z - 0.45 + k * 0.91, 0.86);
      }
    }
  }
  for (let x = -8; x <= 8; x += 2)
    box(world, 0xbfc9ce, x, 5.4, 0, 0.14, 0.24, 16);
  for (let z = -6; z <= 6; z += 3)
    box(world, 0xffffff, 0, 5.2, z, 2.1, 0.09, 0.49);
  crate(world, 1.18, 0, -1);
  crate(world, 1.92, 0, -1);
  crate(world, 1.55, 0.72, -1);
}
let board = false,
  selectedFloor = 0;
const walkers = [],
  meters = [],
  targets = [];
export const thumbs = {};
for (const name of [...bots, ...tools, ...Object.keys(floorColors)]) {
  world.clear();
  if (name in floorColors) {
    if (name === "warehouse") warehouse();
    else {
      scene.background = new T.Color(
        {
          server: 0x132636,
          desert: 0x6ddaff,
          diner: 0xffeaca,
          office: 0xa8dde4,
          city: 0x87d6ed,
        }[name],
      );
      scenery(world, name);
    }
    view(
      new T.PerspectiveCamera(31, 4, 0.1, 80),
      920,
      216,
      0,
      [0, 1.75, -4],
      [0.5, 2.25, 6],
    );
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
const midX = (WIDTH - 1) / 2,
  midZ = (HEIGHT - 1) / 2;
let frame,
  pawn,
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
      selectedFloor,
    );
    view(cam, w * ratio, h * ratio, size, at, from);
    if (activeCaption) placeCaption();
  } else if (model) {
    model.rotation.y = angle;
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
    (z !== 0 && !(z === 1 && last.floors === 2))
  )
    return;
  selectedFloor = z;
  draw(last);
}

// Keep map inspection separate from action dispatch. The game, replay and
// keyboard controls all get the same camera, including its manual floor choice.
function landingAt(s, p) {
  const gadget = gadgetAt(s, p);
  if (gadget) return gadget;
  if (
    !s.cooldown &&
    ["Portal", "Jetpack", "Grapple"].includes(s.gear) &&
    has(s.exits ?? [], p)
  )
    return { name: "portal", kind: s.gear, label: s.gear + " landing" };
  if (has(s.specialExits ?? [], p) && !has(s.workers, p)) {
    const kind = s.bot === "Stampede" ? "trample" : "Grapple";
    return {
      name: "special",
      kind,
      label: kind === "trample" ? "Trample" : "Built-in grapple",
    };
  }
}
function inspect(e) {
  const b = canvas.getBoundingClientRect(),
    ray = new T.Raycaster(),
    p = new T.Vector3();
  ray.setFromCamera(
    {
      x: ((e.clientX - b.left) * 2) / b.width - 1,
      y: 1 - ((e.clientY - b.top) * 2) / b.height,
    },
    cam,
  );
  let obj = ray.intersectObjects(targets, true)[0]?.object;
  while (obj && !obj.userData.target) obj = obj.parent;
  if (obj) {
    const hit = obj.userData.target;
    const destination = landingAt(last, hit.tile);
    if (destination)
      return {
        ...hit,
        name: destination.name,
        label: [destination.label, hit.label].filter(Boolean).join(" · "),
      };
    return hit;
  }
  ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), 0), p);
  const tile = atFloor(
    [Math.round(p.x) + midX, Math.round(p.z) + midZ],
    selectedFloor,
  );
  const at = (q) => same(q, tile);
  const destination = landingAt(last, tile);
  if (destination) return { tile, ...destination };
  const lower = atFloor(tile, 0);
  if (selectedFloor && has(last.drops ?? [], lower)) {
    const cost = has(last.visitors, lower)
      ? "Trample"
      : upgrades[last.bot]
        ? "Safe landing"
        : "−1 HP";
    return { tile, label: "Drop to L0 · " + cost };
  }
  const link = connectorAt(last, tile);
  if (link) {
    const allowed = canRide(last.bot, link);
    const direction = selectedFloor ? "L0" : "L1";
    const detail = !allowed
      ? "Unavailable for " + last.bot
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
let routes = [],
  previewed,
  pending;
const pathLayer = new T.Group();
pathLayer.position.set(-midX, 0, -midZ);
const routeAt = (tile) => routes.find((r) => same(r.to, tile));

function highlight(route) {
  if (route === previewed) return;
  previewed = route;
  drawPath(pathLayer, last.pos, route, selectedFloor);
  render();
}
function preview(route) {
  const panel = document.querySelector("#route-preview");
  if (!panel) return;
  pending = route;
  highlight(route);
  panel.replaceChildren();
  if (!route) return;
  panel.textContent = route.to.slice(0, 2) + " · " + routeText(last, route);
  const commit = document.createElement("button");
  commit.textContent = (route.sprint ? "Sprint" : "Walk") + " here";
  commit.onpointerdown = (event) => event.preventDefault();
  commit.onclick = () => submitRoute(route);
  panel.append(commit);
}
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
  const candidates = movementRoutes(s).filter(
    (r) => floorOf(r.to) === selectedFloor,
  );
  // On a shared target the marked move wins. Aim restores direct equipment taps.
  const aim = document.querySelector("#aim");
  aim.hidden = !candidates.some((r) => landingAt(s, r.to));
  if (aim.hidden) aim.setAttribute("aria-pressed", "false");
  aim.onclick = () => {
    aim.setAttribute(
      "aria-pressed",
      String(aim.getAttribute("aria-pressed") !== "true"),
    );
    draw(s);
  };
  if (aim.getAttribute("aria-pressed") !== "true") routes = candidates;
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
  if (pending) preview(null);
  if (name === "climb")
    return document.querySelector('[data-action="climb"]')?.click();
  if (
    selectedFloor !== floorOf(last.pos) &&
    !["special", "portal", "gadget"].includes(name)
  )
    return;
  if (name) {
    document.dispatchEvent(new CustomEvent(name, { detail: [...tile] }));
    return;
  }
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
  const effect = effectLabel(last, tile);
  const route = routeAt(tile);
  highlight(route);
  const label = [
    route ? routeText(last, route) : null,
    route && landingAt(last, tile) ? "Aim for " + hit.label : hit.label,
    effect,
  ]
    .filter(Boolean)
    .join(" · ");
  canvas.style.cursor = hit.name ? "pointer" : "";
  tooltip.hidden = !label;
  if (!label) return;
  tooltip.textContent =
    label +
    " · " +
    tile.slice(0, 2) +
    (last.floors === 2 ? " · L" + selectedFloor : "");
  tooltip.style.left =
    Math.max(
      0,
      Math.min(e.offsetX + 12, el.clientWidth - tooltip.offsetWidth),
    ) + "px";
  tooltip.style.top = Math.max(0, e.offsetY - tooltip.offsetHeight - 12) + "px";
});

function player(g, s) {
  pawn = group(g);
  if (s.shield) pawn.add(bubble);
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
  if (s.carry) pawn.userData.cargo = carriedPiece(pawn, s.carry);
  if (!s.parcel) box(pawn, 0xffb000, -0.22, 0.86, 0, 0.34, 0.34, 0.34, 0.02);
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

function buildBoard(s) {
  const terrain = new T.Group();
  if (selectedFloor) {
    underlay(terrain, s);
    for (const [x, y] of s.drops ?? [])
      dropPin(group(terrain, x - midX, 0, y - midZ), !!upgrades[s.bot]);
  }
  const loose = loosePositions(s);
  const workers = [];
  const protectedTiles = [
    ...routes.map((r) => r.to),
    ...loose,
    ...(s.fires ?? []).map((f) => f.at),
    ...(s.marks ?? []).map((m) => m.at),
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
    ...CONNECTORS.flatMap((key) => s[key] ?? []).map((p) =>
      atFloor(p, selectedFloor),
    ),
  ].filter((p) => p && floorOf(p) === selectedFloor);
  for (let x = 0; x < WIDTH; x++)
    for (let y = 0; y < HEIGHT; y++) {
      const point = atFloor([x, y], selectedFloor);
      const at = (p) => same(p, point);
      if (s.voids.some(at)) continue;
      const tile = group(terrain, x - midX, 0, y - midZ);
      if (selectedFloor) upperRim(tile, point, s.voids);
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
              : floorColors[s.theme][(x + y) % 2];
      // Separate foundations allow exposed edges and real cut-outs.
      box(tile, 0x303741, 0, -0.214, 0, 1, 0.342, 1);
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
          obstacle.userData.wall = { neighbors, instances: [], height: 1 };
          walls.push(obstacle.userData.wall);
        }
        if (s.theme === "warehouse") crate(obstacle, 0, 0, 0, 0.89);
        else prop(obstacle, s.theme, x, y);
      }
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
      if (link) connector(tile, link, point, occupied, danger, watched);
      const destination = landingAt(s, point);
      if (destination && !["gadget", "toss"].includes(destination.name))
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
        const g = group(world, x - midX, 0, y - midZ);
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
        const g = group(world, x - midX, 0, y - midZ);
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
        const g = group(world, x - midX, 0, y - midZ);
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
        walkers.push({ person, sign, unit, pos });
      }
      if (at(s.pos)) player(group(world, x - midX, 0, y - midZ), s);
    }
  const actors = gadgetLayer(
    s,
    selectedFloor,
    terrain,
    world,
    midX,
    midZ,
    mark,
    meters,
  );
  batchTerrain(terrain, world, batches);
  return [...actors, ...workers];
}

export function draw(s) {
  const before = last;
  tooltip.hidden = true;
  if (s.phase === "setup" || !board) orbit.reset();
  board = s.phase !== "setup";
  if (!board || s.floors !== 2) selectedFloor = 0;
  else if (
    before?.runId !== s.runId ||
    (before?.seq && !s.seq) ||
    floorOf(before?.pos) !== floorOf(s.pos)
  )
    selectedFloor = floorOf(s.pos);
  document.querySelectorAll("[data-floor-view]").forEach((button) => {
    button.setAttribute(
      "aria-pressed",
      String(Number(button.dataset.floorView) === selectedFloor),
    );
  });
  floor.visible = !board;
  cancelAnimationFrame(frame);
  world.clear();
  pawn = model = null;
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
  const offDeck = floorOf(origin) !== selectedFloor;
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
    1.58 + (moving?.position.y ?? 0),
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
