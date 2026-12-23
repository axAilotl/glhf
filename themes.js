// One registry for every map theme. The Worker validates against it and the
// browser draws from it, so keep this module free of imports.
// `surface` names a floor pattern in floor-surface.js, with another for the
// upper floor where that one differs.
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
    surface: "concrete",
    sky: 0x849198,
    preview: ["#e4d9c8", "#aa7646", "#715036"],
    deck: steel,
  },
  server: {
    label: "Data center",
    venue: "data center",
    floor: [0x526477, 0x62778a],
    surface: "metal",
    sky: 0x132636,
    preview: ["#40586e", "#69e0eb", "#1c3046"],
    deck: steel,
  },
  diner: {
    label: "Diner",
    venue: "drive-through burger joint",
    floor: [0xeee7d1, 0x7fbab6],
    surface: "terrazzo",
    sky: 0xffeaca,
    preview: ["#fff5dc", "#ff7854", "#ac332b"],
    deck: steel,
  },
  desert: {
    label: "Desert",
    venue: "desert trading post",
    floor: [0xe7b981, 0xf4ce9c],
    surface: "sand",
    sky: 0x6ddaff,
    preview: ["#fee5ac", "#e99150", "#995435"],
    deck: steel,
  },
  office: {
    label: "Office",
    venue: "corporate cube farm",
    floor: [0xb3c4c0, 0xc6d6d0],
    surface: "carpet",
    sky: 0xa8dde4,
    preview: ["#ecece3", "#7f9baf", "#43617b"],
    deck: steel,
  },
  city: {
    label: "City",
    venue: "city skywalk",
    floor: [0x9dadb9, 0xabbfc9],
    surface: "concrete",
    sky: 0x87d6ed,
    preview: ["#d1ded9", "#588792", "#284561"],
    deck: steel,
  },
  cyberpunk: {
    label: "Cyberpunk",
    venue: "neon night market",
    floor: [0x67617c, 0x77718d],
    surface: "wet",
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
    surface: "metal",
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
    surface: "grass",
    upperSurface: "concrete",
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
  lab: {
    label: "Laboratory",
    venue: "robot testing lab",
    floor: [0xa3b2b6, 0xb1bfc2],
    // Upstairs is the clean room.
    upperFloor: [0xa5a5ba, 0xb3b3c7],
    surface: "terrazzo",
    sky: 0xd5e8e2,
    preview: ["#d3dfdf", "#f3f5f1", "#8168b4"],
    deck: {
      ...steel,
      base: 0x3c4a57,
      rim: 0x7d68b4,
      tape: 0xa5f0d6,
      ground: 0x42515d,
      slab: 0x7d68b4,
      below: [0x52626c, 0x72868c, 0x5b6d78, 0x93a5aa],
      matchBelow: [0x84979c, 0x62747e],
    },
  },
  factory: {
    label: "Factory",
    venue: "robot factory",
    floor: [0xa69f93, 0xb3aca0],
    // Upstairs is a steel mezzanine over the poured concrete.
    upperFloor: [0x93a09f, 0xa1adac],
    surface: "concrete",
    upperSurface: "metal",
    sky: 0x5c6b68,
    preview: ["#c2bbae", "#4c8f7e", "#2b544a"],
    deck: {
      ...steel,
      base: 0x343b3a,
      rim: 0x2f5f54,
      tape: 0xffd27a,
      ground: 0x3b4140,
      slab: 0x2f5f54,
      below: [0x45443f, 0x66625b, 0x3f5750, 0x5f7c73],
      matchBelow: [0x7b766d, 0x4d655e],
    },
  },
  airport: {
    label: "Airport",
    venue: "regional airport",
    floor: [0x8e9296, 0x9b9fa2],
    // Arrivals are on the apron. Departures get the carpet.
    upperFloor: [0x769d9d, 0x84aaa8],
    surface: "concrete",
    upperSurface: "carpet",
    sky: 0xffcfaa,
    preview: ["#adb1b3", "#f2f3ee", "#2f8a84"],
    deck: {
      ...steel,
      base: 0x363f49,
      rim: 0xc9cfcf,
      tape: 0xffd077,
      ground: 0x3c444d,
      slab: 0xb7bfc0,
      below: [0x3f464d, 0x5b6268, 0x4a5560, 0x7a868e],
      matchBelow: [0x6f767c, 0x55616b],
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
