import { Group } from "three";
import { atFloor, connectorAt, floorOf, has, same } from "./board.js";
import { beltAt, heading, isRubble, rampTeam } from "./ground.js";
import { box, group, cyl, robot } from "./models.js";
import { floorDetail, prop } from "./environments.js";
import { contactShade, floorSurface } from "./floor-surface.js";
import { themes } from "./themes.js";
import { teams } from "./livery.js";
import { returnMarks } from "./match-return.js";
import { closing, insideArea } from "./modes/rumble.js";
import { isRumble } from "./modes/scenarios.js";
import { pickup, worker, picketer, carton, breakable } from "./pieces.js";
import { barStates, courierVitals } from "./unit-vitals.js";
import {
  blastLayer,
  carriedPiece,
  grease,
  guardRing,
  hologram,
  sauce,
} from "./gadget-layers.js";
import { greaseTiles } from "./blast.js";
import { buildOf, slimeCoat } from "./gadget-models.js";
import { slimed } from "./slime-coat.js";
import { cliff, connector, clearance, directions } from "./decks.js";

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
  } else if (name === "Moose") {
    // Head of People. Wears the lanyard outdoors.
    const hide = 0x7a4a2b,
      antler = 0xf0d9a8;
    box(tile, hide, 0, 0.55, -0.08, 0.46, 0.4, 0.74, 0.09);
    box(tile, hide, 0, 0.84, 0.27, 0.27, 0.4, 0.24, 0.07);
    box(tile, 0x996441, 0, 0.98, 0.42, 0.24, 0.22, 0.34, 0.07);
    box(tile, teams.A, 0, 0.69, 0.36, 0.3, 0.07, 0.15);
    box(tile, white, 0, 0.55, 0.32, 0.17, 0.2, 0.05);
    for (const d of [-1, 1]) {
      for (const z of [-0.33, 0.18])
        box(tile, ink, d * 0.15, 0.19, z, 0.11, 0.38, 0.11);
      box(tile, ink, d * 0.125, 1.04, 0.45, 0.03, 0.07, 0.07);
      box(tile, antler, d * 0.27, 1.17, 0.27, 0.31, 0.07, 0.1);
      box(tile, antler, d * 0.4, 1.27, 0.27, 0.08, 0.25, 0.31, 0.03);
    }
  }
}

// Loose blocks up to half the height of a crate. Keep the tallest at the edge
// so a courier standing here stays in view.
const blocks = [
  [-0.29, -0.31, 0.34, 0.36, 0.4],
  [0.27, -0.33, 0.4, 0.28, -0.3],
  [0.35, 0.05, 0.26, 0.22, 0.7],
  [-0.36, 0.1, 0.24, 0.26, -0.5],
  [0.02, -0.06, 0.4, 0.12, 0.2],
  [-0.2, 0.34, 0.36, 0.16, 0.9],
  [0.24, 0.34, 0.3, 0.13, -0.2],
];
const stones = [0x8f8577, 0xb0a594, 0x6f675d];
function rubblePile(tile, [x, y]) {
  const pile = group(tile);
  pile.rotation.y = ((x * 3 + y * 5) % 4) * (Math.PI / 2);
  box(pile, 0x57514a, 0, 0.012, 0, 0.95, 0.024, 0.95);
  for (const [i, [u, v, size, height, turn]] of blocks.entries())
    box(
      pile,
      stones[(i + x + y) % 3],
      u,
      height / 2,
      v,
      size,
      height,
      size * 0.8,
    ).rotation.y = turn;
}
// The chevrons point the way it runs. Rails follow its sides.
function belt(tile, dir) {
  const bed = group(tile),
    [dx, dy] = heading(dir);
  bed.rotation.y = Math.atan2(-dx, -dy);
  box(bed, 0x232b36, 0, 0.02, 0, 0.86, 0.04, 1);
  for (const d of [-1, 1]) {
    box(bed, 0x8fa3b5, d * 0.455, 0.045, 0, 0.07, 0.09, 1);
    for (const z of [-0.33, 0, 0.33])
      box(bed, white, d * 0.13, 0.05, z, 0.34, 0.03, 0.1).rotation.y =
        -d * 0.62;
  }
}
// Its own color, plus one post for Team A and two for Team B.
function teamRamp(tile, team, p, drop) {
  connector(tile, "ramp" + team, p, false, false, false, drop);
  for (const d of team === "A" ? [0] : [-0.13, 0.13]) {
    box(tile, ink, 0.4, 0.42, -0.38 + d, 0.07, 0.84, 0.07);
    box(tile, teams[team], 0.4, 0.86, -0.38 + d, 0.13, 0.16, 0.11);
  }
}

// One floor. The upper one brings a relief of the ground below it, unless the
// ground is drawn too and `drop` says how far down that is.
// Half-segments meet at fence corners. Crates and the gate fill gaps in
// the perimeter. Their meshes belong to the removable pieces layer.
function chainLink(t, b, p) {
  const [x, y] = p;
  const neighbours = [...b.fence, b.gate, ...b.crates];
  box(t, ink, 0, 0.42, 0, 0.08, 0.84, 0.08);
  box(t, gold, 0, 0.84, 0, 0.13, 0.09, 0.13);
  for (const [dx, dy] of [
    [0, 1],
    [0, -1],
    [1, 0],
    [-1, 0],
  ]) {
    if (!has(neighbours, [x + dx, y + dy])) continue;
    const panel = group(t, dx * 0.25, 0, dy * 0.25);
    if (dy) panel.rotation.y = Math.PI / 2;
    for (const h of [0.12, 0.71])
      box(panel, 0x455766, 0, h, 0, 0.5, 0.055, 0.065);
    for (const d of [-1, 1])
      box(panel, 0x8198a3, 0, 0.42, 0, 0.76, 0.032, 0.035).rotation.z =
        d * 0.87;
  }
}
export function terrainLayer(b, deck, drop = 0) {
  const g = new Group();
  const holes = stamp(b.voids),
    walls = stamp(b.walls);
  const palette = themes[b.theme].deck,
    [below, belowWall] = palette.matchBelow;
  const floor = [];
  const props = new Map(b.props.map((p) => [String(p.at), p.name]));
  for (let x = 0; x < b.width; x++)
    for (let y = 0; y < b.height; y++) {
      const p = atFloor([x, y], deck),
        key = String(p);
      if (deck && !drop && !holes.has(String([x, y]))) {
        box(g, below, x, -clearance, y, 0.977, 0.08, 0.977);
        if (walls.has(String([x, y])))
          box(g, belowWall, x, -clearance + 0.2, y, 0.84, 0.36, 0.84);
      }
      if (holes.has(key)) continue;
      const tile = tileGroup(g, p);
      box(tile, deck ? palette.slab : palette.ground, 0, -0.19, 0, 1, 0.32, 1);
      floor.push(p);
      if (deck && palette.cliff)
        for (const d of directions) {
          const [u, v] = [x + d[0], y + d[1]];
          const inside = u >= 0 && v >= 0 && u < b.width && v < b.height;
          if (!inside || holes.has(String(atFloor([u, v], deck))))
            cliff(tile, p, d, palette.cliff);
        }
      if (walls.has(key)) {
        const name = props.get(key);
        if (name) landmark(tile, name);
        else if (b.theme === "warehouse") carton(tile, 0, 0, 0, 0.86);
        else {
          const wall = group(tile);
          wall.scale.y = 0.72;
          prop(wall, b.theme, x, y, deck);
        }
      } else if (b.fence && has(b.fence, p)) chainLink(tile, b, p);
      else if (isRubble(b, p)) rubblePile(tile, p);
      else if (beltAt(b, p)) belt(tile, beltAt(b, p));
      else if (rampTeam(b, p))
        teamRamp(tile, rampTeam(b, p), p, drop || clearance);
      else floorDetail(tile, b.theme, p);
      const link = connectorAt(b, p);
      if (link)
        connector(tile, link, p, false, false, false, drop || clearance);
    }
  floorSurface(g, b.theme, floor, deck);
  contactShade(
    g,
    b.walls.filter((p) => floorOf(p) === deck),
  );
  // A rumble board has more of these than there are robots, so there they wait
  // for the seats in `piecesLayer`.
  if (!isRumble(b.mode)) homePads(g, b, deck, Object.keys(b.pads));
  return g;
}
function homePads(g, b, deck, sides) {
  for (const team of sides)
    for (const p of b.pads[team])
      if (floorOf(p) === deck) {
        cyl(tileGroup(g, p), teams[team], 0, 0.015, 0, 0.405, 0.023, "y", 8);
        cyl(tileGroup(g, p), ink, 0, 0.024, 0, 0.315, 0.025, "y", 8);
      }
}
// The closing area of a rumble. Ground that is closed is dark with red bars,
// and a red rail runs around what is left. Ground that closes next keeps its
// own floor under yellow bars, inside a yellow rail.
const shut = { plate: 0x3a2430, bar: 0xe0243c, rail: 0xff2f45, width: 0.13 },
  soon = { bar: 0xffb300, rail: 0xffc71f, width: 0.08 };
function areaLayer(g, s, deck) {
  const { board: b, round } = s;
  const next = closing(s);
  const holes = stamp(b.voids);
  const open = (p) => insideArea(b, round, p);
  const stays = (p) => !next || insideArea(b, next.start, p);
  for (let x = 0; x < b.width; x++)
    for (let y = 0; y < b.height; y++) {
      const p = atFloor([x, y], deck);
      if (holes.has(String(p)) || (open(p) && stays(p))) continue;
      const tile = tileGroup(g, p);
      const { plate, bar, rail, width } = open(p) ? soon : shut;
      if (plate) box(tile, plate, 0, 0.018, 0, 1, 0.024, 1);
      box(tile, bar, 0, 0.026, 0, width, 0.024, 1.12).rotation.y = Math.PI / 4;
      const inner = open(p) ? stays : open;
      for (const [dx, dy] of directions) {
        const [u, v] = [x + dx, y + dy];
        if (u < 0 || v < 0 || u >= b.width || v >= b.height) continue;
        if (inner(atFloor([u, v], deck)))
          box(
            tile,
            rail,
            dx * 0.46,
            0.05,
            dy * 0.46,
            dx ? 0.1 : 1,
            0.1,
            dy ? 0.1 : 1,
          );
      }
    }
}
function objectiveModel(t, pin) {
  const teal = 0x30f5cf,
    red = 0xff5235;
  if (pin.kind === "key") {
    const key = group(t, 0, 0.39, 0);
    key.rotation.y = Math.PI / 4;
    cyl(key, ink, -0.19, 0, 0, 0.18, 0.09, "z", 8);
    cyl(key, gold, -0.19, 0, 0, 0.1, 0.1, "z", 8);
    box(key, ink, 0.16, 0, 0, 0.44, 0.105, 0.09);
    for (const x of [0.2, 0.33]) box(key, ink, x, -0.08, 0, 0.08, 0.12, 0.09);
  } else if (pin.kind === "fence") {
    for (const z of [-0.46, 0.46]) box(t, ink, 0, 0.47, z, 0.15, 0.94, 0.1);
    for (const h of [0.26, 0.7]) {
      box(t, red, 0, h, 0, 0.13, 0.18, 1);
      for (const z of [-0.28, 0, 0.28])
        box(t, white, 0, h, z, 0.14, 0.19, 0.13);
    }
  } else if (pin.kind === "plate") {
    const light = pin.holder || pin.latched ? teal : gold;
    cyl(t, ink, 0, 0.065, 0, 0.42, 0.07, "y", 8);
    cyl(t, light, 0, 0.115, 0, 0.34, 0.04, "y", 8);
    for (const x of [-0.16, 0, 0.16]) box(t, ink, x, 0.14, 0, 0.07, 0.02, 0.34);
  } else if (pin.kind === "display" || pin.kind === "terminal") {
    const display = pin.kind === "display";
    const sign = group(t, 0, 0, -0.39);
    box(sign, ink, 0, 0.38, 0, 0.1, 0.76, 0.1);
    box(sign, ink, 0, 0.73, 0, 0.82, 0.49, 0.105, 0.04);
    for (const y of [0.62, 0.74, 0.86])
      box(
        sign,
        display ? teal : red,
        0,
        y,
        0,
        display ? 0.55 : 0.23,
        0.05,
        0.11,
      );
  } else if (pin.kind === "incoming") {
    for (const d of [-1, 1])
      box(t, ink, 0, 0.07, 0, 0.78, 0.04, 0.13).rotation.y = (d * Math.PI) / 4;
  } else if (pin.kind === "gate" || pin.kind === "dock") {
    for (const d of [-1, 1])
      box(t, ink, 0.12 * d, 0.07, 0, 0.12, 0.035, 0.37).rotation.y = d * 0.66;
  }
}
function zone(g, pin) {
  const accent = {
    gate: pin.confirmed ? 0x28e6ac : pin.candidate ? gold : 0x7c8ea5,
    plate: pin.latched || pin.holder ? 0x21ba98 : gold,
    customs: 0x9181e0,
    display: 0x4faed6,
    terminal: 0xee8247,
    dock: 0x28d095,
    incoming: 0xf8644d,
  };
  const color =
    accent[pin.kind] ??
    teams[pin.team] ??
    (pin.kind === "next" ? 0xaa86d7 : pin.kind === "bus" ? 0x1ba780 : gold);
  for (const p of pin.tiles ?? [pin.at]) {
    const t = tileGroup(g, p);
    objectiveModel(t, pin);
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
// Where knocked-out robots come back. The set in use is a full landing pad in
// team colour. The others are only outlined until their meeting is near.
function returnPad(tile, { team, now }) {
  const [pad, inner] = now ? [0.62, 0.53] : [0.24, 0.17];
  const plate = group(tile);
  plate.rotation.y = Math.PI / 4;
  cyl(plate, now ? white : 0x5d6672, 0, 0.018, 0, pad, 0.026, "y", 4);
  cyl(plate, now ? teams[team] : 0xaab2ba, 0, 0.03, 0, inner, 0.022, "y", 4);
  if (!now) return;
  for (const x of [-1, 1])
    for (const z of [-0.13, 0.13])
      box(tile, white, x * 0.105, 0.045, z, 0.28, 0.02, 0.085).rotation.y =
        -x * 0.62;
}
// Crates are cover, so they fade with the terrain rather than the pieces.
export function cratesLayer(s, deck) {
  const g = new Group();
  const here = s.crates.filter((p) => floorOf(p) === deck);
  for (const p of here) breakable(tileGroup(g, p));
  contactShade(g, here);
  return g;
}
export function piecesLayer(s, deck, pins) {
  const g = new Group();
  const visible = (p) => p && floorOf(p) === deck;
  let marks = returnMarks(s);
  if (isRumble(s.mode)) {
    areaLayer(g, s, deck);
    const playing = s.seats.filter((a) => !a.out).map((a) => a.team);
    homePads(g, s.board, deck, playing);
    marks = marks.filter(({ team }) => playing.includes(team));
  }
  for (const mark of marks)
    if (visible(mark.at)) returnPad(tileGroup(g, mark.at), mark);
  for (const pin of pins.filter((p) => visible(p.at))) {
    if (pin.kind === "parcel" || pin.kind === "flag") {
      if (!s.seats.some((a) => same(a.pos, pin.at)))
        cargo(tileGroup(g, pin.at), pin.team);
    } else zone(g, pin);
  }
  for (const [key, kind] of [
    ["repairs", "repair"],
    ["boosts", "boost"],
    ["ammoPacks", "ammo"],
    ["pickups", "box"],
  ])
    for (const p of s[key]?.filter(visible) ?? [])
      pickup(tileGroup(g, p), kind, false);
  // Leave the middle of an occupied tile to whoever is standing on it.
  const busy = (p) =>
    has(s.crates, p) ||
    [...s.seats, ...s.patrol, ...s.workers, ...s.doubles].some((u) =>
      same(u.pos, p),
    );
  for (const { at, remaining } of s.fires)
    if (visible(at)) sauce(tileGroup(g, at), busy(at), remaining);
  for (const p of greaseTiles(s)) if (visible(p)) grease(tileGroup(g, p));
  const due = s.marks.filter((m) => visible(m.at));
  blastLayer(s.board, due, (p) => tileGroup(g, p), busy);
  return g;
}
// Workers and decoys stay out of the terrain batch, so they can be carried,
// thrown, swapped and walked along.
export function workerModel(parent, unit, s, states) {
  const body = tileGroup(parent, unit.pos);
  const { bar, paint, maxHP } = worker(body, unit.hp);
  if (!states) return { body };
  bar.clear();
  return { body, show: barStates(bar, states, maxHP, () => paint) };
}
export function doubleModel(parent, unit, s) {
  const body = tileGroup(parent, unit.pos);
  const { bot, gear } = s.seats.find((a) => a.id === unit.owner);
  hologram(body, { bot, gear, remaining: unit.steps.length });
  return { body };
}
// Slime is drawn from the frame itself, so scrubbing to a stuck turn shows it.
function coated(body, model) {
  const build = buildOf(model, body);
  return { goo: slimeCoat(group(body), build), build };
}
export function patrolModel(parent, unit, s, states) {
  const body = tileGroup(parent, unit.pos);
  const ring = unit.stun ? 0x47ffff : 0xf02e20;
  cyl(body, ring, 0, 0.075, 0, 0.49, 0.075, "y", 8);
  cyl(body, ink, 0, 0.106, 0, unit.chaser ? 0.31 : 0.37, 0.024, "y", 8);
  const { person, bar, paint } = picketer(
    body,
    { ...unit, face: 0 },
    !!unit.chaser,
    !!unit.pursuit,
  );
  person.position.y = 0.115;
  // Health faces the camera even as the person turns a corner.
  body.add(bar);
  bar.position.y += person.position.y;
  if (states) bar.clear();
  return {
    body,
    model: person,
    bar,
    ...(states && { show: barStates(bar, states, unit.maxHP, () => paint) }),
    ...(slimed(s, unit) ? coated(body, person.children[0]) : {}),
  };
}
// Face the way it last walked. Nobody has walked yet at the opening, where two
// teams face each other and the robots of a rumble face the middle.
function headingOf({ pos, trail, team }, { board, mode }) {
  const last = trail?.at(-1);
  const dx = last && pos ? pos[0] - last[0] : 0,
    dy = last && pos ? pos[1] - last[1] : 0;
  if (dx || dy) return Math.atan2(dx, dy);
  if (pos && isRumble(mode))
    return Math.atan2(
      (board.width - 1) / 2 - pos[0],
      (board.height - 1) / 2 - pos[1],
    );
  return team === "A" ? Math.PI / 2 : -Math.PI / 2;
}
// `states` are the health and shield it goes through during the play on
// screen, from match-vitals.js. The frame's own are enough for a still board.
export function courierModel(parent, a, s, states = [{ ...a, at: -Infinity }]) {
  // Effects move the body. The rig inside it grows when the camera is far away.
  const body = group(parent),
    rig = group(body);
  if (a.cover) carton(rig, 0, 0.1, 0, 0.8);
  const stowed = a.gear === a.weapon ? a.utility : a.weapon;
  const model = a.cover ? null : robot(rig, a.bot, a.gear, a.team, stowed);
  if (model) {
    model.scale.setScalar(0.35);
    model.position.y = 0.02;
    // Turn first, so leaning and swaying follow the way it faces.
    model.rotation.order = "YXZ";
    model.rotation.y = headingOf(a, s);
  }
  const cargoSeat = a.carry
    ? carriedPiece(rig, { ...a.carry, unit: a.carry })
    : null;
  const held = a.parcel || a.flag ? group(rig, -0.31, 0.79, 0) : null;
  if (held) cargo(held, a.flag);
  if (a.guard && a.hp) guardRing(group(body));
  const slime = a.stun && a.hp ? coated(rig, model ?? rig) : {};
  // A wreck stays on the board only in Last Bus.
  if (!a.hp && model) model.scale.y *= 0.26;
  // Bolts and fingers cost a draw each in the shadow and change nothing in it.
  model?.traverse((node) => {
    if (!node.isMesh) return;
    node.geometry.boundingSphere ?? node.geometry.computeBoundingSphere();
    node.castShadow = node.geometry.boundingSphere.radius > 0.34;
  });
  return {
    body,
    rig,
    model,
    cargo: cargoSeat,
    held,
    ...courierVitals(rig, a, states, a.carry ? 1.78 : 1.22),
    ...slime,
  };
}
