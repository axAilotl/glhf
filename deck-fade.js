// Both floors at once. The upper floor is a ghost, solid only around whoever
// stands on it, and whatever covers the unit in focus is cut back to a ghost.
// A few unit positions go to the shader as uniforms, so a step changes numbers
// and never a batch. Surfaces stay in the opaque pass and thin out by MSAA
// coverage, which keeps depth, sorting and the baked shadows as they were.
import * as T from "three";
import { ease } from "./effect-primitives.js";
import { openClearance as gap } from "./decks.js";

// Keep the distant deck visible without thickening anything cut away
// for the camera. The solid square reaches the far edges of all eight
// neighbours. Its rounded fade extends another half-width beyond it.
const deckGhost = 0.375,
  ghost = 0.25;
const near = 1.5,
  nearFocus = 1.75;
const unitMax = 16,
  focusMax = 4;
// Nothing on the ground reaches this high, and no rock face hangs this low.
const eaves = [gap - 1.4, gap - 1.28];
const chest = 0.6;

const vectors = (n) => Array.from({ length: n }, () => new T.Vector4());
// Shared by every faded material, like the materials themselves.
const uniforms = {
  fadeUnits: { value: vectors(unitMax) },
  fadeFocus: { value: vectors(focusMax) },
  fadeUnitCount: { value: 0 },
  fadeFocusCount: { value: 0 },
  fadeToward: { value: new T.Vector3(0, 1, 0) },
  fadeSamples: { value: 4 },
};

const glsl = (x) => x.toFixed(4);
const shader = (terrain) => `
varying vec3 vFade;
uniform vec4 fadeUnits[${unitMax}];
uniform vec4 fadeFocus[${focusMax}];
uniform int fadeUnitCount;
uniform int fadeFocusCount;
uniform vec3 fadeToward;
uniform float fadeSamples;
float fadeSeen(vec3 p) {
  float seen = 1.0;
  ${
    terrain
      ? `seen = mix(1.0, ${glsl(deckGhost)}, smoothstep(${glsl(eaves[0])}, ${glsl(eaves[1])}, p.y));
  if (seen < 1.0) for (int i = 0; i < ${unitMax}; i++) {
    if (i >= fadeUnitCount) break;
    vec4 u = fadeUnits[i];
    vec2 outside = max(abs(p.xz - u.xz) - u.w, vec2(0.0));
    seen = max(seen, mix(1.0, ${glsl(deckGhost)}, smoothstep(0.0, u.w, length(outside))));
  }`
      : ""
  }
  for (int i = 0; i < ${focusMax}; i++) {
    if (i >= fadeFocusCount) break;
    vec4 f = fadeFocus[i];
    vec3 d = p - f.xyz;
    // Never the unit itself, and never the floor it stands on.
    if (length(d.xz) < 0.75 && d.y < 2.0) continue;
    float standing = smoothstep(0.15, 0.4, d.y);
    d.y -= ${glsl(chest)};
    float along = dot(d, fadeToward);
    float off = length(d - along * fadeToward);
    float cut = f.w * standing * smoothstep(0.2, 0.7, along) * (1.0 - smoothstep(0.9, 1.7, off));
    float least = ${glsl(ghost)}${terrain ? " * smoothstep(0.6, 1.0, off)" : ""};
    seen = mix(seen, min(seen, least), cut);
  }
  return seen;
}
`;
// Whole samples only. Spread rounding over neighbouring pixels to keep
// fractional coverage stable as the camera moves.
const apply = `
  float seen = fadeSeen(vFade);
  #ifdef ALPHA_TO_COVERAGE
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (fadeSamples < 2.0) {
      if (seen < 0.999 && seen <= grain) discard;
    } else {
      float kept = floor(seen * 4.0 + grain * 0.998);
      if (kept < 1.0) discard;
      gl_FragColor.a = min(1.0, (kept + 0.1) / 4.0);
    }
  #else
    gl_FragColor.a *= seen;
  #endif
}`;

// Hand the fragment its place in the world.
function place(program) {
  program.vertexShader = program.vertexShader
    .replace("void main() {", "varying vec3 vFade;\nvoid main() {")
    .replace(
      "#include <project_vertex>",
      `#include <project_vertex>
  vec4 fadeAt = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    fadeAt = instanceMatrix * fadeAt;
  #endif
  vFade = (modelMatrix * fadeAt).xyz;`,
    );
}

// Materials are shared by the whole game, so fade a copy of each.
function copies(terrain) {
  const made = new WeakMap();
  const compile = (program) => {
    Object.assign(program.uniforms, uniforms);
    place(program);
    program.fragmentShader = program.fragmentShader
      .replace("void main() {", shader(terrain) + "void main() {")
      .replace(/\}\s*$/, apply);
  };
  return (material) => {
    if (!made.has(material)) {
      const copy = material.clone();
      copy.alphaToCoverage = !material.transparent;
      copy.onBeforeCompile = compile;
      copy.customProgramCacheKey = () => "deck-fade-" + terrain;
      made.set(material, copy);
      // Fading a faded material again changes nothing.
      made.set(copy, copy);
    }
    return made.get(material);
  };
}
// Terrain turns ghostly upstairs and opens right over the unit in focus. Pieces
// and other units only fade, so nobody vanishes.
export const fadedTerrain = copies(true);
export const fadedPiece = copies(false);

// A ghost floor throws a thin shadow, or the ground below would sit in the dark.
// Every other texel is enough for the shadow filter to blend into a tint.
export function paleShadow() {
  const depth = new T.MeshDepthMaterial();
  depth.onBeforeCompile = (program) => {
    place(program);
    program.fragmentShader = program.fragmentShader.replace(
      "void main() {",
      `varying vec3 vFade;
void main() {
  if (vFade.y > ${glsl(eaves[0])} && mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) > 0.5) discard;`,
    );
  };
  return depth;
}

// Coverage leaves a thinned pixel partly see-through, down to the page behind
// the canvas. Doubling the alpha twice before anything transparent is drawn
// makes every covered sample whole again.
export function alphaSeal() {
  const seal = new T.InstancedMesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      vertexShader:
        "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: "void main() { gl_FragColor = vec4(1.0); }",
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: T.CustomBlending,
      blendSrc: T.ZeroFactor,
      blendDst: T.OneFactor,
      blendSrcAlpha: T.DstAlphaFactor,
      blendDstAlpha: T.OneFactor,
    }),
    2,
  );
  seal.frustumCulled = false;
  seal.renderOrder = -1;
  return seal;
}

const smooth = (from, to, x) =>
  ease(Math.max(0, Math.min(1, (x - from) / (to - from))));

// Eases every unit's influence, so focus glides between turns and floors.
export function createFade(samples) {
  uniforms.fadeSamples.value = samples;
  const units = new Map();
  const d = new T.Vector3();
  // `pieces` are { id, at }, with `at` the feet in world space.
  // Returns whether anything is still easing.
  function update(pieces, focus, ms) {
    // Nothing to glide from on the first look.
    const k = units.size ? 1 - Math.exp(-ms / 170) : 1;
    const seen = new Set();
    let moving = false;
    for (const { id, at } of pieces) {
      seen.add(id);
      const unit = units.get(id) ?? { near: 0, focus: 0 };
      units.set(id, unit);
      unit.at = at;
      const up = smooth(gap * 0.4, gap * 0.95, at.y);
      const goal = {
        near: up * (id === focus ? nearFocus : near),
        focus: id === focus ? 1 : 0,
      };
      for (const key of ["near", "focus"]) {
        const rest = goal[key] - unit[key];
        if (Math.abs(rest) < 0.01) unit[key] = goal[key];
        else {
          unit[key] += rest * k;
          moving = true;
        }
      }
    }
    for (const id of units.keys()) if (!seen.has(id)) units.delete(id);
    const fill = (list, count, key) => {
      const strong = [...units.values()]
        .filter((u) => u[key] > 0)
        .sort((a, b) => b[key] - a[key])
        .slice(0, list.value.length);
      strong.forEach((u, i) =>
        list.value[i].set(u.at.x, u.at.y, u.at.z, u[key]),
      );
      count.value = strong.length;
    };
    fill(uniforms.fadeUnits, uniforms.fadeUnitCount, "near");
    fill(uniforms.fadeFocus, uniforms.fadeFocusCount, "focus");
    return moving;
  }
  // The same sum as the shader, for taps and for markers.
  function seenAt(p, terrain = true) {
    let seen = 1;
    if (terrain) {
      seen = 1 + (deckGhost - 1) * smooth(...eaves, p.y);
      for (const u of uniforms.fadeUnits.value.slice(
        0,
        uniforms.fadeUnitCount.value,
      )) {
        const outside = Math.hypot(
          Math.max(0, Math.abs(p.x - u.x) - u.w),
          Math.max(0, Math.abs(p.z - u.z) - u.w),
        );
        seen = Math.max(seen, 1 + (deckGhost - 1) * smooth(0, u.w, outside));
      }
    }
    for (const f of uniforms.fadeFocus.value.slice(
      0,
      uniforms.fadeFocusCount.value,
    )) {
      d.set(p.x - f.x, p.y - f.y, p.z - f.z);
      if (Math.hypot(d.x, d.z) < 0.75 && d.y < 2) continue;
      const standing = smooth(0.15, 0.4, d.y);
      d.y -= chest;
      const toward = uniforms.fadeToward.value;
      const along = d.dot(toward);
      const off = d.addScaledVector(toward, -along).length();
      const cut =
        f.w * standing * smooth(0.2, 0.7, along) * (1 - smooth(0.9, 1.7, off));
      const least = terrain ? ghost * smooth(0.6, 1, off) : ghost;
      seen += (Math.min(seen, least) - seen) * cut;
    }
    return seen;
  }
  return {
    update,
    seenAt,
    look: (toward) => uniforms.fadeToward.value.copy(toward),
  };
}
