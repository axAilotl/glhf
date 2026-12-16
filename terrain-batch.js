import * as T from "three";
// `finish` swaps a shared material for this view's copy of it.
export function batchTerrain(
  terrain,
  world,
  batches,
  finish = (material) => material,
) {
  terrain.updateMatrixWorld();
  const groups = new Map();
  terrain.traverse((obj) => {
    if (!obj.isMesh) return;
    const key = obj.geometry.id + ":" + obj.material.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(obj);
  });
  for (const items of groups.values()) {
    const batch = new T.InstancedMesh(
      items[0].geometry,
      finish(items[0].material),
      items.length,
    );
    for (const [i, mesh] of items.entries()) {
      batch.setMatrixAt(i, mesh.matrixWorld);
      mesh.parent.userData.wall?.instances.push({
        batch,
        index: i,
        matrix: mesh.matrixWorld,
      });
    }
    batch.castShadow = batch.receiveShadow = !batch.material.transparent;
    batches.push(batch);
    world.add(batch);
  }
}
