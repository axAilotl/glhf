import { LAYERS, atFloor } from "../board.js";
import { themeIds } from "../themes.js";
import { clockOf, clockVersion } from "../arena-clock.js";
import { movementOf } from "../movement-budget.js";
import { twin } from "./symmetry.js";
export const themes = themeIds;
export const sizes = { compact: [24, 17], large: [30, 22], grand: [36, 27] };
export const sizeTitles = Object.fromEntries(
  Object.entries(sizes).map(([k, [w, h]]) => [k, w + " × " + h]),
);
export const genres = {
  hill: "King of the Hill",
  ctf: "Capture the Parcel",
  dom: "Domination",
  escort: "Escort",
};
export const modes = {
  hill: "Standing Meeting",
  ctf: "Return to Sender",
  dom: "Hostile Takeover",
  escort: "Last Bus",
};
// The generator behind new layouts. A board made without a version, or with an
// older one, keeps the original plans so every published seed still holds.
// Version 3 drew the first of these layouts. Version 4 also makes sure that a
// courier who flies has somewhere to do it. Version 5 draws grand boards for
// the faster walk of movement version 2 and leaves the other sizes as they are.
export const generator = 5;
// A saved scenario names its own version, since it is regenerated on loading.
export const requestedMovement = ({
  size,
  generatorVersion,
  movementVersion = generatorVersion >= 5 ? 2 : 1,
}) => movementOf({ size, movementVersion });
// The options of a map for a new match. Everything that draws one asks here. It
// gets the current generator and clock unless it names an older generator, whose
// seeds keep the clock they were published with. makeArena alone adds no clock.
export const newMap = ({
  generatorVersion = generator,
  clockVersion: clock = generatorVersion >= 5 ? clockVersion : 1,
  ...options
} = {}) => ({ ...options, generatorVersion, clockVersion: clock });
// The preset of a recipe: seed 1 on the tiles it always had, with the clock of a
// new match.
export const presetMap = (recipe, mode) => ({
  recipe,
  mode,
  seed: 1,
  clockVersion,
});
// `themes` and `leans` belong to every version since 3. A lean is how often a
// seed takes that feature. The first theme list is for layouts with belts.
export const recipes = {
  packing: {
    salt: 0x51f9,
    title: "Packing Slip",
    theme: "warehouse",
    size: "compact",
    modes: ["hill", "dom"],
    rooms: ["Returns", "Mezzanine", "Email square"],
    prop: "Sofa",
    themes: [
      ["factory", "warehouse"],
      ["warehouse", "server", "diner"],
    ],
    leans: { turn: 0.65, rival: 0.35, rubble: 0.5, belts: 0.6, trench: 0.3 },
  },
  merger: {
    salt: 0x48d4,
    title: "Hostile Merger",
    theme: "office",
    size: "large",
    modes: ["ctf", "dom", "hill"],
    rooms: ["Ball Pit", "Handshake", "West Atrium"],
    prop: "Handshake",
    themes: [
      ["lab", "factory"],
      ["office", "lab", "cyberpunk"],
    ],
    leans: { turn: 0.7, rival: 0.65, rubble: 0.25, belts: 0.4, trench: 0.45 },
  },
  duty: {
    salt: 0x62bb,
    title: "Duty Free",
    theme: "desert",
    size: "large",
    modes: ["dom", "ctf", "hill"],
    rooms: ["Oversize", "Passport", "Arrivals"],
    prop: "Duck",
    themes: [["airport"], ["desert", "airport", "city", "space"]],
    leans: { turn: 0.7, rival: 0.4, rubble: 0.65, belts: 0.5, trench: 0.3 },
  },
  bus: {
    salt: 0x52c0,
    title: "Last Bus",
    theme: "city",
    size: "large",
    modes: ["escort"],
    rooms: ["Food Court", "Payroll", "Bus Stop"],
    prop: "Bus",
  },
  ridge: {
    salt: 0x3d7e,
    title: "Company Retreat",
    theme: "forest",
    size: "large",
    modes: ["hill", "dom", "ctf"],
    rooms: ["Campfire Sync", "Trust Fall", "Quiet Reflection"],
    prop: "Moose",
    authored: false,
    themes: [["forest"], ["forest"]],
    leans: { turn: 0, rival: 0.5, rubble: 0.65, belts: 0, trench: 0 },
  },
  carousel: {
    salt: 0x2b67,
    title: "Baggage Claim",
    theme: "airport",
    size: "large",
    modes: ["dom", "hill", "ctf"],
    rooms: ["Carousel", "Customs", "Lost and Found"],
    prop: "Duck",
    authored: false,
    since: 3,
    themes: [
      ["airport", "factory"],
      ["airport", "factory"],
    ],
    leans: { turn: 0.75, rival: 0.35, rubble: 0.3, belts: 1, trench: 0.2 },
  },
};
export const defaultRecipe = {
  hill: "packing",
  dom: "duty",
  ctf: "merger",
  escort: "bus",
};
// Which layouts a recipe can roll. A locked reroll keeps the base's objectives,
// so a board converted to a mode its recipe never rolls can still refit rooms.
export function optionsFor(o = {}) {
  const spec = settingsFor(o);
  const r = recipes[spec.recipe];
  const held =
    spec.locks.length &&
    o.base?.recipe === spec.recipe &&
    o.base.mode === spec.mode;
  if (!r.modes.includes(spec.mode) && !held)
    throw Error(
      r.title +
        " does not support that mode as a new layout. Convert a board to " +
        modes[spec.mode] +
        " in Map Foundry, or choose another recipe.",
    );
  return spec;
}

// What a finished board may declare. The recipe records whose terrain it is.
// Any mode is allowed, since normalizeArena still has to prove the routes.
export function settingsFor(o = {}) {
  if (!o || typeof o !== "object" || Array.isArray(o))
    throw Error("Choose a Foundry recipe.");
  for (const key of ["mode", "recipe", "size", "theme", "density"]) {
    if (o[key] !== undefined && typeof o[key] !== "string")
      throw Error("Invalid " + key + ".");
  }
  const recipe = o.recipe ?? defaultRecipe[o.mode ?? "hill"];
  if (!Object.hasOwn(recipes, recipe)) throw Error("Choose a Foundry recipe.");
  const r = recipes[recipe],
    {
      mode = r.modes[0],
      size = r.size,
      theme = r.theme,
      density = "normal",
      seed = 1,
      locks = [],
    } = o;
  if (!Object.hasOwn(modes, mode)) throw Error("Choose a Foundry mode.");
  if (
    !Object.hasOwn(sizes, size) ||
    !themes.includes(theme) ||
    !["light", "normal", "dense"].includes(density)
  )
    throw Error("Choose a Foundry size, theme and density.");
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw Error("Seed must be an unsigned 32-bit integer.");
  const [width, height] = sizes[size],
    rooms = (width / 6) * Math.floor(height / 5);
  if (
    !Array.isArray(locks) ||
    locks.length > Math.max(20, rooms) ||
    locks.some((n) => !Number.isInteger(n) || n < 0 || n >= rooms)
  )
    throw Error("Invalid room lock.");
  return {
    mode,
    recipe,
    size,
    width,
    height,
    floors: 2,
    theme,
    density,
    seed,
    locks: [...new Set(locks)].sort((a, b) => a - b),
  };
}
export function roomId(b, p) {
  return (
    (Math.min(Math.floor(b.height / 5) - 1, Math.floor(p[1] / 5)) * b.width) /
      6 +
    Math.floor(p[0] / 6)
  );
}

// Each competitive room has a partner on the other team's half. Keep the pair
// intact on a reroll, even for an older board with just one lock ID. A turned
// board's rooms don't line up with their partners, so ask about a tile.
export function lockAt(b) {
  const ids = new Set(b.locks);
  return (p) =>
    ids.has(roomId(b, p)) ||
    (b.mode !== "escort" && ids.has(roomId(b, twin(b, p))));
}
export function lockedRooms(b) {
  const columns = b.width / 6,
    locked = lockAt(b);
  return new Set(
    Array.from({ length: columns * Math.floor(b.height / 5) }, (_, id) => id)
      // The middle of the room stands for the whole of it.
      .filter((id) =>
        locked([(id % columns) * 6 + 2, Math.floor(id / columns) * 5 + 2]),
      ),
  );
}

export const middleOf = ({ tiles }) => tiles[Math.floor(tiles.length / 2)];
export function square(name, x, y, z) {
  const tiles = [];
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++) tiles.push(atFloor([x + i, y + j], z));
  return { name, tiles };
}

export const axes = (b) => [
  ...b.pads.A,
  ...b.pads.B,
  ...b.zones.flatMap((z) => z.tiles),
  ...Object.values(b.flags),
  ...Object.values(b.chutes),
  ...b.bus,
  b.packageAt,
  b.dock,
];

// Seed 1 keeps the four authored starter plans on the original footprints.
export const starter = (b) =>
  b.seed === 1 &&
  !b.locks.length &&
  b.size !== "grand" &&
  recipes[b.recipe].authored !== false;

export function skeleton(options) {
  const spec = optionsFor(options);
  const { width: w, height: h, recipe, mode } = spec,
    r = recipes[recipe];
  const x = w / 2,
    y = Math.floor(h / 2),
    east = w - 1;
  const b = {
    ...spec,
    layout: r.title,
    title: r.title,
    generatorVersion: 1,
    movementVersion: options.movementVersion ?? 1,
    ...clockOf({ mode, clockVersion: options.clockVersion }),
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    pads: { A: [], B: [] },
    zones: [],
    flags: {},
    chutes: {},
    bus: [],
    landmarks: [],
    props: [],
  };
  if (!starter(spec)) return b;
  const landmark = (name, at) => b.landmarks.push({ name, at });
  const pair = (px, py, z = 0) => [
    atFloor([px, py], z),
    atFloor([east - px, py], z),
  ];
  const home = (px, py, z = 0) => {
    for (const yy of [py, py + 1, py - 1]) {
      const [a, c] = pair(px, yy, z);
      b.pads.A.push(a);
      if (mode !== "escort") b.pads.B.push(c);
    }
  };
  if (mode === "escort") {
    home(x - 9, y);
    b.packageAt = [x - 3, y - 4, 1];
    b.dock = [x + 8, y - 2, 1];
    b.bus = [-1, 0, 1].map((d) => [x + 8, y + 3 + d]);
    b.workers = [
      [x - 6, y + 2],
      [x, y + 4],
      [x + 1, y + 4],
      [x + 4, y - 4, 1],
    ];
    b.spawns = [
      [x, y - 6],
      [x + 4, y + 6],
      [x + 9, y - 5, 1],
      [x - 8, y + 5],
    ];
    b.elevators = [
      [x - 6, y - 2],
      [x + 5, y - 1],
    ];
    b.ramps = [
      [x - 4, y + 1],
      [x + 3, y + 2],
    ];
    b.stairs = [[x + 6, y - 3]];
    b.ladders = [[x - 2, y]];
    landmark("Food Court", [x - 5, y + 2]);
    landmark("Payroll", b.workers[3]);
    landmark("Bus Stop", b.bus[1]);
    landmark("Loading", b.dock);
  } else if (mode === "ctf") {
    home(x - 7, y - 1, 1);
    [b.flags.A, b.flags.B] = pair(x - 9, y - 1, 1);
    [b.chutes.A, b.chutes.B] = pair(x - 6, y + 1);
    b.elevators = [...pair(x - 7, y + 2), ...pair(x - 4, y - 3)];
    b.ramps = pair(x - 4, y + 1);
    b.stairs = pair(x - 2, y - 2);
    b.ladders = pair(x - 8, y - 2);
    landmark(r.rooms[0], [x, y + 2]);
    landmark(r.rooms[1], [x, y - 1, 1]);
    landmark(r.rooms[2], [x - 9, y + 1, 1]);
  } else if (mode === "dom") {
    home(x - 7, y - 2);
    b.zones = [
      square(r.rooms[0], x - 6, y + 3, 0),
      square(r.rooms[1], x, y - 2, 1),
      square(r.rooms[2], x + 5, y + 3, 0),
    ];
    b.ramps = pair(x - 4, y - 2);
    b.elevators = pair(x - 5, y + 1);
    b.stairs = pair(x - 8, y - 1);
    b.ladders = pair(x - 3, y);
  } else {
    const reverse = spec.seed % 3 === 0;
    home(x - 6, y + (reverse ? 3 : -3));
    b.zones = [
      square(r.rooms[0], x, y - 4, 0),
      square(r.rooms[1], x, y, 1),
      square(r.rooms[2], x, y + 4, 0),
    ];
    if (reverse) b.zones.reverse();
    b.ramps = [
      [x - 3, y - 2],
      [x + 3, y - 2],
    ];
    b.elevators = [
      [x - 3, y + 2],
      [x + 3, y + 2],
    ];
    b.stairs = pair(x - 5, y);
    b.ladders = pair(x - 4, y + 1);
  }
  for (const z of b.zones) landmark(z.name, z.tiles[4]);
  if (recipe === "merger") landmark("Window Wash", [x - 8, y, 1]);
  if (recipe === "duty") landmark("Staff corridor", [x, y + 5]);
  b.start = b.pads.A[0];
  b.packageAt ??= b.flags.B ?? b.zones[0].tiles[4];
  b.dock ??= b.chutes.A ?? b.zones[2].tiles[4];
  // Raised floors are continuous where the routes run. Leave the edges
  // and the space above the outer loops open for jumps and drops.
  for (let i = 0; i < w; i++)
    for (let j = 0; j < h; j++) {
      const span =
        mode === "escort"
          ? j >= y - 6 && j <= y + 2
          : mode === "ctf"
            ? j >= y - 4 && j <= y + 3
            : Math.abs(j - y) <=
              (recipe === "packing" && mode === "hill" ? 2 : 3);
      if (!span || i < 2 || i >= w - 2) b.voids.push([i, j, 1]);
    }
  return b;
}
