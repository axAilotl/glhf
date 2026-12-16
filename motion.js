import { Vector3 } from "three";
import { same, floorOf, atFloor, connectorAt } from "./board.js";
import { gadgetMotion } from "./gadget-motion.js";
import { clearance } from "./decks.js";
import { box, group, cyl } from "./models.js";

const bound = (x) => Math.max(0, Math.min(x, 1));
const adjacent = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1;

export function animateTurn(
  old,
  s,
  { world, midX, midZ, walkers, actors, pawn, model },
) {
  const start = performance.now();
  const fall = s.falls?.find((f) => f.kind === "robot");
  const trip = fall && !s.jump?.path ? { ...fall, kind: "drop" } : s.jump;
  const moving = !trip && adjacent(old.pos, s.pos);
  const portal = trip && (!trip.kind || trip.kind === "Portal");
  const crossing = trip && !portal ? travel(s, trip, pawn) : null;
  const dx = moving ? old.pos[0] - s.pos[0] : 0,
    dz = moving ? old.pos[1] - s.pos[1] : 0;
  const arm = s.used > old.used && s.lastEvent?.action !== "special";
  let cargo;
  if (s.gear === "Magnet" && arm && old.parcel && !s.parcel) {
    cargo = group(world);
    box(cargo, 0xffbc00, 0, 0, 0, 0.5, 0.5, 0.5, 0.035);
    box(cargo, 0xfff4ca, 0, 0, 0, 0.14, 0.515, 0.515);
  }
  // Ordinary footsteps animate one edge. Only recorded jumps interpolate
  // across longer distances. Skipped revisions are redrawn directly.
  for (const w of walkers) {
    const i = old.patrol.findIndex((u) => u.id === w.unit.id);
    if (s.jump?.kind === "Transpose" && same(s.jump.from, w.pos)) {
      actors.push({ kind: "picketer", pos: w.pos, node: w.person });
      w.from = w.pos;
    } else
      w.from =
        i >= 0 && adjacent(old.visitors[i], w.pos) ? old.visitors[i] : w.pos;
    w.lunge =
      (
        s.impacts?.find((hit) => hit.id === w.unit.id) ??
        (s.impact?.id === w.unit.id ? s.impact : null)
      )?.from ?? s.workerEvents.find((e) => e.id === w.unit.id)?.at;
  }
  const bursts = [];
  function burst(p, n, colors, dust = false) {
    if (floorOf(p) !== floorOf(s.pos)) return;
    const [x, y] = p;
    const fx = group(world, x - midX, dust ? 0.098 : 0.48, y - midZ);
    for (let i = 0; i < n; i++) {
      const bit = box(fx, colors[i % colors.length], 0, 0, 0, 0.12, 0.18, 0.09);
      const a = i * 2.399,
        speed = (1 + (i % 4) * 0.27) * (n > 30 ? 2 : 0.6);
      bursts.push({
        bit,
        x: Math.cos(a) * speed,
        z: Math.sin(a) * speed,
        h: dust ? 0.16 + i * 0.039 : 0.7 + (i % 7) * 0.21,
      });
    }
  }
  const extras = gadgetMotion(old, s, {
    walkers,
    actors,
    pawn,
    world,
    midX,
    midZ,
    burst,
  });
  const rings = [];
  if (portal) {
    for (const [i, at] of [s.jump.from, s.jump.to].entries()) {
      const ring = group(world, at[0] - midX, 0.09, at[1] - midZ);
      for (let j = 0; j < 12; j++) {
        const spoke = group(ring);
        spoke.rotation.y = (j * Math.PI) / 6;
        box(
          spoke,
          i === 0 ? 0x9111ff : 0x47ffff,
          0.46,
          0,
          0,
          0.09,
          0.095,
          0.21,
        );
      }
      rings.push({ ring, i, active: floorOf(at) === floorOf(s.pos) });
    }
  }
  const party = [0xff5319, 0xffc11a, 0x8844ea, 0x27ddc2];
  if (s.phase === "won") burst(s.pos, 52, party);
  if (s.impact)
    for (const hit of s.impacts?.length ? s.impacts : [s.impact])
      burst(hit.from, 12, [0xff2318, 0xff7810]);
  if (s.rescued > old.rescued)
    for (const p of old.workers) {
      if (
        !s.workers.some((q) => same(q, p)) &&
        !s.workerEvents.some((e) => same(e.at, p) && e.lost)
      )
        burst(p, 18, [0x47ffff, 0x2fe285]);
    }
  for (const e of s.workerEvents) burst(e.at, 9, [0xd30a1d, 0xffb111]);
  for (const [i, p] of old.crates.entries()) {
    const j = s.crates.findIndex((q) => same(p, q));
    if (j < 0 || s.crateHP[j] < old.crateHP[i])
      burst(p, j < 0 ? 15 : 6, [0x8d421a, 0xffb821]);
  }
  for (const [i, u] of old.patrol.entries()) {
    const next = s.patrol.find((v) => v.id === u.id);
    if (!next && s.carry?.kind === "picketer" && s.carry.unit.id === u.id)
      continue;
    if (!next || next.hp < u.hp)
      burst(
        old.visitors[i],
        next ? 8 : 16,
        s.gear === "Slime" ? [0x57fc88, 0xbcd720] : party,
      );
  }
  if (
    s.ammoPacks?.length < old.ammoPacks?.length ||
    s.pickups.length < old.pickups.length ||
    s.repairs.length < old.repairs.length ||
    s.boosts.length < old.boosts.length
  )
    burst(s.pos, 9, [0xffffff, 0x47ffff, 0xffbb00]);

  return (now) => {
    const elapsed = now - start;
    const run = s.lastEvent?.batch && !s.impact && s.phase === "playing";
    const t = bound((elapsed - (s.impact ? 95 : 0)) / (run ? 124 : 265));
    const punch = Math.sin(bound(elapsed / 240) * Math.PI);
    const m = bound((elapsed - 135) / 286);
    if (s.impact) pawn.rotation.z = Math.sin(t * Math.PI * 2) * 0.46 * (1 - t);
    if (cargo) {
      const k = bound(elapsed / 420);
      cargo.position.set(
        old.parcel[0] * (1 - k) + s.pos[0] * k - midX,
        0.5 + Math.sin(Math.PI * k) * 1.8,
        old.parcel[1] * (1 - k) + s.pos[1] * k - midZ,
      );
      cargo.rotation.y = k * Math.PI * 2;
      cargo.visible = k < 1;
    }
    for (const { person, from, pos, lunge } of walkers) {
      if (from !== pos) {
        person.position.set(
          (from[0] - pos[0]) * (1 - m),
          Math.abs(Math.sin(2 * m * Math.PI)) * 0.12,
          (from[1] - pos[1]) * (1 - m),
        );
        person.rotation.z = Math.sin(2 * Math.PI * m) * 0.13;
      }
      if (lunge) {
        person.position.x =
          (from[0] - pos[0]) * (1 - m) + (lunge[0] - from[0]) * punch * 0.46;
        person.position.z =
          (from[1] - pos[1]) * (1 - m) + (lunge[1] - from[1]) * punch * 0.46;
        person.rotation.x = punch * 0.38;
      }
    }
    if (!s.cover && moving) model.userData.stride(t);
    pawn.position.set(
      dx * (1 - t) ** (run ? 1 : 2),
      Math.abs(Math.sin(t * 2 * Math.PI)) *
        (["Biscuit", "Otto", "Reboot", "Stampede"].includes(s.bot)
          ? 0.065
          : 0.015),
      dz * (1 - t) ** (run ? 1 : 2),
    );
    if (s.lastEvent?.action === "special")
      model?.userData.special?.(bound(elapsed / 415));
    extras(bound(elapsed / 415));
    if (crossing) crossing(bound(elapsed / (run ? 124 : 415)));
    if (portal) {
      const progress = bound(elapsed / 420);
      const at = progress < 0.5 ? s.jump.from : s.jump.to;
      pawn.position.set(at[0] - s.pos[0], 0, at[1] - s.pos[1]);
      pawn.scale.setScalar(
        floorOf(at) === floorOf(s.pos)
          ? bound((Math.abs(progress - 0.5) - 0.055) / 0.445)
          : 0,
      );
      for (const { ring, i, active } of rings) {
        ring.rotation.y = progress * Math.PI;
        ring.position.y = 0.08 + Math.sin(Math.PI * progress) * 0.62;
        ring.visible =
          active &&
          (i === 0 ? progress < 0.62 : progress > 0.38 && progress < 1);
      }
    }
    if (arm && s.gear === "Chainsword") pawn.rotation.y = t * Math.PI * 2;
    const k = bound(elapsed / (s.phase === "won" ? 950 : 420));
    for (const { bit, x, z, h } of bursts) {
      bit.position.set(x * k, h * 4 * k * (1 - k), z * k);
      bit.rotation.set(k * 6, z, k * 9);
      bit.scale.setScalar(1 - k * k);
    }
    return m < 1 || (bursts.length && k < 1);
  };
}

// Anchor the new deck at y=0. Ascending pieces emerge through it and
// descents arrive from the same height as the recessed deck in the overview.
function travel(s, trip, pawn) {
  const { from, to, kind } = trip;
  if (kind === "Jetpack" || kind === "Grapple") return flight(s, trip, pawn);
  const x = from[0] - to[0],
    z = from[1] - to[1];
  const y = (floorOf(from) - floorOf(to)) * clearance;
  const link = kind === "climb" && connectorAt(s, from);
  if (link === "elevators")
    box(pawn, 0x00cdfa, 0, -0.044, 0, 0.956, 0.114, 0.956);
  return (t) => {
    const landing = kind === "drop" || kind === "trample";
    const u = landing ? bound(t / 0.78) : t;
    const arc = Math.sin(Math.PI * u);
    let travel = u * u * (3 - 2 * u),
      lift = y * (1 - travel);
    if (kind === "Transpose") {
      travel = u;
      lift += arc * 1.177;
      pawn.scale.setScalar(1 - arc * 0.72);
    } else if (kind === "drop") {
      lift = y * (1 - u * u);
    } else if (link === "stairs" || link === "ladders") {
      lift += 0.079 * Math.abs(Math.sin(u * Math.PI * 4));
    } else if (kind === "trample") lift += arc * 0.57;
    pawn.position.set(x * (1 - travel), lift, z * (1 - travel));
    if (landing)
      pawn.scale.y = 1 - Math.sin(Math.PI * bound((t - 0.78) / 0.22)) * 0.15;
  };
}

// Follow the actual air route. Straight interpolation between endpoints can
// cut through walls or ceilings even when the simulated move went around.
function flight(s, { from, to, kind, path }, pawn) {
  const relative = (p) =>
    new Vector3(
      p[0] - s.pos[0],
      (floorOf(p) - floorOf(s.pos)) * clearance,
      p[1] - s.pos[1],
    );
  const points = [from, ...(path?.length ? path : [to])].map(relative);
  const last = points.length - 1;
  // A picketer might push the courier straight back off the landing.
  // Keep that action after the flight, even if it changes floors again.
  const push = [to];
  for (const p of [
    ...(s.impacts ?? []).slice(1).map((hit) => hit.from),
    s.pos,
  ]) {
    if (same(push.at(-1), p)) continue;
    if (floorOf(push.at(-1)) !== floorOf(p)) push.push(atFloor(p, 1));
    push.push(p);
  }
  const recoil = push.map(relative);
  const jets = kind === "Jetpack" ? group(pawn) : null;
  const tether = jets ? null : hookCable(pawn, points, floorOf(from) === 1);
  if (jets)
    for (const d of [-1, 1]) {
      cyl(jets, 0xff8020, d * 0.196, -0.186, 0, 0.115, 0.39, "y", 8);
      cyl(jets, 0x47ffff, d * 0.196, -0.456, 0, 0.061, 0.17, "y", 8);
    }
  return (elapsed) => {
    const t = recoil.length > 1 ? bound(elapsed / 0.68) : elapsed;
    if (t === 1 && recoil.length > 1) {
      if (jets) jets.visible = false;
      else tether(last - 1, 1);
      const u = bound((elapsed - 0.68) / 0.32) * (recoil.length - 1);
      const i = Math.min(Math.floor(u), recoil.length - 2);
      pawn.position.lerpVectors(recoil[i], recoil[i + 1], u - i);
      return;
    }
    const progress = t * t * (3 - 2 * t) * last;
    const leg = Math.min(Math.floor(progress), last - 1);
    pawn.position.lerpVectors(points[leg], points[leg + 1], progress - leg);
    const arc = Math.sin(Math.PI * t);
    // Stay low approaching a shaft. Only rise once inside the opening.
    const height =
      floorOf(from) === floorOf(to)
        ? 1.32
        : 0.12 + 0.43 * (floorOf(s.pos) + pawn.position.y / clearance);
    if (jets) {
      pawn.position.y += height * arc;
      jets.scale.y = arc * (0.84 + Math.sin(t * 50) * 0.16);
      jets.visible = t < 1;
    } else {
      pawn.position.y += 0.23 * arc;
      tether(leg, t);
    }
  };
}

// The line runs from the upper lip through the opening, paying out on
// descent or retracting on ascent. The end follows the courier's harness.
function hookCable(pawn, points, descending) {
  const up = new Vector3(0, 1, 0),
    delta = new Vector3(),
    harness = new Vector3();
  const anchors = points.map((p) => p.clone().addScaledVector(up, 0.28));
  const rim = descending ? 0 : anchors.length - 1;
  anchors[rim].lerp(anchors[descending ? 1 : rim - 1], 0.38);
  const spans = anchors.slice(1).map(() => {
    const cord = group(pawn.parent);
    box(cord, 0x1a2531, 0, 0.5, 0, 0.069, 1, 0.069);
    box(cord, 0xffec68, 0, 0.5, 0, 0.081, 0.151, 0.081);
    return cord;
  });
  return (leg, t) => {
    harness.copy(pawn.position).addScaledVector(up, 0.46);
    spans.forEach((cord, i) => {
      cord.visible = t < 1 && (descending ? i <= leg : i >= leg);
      if (!cord.visible) return;
      cord.position.copy(!descending && i === leg ? harness : anchors[i]);
      delta.subVectors(
        descending && i === leg ? harness : anchors[i + 1],
        cord.position,
      );
      cord.scale.y = delta.length();
      cord.quaternion.setFromUnitVectors(up, delta.normalize());
    });
  };
}
