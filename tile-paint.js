// Painted overlays that lie flat on a tile: moves, targets and blasts.
import * as T from "three";

export const plane = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const paints = new Map();
const colors = {
  walk: "#006d91",
  sprint: "#7313bd",
  target: "#e42a10",
  blast: "#dc2347",
  mark: "#b00020",
  // The damage preview has to stand out from the targets underneath it.
  damage: "#ffb300",
  core: "#b00020",
};
function paint(kind) {
  if (paints.has(kind)) return paints.get(kind);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext("2d");
  const [name, damage] = kind.split(" ");
  const blast = name === "blast",
    railed = blast || name === "mark";
  ctx.fillStyle = colors[name];
  ctx.globalAlpha = damage ? 0.92 : name === "mark" ? 0.75 : 0.28;
  ctx.fillRect(3, 3, 90, 90);
  if (name === "sprint" || blast) {
    ctx.globalAlpha = blast ? 0.8 : 0.65;
    for (let i = -96; i < 96; i += 24) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 11, 0);
      ctx.lineTo(i + 107, 96);
      ctx.lineTo(i + 96, 96);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  // The blast has its own rail around the outside.
  if (!railed) {
    ctx.lineWidth = 9;
    ctx.strokeStyle = colors[name];
    ctx.strokeRect(6, 6, 84, 84);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "white";
    ctx.strokeRect(12, 12, 72, 72);
  }
  if (damage) {
    ctx.font = "bold 66px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = name === "core" ? "white" : "#161c30";
    // A rolled span is squeezed to fit inside the frame.
    ctx.fillText(damage, 48, 52, 68);
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const material = new T.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
  });
  paints.set(kind, material);
  return material;
}

// Shared geometry/materials are instanced with the rest of the board.
export function markTile(parent, kind, x = 0, z = 0, height = 0.045) {
  const tile = new T.Mesh(plane, paint(kind));
  tile.position.set(x, height, z);
  parent.add(tile);
}
