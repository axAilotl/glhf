// Derive what a multiplayer step looked like from two recorded frames. Live
// play, spectators and replays all come through here. Only a Mortar landing
// records its hits, since units move before and after it. Effects are plain data in board coordinates. `wait` is in ms.
import { airRoutes } from "./air-paths.js";
import { atFloor, floorOf, has, offset, same } from "./board.js";
import { blastTiles } from "./blast.js";
import { isRubble } from "./ground.js";
import { adjacent } from "./escort.js";
import { slimed } from "./slime-coat.js";
import { landsAt, slideMs } from "./effect-timing.js";
import { weapons } from "./catalog.js";
import { areaHits, isRadial, punchLine } from "./match-area.js";
import { jump } from "./match-kit.js";

const actions = new Set(["shove", "throw", "ask", "box", "handoff", "special"]);
const flights = new Set(["Portal", "Jetpack", "Grapple"]);
const everyone = (s) => [...s.seats, ...s.patrol, ...s.workers, ...s.doubles];
const find = (s, id) => everyone(s).find((u) => u.id === id);
const unitAt = (s, p) => everyone(s).find((u) => u.pos && same(u.pos, p));

// The tiles between two points on one row or column, ending at the target.
export function lane(from, to) {
  const d = [Math.sign(to[0] - from[0]), Math.sign(to[1] - from[1])];
  const tiles = [];
  for (let p = from; !same(p, to) && tiles.length < 8;)
    tiles.push((p = offset(p, d)));
  return tiles;
}
function circuit(s, from, target) {
  const start = unitAt(s, target);
  if (!start) return { units: [], arcs: [] };
  const units = [start],
    arcs = [[from, target]];
  for (const u of units)
    for (const v of everyone(s))
      if (
        (v.team || v.kind === "double") &&
        !units.includes(v) &&
        adjacent(u.pos, v.pos)
      ) {
        units.push(v);
        arcs.push([u.pos, v.pos]);
      }
  return { units, arcs };
}
const gearOf = (a, action) =>
  action === "use_utility"
    ? a.utility
    : action === "grapple"
      ? "Grapple"
      : action === "jump"
        ? jump.path
        : ["use", "break"].includes(action)
          ? a.gear
          : null;

export function matchGear(before, after) {
  const e = after?.lastEvent;
  const a = before?.seats.find((x) => x.id === e?.seat);
  if (!e || !a) return [];
  const out = (id) => !!e.disabled?.includes(id);
  const lost = new Map();
  for (const u of everyone(before)) {
    const next = find(after, u.id);
    if (u.hp && (out(u.id) || (next && next.hp < u.hp))) lost.set(u.id, u);
  }
  const effects = [];
  const add = (kind, fields, wait = 0) => {
    const effect = { kind, wait, ...fields };
    effects.push(effect);
    return effect;
  };
  // Each loss is explained once: the aimed target, then an impact, then
  // fire, then whatever the patrol or a fall did.
  const claim = (units) =>
    units.flatMap((u) =>
      u && lost.delete(u.id) ? [{ id: u.id, at: u.pos, out: out(u.id) }] : [],
    );

  const { target } = e;
  const gear = gearOf(a, e.action);
  const me = find(after, a.id);
  const from = a.pos;
  let primary;
  // Follow a push or a knockout after landing without losing the flight.
  const trip = (to) => ({
    id: a.id,
    from,
    to,
    recoil: out(a.id) || !me.pos || same(me.pos, to) ? [] : [me.pos],
  });
  if (gear && target) {
    const single = { id: a.id, from, to: target };
    if (flights.has(gear)) {
      const path =
        gear === "Portal"
          ? null
          : airRoutes({ ...before.board, pos: from }, gear).find((r) =>
              same(r.to, target),
            )?.path;
      primary = add(gear, {
        ...trip(target),
        ...(path ? { path } : {}),
        hits: claim([unitAt(before, target)].filter((u) => u !== a)),
        ...(["grapple", "jump"].includes(e.action) ? { special: true } : {}),
      });
    } else if (e.action === "break") primary = add(gear, single);
    else if (gear === "Arc") {
      const { units, arcs } = circuit(before, from, target);
      primary = add(gear, { ...single, arcs, hits: claim(units) });
    } else if (isRadial(gear))
      primary = add(gear, {
        ...single,
        hits: claim(areaHits(before, a, [...lost.values()])),
      });
    else if (gear === "Boinger") {
      // Everyone hit along the line. The glove reaches the farthest of them,
      // or the end of the line. Older one-target shots hit only the target.
      const d = [
        Math.sign(target[0] - from[0]),
        Math.sign(target[1] - from[1]),
      ];
      const tiles = [target, ...punchLine(before, from, d)];
      const hits = claim(tiles.map((p) => unitAt(before, p)));
      const reach = hits.at(-1)?.at ?? punchLine(before, from, d).at(-1);
      primary = add(gear, { ...single, to: reach ?? target, hits });
    } else if (gear === "Flamer") {
      const tiles = lane(from, target);
      primary = add(gear, {
        ...single,
        tiles,
        hits: claim(tiles.map((p) => unitAt(before, p))),
      });
    } else if (gear === "Transpose") {
      const other = unitAt(before, target);
      primary = add(gear, { ...trip(target), other: other?.id });
    } else if (gear === "Double")
      primary = add(gear, { ...single, other: "D" + a.id });
    else if (gear === "Hotfix")
      primary = add(gear, {
        ...single,
        other: unitAt(before, target)?.id,
      });
    else if (gear === "Magnet")
      primary = add(gear, {
        ...single,
        cargo: before.mode === "ctf" ? (a.team === "A" ? "B" : "A") : "parcel",
      });
    else if (gear === "Forklift") {
      const { carry } = a;
      const other = carry?.id ?? unitAt(before, target)?.id;
      primary = add(gear, {
        ...single,
        other,
        ...(carry
          ? { carry, landing: landing(before.board, target), drop: true }
          : {}),
      });
    } else if (gear === "Bubble" || gear === "Mortar")
      primary = add(gear, single);
    else if (weapons.includes(gear))
      primary = add(gear, {
        ...single,
        hits: claim([unitAt(before, target)]),
      });
  } else if (e.action === "trample" && target)
    primary = add("trample", {
      ...trip(target),
      special: true,
      hits: claim([unitAt(before, target)]),
    });
  else if (actions.has(e.action) && target) {
    const other = a.carry?.id ?? unitAt(before, target)?.id;
    primary = add(e.action, {
      id: a.id,
      from,
      to: target,
      ...(other && other !== a.id ? { other } : {}),
      ...(e.action === "handoff" ? { cargo: a.flag } : {}),
      ...(e.action === "throw"
        ? { carry: a.carry, landing: landing(before.board, target) }
        : {}),
    });
  }
  // A ledge stomp hits at ground level even when the fall disables the
  // attacker. In that case only the event retains the landing tile.
  const stomped =
    e.stop === "fall" && a.bot === "Stampede" && unitAt(before, e.to);
  if (stomped) {
    primary = add("fall", { id: a.id, from, to: e.to, hits: claim([stomped]) });
    claim([a]);
  }
  const hit = primary ? landsAt(primary.kind) : 0;
  const late = hit + (primary ? 110 : 40);

  // Recordings from before the 3 × 3 blast name no hits, only marks that went
  // away. Two may share a tile, so compare how many are still ticking.
  const ticking = (s, p) => s.marks.filter((m) => same(m.at, p)).length;
  const blasts = [];
  for (const { at } of e.blasts ? [] : before.marks) {
    const placed =
      primary?.kind === "Mortar" &&
      e.action !== "break" &&
      same(primary.to, at);
    if (
      !has(blasts, at) &&
      ticking(before, at) + Number(placed) > ticking(after, at)
    )
      blasts.push(at);
  }
  // A victim may have moved earlier in the same step, or been shoved after.
  const glide = (u) =>
    (e.slides ?? []).flatMap((g) => (g.id === u.id ? g.path : []));
  const stood = (u) =>
    [
      u.id === a.id ? (e.to ?? (trips(primary) ? target : null)) : null,
      u.pos,
      ...glide(u),
      find(after, u.id)?.pos,
    ].filter(Boolean);
  const standing = (tiles) =>
    [...lost.values()].filter((u) => stood(u).some((p) => has(tiles, p)));
  for (const at of blasts)
    add("impact", { at, hits: claim(standing([at])) }, late);
  for (const [i, { hits, ...mark }] of (e.blasts ?? []).entries()) {
    const tiles = blastTiles(before.board, mark).map((t) => t.at);
    blasts.push(...tiles);
    // Only the last shell to reach a unit can be the one that disabled it.
    const later = e.blasts.slice(i + 1).flatMap((b) => b.hits);
    const struck = hits.map(({ id, at }) => {
      lost.delete(id);
      return { id, at, out: out(id) && !later.some((h) => h.id === id) };
    });
    add("impact", { at: mark.at, tiles, hits: struck }, late);
  }

  for (const [i, at] of before.crates.entries()) {
    const j = after.crates.findIndex((q) => same(q, at));
    if (j >= 0 && after.crateHP[j] >= before.crateHP[i]) continue;
    add("crate", { at, broke: j < 0 }, has(blasts, at) ? late : hit);
  }

  // A drop from the upper deck, whether walked, shoved or thrown.
  const flown =
    e.action === "climb" || ["Transpose", ...flights].includes(primary?.kind);
  const riding = ["throw", "Forklift"].includes(primary?.kind);
  for (const u of everyone(before)) {
    const next = find(after, u.id);
    const pushed =
      (["shove", "throw"].includes(e.action) || primary?.kind === "Boinger") &&
      u.id !== a.id;
    if (u.id === primary?.carry?.id && riding) {
      claim([u]);
      continue;
    }
    if (!floorOf(u.pos) || out(u.id) || !next?.pos || floorOf(next.pos))
      continue;
    const walked = u.id === a.id && e.stop === "fall";
    if (walked && stomped) continue;
    if (
      !walked &&
      (flown || !(pushed || (lost.has(u.id) && after.patrolReport)))
    )
      continue;
    claim([u]);
    add("fall", { id: u.id, from: u.pos, to: next.pos }, hit);
  }

  const hot = [...before.fires, ...after.fires].map((f) => f.at);
  for (const u of standing(hot)) {
    const [victim] = claim([u]);
    const at = stood(u).find((p) => has(hot, p)) ?? victim.at;
    const slid = glide(u).findIndex((p) => same(p, at)) + 1;
    add(
      "burn",
      { ...victim, at },
      e.from ? 90 : Math.max(late, slid * slideMs),
    );
  }
  for (const [id, u] of lost) {
    const at = (out(id) ? null : find(after, id)?.pos) ?? u.pos;
    if (at) add("bump", { id, at, out: out(id) }, e.from ? 120 : late);
  }

  const slimeHit =
    primary?.kind === "Slime" && primary.hits?.find((h) => !h.out);
  for (const u of [...before.seats, ...before.patrol]) {
    const next = find(after, u.id);
    const fresh = slimeHit?.id === u.id;
    if (!u.pos || slimed(after, next) || !(fresh || slimed(before, u)))
      continue;
    // Frozen until the end of its turn, so it melts where it was standing.
    const at = out(u.id) || !next.pos ? u.pos : next.pos;
    add("dissolve", { id: u.id, at, gone: out(u.id) }, fresh ? hit + 120 : 0);
  }
  for (const u of before.seats)
    if (u.shield && !find(after, u.id).shield && u.pos)
      add("pop", { id: u.id, at: out(u.id) ? u.pos : find(after, u.id).pos });
  for (const u of before.doubles)
    if (u.pos && !find(after, u.id)?.pos)
      add("fizzle", { id: u.id, at: u.pos }, late);
  for (const u of everyone(before)) {
    const next = find(after, u.id);
    if (u.hp > 0 && !out(u.id) && next?.pos && next.hp > u.hp)
      add(
        "heal",
        { id: u.id, at: next.pos },
        // The patch has to reach them first.
        primary?.kind === "Hotfix" && primary.other === u.id ? hit : 0,
      );
  }
  if (e.stop === "pickup") add("pickup", { at: e.to });
  if (e.action === "ride" && floorOf(e.from) === floorOf(e.to))
    add("ride", { from: e.from, to: e.to });
  if (e.from && isRubble(before.board, e.to)) add("rubble", { at: e.to }, 160);
  return effects;
}
const trips = (effect) =>
  !!effect?.recoil; /* flights, swaps and tramples move the courier */
const landing = ({ voids }, p) =>
  floorOf(p) && has(voids, p) ? atFloor(p, 0) : p;
