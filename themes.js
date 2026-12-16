// One registry for every map theme. The Worker validates against it and the
// browser draws from it, so keep this module free of imports.
// Art for each id lives in environments.js. CSS tints use the same ids.

const steel = {
  // Solo board: foundation, ledge face and the interrupted ledge tape.
  base: 0x303741,
  rim: 0x1f778f,
  tape: 0x89ffff,
  // Match board: ground and raised slabs.
  ground: 0x383f4a,
  slab: 0x177a91,
  // The unselected ground floor, seen from above: edge, tile, cover, lid.
  below: [0x566171, 0x768396, 0x536477, 0x8994aa],
  matchBelow: [0x8394a4, 0x647280],
};

export const themes = {
  warehouse: {
    label: "Warehouse",
    venue: "parcel warehouse",
    floor: [0xd3d2c9, 0xe1e0d8],
    sky: 0x849198,
    preview: ["#e4d9c8", "#aa7646", "#715036"],
    deck: steel,
  },
  server: {
    label: "Data center",
    venue: "data center",
    floor: [0x526477, 0x62778a],
    sky: 0x132636,
    preview: ["#40586e", "#69e0eb", "#1c3046"],
    deck: steel,
  },
  diner: {
    label: "Diner",
    venue: "drive-through burger joint",
    floor: [0xeee7d1, 0x7fbab6],
    sky: 0xffeaca,
    preview: ["#fff5dc", "#ff7854", "#ac332b"],
    deck: steel,
  },
  desert: {
    label: "Desert",
    venue: "desert trading post",
    floor: [0xe7b981, 0xf4ce9c],
    sky: 0x6ddaff,
    preview: ["#fee5ac", "#e99150", "#995435"],
    deck: steel,
  },
  office: {
    label: "Office",
    venue: "corporate cube farm",
    floor: [0xb3c4c0, 0xc6d6d0],
    sky: 0xa8dde4,
    preview: ["#ecece3", "#7f9baf", "#43617b"],
    deck: steel,
  },
  city: {
    label: "City",
    venue: "city skywalk",
    floor: [0x9dadb9, 0xabbfc9],
    sky: 0x87d6ed,
    preview: ["#d1ded9", "#588792", "#284561"],
    deck: steel,
  },
  cyberpunk: {
    label: "Cyberpunk",
    venue: "neon night market",
    floor: [0x67617c, 0x77718d],
    sky: 0x1d1436,
    preview: ["#6f6889", "#ff5fb4", "#3b2468"],
    deck: {
      ...steel,
      base: 0x272138,
      rim: 0xa52f86,
      tape: 0xff8fd2,
      ground: 0x2d2740,
      slab: 0xc23a94,
      below: [0x2c2742, 0x3f395c, 0x352f50, 0x5a5280],
      matchBelow: [0x433d60, 0x332e4c],
    },
  },
  space: {
    label: "Space station",
    venue: "orbital freight station",
    floor: [0x8f9cb6, 0xa1adc5],
    sky: 0x0b1027,
    preview: ["#b4bfd3", "#f2f4f8", "#5d6c90"],
    deck: {
      ...steel,
      base: 0x2b3350,
      rim: 0x4a5a88,
      tape: 0xffb35c,
      ground: 0x323b5a,
      slab: 0x46557f,
      below: [0x2c3552, 0x414c6d, 0x364060, 0x65719a],
      matchBelow: [0x4d587a, 0x3b4566],
    },
  },
  forest: {
    label: "Forest",
    venue: "national park trailhead",
    floor: [0x93a866, 0xa2b674],
    // The upper level is bare mountain ridge above the meadow.
    upperFloor: [0xb4a78f, 0xc3b7a0],
    sky: 0xa6dcf0,
    preview: ["#b9cb86", "#4f8b4c", "#2b5539"],
    deck: {
      ...steel,
      base: 0x5b4634,
      rim: 0x75624d,
      tape: 0xe8e3c4,
      ground: 0x5b4634,
      slab: 0x75624d,
      below: [0x54613f, 0x73825a, 0x4b6142, 0x66805a],
      matchBelow: [0x83936a, 0x5d7650],
      // Rock faces hang below exposed ledges instead of a thin steel deck.
      cliff: [0x7c6a56, 0x8f7d67],
    },
  },
};

export const themeIds = Object.keys(themes);
export const isTheme = (id) =>
  typeof id === "string" && Object.hasOwn(themes, id);

export function floorColor(id, [x, y, z]) {
  const { floor, upperFloor = floor } = themes[id];
  return (z ? upperFloor : floor)[(x + y) % 2];
}
