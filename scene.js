import { bots, tools } from "./catalog.js";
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
sun.position.set(-3, 10, 2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, {
  left: -7,
  right: 7,
  top: 7,
  bottom: -7,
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
  renderer.render(scene, camera);
}
function crate(g, x, y, z, size = 0.72) {
  box(g, 0xc2864c, x, y + size / 2, z, size, size, size, 0.02);
  box(g, 0xeac283, x, y + size / 2, z, size * 0.2, size + 0.01, size + 0.012);
  box(g, 0xfff6da, x + 0.16, y + size * 0.62, z + size / 2, 0.18, 0.12, 0.02);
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
export const thumbs = {};
for (const name of [...bots, ...tools, ...Object.keys(floorColors)]) {
  world.clear();
  if (name in floorColors) {
    if (name === "warehouse") warehouse();
    else {
      scene.background = new T.Color(
        { server: 0x132636, desert: 0x6ddaff, diner: 0xffeaca }[name],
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
    view(cam, 240, 200, 3.75, [0, 1.39, 0], [4, 4.6, 8]);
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
let walkers = [],
  frame,
  pawn,
  angle = 0,
  board = false,
  model,
  last,
  drag;
function render() {
  const { clientWidth: w, clientHeight: h } = el;
  if (!w || !h) return;
  const ratio = Math.min(devicePixelRatio, 2);
  if (board)
    view(
      cam,
      w * ratio,
      h * ratio,
      Math.max(8.35, (12.05 * h) / w),
      [0, 0.37, 0],
      [10, 11.8, 10],
    );
  else {
    model.rotation.y = angle;
    view(
      cam,
      w * ratio,
      h * ratio,
      Math.max(4.65, (5.7 * h) / w),
      [0.12, 1.38, 0],
      [4, 4.95, 8],
    );
  }
}
new ResizeObserver(() => {
  if (model || board) render();
}).observe(el);
canvas.onpointerdown = (e) => {
  if (!board) {
    drag = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  }
};
canvas.onpointermove = (e) => {
  if (drag != null) {
    angle += (e.clientX - drag) * 0.013;
    drag = e.clientX;
    render();
  }
};
canvas.onlostpointercapture = () => (drag = null);
export function rotate(n) {
  angle = n ? angle + n : 0;
  render();
}
export function draw(s) {
  board = s.phase !== "setup";
  cancelAnimationFrame(frame);
  world.clear();
  walkers = [];
  const before = last;
  last = s;
  if (!board) {
    model = robot(world, s.bot, s.gear);
  } else {
    box(world, 0x303741, 0, -0.21, 0, 9.22, 0.36, 7.22, 0.08);
    for (let x = 0; x < 9; x++)
      for (let y = 0; y < 7; y++) {
        const g = group(world, x - 4, 0, y - 3);
        const at = (p) => p && p[0] === x && p[1] === y;
        box(
          g,
          at(s.threat?.tile) || at(s.threat?.source)
            ? 0xff4433
            : at(s.dock)
              ? 0x47dc9b
              : at(s.parcel)
                ? 0xffcc24
                : s.sight.some(at)
                  ? 0xff9d60
                  : floorColors[s.theme ?? "warehouse"][(x + y) % 2],
          0,
          -0.05,
          0,
          0.98,
          0.1,
          0.98,
        );
        if (at(s.threat?.tile) || at(s.threat?.source)) {
          for (const sign of [-1, 1]) {
            box(g, 0xff2617, sign * 0.47, 0.067, 0, 0.062, 0.065, 0.98);
            box(g, 0xff2617, 0, 0.067, sign * 0.47, 0.98, 0.065, 0.062);
          }
        }
        if (s.sight.some(at))
          for (let j of [-1, 0, 1])
            box(g, 0xcc5311, 0.22 * j, 0.013, 0, 0.065, 0.02, 0.43).rotation.y =
              0.42;
        if (at(s.dock))
          for (let j of [-1, 1])
            box(g, 0xffffff, 0.13 * j, 0.02, 0, 0.38, 0.04, 0.11).rotation.y =
              -j * 0.7;
        if (s.walls.some(at)) {
          if (!s.theme || s.theme === "warehouse") crate(g, 0, 0, 0, 0.89);
          else prop(g, s.theme, x, y);
        }
        if (at(s.parcel)) {
          box(g, 0xffb000, 0, 0.31, 0, 0.64, 0.62, 0.64, 0.035);
          box(g, 0xfff7c7, 0, 0.31, 0, 0.13, 0.64, 0.65);
          cyl(g, 0xffa000, 0, 1, 0, 0.19, 0.26, "y", 3).rotation.z = Math.PI;
        }
        if (s.pickups.some(at)) {
          const item = group(g);
          if (s.visitors.some(at)) item.scale.set(1, 0.08, 1);
          box(item, 0x1784fb, 0, 0.04, 0, 0.86, 0.08, 0.86, 0.04);
          box(item, 0xffd396, 0, 0.21, 0, 0.5, 0.28, 0.45, 0.03);
          for (const side of [-1, 1])
            box(
              item,
              0xffe1a3,
              side * 0.34,
              0.42,
              0,
              0.28,
              0.05,
              0.45,
            ).rotation.z = side * 0.54;
          box(item, 0x1266de, 0, 0.56, 0, 0.09, 0.36, 0.09);
          for (const side of [-1, 1])
            box(
              item,
              0x1266de,
              0.09 * side,
              0.49,
              0,
              0.09,
              0.25,
              0.09,
            ).rotation.z = -side * 0.75;
        }
        const idx = s.visitors.findIndex(at);
        if (idx !== -1 && !at(s.pos)) {
          const unit = s.patrol[idx],
            person = group(g);
          walkers.push({ person, unit, pos: s.visitors[idx] });
          const body = group(person);
          body.rotation.y = (-unit.face * Math.PI) / 2;
          for (const side of [-1, 1]) {
            box(
              body,
              0x222035,
              0.14 * side,
              0.105,
              0.035,
              0.19,
              0.21,
              0.29,
              0.04,
            );
            box(body, 0x6734ac, 0.31 * side, 0.43, 0, 0.15, 0.36, 0.19, 0.05);
          }
          box(
            body,
            unit.id === s.threat?.id ? 0xe92319 : 0x884ce1,
            0,
            0.42,
            0,
            0.5,
            0.52,
            0.42,
            0.085,
          );
          box(body, 0xf5b884, 0, 0.8, 0, 0.49, 0.43, 0.46, 0.09);
          box(body, 0x272134, 0, 0.84, 0.2, 0.51, 0.14, 0.095, 0.03);
          box(
            body,
            s.alert ? 0xff4020 : 0x6227aa,
            0,
            1,
            0,
            0.56,
            0.21,
            0.55,
            0.08,
          );
          box(body, 0x402455, 0, 0.956, 0.28, 0.56, 0.056, 0.19);
          box(person, 0x563e27, 0.38, 0.85, 0.02, 0.048, 1.05, 0.05);
          const sign = group(person, 0.38, 1.34, 0.02);
          sign.rotation.y = 0.78;
          box(sign, 0xfff7df, 0, 0, 0, 0.7, 0.39, 0.048);
          for (let k = -1; k < 2; k++)
            box(
              sign,
              0xeb3b1b,
              k * 0.15,
              0,
              0.027,
              0.085,
              0.24,
              0.02,
            ).rotation.z = -0.32;
          if (s.alert) {
            box(person, 0xff3720, -0.08, 1.51, 0, 0.11, 0.31, 0.11);
            box(person, 0xff3720, -0.08, 1.27, 0, 0.11, 0.09, 0.11);
          }
        }
        if (at(s.pos)) {
          pawn = group(g);
          const rider = pawn;
          if (s.shield > 1) rider.add(bubble);
          cyl(rider, s.threat ? 0xff2015 : 0xff5212, 0, 0.025, 0, 0.49, 0.04);
          if (s.cover) {
            crate(rider, 0, 0, 0, 0.75);
            box(rider, 0x161618, 0, 0.5, 0.39, 0.49, 0.16, 0.04);
            for (let j of [-1, 1])
              box(rider, 0x00ffff, j * 0.12, 0.5, 0.416, 0.06, 0.1, 0.02);
          } else {
            model = robot(rider, s.bot, s.gear);
            model.scale.setScalar(0.34);
            model.rotation.y = Math.atan2(s.heading[0], s.heading[1]);
          }
          if (!s.parcel)
            box(rider, 0xffb000, -0.22, 0.86, 0, 0.34, 0.34, 0.34, 0.02);
        }
      }
  }
  if (
    board &&
    before?.phase === "playing" &&
    s.turn > before.turn &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    animateTurn(before, s);
  else render();
}
canvas.onclick = (e) => {
  if (!board || last.phase !== "playing") return;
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
  ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), 0), p);
  const x = Math.round(p.x) + 4 - last.pos[0],
    y = Math.round(p.z) + 3 - last.pos[1];
  if (Math.abs(x) + Math.abs(y) === 1)
    document
      .querySelector(
        '[data-action="' +
          (x ? (x > 0 ? "east" : "west") : y > 0 ? "south" : "north") +
          '"]',
      )
      ?.click();
};

function animateTurn(old, s) {
  const dx = old.pos[0] - s.pos[0],
    dz = old.pos[1] - s.pos[1];
  let cargo;
  if (s.gear === "Magnet" && s.used > old.used && old.parcel && !s.parcel) {
    cargo = group(world);
    box(cargo, 0xffbc00, 0, 0, 0, 0.5, 0.5, 0.5, 0.035);
    box(cargo, 0xfff4ca, 0, 0, 0, 0.14, 0.515, 0.515);
  }
  const bursts = [];
  const gone = old.visitors.filter(
    (_, i) => !s.patrol.some((u) => u.id === old.patrol[i].id),
  );
  for (const w of walkers)
    w.start =
      old.visitors[old.patrol.findIndex((u) => u.id === w.unit.id)] || w.pos;
  if (s.phase === "won") gone.push(s.pos);
  if (s.impact) gone.push(s.impact.from);
  for (const [x, y] of gone) {
    const fx = group(world, x - 4, 0.5, y - 3);
    const count = s.phase === "won" ? 52 : 16;
    for (let i = 0; i < count; i++) {
      const bit = box(
        fx,
        [0xff5319, 0xffc11a, 0x8844ea, 0x27ddc2][i % 4],
        0,
        0,
        0,
        0.12,
        0.18,
        0.09,
      );
      const a = i * 2.399;
      const speed = (1 + (i % 4) * 0.27) * (s.phase === "won" ? 2 : 1);
      bursts.push({
        bit,
        x: Math.cos(a) * speed,
        z: Math.sin(a) * speed,
        h: 1 + (i % 7) * 0.23,
      });
    }
  }
  const start = performance.now();
  function tick(now) {
    const t = Math.max(
      0,
      Math.min(1, (now - start - (s.impact ? 95 : 0)) / 315),
    );
    const punch = Math.sin(Math.min(1, (now - start) / 240) * Math.PI);
    if (s.impact) pawn.rotation.z = Math.sin(t * Math.PI * 2) * 0.46 * (1 - t);
    const m = Math.max(0, Math.min(1, (now - start - 200) / 310));
    if (cargo) {
      const k = Math.min(1, (now - start) / 500);
      cargo.position.set(
        old.parcel[0] * (1 - k) + s.pos[0] * k - 4,
        0.5 + Math.sin(Math.PI * k) * 1.8,
        old.parcel[1] * (1 - k) + s.pos[1] * k - 3,
      );
      cargo.rotation.y = k * Math.PI * 2;
      cargo.visible = k < 1;
    }
    for (const { person, start: from, pos, unit } of walkers) {
      const x = from[0] - pos[0],
        z = from[1] - pos[1];
      person.position.set(
        x * (1 - m),
        Math.abs(Math.sin(2 * m * Math.PI)) * 0.12,
        z * (1 - m),
      );
      person.rotation.z = Math.sin(2 * Math.PI * m) * 0.13;
      if (unit.id === s.impact?.id) {
        person.position.x += (s.impact.from[0] - from[0]) * punch * 0.55;
        person.position.z += (s.impact.from[1] - from[1]) * punch * 0.55;
        person.rotation.x = punch * 0.38;
      }
    }
    if (!s.cover && (dx || dz)) model.userData.stride(t);
    if (s.used > old.used && s.gear === "Portal" && t < 1)
      pawn.scale.setScalar(1 - 0.92 * Math.sin(Math.PI * t));
    else pawn.scale.setScalar(1);
    pawn.position.set(
      dx * (1 - t) ** 2,
      Math.abs(Math.sin(t * 2 * Math.PI)) *
        (["Biscuit", "Otto"].includes(s.bot) ? 0.065 : 0.015),
      dz * (1 - t) ** 2,
    );
    pawn.rotation.y =
      s.used > old.used && s.gear === "Chainsword" ? t * Math.PI * 2 : 0;
    const k = Math.min(1, (now - start) / (s.phase === "won" ? 950 : 420));
    for (const { bit, x, z, h } of bursts) {
      bit.position.set(x * k, h * 4 * k * (1 - k), z * k);
      bit.rotation.set(k * 6, z, k * 9);
      bit.scale.setScalar(1 - k * k);
    }
    render();
    if (m < 1 || (bursts.length && k < 1)) frame = requestAnimationFrame(tick);
  }
  tick(start);
}

let bubbleTimer;
export function caption(text, at, bot) {
  let bubble = el.querySelector(".bubble");
  if (!bubble) {
    bubble = document.createElement("div");
    el.append(bubble);
  }
  clearTimeout(bubbleTimer);
  const p = new T.Vector3(at[0] - 4, 1.42, at[1] - 3).project(cam);
  bubble.className = bot ? "bubble radio" : "bubble";
  bubble.textContent = text;
  bubble.style.left =
    Math.max(
      0,
      Math.min(
        el.clientWidth - bubble.offsetWidth,
        ((p.x + 1) * el.clientWidth) / 2 - bubble.offsetWidth / 2,
      ),
    ) + "px";
  bubble.style.top =
    Math.max(0, ((1 - p.y) * el.clientHeight) / 2 - bubble.offsetHeight - 8) +
    "px";
  bubbleTimer = setTimeout(() => bubble.remove(), bot ? 5300 : 2200);
}
