// Smoke and sparks from a courier that is running out of health. Everything
// is read from the HP in the frame, so a replay shows it at any step.
import * as T from "three";

const puff = new T.IcosahedronGeometry(0.5, 1);
const chip = new T.BoxGeometry(1, 1, 1);
const smoke = [0x34353c, 0x62636b].map(
  (color) =>
    new T.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    }),
);
const sparks = [0xfff3a6, 0xffb21c, 0x7df6ff].map(
  (color) => new T.MeshBasicMaterial({ color }),
);

// 0 is fine, 1 smokes, 2 smokes harder and throws sparks. Chassis start with
// anything from 2 to 9 HP, so half and a third mean the same for all of them.
export function distressLevel({ hp, maxHP }) {
  if (hp * 3 <= maxHP || hp === 1) return 2;
  return hp * 2 <= maxHP ? 1 : 0;
}
function add(parent, geometry, material) {
  const mesh = new T.Mesh(geometry, material);
  parent.add(mesh);
  return mesh;
}

// Returns `(ms) => void`, posing the whole plume for any point in time.
export function distress(body, level, height = 0.95) {
  const plume = new T.Group();
  plume.position.y = height;
  body.add(plume);
  const n = level === 2 ? 8 : 5;
  const puffs = Array.from({ length: n }, (_, i) => ({
    mesh: add(plume, puff, smoke[i % 2]),
    lag: i / n,
    turn: i * 2.399,
  }));
  const chips = Array.from({ length: level === 2 ? 9 : 0 }, (_, i) => ({
    mesh: add(plume, chip, sparks[i % 3]),
    turn: i * 2.399,
    reach: 0.4 + (i % 3) * 0.17,
  }));
  const pose = (ms) => {
    for (const { mesh, lag, turn } of puffs) {
      const u = (ms / 1700 + lag) % 1;
      const swirl = 0.08 + u * 0.2;
      mesh.position.set(
        Math.cos(turn) * swirl + u * 0.22,
        u * (level === 2 ? 1.25 : 0.95),
        Math.sin(turn) * swirl,
      );
      mesh.scale.setScalar(
        (level === 2 ? 0.46 : 0.34) * Math.sin(Math.PI * u ** 0.6) || 0.001,
      );
    }
    // A short crackle, a pause, then another one facing elsewhere.
    const beat = Math.floor(ms / 820),
      u = (ms % 820) / 360;
    for (const { mesh, turn, reach } of chips) {
      mesh.visible = u < 1;
      const a = turn + beat * 1.7;
      mesh.position.set(
        Math.cos(a) * reach * u,
        -0.15 + 1.9 * u * (0.8 - u),
        Math.sin(a) * reach * u,
      );
      mesh.rotation.set(u * 7, a, 0);
      mesh.scale.setScalar(0.11 * (1 - u * 0.7));
    }
  };
  pose(600);
  return pose;
}
