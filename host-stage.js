// The lights and lenses for Hal and Pip, shared by the booth and the studio.
import * as T from "three";
import { hostModel } from "./host-models.js";
import { facing, performer, roles, sideOf } from "./host-moves.js";

// Close on the head and hands for a corner of the board, the whole set for a
// poster. `at` is the middle of the picture and `tall` how much of it shows.
export const shots = {
  corner: { at: [0, 2.9, 0.1], tall: 3.3, rise: 0.13 },
  desk: { at: [0, 2.2, 0.1], tall: 4.6, rise: 0.16 },
  full: { at: [0, 1.95, 0.1], tall: 5.3, rise: 0.3 },
};
const lens = 22;

export function hostStage(role, shadows = false) {
  const scene = new T.Scene();
  const sun = new T.DirectionalLight(0xfff6dc, 2.4);
  sun.position.set(-4, 8, 7);
  const rim = new T.DirectionalLight(0xfff4dd, 2.2);
  rim.position.set(3, 5, -5);
  scene.add(sun, rim, new T.HemisphereLight(0xfcfff9, 0xc2b8aa, 1.75));
  if (shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, {
      left: -5,
      right: 5,
      top: 5,
      bottom: -5,
      near: 1,
      far: 22,
    });
    sun.shadow.normalBias = 0.02;
  }
  const cast = (role ? [role] : roles).map((id) => {
    const model = hostModel(id);
    // Turned a little towards each other.
    model.root.rotation.y = sideOf[id] * facing * (role ? 1 : 0.7);
    if (!role) model.root.position.x = -sideOf[id] * 1.5;
    scene.add(model.root);
    return { role: id, model, ...performer(model) };
  });
  const cam = new T.PerspectiveCamera(lens, 1, 0.5, 60);
  return {
    scene,
    cam,
    cast,
    frame(shot, aspect, { zoom = 1, pan = 0 } = {}) {
      const { at, tall, rise } = shots[shot];
      // A pair needs the same height and twice the width.
      const high = Math.max(tall, role ? 0 : 6.5 / aspect) / zoom;
      const away = high / 2 / Math.tan((lens * Math.PI) / 360);
      cam.aspect = aspect;
      cam.position.set(
        at[0] + Math.sin(pan) * away * Math.cos(rise),
        at[1] + Math.sin(rise) * away,
        at[2] + Math.cos(pan) * away * Math.cos(rise),
      );
      cam.lookAt(...at);
      cam.updateProjectionMatrix();
    },
  };
}
