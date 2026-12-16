import { LAYERS, CONNECTORS, atFloor } from "../board.js";
import { skeleton, roomId, recipes } from "./recipes.js";
import { tileIndex } from "../board-size.js";

function random(seed) {
  let n = seed | 0;
  return () => {
    n = (n + 0x6d2b79f5) | 0;
    let t = n;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

export function generate(options, attempt = 0) {
  const b = skeleton(options),
    x = b.width / 2,
    y = Math.floor(b.height / 2),
    w = b.width;
  const rng = random(b.seed ^ Math.imul(attempt + 1, 0x94d049bb)),
    decor = random(b.seed ^ 0x314159);
  const base = options.base;
  if (b.locks.length) {
    for (const k of [
      "pads",
      "zones",
      "flags",
      "chutes",
      "bus",
      "start",
      "packageAt",
      "dock",
      "workers",
      "spawns",
    ])
      b[k] = structuredClone(base[k]);
  }
  const reserve = new Set(
    [
      ...axes(b),
      ...b.landmarks.map((l) => l.at),
      ...LAYERS.flatMap((k) => b[k]),
      ...CONNECTORS.flatMap((k) => b[k].map((p) => atFloor(p, 1))),
    ].map(String),
  );
  const pair = (i, j, z = 0) => [
    atFloor([i, j], z),
    atFloor([w - 1 - i, j], z),
  ];
  function place(k, points) {
    if (points.some((p) => reserve.has(String(p)))) return false;
    b[k].push(...points);
    for (const p of points) reserve.add(String(p));
    return true;
  }
  const prop = recipes[b.recipe].prop;
  const [a, c, z] =
    b.mode === "escort"
      ? [x + 10, y + 3, 0]
      : b.mode === "hill"
        ? [x - 1, y, 0]
        : b.mode === "ctf"
          ? [x - 1, y - 2, 1]
          : [x - 1, y + 2, 0];
  if (place("walls", b.mode === "escort" ? [[a, c]] : pair(a, c, z))) {
    const at = atFloor([a, c], z);
    b.props.push({ name: prop, at });
    if (!b.landmarks.some((m) => m.name === prop))
      b.landmarks.push({ name: prop, at });
  }
  // Two tile doorways and central approaches come before optional furniture.
  if (b.mode === "escort") {
    for (const j of [-5, -4, -3, -2, 2, 3]) place("walls", [[x - 2, y + j]]);
    for (const i of [-1, 0, 1, 2]) place("walls", [[x + i, y - 2, 1]]);
  } else {
    for (const dy of [-1, 0, 1]) place("walls", pair(x - 8, y + dy));
    for (const dx of [3, 4]) place("walls", pair(x - dx, y + 5));
    if (b.recipe === "merger")
      for (const dy of [0, 1]) place("walls", pair(x - 2, y + dy, 1));
    if (b.recipe === "duty")
      for (const dx of [2, 4, 6])
        place("walls", pair(x - dx, y + (dx === 4 ? 1 : -1)));
    if (b.recipe === "packing")
      for (const dy of [0, 1]) place("crates", pair(x - 5, y + dy));
  }
  // Fitted modules leave two-square openings into the main gallery.
  // Windows in the mezzanine expose the bypass on the ground floor.
  for (const sign of [-1, 1]) {
    for (const i of [2, 3, 4, 5]) place("walls", pair(i, y + sign * 6));
    for (const i of [2, 3]) place("walls", pair(i, y + sign * 5));
    if (b.mode !== "escort") {
      for (const dx of [6, 7]) place("voids", pair(x - dx, y + sign * 3, 1));
      for (const dx of [4, 5]) place("crates", pair(x - dx, y + sign * 3));
    }
  }
  if (b.mode === "ctf")
    for (const dx of [1, 2, 3]) {
      for (const dy of [-4, -3, 2, 3]) place("voids", pair(x - dx, y + dy, 1));
    }
  if (b.mode === "hill")
    for (const dx of [2, 3]) place("walls", pair(x - dx, y));
  if (b.mode === "dom")
    for (const dx of [3, 4, 5]) place("voids", pair(x - dx, y + 3, 1));
  // Change the intersections on the way to the objectives independently
  // of cosmetic props. Both teams get the same obstructed side.
  const elbow = random(b.seed ^ Math.imul(attempt + 1, 0xfad526));
  if (b.seed !== 1) {
    const modules = [
      [-7, -5],
      [-5, -4],
      [-5, 2],
      [-3, -1],
      [-7, 4],
      [-9, -2],
      [-9, 3],
    ];
    for (const [dx, dy] of modules) {
      if (elbow() < 0.45)
        place(elbow() < 0.4 ? "crates" : "walls", pair(x + dx, y + dy));
    }
  }
  for (const [layer, dx, dy] of [
    ["repairs", 7, 3],
    ["boosts", 6, 1],
    ["ammoAt", 8, -4],
    ["boxesAt", 4, 4],
  ])
    place(layer, pair(x - dx, y + dy));
  // Each open room has several modules. Choose recesses and partitions in
  // mirrored pairs while keeping central movement lanes and doorways open.
  const probability = { light: 0.23, normal: 0.49, dense: 0.77 }[b.density];
  for (let j = 1; j < b.height - 2; j += 3)
    for (let i = 1; i < x - 1; i += 3) {
      const u = i + Math.floor(2 * rng()),
        v = j + Math.floor(2 * rng());
      if ((u > x - 10 && Math.abs(v - y) <= 5) || rng() > probability) continue;
      const vertical = rng() < 0.5;
      const k = rng() < 0.35 ? "crates" : "walls";
      place(k, pair(u, v));
      if (vertical || u + 1 < x - 1)
        place(k, pair(u + Number(!vertical), v + Number(vertical)));
    }
  for (const at of b.crates)
    if (decor() < 0.35) b.props.push({ name: "Freight", at });
  if (b.locks.length) {
    const locked = (p) => b.locks.includes(roomId(b, p));
    for (const k of LAYERS)
      if (k !== "workers" && k !== "spawns")
        b[k] = [...b[k].filter((p) => !locked(p)), ...base[k].filter(locked)];
    for (const k of ["props", "landmarks"])
      b[k] = [
        ...b[k].filter((p) => !locked(p.at)),
        ...base[k].filter((p) => locked(p.at)),
      ];
  }
  b.attempt = attempt;
  return b;
}

export function canonicalize(b) {
  for (const k of LAYERS)
    if (!["workers", "spawns"].includes(k))
      b[k].sort((a, c) => tileIndex(b, a) - tileIndex(b, c));
  // Snapshot keys are rebuilt in a fixed order by normalizeArena.
  let lo = 2166136261,
    hi = 0x9747b28c;
  for (const c of JSON.stringify(b)) {
    lo = Math.imul(lo ^ c.charCodeAt(0), 16777619);
    hi = Math.imul(hi ^ c.charCodeAt(0), 0x5bd1e995);
  }
  b.hash = [lo, hi]
    .map((i) => (i >>> 0).toString(16).padStart(8, "0"))
    .join("");
  return b;
}
