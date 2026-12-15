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
for (const name of [
  "Dusty",
  "Biscuit",
  "Glock",
  "Chainsword",
  "Boinger",
  "warehouse",
]) {
  world.clear();
  if (name === "warehouse") {
    warehouse();
    view(
      new T.PerspectiveCamera(31, 4, 0.1, 80),
      920,
      216,
      0,
      [0, 1.75, -4],
      [0.5, 2.25, 6],
    );
  } else if (name === "Dusty" || name === "Biscuit") {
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
let frame,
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
      Math.max(7.8, (10.3 * h) / w),
      [0, 0, 0],
      [0, 12, 6],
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
          at(s.dock)
            ? 0x47dc9b
            : at(s.parcel)
              ? 0xffcc24
              : s.sight.some(at)
                ? 0xff9d60
                : (x + y) % 2
                  ? 0xd3d2c9
                  : 0xe1e0d8,
          0,
          -0.05,
          0,
          0.98,
          0.1,
          0.98,
        );
        if (s.sight.some(at))
          for (let j of [-1, 0, 1])
            box(g, 0xcc5311, 0.22 * j, 0.013, 0, 0.065, 0.02, 0.43).rotation.y =
              0.42;
        if (at(s.dock))
          for (let j of [-1, 1])
            box(g, 0xffffff, 0.13 * j, 0.02, 0, 0.38, 0.04, 0.11).rotation.y =
              -j * 0.7;
        if (s.walls.some(at)) crate(g, 0, 0, 0, 0.89);
        if (at(s.parcel)) {
          box(g, 0xffb000, 0, 0.31, 0, 0.64, 0.62, 0.64, 0.035);
          box(g, 0xfff7c7, 0, 0.31, 0, 0.13, 0.64, 0.65);
          cyl(g, 0xffa000, 0, 1, 0, 0.19, 0.26, "y", 3).rotation.z = Math.PI;
        }
        if (s.visitors.some(at) && !at(s.pos)) {
          box(g, 0x804eca, 0, 0.35, 0, 0.59, 0.71, 0.53, 0.14);
          box(g, 0x392642, 0, 0.62, 0.21, 0.48, 0.23, 0.16, 0.07);
          for (let j of [-1, 1])
            box(g, 0xffffff, 0.11 * j, 0.63, 0.3, 0.08, 0.1, 0.02);
          box(g, 0x433649, 0.29, 0.61, 0, 0.05, 0.82, 0.06);
          box(g, 0xffece2, 0.21, 1.06, 0, 0.63, 0.36, 0.05);
          for (let k = 0; k < 3; k++)
            box(
              g,
              0xee3838,
              0.06 + k * 0.15,
              1.06,
              0.03,
              0.06,
              0.23,
              0.02,
            ).rotation.z = -0.32;
        }
        if (at(s.pos)) {
          pawn = group(g);
          const rider = pawn;
          cyl(rider, 0xff5212, 0, 0.025, 0, 0.49, 0.04);
          if (s.cover) {
            crate(rider, 0, 0, 0, 0.75);
            box(rider, 0x161618, 0, 0.5, 0.39, 0.49, 0.16, 0.04);
            for (let j of [-1, 1])
              box(rider, 0x00ffff, j * 0.12, 0.5, 0.416, 0.06, 0.1, 0.02);
          } else {
            model = robot(rider, s.bot, s.gear);
            model.scale.setScalar(0.34);
            model.rotation.y = -0.38;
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
  const bursts = [];
  const gone = old.visitors.filter(
    (p) => !s.visitors.some((q) => p[0] === q[0] && p[1] === q[1]),
  );
  if (s.phase === "won") gone.push(s.pos);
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
    const t = Math.min(1, (now - start) / 170);
    pawn.position.set(
      dx * (1 - t) ** 2,
      Math.sin(t * Math.PI) * 0.17,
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
    if (t < 1 || (bursts.length && k < 1)) frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);
}
