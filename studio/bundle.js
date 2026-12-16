// Pack the hosts into one GLB with every reaction as a named animation clip,
// so they can be posed in Blender or any other tool.
import * as T from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { hostNames } from "../broadcast.js";
import { applyPose } from "../host-models.js";
import { poseOf, reactions } from "../host-moves.js";

const fps = 30;
function clip(name, model, seconds, pose) {
  const nodes = [];
  model.root.traverse((node) => {
    if (node === model.root) return;
    if (node.morphTargetInfluences) nodes.push([node, "morphTargetInfluences"]);
    else if (!node.isMesh)
      for (const key of ["position", "quaternion", "scale"])
        nodes.push([node, key]);
  });
  const times = [],
    values = nodes.map(() => []);
  const frames = Math.round(seconds * fps);
  for (let i = 0; i <= frames; i++) {
    times.push(i / fps);
    applyPose(model, pose(i / frames, i / fps));
    for (const [k, [node, key]] of nodes.entries())
      values[k].push(
        ...(key === "morphTargetInfluences" ? node[key] : node[key].toArray()),
      );
  }
  const tracks = nodes.map(([node, key], k) => {
    const Track = {
      quaternion: T.QuaternionKeyframeTrack,
      morphTargetInfluences: T.NumberKeyframeTrack,
    }[key];
    return new (Track ?? T.VectorKeyframeTrack)(
      node.uuid + "." + key,
      times,
      values[k],
    );
  });
  // Leave out what never moves. The model already holds it.
  const still = ({ values, times }) => {
    const size = values.length / times.length;
    return values.every((v, i) => Math.abs(v - values[i % size]) < 1e-4);
  };
  return new T.AnimationClip(
    name,
    seconds,
    tracks.filter((track) => !still(track)),
  );
}

export async function bundle(cast) {
  const scene = new T.Group(),
    animations = [];
  scene.name = "GLHF hosts";
  const homes = cast.map(({ model }) => model.root.parent);
  for (const { role, model } of cast) {
    const name = hostNames[role].split(" ")[0];
    model.root.traverse((node) => {
      if (node.isMesh && !node.geometry.index)
        node.geometry = mergeVertices(node.geometry);
    });
    for (const [key, { ms }] of Object.entries(reactions[role]))
      animations.push(
        clip(name + " " + key, model, ms / 1000, (t) =>
          poseOf(role, { reaction: key, t }),
        ),
      );
    animations.push(
      clip(name + " idle", model, 8, (_, s) => poseOf(role, { s })),
      // Mouth shapes to cut under any recorded line.
      clip(name + " talk", model, 4, (_, s) =>
        poseOf(role, {
          s,
          talking: true,
          level: Math.max(0, Math.sin(s * 23) * 0.5 + Math.sin(s * 9.1) * 0.5),
        }),
      ),
    );
    applyPose(model, poseOf(role));
    scene.add(model.root);
  }
  try {
    const data = await new GLTFExporter().parseAsync(scene, {
      binary: true,
      animations,
    });
    return new Blob([data], { type: "model/gltf-binary" });
  } finally {
    for (const [i, { model }] of cast.entries()) homes[i].add(model.root);
  }
}
