// How the game is lit and how its pictures leave the GPU. Every canvas that
// draws it in 3D opens its renderer and hangs its lamps here, so the board, the
// solo mission, the booth and the studio desk cannot drift apart.
import * as T from "three";

const daylight = 0xfff6dc,
  backlight = 0xfff4dd;
// `key` casts the shadows, `rim` picks shapes out from behind and `sky` fills
// the rest from above and below. A position only gives a direction.
const rigs = {
  board: {
    // Lower and warmer than the sky, so walls and robots have a lit side, a
    // shaded side and an edge of cool light. A floor gets as much as before.
    key: { color: 0xfff0d2, power: 3, from: [-12, 24, 15] },
    rim: { color: 0xa9ccff, power: 0.9, from: [13, 9, -14] },
    sky: { above: 0xf0f5ff, below: 0x9c94a0, power: 1.4 },
    shadow: { near: 0.2, far: 64, normalBias: 0.024 },
  },
  solo: {
    key: { color: 0xfff6e6, power: 2.18, from: [-4.5, 15, 3] },
    rim: { color: backlight, power: 2.5, from: [2, 4, -5] },
    sky: { above: 0xfffaff, below: 0xe4d9cd, power: 1.65 },
    shadow: { near: 0.1, far: 24, normalBias: 0.012 },
  },
  hosts: {
    key: { color: daylight, power: 2.4, from: [-4, 8, 7] },
    rim: { color: backlight, power: 2.2, from: [3, 5, -5] },
    sky: { above: 0xfcfff9, below: 0xc2b8aa, power: 1.75 },
    shadow: { near: 1, far: 22, normalBias: 0.02 },
  },
};

// `options` go to the canvas context, for a page that brings its own canvas or
// saves pictures from it.
export function createRenderer({ shadows = true, ...options } = {}) {
  const renderer = new T.WebGLRenderer({
    alpha: true,
    antialias: true,
    ...options,
  });
  if (shadows) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
  }
  return renderer;
}

// The finished picture, ready for another canvas to copy. A copy made before
// the drawing went out to the graphics chip can miss parts of it, and then the
// floor blinks black.
export function finished(renderer) {
  renderer.getContext().flush();
  return renderer.domElement;
}

function lamp({ color, power, from }) {
  const light = new T.DirectionalLight(color, power);
  light.position.set(...from);
  return light;
}

// Hang one of the rigs in a scene. `reach` is how far its shadows go from the
// middle, and `detail` the side of the shadow map. Without them it casts none.
export function lightScene(scene, name, { reach, detail = 2048 } = {}) {
  const { key, rim, sky, shadow } = rigs[name];
  const sun = lamp(key);
  if (reach) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(detail, detail);
    Object.assign(sun.shadow.camera, {
      left: -reach,
      right: reach,
      top: reach,
      bottom: -reach,
      near: shadow.near,
      far: shadow.far,
    });
    sun.shadow.normalBias = shadow.normalBias;
  }
  scene.add(sun);
  if (rim) scene.add(lamp(rim));
  scene.add(new T.HemisphereLight(sky.above, sky.below, sky.power));
  return { dispose: () => sun.shadow.dispose() };
}
