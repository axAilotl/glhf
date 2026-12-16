// Team paint. Each chassis keeps its own shape and shading: its body colours
// are swapped for team ones and its tires, lenses and held gear stay as built.
// Solo has no team, so a courier there leaves the depot in factory colours.
import { gold, orange, silver, white } from "./primitives.js";

export const teams = { A: 0x0082dc, B: 0xe84627 };
const coats = {
  A: { main: 0x0f78e0, dark: 0x0a3f96, pale: 0xcfe7ff },
  B: { main: 0xdb1f26, dark: 0x870f1e, pale: 0xffd6cf },
};
const factory = {
  Dusty: { [orange]: "main", [white]: "pale" },
  Biscuit: { [orange]: "main", [white]: "pale" },
  Otto: { [white]: "main", 0x3184ed: "dark" },
  Tread: { [gold]: "main", [white]: "pale" },
  Overhead: { 0x7b5cf0: "main", 0x35266f: "dark", [white]: "pale" },
  Faxwell: {
    0x16ab95: "main",
    0x116265: "dark",
    0x203b56: "dark",
    [white]: "pale",
  },
  Reboot: { [silver]: "main", 0x203b56: "dark" },
  Stampede: {
    0x213556: "main",
    0x304873: "main",
    0x101c30: "dark",
    0x445979: "pale",
  },
};
for (const coat of Object.values(factory))
  for (const key of Object.keys(coat)) coat[Number(key)] = coat[key];

// Paints are shared by every piece of one colour, so never edit one in place.
const mixed = new Map();
function repaint(material, color) {
  const key = material.uuid + color;
  if (!mixed.has(key)) {
    const paint = material.clone();
    paint.color.setHex(color);
    mixed.set(key, paint);
  }
  return mixed.get(key);
}
// Light a model up from inside, in steps of `level` from 0 to 1.
export function glowing(model, color) {
  const meshes = [];
  model.traverse((node) => {
    if (node.isMesh && node.material.emissive)
      meshes.push([node, node.material]);
  });
  let shown = 0;
  return (level) => {
    const step = Math.round(level * 5);
    if (step === shown) return;
    shown = step;
    for (const [node, plain] of meshes)
      node.material = step ? lit(plain, color, step / 5) : plain;
  };
}
function lit(material, color, level) {
  const key = [material.uuid, color, level].join();
  if (!mixed.has(key)) {
    const paint = material.clone();
    paint.emissive.setHex(color);
    paint.emissiveIntensity = level * 0.95;
    mixed.set(key, paint);
  }
  return mixed.get(key);
}
export function paintTeam(model, bot, team) {
  const coat = coats[team];
  (function visit(node) {
    if (node.userData.gear) return;
    const role = node.isMesh && factory[bot][node.material.color.getHex()];
    if (role) node.material = repaint(node.material, coat[role]);
    node.children.forEach(visit);
  })(model);
}
