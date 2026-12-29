// Team paint. Each chassis keeps its own shape and shading: its body colours
// are swapped for team ones and its tires, lenses and held gear stay as built.
// Solo has no team, so a courier there leaves the depot in factory colours.
import { chassisLabel } from "./drives.js";
import { gold, orange, silver, white } from "./primitives.js";

// One row for each side: its flat colour, three coats for its robots, the light
// under them and the light of its big moments. sides.css has the same hues in a
// shade that carries white text.
export const liveries = {
  A: {
    flat: 0x0082dc,
    main: 0x0f78e0,
    dark: 0x0a3f96,
    pale: 0xcfe7ff,
    glow: 0x3fa9ff,
    light: 0x5cc4ff,
  },
  B: {
    flat: 0xe84627,
    main: 0xdb1f26,
    dark: 0x870f1e,
    pale: 0xffd6cf,
    glow: 0xff6152,
    light: 0xff8a66,
  },
  C: {
    flat: 0x1fa045,
    main: 0x1c9a41,
    dark: 0x0c5226,
    pale: 0xcdf2d5,
    glow: 0x4ade72,
    light: 0x7bf09a,
  },
  D: {
    flat: 0x8e44d6,
    main: 0x8237cf,
    dark: 0x471a7c,
    pale: 0xe6d5fa,
    glow: 0xb57aff,
    light: 0xcfa4ff,
  },
  E: {
    flat: 0xe0a70f,
    main: 0xe0a30a,
    dark: 0x7a5204,
    pale: 0xfff0c2,
    glow: 0xffd03a,
    light: 0xffe070,
  },
  F: {
    flat: 0xe0339c,
    main: 0xda2a95,
    dark: 0x82124f,
    pale: 0xffd2ea,
    glow: 0xff6cc0,
    light: 0xff9ad4,
  },
  G: {
    flat: 0x0aa5ad,
    main: 0x079da6,
    dark: 0x04565e,
    pale: 0xc4f2f2,
    glow: 0x3fe0e6,
    light: 0x7df0f0,
  },
  H: {
    flat: 0x66758f,
    main: 0x66758f,
    dark: 0x2f3848,
    pale: 0xe2e7f0,
    glow: 0xa3b4d0,
    light: 0xc6d2e6,
  },
  I: {
    flat: 0x9cbc1c,
    main: 0x93b414,
    dark: 0x475a08,
    pale: 0xeef7c2,
    glow: 0xc6e83c,
    light: 0xdcf56e,
  },
  J: {
    flat: 0x3f42c4,
    main: 0x3a3cc0,
    dark: 0x1c1d6e,
    pale: 0xd4d6fb,
    glow: 0x7b7eff,
    light: 0xa3a5ff,
  },
  K: {
    flat: 0xa01f45,
    main: 0x971a40,
    dark: 0x4f0a20,
    pale: 0xf6ccd8,
    glow: 0xe04a78,
    light: 0xf57d9f,
  },
  L: {
    flat: 0x8a6247,
    main: 0x84593c,
    dark: 0x452c1b,
    pale: 0xf0dfd0,
    glow: 0xc9926a,
    light: 0xe0b48f,
  },
};
export const teams = Object.fromEntries(
  Object.entries(liveries).map(([team, { flat }]) => [team, flat]),
);
// A custom chassis borrows parts from other robots, so even without a side it
// leaves the workshop in one coat.
const workshop = { main: 0x7fc41d, dark: 0x2c4a16, pale: 0xf3f6e2 };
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
factory.Custom = Object.assign(
  {},
  ...["Biscuit", "Overhead", "Faxwell", "Reboot", "Stampede"].map(
    (bot) => factory[bot],
  ),
);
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
  const coat = liveries[team] ?? workshop;
  const roles = factory[chassisLabel(bot)];
  (function visit(node) {
    if (node.userData.gear) return;
    const role = node.isMesh && roles[node.material.color.getHex()];
    if (role) node.material = repaint(node.material, coat[role]);
    node.children.forEach(visit);
  })(model);
}
