import { MeshBasicMaterial, Vector3 } from "three";
import { same, has, floorOf, connectorAt } from "./board.js";
import {
  blastNotes,
  blastTiles,
  greaseTiles,
  inArea,
  roundsText,
} from "./blast.js";
import { markTile } from "./tile-paint.js";
import { unitAt } from "./units.js";
import { robot } from "./models.js";
import {
  box,
  cyl,
  group,
  ink,
  silver,
  white,
  cyan,
  gold,
  orange,
} from "./primitives.js";
import { alarm } from "./gadget-models.js";
import { healthBar, picketer, worker } from "./pieces.js";

const swatch = {
  Flamer: 0xff4b29,
  Mortar: 0xbc79ff,
  Treadfefer: 0xe52f43,
  "Grease Gun": 0xc9b458,
  Glizzy: 0xffd83a,
  Powerfist: 0x2f7bff,
  Arc: cyan,
  Transpose: 0xff62c1,
  Double: 0x209aff,
  Forklift: gold,
};
const sides = [-1, 1];

export function gadgetAt(s, p) {
  if (
    s.gear === "Forklift" &&
    has(s.throwTargets ?? [], p) &&
    !has(s.targets ?? [], p)
  )
    return { name: "toss", label: "Throw here" };
  if (!Object.hasOwn(swatch, s.gear) || !has(s.targets ?? [], p)) return;
  const what = s.gear === "Forklift" ? (s.carry ? "Set down" : "Lift") : s.gear;
  return { name: "gadget", label: what + " target" };
}

export function effectLabel(s, p) {
  const fire = s.fires?.find((f) => same(f.at, p));
  const label = (title, n) => title + " · " + roundsText(n);
  const due = blastNotes(s, s.marks ?? [], p);
  if (due.length) return due.join(" · ");
  if (fire) return label("Hot sauce", fire.remaining);
  const patches = s.grease?.filter(({ at }) => inArea(at, p)) ?? [];
  if (patches.length && !has(s.walls, p) && !has(s.voids, p))
    return label("Grease", Math.max(...patches.map((g) => g.remaining)));
  if (s.double && same(s.double.pos, p))
    return label("Hologram", s.double.remaining);
  if (has(s.blasts ?? [], p)) return "Impact";
  if (has(s.bolts ?? [], p)) return "Arc";
}

function target(g, color, occupied) {
  if (!occupied) {
    cyl(g, ink, 0, 0.054, 0, 0.127, 0.038, "y", 4);
    cyl(g, color, 0, 0.076, 0, 0.085, 0.021, "y", 4);
    return;
  }
  // Outboard corners leave threats, health meters and the tile center clear.
  for (const x of sides)
    for (const z of sides) {
      box(g, ink, x * 0.408, 0.114, z * 0.408, 0.149, 0.067, 0.149);
      box(g, color, x * 0.408, 0.158, z * 0.408, 0.105, 0.031, 0.105);
    }
}

// A flat dark puddle that leaves the robot in it in plain view.
export function grease(g) {
  cyl(g, 0x2b2416, 0, 0.034, 0, 0.45, 0.03, "y", 9);
  cyl(g, 0x6b5a2a, 0.1, 0.052, -0.08, 0.25, 0.012, "y", 9);
  cyl(g, 0xc9b458, 0.17, 0.061, -0.14, 0.07, 0.01, "y", 7);
}

// What Point Defense covers, as four corners around the wearer that move with
// it, and the little turret at its shoulder, clear of the health bar.
export function guardRing(g) {
  for (const x of sides)
    for (const z of sides) {
      box(g, gold, x * 1.26, 0.07, z * 1.43, 0.4, 0.05, 0.07);
      box(g, gold, x * 1.43, 0.07, z * 1.26, 0.07, 0.05, 0.4);
    }
  const turret = group(g, -0.5, 0.7, 0);
  turret.scale.setScalar(1.5);
  cyl(turret, ink, 0, 0, 0, 0.1, 0.06, "y", 12);
  box(turret, white, 0, 0.08, 0, 0.13, 0.1, 0.13, 0.03);
  for (const d of sides)
    cyl(turret, cyan, d * 0.035, 0.09, 0.12, 0.02, 0.14, "z", 8);
}

export function sauce(g, covered, remaining) {
  if (!covered) {
    cyl(g, 0xb01525, 0, 0.042, 0, 0.431, 0.06, "y", 10);
    cyl(g, 0xff4611, 0, 0.083, 0, 0.334, 0.031, "y", 10);
  } else {
    for (const d of sides) {
      box(g, 0xfb4412, 0.441 * d, 0.082, 0, 0.082, 0.076, 0.64);
      box(g, 0xfb4412, 0, 0.082, 0.441 * d, 0.64, 0.076, 0.082);
    }
  }
  for (let i = 0; i < 3; i++) {
    const flare = group(g);
    flare.rotation.y = i * 2.094 + 0.21;
    const x = covered ? 0.422 : 0.194,
      height = covered ? 0.218 : 0.308 + 0.077 * i;
    box(
      flare,
      0xef3014,
      x,
      height * 0.5 + 0.087,
      0,
      0.145,
      height,
      0.155,
      0.038,
    ).rotation.z = -0.198;
    box(
      flare,
      gold,
      x - 0.042,
      height * 0.43 + 0.074,
      0.061,
      0.126,
      height * 0.628,
      0.086,
      0.035,
    ).rotation.z = 0.239;
    if (i < remaining)
      box(
        flare,
        orange,
        x + 0.035,
        height + 0.211,
        0,
        0.086,
        0.116,
        0.084,
      ).rotation.z = 0.49;
  }
}

// Everything the shells in the air are about to hit. `tile` gives a group at a
// board position. A rail runs around each blast, and the clock on the marked
// tile carries a lamp for every round left.
export function blastLayer(board, marks, tile, covered) {
  // Two areas can overlap. The marked tiles win, and nothing is painted twice.
  const centers = marks.map((m) => m.at),
    painted = [];
  for (const mark of marks) {
    const tiles = blastTiles(board, mark).map((t) => t.at);
    for (const p of tiles) {
      const g = tile(p);
      if (mark.splash && !has(painted, p))
        markTile(g, has(centers, p) ? "mark" : "blast", 0, 0, 0.09);
      painted.push(p);
      if (!mark.splash) continue;
      for (const d of sides) {
        if (!has(tiles, [p[0], p[1] + d, ...p.slice(2)]))
          box(g, 0xdc2347, 0, 0.075, 0.466 * d, 1, 0.07, 0.068);
        if (!has(tiles, [p[0] + d, p[1], ...p.slice(2)]))
          box(g, 0xdc2347, 0.466 * d, 0.075, 0, 0.068, 0.07, 1);
      }
    }
    alarmTile(tile(mark.at), covered(mark.at), mark.remaining);
  }
}
function alarmTile(g, covered, remaining) {
  for (const d of sides) {
    box(g, 0xdc2347, 0, 0.085, 0.449 * d, 0.97, 0.066, 0.071);
    box(g, 0xdc2347, 0.449 * d, 0.085, 0, 0.072, 0.066, 0.891);
    box(g, 0xffeda3, 0, 0.127, 0.449 * d, 0.324, 0.035, 0.077);
  }
  const timer = group(
    g,
    covered ? 0.341 : 0,
    covered ? 0.275 : 0.341,
    covered ? 0.379 : 0,
  );
  timer.scale.setScalar(covered ? 0.41 : 0.689);
  timer.rotation.x = -0.48;
  timer.rotation.y = 0.53;
  alarm(timer);
  for (let i = 0; i < remaining; i++) {
    const x = -0.36 + i * 0.2;
    cyl(g, ink, x, 0.12, 0.36, 0.1, 0.1, "y", 10);
    cyl(g, gold, x, 0.2, 0.36, 0.08, 0.12, "y", 10);
  }
}

function serviceBot(g) {
  const shell = group(g);
  cyl(shell, ink, 0, 0.132, 0, 0.324, 0.204, "y", 12);
  cyl(shell, 0x008d91, 0, 0.242, 0, 0.367, 0.166, "y", 12);
  box(shell, white, 0, 0.452, 0, 0.582, 0.342, 0.516, 0.086);
  box(shell, ink, 0, 0.481, 0.216, 0.49, 0.21, 0.173, 0.063);
  for (const d of sides) {
    box(shell, cyan, 0.106 * d, 0.497, 0.302, 0.068, 0.106, 0.022);
    cyl(shell, 0x008d91, 0.29 * d, 0.456, 0, 0.11, 0.066, "x", 12);
    box(shell, silver, 0.358 * d, 0.121, -0.04, 0.175, 0.194, 0.248, 0.037);
  }
  cyl(shell, ink, -0.121, 0.687, -0.12, 0.023, 0.149, "y", 8);
  cyl(shell, gold, -0.121, 0.783, -0.12, 0.066, 0.091, "y", 8);
  return shell;
}

export function carriedPiece(pawn, carry) {
  const seat = group(pawn, -0.162, 1.178, -0.01);
  box(seat, ink, 0, -0.014, 0, 0.55, 0.073, 0.467);
  for (const d of sides)
    box(seat, gold, 0.192 * d, -0.015, 0, 0.091, 0.089, 0.5);
  const cargo = group(seat, 0, 0.026, 0);
  cargo.scale.setScalar(carry.kind === "bot" ? 0.58 : 0.416);
  passengerModel(cargo, carry);
  return seat;
}

export function passengerModel(cargo, carry) {
  if (carry.kind === "bot") serviceBot(cargo);
  else if (carry.kind === "worker") {
    const { bar } = worker(cargo, 4);
    bar.visible = false;
  } else {
    const { bar } = picketer(
      cargo,
      { ...carry.unit, face: 0, stun: 0, maxHP: carry.unit.hp },
      false,
      false,
    );
    bar.visible = false;
  }
}

const glass = [0x208cff, 0x8cffff].map(
  (color, i) =>
    new MeshBasicMaterial({
      color,
      transparent: true,
      opacity: i ? 0.83 : 0.52,
    }),
);

// A projected copy of a courier, with one pip for each move left in it.
export function hologram(g, { bot, gear, yaw = 0, remaining }) {
  cyl(g, 0x0553af, 0, 0.045, 0, 0.415, 0.047, "y", 16);
  cyl(g, cyan, 0, 0.083, 0, 0.364, 0.042, "y", 16);
  const echo = robot(g, bot, gear);
  echo.position.y = 0.133;
  echo.rotation.y = yaw;
  echo.scale.setScalar(0.312);
  echo.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = obj.receiveShadow = false;
    obj.material = glass[obj.material.color.getHex() === cyan ? 1 : 0];
  });
  for (let i = 0; i < remaining; i++)
    box(g, cyan, 0.38, 0.22 + i * 0.136, 0.14, 0.204, 0.045, 0.05);
  return echo;
}

const up = new Vector3(0, 1, 0);
// Scale one shared shape for all spans so the arc stays cheap to batch.
// `mirror` zigzags the other way, so two of them can flicker.
export function lightning(g, from, to, mirror = 0) {
  const dx = to[0] - from[0],
    dz = to[1] - from[1],
    n = Math.max(3, Math.ceil(Math.hypot(dx, dz) * 3));
  let a = new Vector3(0, 0.62, 0);
  for (let i = 1; i <= n; i++) {
    const side = i === n ? 0 : (i + mirror) % 2 ? 0.132 : -0.112;
    const b = new Vector3(
      (dx * i) / n,
      0.62 + side,
      (dz * i) / n + side * 0.42,
    );
    const segment = group(g);
    segment.position.lerpVectors(a, b, 0.5);
    const delta = b.clone().sub(a);
    segment.scale.y = delta.length();
    segment.quaternion.setFromUnitVectors(up, delta.normalize());
    box(segment, 0x5148ce, 0, 0, 0, 0.102, 1.03, 0.102);
    box(segment, cyan, 0, 0, 0, 0.061, 1.09, 0.132);
    box(segment, cyan, 0, 0, 0, 0.132, 1.09, 0.061);
    a = b;
  }
}

export function gadgetLayer(
  s,
  deck,
  terrain,
  world,
  midX,
  midZ,
  mark,
  meters,
  showTargets = true,
) {
  const visible = (p) => floorOf(p) === deck;
  const tile = (p, parent = terrain) =>
    group(parent, p[0] - midX, 0, p[1] - midZ);
  const occupied = (p) =>
    unitAt(s, p) || same(s.parcel, p) || has(s.crates, p) || connectorAt(s, p);
  const actors = [];
  for (const drone of s.drones ?? [])
    if (visible(drone.pos)) {
      const g = tile(drone.pos, world);
      const bot = serviceBot(g);
      actors.push({ kind: "bot", id: drone.id, pos: drone.pos, node: g });
      mark(bot, "picketer", drone.pos, "Service bot · " + drone.hp + "/3 HP");
      meters.push(healthBar(g, 0.96, drone.hp, 3, 0x08c7c6));
    }
  if (s.double && visible(s.double.pos)) {
    const node = tile(s.double.pos, world);
    const echo = hologram(node, {
      bot: s.bot,
      gear: s.gear,
      yaw: Math.atan2(s.heading[0], s.heading[1]),
      remaining: s.double.remaining,
    });
    actors.push({ kind: "double", node, pos: s.double.pos });
    mark(echo, null, s.double.pos, "");
  }
  for (const { at, remaining } of s.fires ?? [])
    if (visible(at)) sauce(tile(at), occupied(at), remaining);
  for (const p of greaseTiles({ board: s, grease: s.grease }))
    if (visible(p)) grease(tile(p));
  const due = (s.marks ?? []).filter((m) => visible(m.at));
  blastLayer(s, due, (p) => tile(p), occupied);
  for (const p of s.blasts ?? [])
    if (visible(p)) {
      const g = tile(p);
      for (let i = 0; i < 6; i++) {
        const ray = group(g);
        ray.rotation.y = (i * Math.PI) / 3;
        box(
          ray,
          i % 2 ? 0x7b3425 : orange,
          0,
          0.067,
          0.313,
          0.124,
          0.058,
          0.256,
        );
      }
    }
  for (const { to } of s.falls ?? [])
    if (visible(to)) {
      const g = tile(to);
      for (const side of sides)
        box(
          g,
          0xa5784f,
          0.299 * side,
          0.061,
          0.161,
          0.134,
          0.061,
          0.142,
        ).rotation.y = 0.58;
    }
  const spans =
    s.arcs ?? s.bolts?.slice(1).map((p, i) => [s.bolts[i], p]) ?? [];
  for (const [a, b] of spans)
    if (visible(a) && visible(b)) lightning(tile(a), a, b);
  if (!showTargets) return actors;
  if (Object.hasOwn(swatch, s.gear))
    for (const p of s.targets ?? [])
      if (visible(p)) {
        const busy =
          occupied(p) ||
          same(s.dock, p) ||
          has(s.pickups, p) ||
          has(s.repairs, p) ||
          has(s.boosts, p) ||
          has(s.ammoPacks ?? [], p) ||
          effectLabel(s, p);
        target(tile(p), swatch[s.gear], busy);
      }
  for (const p of s.throwTargets ?? [])
    if (visible(p) && !has(s.targets ?? [], p)) {
      const g = tile(p);
      target(g, 0xf05819, occupied(p));
    }
  return actors;
}
