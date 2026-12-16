import { Group } from "three";
import { atFloor, connectorAt, floorOf, same } from "./board.js";
import { box, group, cyl, robot } from "./models.js";
import { floorColors, prop } from "./environments.js";
import { pickup, worker, picketer, carton, breakable } from "./pieces.js";
import { carriedPiece } from "./gadget-layers.js";
import { connector, clearance } from "./decks.js";
import { markTile } from "./route-layer.js";

const teams = { A: 0x0082dc, B: 0xe84627 };
const tileGroup = (g, p) => group(g, p[0], 0, p[1]);
const stamp = (points) => new Set(points.map(String));
const white = 0xfffbea,
  ink = 0x152134,
  gold = 0xffc017;

function landmark(tile, name) {
  if (name === "Sofa") {
    for (const d of [-1, 1]) {
      box(tile, 0x278e99, d * 0.205, 0.43, -0.32, 0.4, 0.62, 0.23, 0.07);
      box(tile, 0x52caba, d * 0.2, 0.28, 0.05, 0.4, 0.25, 0.59, 0.06);
      box(tile, 0x278e99, d * 0.42, 0.35, 0, 0.14, 0.45, 0.8, 0.06);
    }
    box(tile, ink, 0, 0.12, 0, 0.82, 0.18, 0.64);
  } else if (name === "Duck") {
    cyl(tile, gold, 0, 0.47, 0, 0.45, 0.53, "y", 12);
    box(tile, 0xffd214, 0, 0.94, 0.17, 0.65, 0.65, 0.63, 0.19);
    box(tile, 0xff6400, 0, 0.85, 0.48, 0.48, 0.15, 0.3, 0.06);
    for (const d of [-1, 1]) {
      box(tile, ink, d * 0.19, 1.04, 0.47, 0.086, 0.105, 0.06, 0.02);
      box(tile, 0xffa61e, d * 0.38, 0.45, 0, 0.17, 0.32, 0.56, 0.075);
    }
  } else if (name === "Handshake") {
    box(tile, ink, 0, 0.32, 0, 0.75, 0.63, 0.75, 0.06);
    for (const d of [-1, 1]) {
      box(
        tile,
        d === 1 ? teams.A : teams.B,
        0.36 * d,
        0.82,
        0,
        0.29,
        0.45,
        0.43,
      ).rotation.z = 0.39 * d;
      box(tile, 0xffc083, d * 0.12, 0.96, 0, 0.34, 0.36, 0.46, 0.07);
      box(
        tile,
        0xffc083,
        d * 0.07,
        1.06,
        0.19 * d,
        0.28,
        0.16,
        0.16,
        0.05,
      ).rotation.z = 0.36;
    }
  } else if (name === "Bus") {
    box(tile, gold, 0, 0.54, 0, 0.84, 0.88, 0.97, 0.08);
    box(tile, ink, 0, 0.69, 0, 0.86, 0.32, 0.99);
    for (const d of [-1, 1]) {
      box(tile, white, 0.25 * d, 0.31, 0.49, 0.18, 0.11, 0.052);
      for (const side of [-1, 1])
        cyl(tile, ink, d * 0.42, 0.16, side * 0.29, 0.154, 0.1, "x", 12);
    }
  }
}

export function terrainLayer(b, deck) {
  const g = new Group();
  const holes = stamp(b.voids),
    walls = stamp(b.walls);
  const props = new Map(b.props.map((p) => [String(p.at), p.name]));
  for (let x = 0; x < b.width; x++)
    for (let y = 0; y < b.height; y++) {
      const p = atFloor([x, y], deck),
        key = String(p);
      if (deck && !holes.has(String([x, y]))) {
        box(g, 0x8394a4, x, -clearance, y, 0.977, 0.08, 0.977);
        if (walls.has(String([x, y])))
          box(g, 0x647280, x, -clearance + 0.2, y, 0.84, 0.36, 0.84);
      }
      if (holes.has(key)) continue;
      const tile = tileGroup(g, p);
      box(tile, deck ? 0x177a91 : 0x383f4a, 0, -0.19, 0, 1, 0.32, 1);
      box(
        tile,
        floorColors[b.theme][(x + y) % 2],
        0,
        -0.035,
        0,
        0.964,
        0.07,
        0.964,
      );
      if (walls.has(key)) {
        const name = props.get(key);
        if (name) landmark(tile, name);
        else if (b.theme === "warehouse") carton(tile, 0, 0, 0, 0.86);
        else {
          const wall = group(tile);
          wall.scale.y = 0.72;
          prop(wall, b.theme, x, y);
        }
      }
      const link = connectorAt(b, p);
      if (link) connector(tile, link, p, false, false, false);
    }
  for (const [team, pads] of Object.entries(b.pads))
    for (const p of pads)
      if (floorOf(p) === deck) {
        cyl(tileGroup(g, p), teams[team], 0, 0.015, 0, 0.405, 0.023, "y", 8);
        cyl(tileGroup(g, p), ink, 0, 0.024, 0, 0.315, 0.025, "y", 8);
      }
  return g;
}
function zone(g, pin) {
  const color =
    teams[pin.team] ??
    (pin.kind === "next" ? 0xaa86d7 : pin.kind === "bus" ? 0x1ba780 : gold);
  for (const p of pin.tiles ?? [pin.at]) {
    const t = tileGroup(g, p);
    box(t, color, 0, 0.022, 0, 0.97, 0.041, 0.97);
    for (const d of [-1, 1])
      for (const [dx, dy] of [
        [0, d],
        [d, 0],
      ]) {
        if (pin.tiles?.some((q) => q[0] === p[0] + dx && q[1] === p[1] + dy))
          continue;
        box(
          t,
          white,
          dx * 0.449,
          0.057,
          dy * 0.449,
          dx ? 0.071 : 0.96,
          0.035,
          dy ? 0.071 : 0.96,
        );
      }
  }
}
function cargo(g, team) {
  box(g, team ? teams[team] : gold, 0, 0.34, 0, 0.65, 0.65, 0.65, 0.04);
  box(g, white, 0, 0.34, 0, 0.12, 0.66, 0.66);
  if (team) {
    cyl(g, ink, -0.19, 0.86, 0, 0.04, 0.65);
    box(g, teams[team], 0.04, 1.08, 0, 0.45, 0.24, 0.04);
  }
}
export function piecesLayer(s, deck, pins) {
  const g = new Group();
  const visible = (p) => p && floorOf(p) === deck;
  for (const pin of pins.filter((p) => visible(p.at))) {
    if (pin.kind === "parcel" || pin.kind === "flag") {
      if (!s.seats.some((a) => same(a.pos, pin.at)))
        cargo(tileGroup(g, pin.at), pin.team);
    } else zone(g, pin);
  }
  for (const p of s.crates.filter(visible)) breakable(tileGroup(g, p));
  for (const [key, kind] of [
    ["repairs", "repair"],
    ["boosts", "boost"],
    ["ammoPacks", "ammo"],
    ["pickups", "box"],
  ])
    for (const p of s[key]?.filter(visible) ?? [])
      pickup(tileGroup(g, p), kind, false);
  for (const w of s.workers)
    if (visible(w.pos)) worker(tileGroup(g, w.pos), w.hp);
  for (const u of s.doubles)
    if (visible(u.pos)) {
      const d = tileGroup(g, u.pos);
      cyl(d, 0x00c4ce, 0, 0.4, 0, 0.32, 0.8, "y", 6);
      box(d, 0x47ffff, 0, 0.62, 0.31, 0.45, 0.18, 0.09);
    }
  for (const { at } of s.fires)
    if (visible(at)) {
      const flame = tileGroup(g, at);
      cyl(flame, 0xff490c, 0, 0.05, 0, 0.45, 0.09);
      for (const d of [-1, 0, 1])
        box(
          flame,
          d ? 0xed3b09 : gold,
          0.17 * d,
          0.19,
          0,
          0.11,
          d ? 0.4 : 0.62,
          0.11,
        ).rotation.z = -0.2;
    }
  for (const { at } of s.marks)
    if (visible(at)) markTile(tileGroup(g, at), "target", 0, 0, 0.13);
  return g;
}
export function patrolModel(parent, unit) {
  const body = tileGroup(parent, unit.pos);
  const ring = unit.stun ? 0x47ffff : 0xf02e20;
  cyl(body, ring, 0, 0.075, 0, 0.49, 0.075, "y", 8);
  cyl(body, ink, 0, 0.106, 0, unit.chaser ? 0.31 : 0.37, 0.024, "y", 8);
  const { person, bar } = picketer(
    body,
    { ...unit, face: 0 },
    !!unit.chaser,
    !!unit.pursuit,
  );
  person.position.y = 0.115;
  // Health faces the camera even as the person turns a corner.
  body.add(bar);
  bar.position.y += person.position.y;
  return { body, model: person, bar };
}
export function courierModel(parent, a) {
  const body = group(parent);
  cyl(
    body,
    teams[a.team],
    0,
    0.085,
    0,
    0.51,
    0.115,
    "y",
    a.id[1] === "1" ? 24 : 4,
  );
  if (a.cover) carton(body, 0, 0.1, 0, 0.8);
  const model = a.cover ? null : robot(body, a.bot, a.gear);
  if (model) {
    model.scale.setScalar(0.35);
    model.position.y = 0.096;
    model.rotation.y = a.team === "A" ? Math.PI / 2 : -Math.PI / 2;
  }
  if (a.carry) carriedPiece(body, { ...a.carry, unit: a.carry });
  if (a.parcel || a.flag) cargo(group(body, -0.31, 0.79, 0), a.flag);
  if (a.shield)
    for (let i = 0; i < 5; i++)
      cyl(
        body,
        0x47ffff,
        0.51 * Math.cos(1.257 * i),
        0.44,
        0.51 * Math.sin(1.257 * i),
        0.04,
        0.77,
      );
  if (!a.hp) body.scale.y = 0.26;
  return { body, model };
}
