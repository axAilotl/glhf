import { same } from "./board.js";
import { box, group } from "./models.js";

const bound = (x) => Math.max(0, Math.min(x, 1));
const adjacent = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1;

export function animateTurn(
  old,
  s,
  { world, midX, midZ, walkers, pawn, model },
) {
  const start = performance.now();
  const moving = adjacent(old.pos, s.pos);
  const dx = moving ? old.pos[0] - s.pos[0] : 0,
    dz = moving ? old.pos[1] - s.pos[1] : 0;
  const arm = s.used > old.used;
  let cargo;
  if (s.gear === "Magnet" && arm && old.parcel && !s.parcel) {
    cargo = group(world);
    box(cargo, 0xffbc00, 0, 0, 0, 0.5, 0.5, 0.5, 0.035);
    box(cargo, 0xfff4ca, 0, 0, 0, 0.14, 0.515, 0.515);
  }
  // Animation never interpolates across more than one edge. Skipped revisions
  // and replay seeks are redrawn directly by draw().
  for (const w of walkers) {
    const i = old.patrol.findIndex((u) => u.id === w.unit.id);
    w.from =
      i >= 0 && adjacent(old.visitors[i], w.pos) ? old.visitors[i] : w.pos;
    w.lunge =
      w.unit.id === s.impact?.id
        ? s.impact.from
        : s.workerEvents.find((e) => e.id === w.unit.id)?.at;
  }
  const bursts = [];
  function burst([x, y], n, colors) {
    const fx = group(world, x - midX, 0.48, y - midZ);
    for (let i = 0; i < n; i++) {
      const bit = box(fx, colors[i % colors.length], 0, 0, 0, 0.12, 0.18, 0.09);
      const a = i * 2.399,
        speed = (1 + (i % 4) * 0.27) * (n > 30 ? 2 : 0.6);
      bursts.push({
        bit,
        x: Math.cos(a) * speed,
        z: Math.sin(a) * speed,
        h: 0.7 + (i % 7) * 0.21,
      });
    }
  }
  const rings = [];
  if (s.jump) {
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
      rings.push(ring);
    }
  }
  const party = [0xff5319, 0xffc11a, 0x8844ea, 0x27ddc2];
  if (s.phase === "won") burst(s.pos, 52, party);
  if (s.impact) burst(s.impact.from, 12, [0xff2318, 0xff7810]);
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
    const t = bound((elapsed - (s.impact ? 95 : 0)) / 265);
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
      dx * (1 - t) ** 2,
      Math.abs(Math.sin(t * 2 * Math.PI)) *
        (["Biscuit", "Otto"].includes(s.bot) ? 0.065 : 0.015),
      dz * (1 - t) ** 2,
    );
    if (s.jump) {
      const progress = bound(elapsed / 420);
      const at = progress < 0.5 ? s.jump.from : s.jump.to;
      pawn.position.set(at[0] - s.pos[0], 0, at[1] - s.pos[1]);
      pawn.scale.setScalar(bound((Math.abs(progress - 0.5) - 0.055) / 0.445));
      for (const [i, ring] of rings.entries()) {
        ring.rotation.y = progress * Math.PI;
        ring.position.y = 0.08 + Math.sin(Math.PI * progress) * 0.62;
        ring.visible =
          i === 0 ? progress < 0.62 : progress > 0.38 && progress < 1;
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
