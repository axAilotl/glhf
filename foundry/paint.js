import { atFloor, same, LAYERS, CONNECTORS } from "../board.js";
import { inside } from "../board-size.js";
import { headings } from "../ground.js";
import { returnSpots } from "../match-return.js";
import { chuteName, parcelName } from "../modes/scenarios.js";
import { roomId, lockAt } from "./recipes.js";
import { twin } from "./symmetry.js";

export const brushes = {
  floor: ["Clear tile", "", "#dadbd0"],
  walls: ["Wall", "", "#555c62"],
  crates: ["Crate", "×", "#be8e5c"],
  voids: ["Gap", "", "#262d31"],
  elevators: ["Lift", "↕", "#a69deb"],
  ramps: ["Ramp", "↗", "#aca0d5"],
  stairs: ["Stairs", "≋", "#c2aedc"],
  ladders: ["Ladder", "H", "#b3b7d7"],
  boxesAt: ["Box", "□", "#fac269"],
  ammoAt: ["Ammo", "•", "#ffb0a4"],
  boosts: ["Boost", "»", "#b0dfd1"],
  repairs: ["Repair", "+", "#a3da98"],
};
const sides = { A: "#4eadfc", B: "#ff8263" };
const arrows = { north: "↑", east: "→", south: "↓", west: "←" };
// Optional ground features for every mode except Last Bus.
export const groundBrushes = {
  rubble: ["Rubble", "∴", "#a08f7c"],
  ...Object.fromEntries(
    headings.map((dir) => [
      "belt-" + dir,
      ["Belt " + dir, arrows[dir], "#7fb8c9"],
    ]),
  ),
  teamRampA: ["Team A ramp", "A↗", sides.A],
  teamRampB: ["Team B ramp", "B↗", sides.B],
};
export function palette(b) {
  const tools = Object.fromEntries(
    Object.entries({
      ...brushes,
      ...(b.mode !== "escort" && groundBrushes),
    }).map(([k, v]) => [k, v[0]]),
  );
  for (const side of ["A", "B"]) {
    b.pads[side].forEach(
      (_, i) =>
        (tools["pad" + side + i] =
          side + (i === 2 ? " reserve" : " seat " + (i + 1))),
    );
    if (b.mode === "ctf") {
      tools["flag" + side] = parcelName(side);
      tools["chute" + side] = chuteName(side);
    }
  }
  b.zones.forEach(
    ({ name }, i) =>
      (tools["zone" + i] = String.fromCharCode(65 + i) + " · " + name),
  );
  if (b.mode === "escort") {
    Object.assign(tools, {
      packageAt: "Parcel",
      dock: "Dispatch",
      bus: "Bus stripe",
      spawns: "Picketer",
    });
    for (const [i, n] of ["Mo", "Jo", "Flo", "Bo"].entries())
      tools["worker" + i] = n;
  }
  return tools;
}

export function paint(b, p, key) {
  const q = atFloor(p, 0),
    upper = atFloor(p, 1);
  const owner = key.startsWith("teamRamp") && key.at(-1);
  const connector = CONNECTORS.includes(key) || !!owner;
  const hit = (t) =>
    same(p, t) || (connector && (same(t, q) || same(t, upper)));
  if (key.startsWith("zone")) {
    const zone = b.zones[Number(key.at(-1))];
    const from = zone.tiles[Math.floor(zone.tiles.length / 2)];
    const tiles = zone.tiles.map((t) =>
      atFloor([t[0] - from[0] + p[0], t[1] - from[1] + p[1]], p[2]),
    );
    if (tiles.some((t) => !inside(b, t)))
      throw Error("Move this zone farther from the edge.");
    const marker = b.landmarks.find((m) => m.name === zone.name);
    if (marker) marker.at = p;
    zone.tiles = tiles;
    return;
  }
  if (key.startsWith("pad")) {
    b.pads[key[3]][Number(key[4])] = p;
    b.start = b.pads.A[0];
    return;
  }
  if (key.startsWith("flag")) {
    b.flags[key.at(-1)] = p;
    return;
  }
  if (key.startsWith("chute")) {
    b.chutes[key.at(-1)] = p;
    return;
  }
  if (key.startsWith("worker")) {
    const i = Number(key.at(-1));
    for (const m of b.landmarks) if (same(m.at, b.workers[i])) m.at = p;
    b.workers[i] = p;
    return;
  }
  if (key === "packageAt" || key === "dock") {
    for (const m of b.landmarks) if (same(m.at, b[key])) m.at = p;
    b[key] = p;
    return;
  }
  for (const k of [...LAYERS, "bus"]) {
    if (k === "workers") continue;
    b[k] = b[k].filter((t) => (CONNECTORS.includes(k) ? !same(q, t) : !hit(t)));
  }
  clearGround(b, q, hit);
  for (const prop of b.props.filter((v) => hit(v.at)))
    b.landmarks = b.landmarks.filter((m) => m.name !== prop.name);
  b.props = b.props.filter((v) => !hit(v.at));
  if (owner) {
    b.teamRamps ??= { A: [], B: [] };
    b.teamRamps[owner].push(q);
  } else if (key.startsWith("belt-"))
    (b.belts ??= []).push({ at: p, dir: key.slice(5) });
  else if (key === "rubble") (b.rubble ??= []).push(p);
  else if (key !== "floor") b[key].push(connector ? q : p);
  if (key === "bus") {
    const marker = b.landmarks.find((m) => m.name === "Bus Stop");
    if (marker) marker.at = p;
  }
}

function clearGround(b, q, hit) {
  const keep = {
    rubble: b.rubble?.filter((t) => !hit(t)),
    belts: b.belts?.filter((belt) => !hit(belt.at)),
  };
  for (const [k, list] of Object.entries(keep))
    if (list?.length) b[k] = list;
    else delete b[k];
  if (!b.teamRamps) return;
  for (const team of ["A", "B"])
    b.teamRamps[team] = b.teamRamps[team].filter((t) => !same(q, t));
  if (!b.teamRamps.A.length && !b.teamRamps.B.length) delete b.teamRamps;
}

export function cellsFor(b, floor) {
  const cells = new Map();
  const stamp = (p, label, mark, color) => {
    if ((p[2] ?? 0) === floor) cells.set(String(p), { label, mark, color });
  };
  // First, so anything painted there since shows on top.
  for (const { team, at } of returnSpots(b))
    stamp(at, team + " return", "↩", sides[team]);
  for (const [k, [label, mark, color]] of Object.entries(brushes))
    for (const p of b[k] ?? [])
      stamp(CONNECTORS.includes(k) ? atFloor(p, floor) : p, label, mark, color);
  const ground = (p, key) => stamp(p, ...groundBrushes[key]);
  for (const p of b.rubble ?? []) ground(p, "rubble");
  for (const { at, dir } of b.belts ?? []) ground(at, "belt-" + dir);
  for (const team of ["A", "B"])
    for (const p of b.teamRamps?.[team] ?? [])
      ground(atFloor(p, floor), "teamRamp" + team);
  for (const [i, z] of b.zones.entries())
    for (const [j, p] of z.tiles.entries())
      stamp(
        p,
        z.name,
        j === Math.floor(z.tiles.length / 2) ? String.fromCharCode(65 + i) : "",
        ["#ffd04a", "#fcc864", "#fbb553"][i],
      );
  for (const side of ["A", "B"]) {
    const color = sides[side];
    b.pads[side].forEach((p, i) =>
      stamp(p, side + " home", side + (i === 2 ? "+" : i + 1), color),
    );
    if (b.mode === "ctf") {
      stamp(b.flags[side], parcelName(side), "⚑", color);
      stamp(b.chutes[side], chuteName(side), "◎", color);
    }
  }
  for (const p of b.bus) stamp(p, "Bus stripe", "=", "#eed732");
  for (const p of b.spawns) stamp(p, "Picketer", "!", "#ff8263");
  b.workers.forEach((p, i) =>
    stamp(p, ["Mo", "Jo", "Flo", "Bo"][i], "W" + (i + 1), "#a7d685"),
  );
  if (b.mode === "escort") {
    stamp(b.packageAt, "Parcel", "P", "#ffd04a");
    stamp(b.dock, "Dispatch", "D", "#ff9d55");
  }
  for (const { at, name } of b.props)
    if (name !== "Freight") stamp(at, name, "★", "#637c84");
  return cells;
}
export function toggleRoom(b, p) {
  const id = roomId(b, p);
  const group = b.mode === "escort" ? [id] : [id, roomId(b, twin(b, p))];
  b.locks = lockAt(b)(p)
    ? b.locks.filter((n) => !group.includes(n))
    : [...b.locks, id];
}
