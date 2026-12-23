import * as T from "three";

export function disposeBatches(batches) {
  for (const batch of batches) {
    batch.dispose();
    // Most shapes are shared by the whole game. A floor belongs to its board.
    if (batch.geometry.userData.owned) batch.geometry.dispose();
  }
  batches.length = 0;
}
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
    batch.receiveShadow = !batch.material.transparent;
    batch.castShadow = batch.receiveShadow && !items[0].geometry.userData.owned;
    batches.push(batch);
    world.add(batch);
  }
}
