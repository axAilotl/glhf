// The solo counterpart of match-effects.js. Solo already records jumps, arcs,
// blasts and falls, so this mostly translates them into the same plain list.
import { atFloor, distance, floorOf, has, same } from "./board.js";
import { blastTiles, markOf } from "./blast.js";
import { isShell, kitStats } from "./catalog.js";
import { chassisOf } from "./drives.js";
import { landsAt } from "./effect-timing.js";
import { knockOuts } from "./knock-outs.js";
import { aimedLine, isAimedAlong } from "./gadgets.js";
import { isRadial } from "./match-area.js";
import { lane } from "./match-effects.js";
import { slimed, soloVictim } from "./slime-coat.js";

// Solo numbers its picketers and service bots separately.
export const soloId = (kind, id) =>
  ({ robot: "me", picketer: "P" + id, bot: "bot" + id, double: "double" })[
    kind
  ] ?? null;

function occupant(s, p) {
  const i = s.visitors.findIndex((q) => same(q, p));
  if (i >= 0) return soloId("picketer", s.patrol[i].id);
  const bot = s.drones?.find((d) => same(d.pos, p));
  if (bot) return soloId("bot", bot.id);
  if (s.double?.remaining > 0 && same(s.double.pos, p)) return "double";
  return has(s.workers, p) ? "worker" + p : null;
}
// Pushed back by the patrol after landing, perhaps off the same ledge.
function recoil(s, to) {
  const stops = [to];
  for (const p of [
    ...(s.impacts ?? []).slice(1).map((hit) => hit.from),
    s.pos,
  ]) {
    const prior = stops.at(-1);
    if (same(prior, p)) continue;
    if (floorOf(prior) !== floorOf(p)) stops.push(atFloor(p, 1));
    stops.push(p);
  }
  return stops.slice(1);
}

// The courier where the shells found it, before the patrol pushed it, and the
// workers that lost HP.
function bystanders(old, s) {
  const crew = old.workers.flatMap((at, i) => {
    const j = s.workers.findIndex((p) => same(p, at));
    const out = j < 0 && s.workersLost > old.workersLost;
    return out || s.workerHP[j] < old.workerHP[i]
      ? [{ id: "worker" + at, at, out }]
      : [];
  });
  return [{ id: "me", at: s.impacts?.[0]?.from ?? s.pos, out: false }, ...crew];
}

// What gear with an area covered as it was fired, the tile aimed at first.
function covered(old, gear, target) {
  if (kitStats[gear].splash && !isShell(gear))
    return blastTiles(old, markOf(gear, target)).map((t) => t.at);
  if (isAimedAlong(gear)) return aimedLine(old, target);
}
// The workers and the courier caught in it. A punch may have moved a worker
// that is still there.
function caught(old, s, tiles) {
  const crew = old.workers
    .filter((at) => has(tiles, at))
    .map((at) => ({
      id: "worker" + at,
      at,
      out: !has(s.workers, at) && s.workersLost > old.workersLost,
    }));
  return has(tiles, old.pos)
    ? [...crew, { id: "me", at: old.pos, out: false }]
    : crew;
}

export function soloGear(old, s) {
  if (old.runId !== s.runId || s.tick !== old.tick + 1) return [];
  const e = s.lastEvent;
  const effects = [];
  const add = (kind, fields, wait = 0) => {
    const effect = { kind, wait, ...fields };
    effects.push(effect);
    return effect;
  };
  const lost = new Map();
  for (const [i, u] of old.patrol.entries()) {
    if (s.carry?.kind === "picketer" && s.carry.unit.id === u.id) continue;
    const next = s.patrol.find((v) => v.id === u.id);
    if (!next || next.hp < u.hp)
      lost.set(soloId("picketer", u.id), {
        id: soloId("picketer", u.id),
        at: old.visitors[i],
        out: !next,
        now: next && s.visitors[s.patrol.indexOf(next)],
      });
  }
  for (const d of old.drones ?? []) {
    if (s.carry?.kind === "bot" && s.carry.unit.id === d.id) continue;
    const next = s.drones.find((v) => v.id === d.id);
    if (!next || next.hp < d.hp)
      lost.set(soloId("bot", d.id), {
        id: soloId("bot", d.id),
        at: d.pos,
        out: !next,
        now: next?.pos,
      });
  }
  const claim = (test) =>
    [...lost.values()].filter(test).map(({ id, at, out }) => {
      lost.delete(id);
      return { id, at, out };
    });

  const from = old.pos;
  const target =
    e?.target ??
    (e?.action === "break"
      ? old.crates.find(
          (p) =>
            distance(p, from) === 1 &&
            !s.crates.some(
              (q, i) =>
                same(p, q) &&
                s.crateHP[i] ===
                  old.crateHP[old.crates.findIndex((v) => same(v, p))],
            ),
        )
      : null);
  const me = { id: "me", from };
  const { gear, jump } = s;
  const used = e?.action === "use" && s.used > old.used;
  const only = old.targets?.length === 1 ? old.targets[0] : null;
  const area = used && covered(old, gear, target ?? only);
  let primary;
  if (
    jump &&
    (!jump.kind ||
      ["Portal", "Jetpack", "Grapple", "Transpose", "trample"].includes(
        jump.kind,
      ))
  ) {
    const { to, kind = "Portal", path } = jump;
    primary = add(kind, {
      ...me,
      to,
      recoil: recoil(s, to),
      ...(path ? { path } : {}),
      ...(kind === "Transpose"
        ? { other: occupant(old, to) }
        : { hits: claim((u) => same(u.at, to)) }),
      ...(e?.action === "special" ? { special: true } : {}),
      // Six legs go through the air without a jet.
      ...(e?.action === "special" && chassisOf(s.bot)?.special === "leap"
        ? { leap: true }
        : {}),
    });
  } else if (e?.action === "break" && target)
    primary = add(gear, { ...me, to: target });
  else if (used && gear === "Arc" && s.arcs?.length) {
    const struck = s.arcs.map(([, p]) => p);
    primary = add(gear, {
      ...me,
      to: struck[0],
      arcs: s.arcs,
      hits: claim((u) => has(struck, u.at)),
    });
  } else if (used && gear === "Flamer") {
    const to =
      target ??
      s.fires
        .filter(
          (f) =>
            !has(
              (old.fires ?? []).map((q) => q.at),
              f.at,
            ),
        )
        .at(-1)?.at;
    if (to) {
      const tiles = lane(from, to);
      primary = add(gear, {
        ...me,
        to,
        tiles,
        hits: claim((u) => has(tiles, u.at)),
      });
    }
  } else if (area) {
    // In the order of the tiles, so the one aimed at comes first.
    const all = [...claim((u) => has(area, u.at)), ...caught(old, s, area)];
    const hits = area.flatMap((p) => all.filter((u) => same(u.at, p)));
    // The glove reaches the last unit it hit, or the end of its line.
    const punch = gear === "Powerfist";
    primary = add(gear, {
      ...me,
      to: punch ? (hits.at(-1)?.at ?? area.at(-1)) : (target ?? only),
      ...(punch ? {} : { tiles: area }),
      hits,
    });
  } else if (used && gear === "Mortar") {
    const to = target ?? s.marks.at(-1)?.at;
    if (to) primary = add(gear, { ...me, to });
  } else if (used && gear === "Double") {
    const to = target ?? s.double?.pos;
    if (to) primary = add(gear, { ...me, to, other: "double" });
  } else if (used && gear === "Magnet") {
    if (old.parcel)
      primary = add(gear, { ...me, to: old.parcel, cargo: "parcel" });
  } else if (used && gear === "Hyper Capacitor")
    primary = add(gear, { ...me, to: from, other: "me" });
  else if (used && ["Bubble", "Nanoassembler"].includes(gear))
    primary = add(gear, { ...me, to: from });
  else if (used && gear === "Forklift") {
    const to = target ?? old.targets?.[0];
    if (to)
      primary = add(gear, {
        ...me,
        to,
        ...(old.carry
          ? {
              carry: old.carry,
              drop: true,
              other: rider(old.carry, to),
              landing: to,
            }
          : { other: occupant(old, to) }),
      });
  } else if (used && isRadial(gear))
    primary = add(gear, {
      ...me,
      to: target ?? from,
      hits: claim((u) => distance(u.at, from) <= kitStats[gear].range),
    });
  else if (used) {
    const to =
      target ??
      soloVictim(old, s, kitStats[gear].range, (u) =>
        lost.has(soloId("picketer", u.id)),
      )?.pos ??
      [...lost.values()][0]?.at;
    if (to)
      primary = add(gear, { ...me, to, hits: claim((u) => same(u.at, to)) });
  } else if (e?.action === "throw" && old.carry && target) {
    const fell = s.falls?.find(
      (f) => f.kind === old.carry.kind && same(f.from, from),
    );
    primary = add("throw", {
      ...me,
      to: target,
      carry: old.carry,
      landing: fell?.to ?? target,
      other: rider(old.carry, fell?.to ?? target),
    });
  } else if (e?.action === "shove" || e?.action === "ask") {
    const to =
      target ??
      (e.action === "ask"
        ? soloVictim(old, s, 1, (_, next) => next?.stun)?.pos
        : null);
    if (to) primary = add(e.action, { ...me, to, other: occupant(old, to) });
  } else if (e?.action === "box") primary = add("box", { ...me, to: from });
  else if (e?.action === "special")
    primary = add("special", { ...me, to: from });

  const hit = primary ? landsAt(primary.kind) : 0;
  const late = hit + (primary ? 110 : 40);
  // The mark on the frame before says how large its blast was.
  const due = (old.marks ?? []).filter(
    (m) => m.remaining === 1 && has(s.blasts ?? [], m.at),
  );
  for (const mark of due) {
    const tiles = blastTiles(old, mark).map((t) => t.at);
    const hits = [
      ...claim((u) => has(tiles, u.at)),
      ...bystanders(old, s).filter((u) => has(tiles, u.at)),
    ];
    const area = mark.splash ? { tiles } : {};
    add("impact", { at: mark.at, ...area, hits }, late);
  }
  for (const [i, at] of old.crates.entries()) {
    const j = s.crates.findIndex((p) => same(p, at));
    if (j < 0 || s.crateHP[j] < old.crateHP[i])
      add(
        "crate",
        { at, broke: j < 0 },
        due.length && has(s.blasts, at) ? late : hit,
      );
  }
  for (const f of s.falls ?? []) {
    // The courier's own drop is already animated by the walk or the flight.
    if (f.kind === "robot") {
      add("fall", { id: null, from: f.from, to: f.to }, 200);
      continue;
    }
    const thrown = old.carry?.kind === f.kind && same(f.from, from);
    const id = soloId(f.kind, f.id) ?? "worker" + f.to;
    claim((u) => u.id === id);
    if (!(thrown && primary?.carry))
      add("fall", { id, from: f.from, to: f.to, unit: f.kind }, hit);
  }
  for (const { kind, id: number, at } of s.slips ?? []) {
    const id = soloId(kind, number) ?? "worker" + at;
    const [loss] = claim((u) => u.id === id);
    add("slip", { id, at, out: !!loss?.out }, hit || 90);
  }
  const hot = [...(old.fires ?? []), ...(s.fires ?? [])].map((f) => f.at);
  for (const u of claim((u) => has(hot, u.at) || has(hot, u.now)))
    add("burn", u, late);
  for (const u of claim(() => true)) add("bump", u, late);
  if (s.impact)
    for (const { from: at } of s.impacts?.length ? s.impacts : [s.impact])
      add("bump", { id: "me", at, out: false }, 95);
  for (const { at } of s.workerEvents)
    add("bump", { id: "worker" + at, at, out: false }, 0);

  const slimeHit = primary?.kind === "Slime" && primary.hits?.[0];
  for (const [i, u] of old.patrol.entries()) {
    const next = s.patrol.find((v) => v.id === u.id);
    const id = soloId("picketer", u.id);
    const fresh = slimeHit?.id === id && !slimeHit.out;
    if (!(fresh || slimed(old, u)) || slimed(s, next)) continue;
    if (s.carry?.kind === "picketer" && s.carry.unit.id === u.id) continue;
    const at = next ? s.visitors[s.patrol.indexOf(next)] : old.visitors[i];
    add("dissolve", { id, at, gone: !next }, fresh ? hit + 120 : 0);
  }
  if (old.shield && !s.shield) add("pop", { id: "me", at: s.pos });
  if (old.double?.remaining > 0 && !(s.double?.remaining > 0))
    add("fizzle", { id: "double", at: old.double.pos }, late);
  if (s.rescued > old.rescued)
    for (const p of old.workers)
      if (
        !has(s.workers, p) &&
        !s.workerEvents.some((w) => same(w.at, p) && w.lost)
      )
        add("rescue", { at: p });
  if (
    ["ammoPacks", "pickups", "repairs", "boosts"].some(
      (key) => s[key]?.length < old[key]?.length,
    )
  )
    add("pickup", { at: s.pos });
  if (old.integrity > 0 && s.integrity > old.integrity)
    add("heal", { id: "me", at: s.pos });
  if (s.phase === "won") add("won", { at: s.pos });
  effects.push(...knockOuts(effects));
  return effects;
}
const rider = (carry, p) => soloId(carry.kind, carry.unit.id) ?? "worker" + p;
