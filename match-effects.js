// Derive what a multiplayer step looked like from two recorded frames. Live
// play, spectators and replays all come through here. Only a Mortar landing
// records its hits, since units move before and after it. Effects are plain data in board coordinates. `wait` is in ms.
import { airRoutes } from "./air-paths.js";
import { atFloor, floorOf, has, offset, same } from "./board.js";
import { blastTiles, greaseTiles, markOf } from "./blast.js";
import { isRubble } from "./ground.js";
import { adjacent } from "./escort.js";
import { slimed } from "./slime-coat.js";
import { landsAt, slideMs } from "./effect-timing.js";
import { pieces } from "./frame-facts.js";
import { isShell, kitStats, weapons } from "./catalog.js";
import {
  areaHits,
  directedTiles,
  isCone,
  isPunch,
  isRadial,
} from "./match-area.js";
import { chassisOf } from "./drives.js";
import { jump } from "./match-kit.js";
import { cameBack } from "./match-return.js";
import { knockOuts } from "./knock-outs.js";
import { openZones } from "./modes/rumble.js";
import { isRumble } from "./modes/scenarios.js";

const actions = new Set(["shove", "throw", "ask", "box", "handoff", "special"]);
const flights = new Set(["Portal", "Jetpack", "Grapple"]);
const find = (s, id) => pieces(s).find((u) => u.id === id);
const unitAt = (s, p) => pieces(s).find((u) => u.pos && same(u.pos, p));

const heading = (from, to) => [
  Math.sign(to[0] - from[0]),
  Math.sign(to[1] - from[1]),
];
// The tiles between two points on one row or column, ending at the target.
export function lane(from, to) {
  const d = heading(from, to);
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
    for (const v of pieces(s))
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
  for (const u of pieces(before)) {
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
        // Six legs go through the air without a jet.
        ...(e.action === "jump" && chassisOf(a.bot)?.special === "leap"
          ? { leap: true }
          : {}),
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
    else if (isPunch(gear)) {
      // Everyone hit along the line. The glove reaches the farthest of them,
      // or the end of the line. Older one-target shots hit only the target.
      const line = directedTiles(before, gear, from, heading(from, target));
      const hits = claim([target, ...line].map((p) => unitAt(before, p)));
      const reach = hits.at(-1)?.at ?? line.at(-1);
      primary = add(gear, { ...single, to: reach ?? target, hits });
    } else if (isCone(gear)) {
      const tiles = directedTiles(before, gear, from, heading(from, target));
      primary = add(gear, {
        ...single,
        tiles,
        hits: claim(tiles.map((p) => unitAt(before, p))),
      });
    } else if (kitStats[gear].splash && !isShell(gear)) {
      const tiles = blastTiles(before.board, markOf(gear, target));
      primary = add(gear, {
        ...single,
        tiles: tiles.map((t) => t.at),
        hits: claim(tiles.map((t) => unitAt(before, t.at))),
      });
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
    else if (kitStats[gear].heal || gear === "Hyper Capacitor")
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
    } else if (weapons.includes(gear) && !isShell(gear))
      primary = add(gear, {
        ...single,
        hits: claim([unitAt(before, target)]),
      });
    else primary = add(gear, single);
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
    e.stop === "fall" &&
    chassisOf(a.bot)?.special === "trample" &&
    unitAt(before, e.to);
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
    [...(e.slides ?? []), ...(e.slips ?? [])].flatMap((g) =>
      g.id === u.id ? g.path : [],
    );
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
  for (const u of pieces(before)) {
    const next = find(after, u.id);
    const pushed =
      (["shove", "throw"].includes(e.action) || isPunch(primary?.kind)) &&
      u.id !== a.id;
    if (u.id === primary?.carry?.id && riding) {
      claim([u]);
      continue;
    }
    if (!floorOf(u.pos) || out(u.id) || !next?.pos || floorOf(next.pos))
      continue;
    const walked = u.id === a.id && e.stop === "fall";
    if (walked && stomped) continue;
    // Off a ledge on grease, from the last tile it still stood on.
    const slip = e.slips?.find(
      (g) =>
        g.id === u.id &&
        floorOf(g.at) &&
        g.path.length &&
        !floorOf(g.path.at(-1)),
    );
    if (slip) {
      claim([u]);
      add("fall", { id: u.id, from: slip.at, to: next.pos }, hit);
      continue;
    }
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
  for (const { id, at } of e.slips ?? []) {
    const [loss] = claim([lost.get(id)]);
    add("slip", { id, at, out: !!loss?.out }, e.from ? 90 : hit);
  }
  const slick = [...greaseTiles(before), ...greaseTiles(after)];
  for (const u of standing(slick)) {
    const [victim] = claim([u]);
    const at = stood(u).find((p) => has(slick, p)) ?? victim.at;
    add("slip", { ...victim, at }, e.from ? 90 : late);
  }
  // The area of a rumble closes after everybody has moved. Whoever stands
  // outside it is gone, on nobody's account.
  const closes = e.from ? arrival : late;
  const taken = new Set(e.closed);
  for (const u of before.seats) {
    if (!taken.has(u.id)) continue;
    lost.delete(u.id);
    const moved =
      u.id === a.id && (e.to ?? (trips(primary) ? target : undefined));
    const at = glide(u).at(-1) ?? (moved || u.pos);
    if (at) add("closed", { id: u.id, at, team: u.team }, closes);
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
  // A shield rings when a hit reaches it and bursts there if that broke it.
  // The event keeps the hits: a shield can also run out within the same step.
  const rest = (id) =>
    (out(id) ? null : find(after, id)?.pos) ?? find(before, id).pos;
  const bursts = new Map();
  for (const { id, remaining } of e.shieldHits ?? []) {
    const blasted = e.blasts?.some((b) => b.hits.some((h) => h.id === id));
    const wait = blasted ? late : e.from ? 90 : hit;
    add("block", { id, at: rest(id) }, wait);
    if (!remaining) bursts.set(id, wait);
  }
  for (const { id, at, by, gear: shot } of e.intercepts ?? []) {
    const from = by === id ? at : (find(after, by) ?? find(before, by)).pos;
    const wait =
      primary?.kind === shot && !isShell(shot)
        ? hit
        : e.from && !isShell(shot)
          ? 90
          : late;
    add("intercept", { id, at, from: from ?? at }, wait);
  }
  for (const u of before.seats)
    if (u.shield && !find(after, u.id).shield && u.pos)
      add("pop", { id: u.id, at: rest(u.id) }, bursts.get(u.id));
  // A knocked-out robot can come back anywhere on the board, so point it out.
  // One that slipped away again at once came back where it slipped.
  for (const id of cameBack(e)) {
    const { pos, team } = find(after, id) ?? {};
    const at = pos ?? e.slips?.find((g) => g.id === id)?.at;
    const wait = taken.has(id)
      ? closes + landsAt("closed")
      : out(id) && pos
        ? late
        : 0;
    if (at) add("back", { id, at, team }, wait);
  }
  const teamOf = (id) => before.seats.find((u) => u.id === id)?.team;
  effects.push(
    ...knockOuts(effects, teamOf, teamOf(e.seat)),
    ...rewards(before, after, e.from ? arrival : hit),
  );
  for (const u of before.doubles)
    if (u.pos && !find(after, u.id)?.pos)
      add("fizzle", { id: u.id, at: u.pos }, late);
  for (const u of pieces(before)) {
    const next = find(after, u.id);
    if (u.hp > 0 && !out(u.id) && next?.pos && next.hp > u.hp)
      add(
        "heal",
        { id: u.id, at: next.pos },
        // The patch has to reach them first.
        primary?.other === u.id && kitStats[primary.kind]?.heal ? hit : 0,
      );
  }
  if (e.stop === "pickup") add("pickup", { at: e.to });
  if (e.action === "ride" && floorOf(e.from) === floorOf(e.to))
    add("ride", { from: e.from, to: e.to });
  if (e.from && isRubble(before.board, e.to)) add("rubble", { at: e.to }, 160);
  return effects;
}
// What the step was worth, where it was earned. `at` is when it connects.
function rewards(before, after, at) {
  const e = after.lastEvent;
  const rewards = [];
  const add = (kind, fields) => rewards.push({ kind, wait: at, ...fields });
  const { seats, zoneIndex, board } = before;
  const spot = seats.find((u) => u.id === e.seat).pos;
  const rumble = isRumble(before.mode);
  const heldBy = (team, { tiles }) =>
    after.seats.some((u) => u.team === team && has(tiles, u.pos));
  if (after.dispatched && !before.dispatched)
    add("deliver", { at: spot, team: "A", text: "*" });
  for (const team of Object.keys(before.score)) {
    const points = after.score[team] - before.score[team];
    if (points <= 0) continue;
    if (before.mode === "ctf")
      add("deliver", {
        at: e.to ?? e.target ?? spot,
        team,
        text: "+" + points,
      });
    const paid = board.zones?.filter((zone, i) =>
      rumble
        ? openZones(before).includes(i) && heldBy(team, zone)
        : before.mode === "hill"
          ? i === zoneIndex
          : after.owners[i] === team,
    );
    if (rumble || ["hill", "dom"].includes(before.mode))
      for (const { tiles } of paid)
        add("score", { at: middle(tiles), tiles, team, points: 1 });
  }
  if (after.phase === "ended" && before.phase !== "ended")
    for (const { pos: p, team } of after.seats)
      if (p && team === after.winner) add("won", { at: p });
  return rewards;
}
const middle = (tiles) => tiles[Math.floor(tiles.length / 2)];
// Points are paid when a walk ends, not when it starts.
const arrival = 300;
const trips = (effect) =>
  !!effect?.recoil; /* flights, swaps and tramples move the courier */
const landing = ({ voids }, p) =>
  floorOf(p) && has(voids, p) ? atFloor(p, 0) : p;
