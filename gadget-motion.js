import { same, floorOf, atFloor } from "./board.js";
import { clearance } from "./decks.js";
import { passengerModel } from "./gadget-layers.js";
import { group, box, cyan, gold, orange } from "./primitives.js";

const clamp = (n) => Math.max(0, Math.min(n, 1));
const arc = (t) => Math.sin(Math.PI * t);

// Key wandering pieces by their actual id. The board already contains the
// recorded endpoint, so animate short offsets back to zero.
function slide(old, s, { pos, kind, id, node }) {
  const swap = s.jump?.kind === "Transpose" && same(pos, s.jump.from);
  const previous = swap
    ? s.jump.to
    : kind === "worker"
      ? null
      : kind === "double"
        ? old.double?.pos
        : old.drones?.find((d) => d.id === id)?.pos;
  if (!previous || same(previous, pos) || floorOf(previous) !== floorOf(pos))
    return;
  const x = previous[0] - pos[0],
    z = previous[1] - pos[1];
  if (!swap && Math.abs(x) + Math.abs(z) > 1) return;
  const home = node.position.clone();
  return (t) => {
    const u = swap ? t : clamp((t - 0.21) / 0.79);
    node.position.set(
      home.x + x * (1 - u),
      home.y + arc(u) * (swap ? 0.78 : 0.057),
      home.z + z * (1 - u),
    );
    if (swap) node.scale.setScalar(1 - arc(u) * 0.68);
  };
}

// The destination floor is normally muted while looking down through an
// opening. Keep the previous piece visible long enough to see it tumble.
function tumble(world, old, { from, to, kind, id }, midX, midZ) {
  const carried = old.carry?.kind === kind && same(old.pos, from);
  const unit = carried ? old.carry.unit : old.patrol.find((u) => u.id === id);
  if (kind === "picketer" && !unit) return;
  const pivot = group(world);
  passengerModel(group(pivot, 0, -0.48, 0), { kind, unit });
  const x = to[0] - from[0],
    z = to[1] - from[1];
  return (t) => {
    const slide = clamp(t / 0.57);
    const drop = clamp((t - 0.36) / 0.61);
    const y =
      (carried ? 1.15 * (1 - slide) : 0) +
      0.24 * arc(slide) -
      clearance * drop * drop;
    pivot.position.set(
      from[0] - midX + x * slide,
      0.48 + y,
      from[1] - midZ + z * slide,
    );
    const tilt = t * t * Math.PI * 1.88;
    pivot.rotation.set(z * tilt, 0, -x * tilt);
    pivot.scale.setScalar(
      (carried ? 0.5 + slide * 0.5 : 1) * clamp((1 - t) * 6),
    );
    pivot.visible = t < 1;
  };
}

// The board already has the final occupants. Hide only the passenger's
// destination mesh and meter while the animated copy is in the air.
function throwPassenger(
  old,
  s,
  target,
  fall,
  { world, midX, midZ, actors, walkers },
) {
  const { kind, unit } = old.carry;
  const tile = fall?.to ?? target;
  const match = (actor) =>
    same(actor.pos, tile) &&
    actor.kind === kind &&
    (kind === "worker" || actor.id === unit.id);
  const landed =
    kind === "picketer"
      ? walkers.find((w) => w.unit.id === unit.id && same(w.pos, tile))?.person
      : actors.find(match)?.node;
  const pivot = group(world);
  passengerModel(group(pivot, 0, -0.48, 0), old.carry);
  // Match the seat and scale used by carriedPiece. The launch point is the
  // previous position, even if a picketer pushed the courier this round.
  const scale = kind === "bot" ? 0.58 : 0.416;
  const dx = target[0] - old.pos[0],
    dz = target[1] - old.pos[1];
  const base = (floorOf(old.pos) - floorOf(s.pos)) * clearance;
  const height = 0.58 + Math.hypot(dx, dz) * 0.23;
  return (t) => {
    const u = clamp(t / (fall ? 0.63 : 0.8));
    const drop = fall ? clamp((t - 0.63) / 0.29) : 0;
    const bounce = arc(clamp((t - 0.8) / 0.2));
    const fade = landed ? 1 : clamp((1 - t) * 9);
    const size = (scale + (1 - scale) * u) * fade;
    const squash = fall ? 0 : bounce * 0.21;
    const y =
      base +
      1.204 * (1 - u) +
      4 * u * (1 - u) * height -
      clearance * drop * drop;
    pivot.position.set(
      old.pos[0] - midX + dx * u - 0.162 * (1 - u),
      y + 0.48 * size * (1 - squash),
      old.pos[1] - midZ + dz * u - 0.01 * (1 - u),
    );
    const spin = Math.PI * 2 * u * u * (3 - 2 * u);
    pivot.rotation.set(Math.sign(dz) * spin, 0, -Math.sign(dx) * spin);
    pivot.scale.set(
      size * (1 + squash / 2),
      size * (1 - squash),
      size * (1 + squash / 2),
    );
    pivot.visible = t < 1;
    if (landed) landed.visible = t >= 1;
  };
}

export function gadgetMotion(old, s, scene) {
  const { actors, pawn, world, midX, midZ, burst } = scene;
  const animations = actors
    .map((actor) => slide(old, s, actor))
    .filter(Boolean);
  const throwing =
    s.lastEvent?.action === "throw" && old.carry && s.lastEvent.target;
  const thrownFall =
    throwing &&
    s.falls?.find((f) => f.kind === old.carry.kind && same(f.from, old.pos));
  if (throwing)
    animations.push(throwPassenger(old, s, throwing, thrownFall, scene));
  const used = s.used > old.used && s.lastEvent?.action !== "special";
  const hit = s.lastEvent?.target ?? old.targets?.[0];
  if (used && s.gear === "Forklift" && !old.carry && s.carry && hit) {
    const cargo = pawn.userData.cargo;
    const seat = cargo.position.clone();
    animations.push((t) => {
      cargo.position.set(
        (hit[0] - s.pos[0]) * (1 - t) + seat.x * t,
        seat.y * t + arc(t) * 0.52,
        (hit[1] - s.pos[1]) * (1 - t) + seat.z * t,
      );
    });
  }
  if (used && s.gear === "Mortar" && hit) {
    const bell = group(world);
    box(bell, 0xe52f43, 0, 0, 0, 0.365, 0.365, 0.315, 0.117);
    box(bell, gold, 0, 0.192, 0, 0.166, 0.099, 0.148);
    animations.push((t) => {
      bell.position.set(
        old.pos[0] * (1 - t) + hit[0] * t - midX,
        0.741 + arc(t) * 1.78 - 0.51 * t,
        old.pos[1] * (1 - t) + hit[1] * t - midZ,
      );
      bell.scale.setScalar(1 - t * t * t);
      bell.rotation.x = t * Math.PI * 2;
    });
  }
  for (const p of s.blasts ?? []) burst(p, 19, [0xe52f43, 0xffda76, orange]);
  for (const p of s.bolts ?? []) burst(p, 4, [cyan, 0x6050ff]);
  for (const fall of s.falls ?? []) {
    if (
      fall !== thrownFall &&
      floorOf(s.pos) === 1 &&
      ["picketer", "worker", "bot"].includes(fall.kind)
    ) {
      const animate = tumble(world, old, fall, midX, midZ);
      if (animate)
        animations.push(
          throwing ? (t) => animate(clamp((t - 0.47) / 0.53)) : animate,
        );
    }
    burst(
      atFloor(fall.to, floorOf(s.pos)),
      8,
      [0xe3b983, 0xffedcb, 0xb39883],
      true,
    );
  }
  if (used && s.gear === "Flamer")
    for (const f of s.fires ?? []) {
      if (!old.fires?.some((q) => same(q.at, f.at)))
        burst(f.at, 6, [0xe42214, orange, gold]);
    }
  if (s.jump?.kind === "Transpose") {
    burst(s.jump.from, 11, [0xfd457c, 0xa635db]);
    burst(s.jump.to, 11, [cyan, 0xa635db]);
  }
  return (t) => {
    for (const animate of animations) animate(t);
  };
}
