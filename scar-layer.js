// Draws the marks battle-marks.js keeps. All of them are one mesh, sorted by
// the moment they appear, so showing one more only raises a number.
import * as T from "three";
import { floorOf } from "./board.js";
import { fadedTerrain } from "./deck-fade.js";

const soot = new T.MeshBasicMaterial({
  color: 0x17131a,
  vertexColors: true,
  transparent: true,
  depthWrite: false,
});
// An uneven blot. Its edge is thin enough to leave the floor readable.
function blot() {
  const sides = 14,
    position = [],
    color = [],
    index = [];
  const rings = [0, 0.5, 1];
  const dark = [0.62, 0.5, 0];
  for (const [r, reach] of rings.entries())
    for (let i = 0; i < sides; i++) {
      const turn = (i / sides) * Math.PI * 2;
      const rough = 0.5 + 0.13 * Math.sin(i * 2.6) + 0.08 * Math.cos(i * 4.1);
      position.push(
        Math.cos(turn) * reach * rough,
        0,
        Math.sin(turn) * reach * rough,
      );
      color.push(1, 1, 1, dark[r]);
      if (!r) continue;
      const a = (r - 1) * sides + i,
        b = (r - 1) * sides + ((i + 1) % sides);
      index.push(a, b, b + sides, a, b + sides, a + sides);
    }
  const shape = new T.BufferGeometry();
  shape.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  shape.setAttribute("color", new T.Float32BufferAttribute(color, 4));
  shape.setIndex(index);
  return shape;
}
let shape;

// `run` is the list of steps on screen. A mark from one of them waits for it.
export function scarLayer({ scars = [], round }, { run, shown, level, faded }) {
  const spots = scars
    .filter(({ at }) => shown(at))
    .map((scar) => {
      const step = run?.find(({ after }) => after.seq === scar.seq);
      return { ...scar, from: step ? step.from + scar.lands : -Infinity };
    })
    .sort((a, b) => (a.from === b.from ? 0 : a.from - b.from));
  if (!spots.length) return;
  const mesh = new T.InstancedMesh(
    (shape ??= blot()),
    faded ? fadedTerrain(soot) : soot,
    spots.length,
  );
  const piece = new T.Object3D();
  spots.forEach(({ at, size, round: made }, i) => {
    const [x, y] = at;
    // A hair apart, so two on one tile do not flicker.
    piece.position.set(x, level(at) + 0.05 + (i % 8) * 0.0006, y);
    piece.rotation.y = (x * 7 + y * 13 + floorOf(at)) % 6;
    piece.scale.setScalar(size * (made < round ? 0.72 : 1));
    piece.updateMatrix();
    mesh.setMatrixAt(i, piece.matrix);
  });
  const show = (clock) =>
    (mesh.count = spots.filter(({ from }) => from <= clock).length);
  show(Infinity);
  return { mesh, show };
}
