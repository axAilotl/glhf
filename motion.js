import { same, floorOf, connectorAt } from "./board.js";
import { openClearance } from "./decks.js";
import { level } from "./deck-fade.js";
import { box } from "./models.js";
import { createStage, stageActor } from "./effect-stage.js";
import { soloGear, soloId } from "./solo-effects.js";
import { passengerModel } from "./gadget-layers.js";
import { group } from "./primitives.js";
import { arc, clamp, span } from "./effect-primitives.js";
import { chassisOf } from "./drives.js";

// Where a unit began to slip, if it ended elsewhere on the same floor.
const slipFrom = (s, kind, id) =>
  s.slips?.find(
    (e) =>
      e.kind === kind &&
      e.id === id &&
      e.path.length &&
      floorOf(e.path.at(-1)) === floorOf(e.at),
  )?.at;
const adjacent = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1;
const stage = createStage();
export const stopEffects = () => stage.clear();

// Rebuild a piece that has already left the board.
function rebuild(old, id, parent) {
  if (id === "double") return;
  const worker = id.startsWith("worker");
  const unit = worker
    ? { hp: 4 }
    : [...old.patrol, old.carry?.kind === "picketer" ? old.carry.unit : null]
        .filter(Boolean)
        .find((u) => soloId("picketer", u.id) === id);
  const bot = old.drones?.find((d) => soloId("bot", d.id) === id);
  if (!unit && !bot) return;
  passengerModel(parent, {
    kind: worker ? "worker" : unit ? "picketer" : "bot",
    unit: unit ?? bot,
  });
  return true;
}

// Key wandering pieces by their actual id. The board already contains the
// recorded endpoint, so animate short offsets back to zero.
function wander(old, s, { pos, kind, id, node }) {
  const slid = slipFrom(s, kind, id);
  const previous =
    slid ??
    (kind === "double"
      ? old.double?.pos
      : old.drones?.find((d) => d.id === id)?.pos);
  if (
    !previous ||
    same(previous, pos) ||
    floorOf(previous) !== floorOf(pos) ||
    !(slid || adjacent(previous, pos))
  )
    return;
  const x = previous[0] - pos[0],
    z = previous[1] - pos[1];
  const home = node.position.clone();
  return (t) => {
    const u = span(t, 0.21, 1);
    node.position.set(
      home.x + x * (1 - u),
      home.y + arc(u) * 0.057,
      home.z + z * (1 - u),
    );
  };
}

export function animateTurn(
  old,
  s,
  { world, midX, midZ, walkers, actors, pawn, model, parts, facing, speed = 1 },
) {
  const start = performance.now();
  const borrowed = new Map([
    ["me", stageActor(s.pos, pawn, { ...parts, model }, level(s.pos))],
  ]);
  for (const w of walkers)
    borrowed.set(
      soloId("picketer", w.unit.id),
      stageActor(
        w.pos,
        w.person,
        { goo: w.goo, build: () => w.build },
        level(w.pos),
      ),
    );
  for (const a of actors)
    borrowed.set(
      soloId(a.kind, a.id) ?? a.kind + a.pos,
      stageActor(a.pos, a.node, {}, level(a.pos)),
    );
  const props = group(world, -midX, 0, -midZ);
  const driven = stage.play(soloGear(old, s), props, {
    deck: 0,
    both: s.floors === 2,
    gap: openClearance,
    find: (id) => borrowed.get(id),
    ghost: (id, parent) => rebuild(old, id, parent),
    facing,
  });

  const flown = driven.has("me");
  const fell = s.falls?.find((f) => f.kind === "robot");
  const trip = flown
    ? null
    : fell
      ? { ...fell, kind: "drop" }
      : ["climb", "drop"].includes(s.jump?.kind)
        ? s.jump
        : null;
  const crossing = trip ? travel(s, trip, pawn) : null;
  // A hover chassis shoved from where it stood glides the whole slide.
  const slid = !!s.impact?.slide && same(old.pos, s.impact.from);
  const slipped = slipFrom(s, "robot") && floorOf(old.pos) === floorOf(s.pos);
  const moving =
    !trip && !s.jump && (slid || slipped || adjacent(old.pos, s.pos));
  const dx = moving ? old.pos[0] - s.pos[0] : 0,
    dz = moving ? old.pos[1] - s.pos[1] : 0;
  // Ordinary footsteps animate one edge. Only recorded jumps interpolate
  // across longer distances. Skipped revisions are redrawn directly.
  for (const w of walkers) {
    const i = old.patrol.findIndex((u) => u.id === w.unit.id);
    w.from =
      slipFrom(s, "picketer", w.unit.id) ??
      (i >= 0 &&
      !driven.has(soloId("picketer", w.unit.id)) &&
      adjacent(old.visitors[i], w.pos)
        ? old.visitors[i]
        : w.pos);
    w.lunge =
      (
        s.impacts?.find((hit) => hit.id === w.unit.id) ??
        (s.impact?.id === w.unit.id ? s.impact : null)
      )?.from ?? s.workerEvents.find((e) => e.id === w.unit.id)?.at;
  }
  const strolls = actors
    .filter((a) => !driven.has(soloId(a.kind, a.id)))
    .map((a) => wander(old, s, a))
    .filter(Boolean);

  return (now) => {
    const elapsed = (now - start) * speed;
    const run = s.lastEvent?.batch && !s.impact && s.phase === "playing";
    const t = clamp((elapsed - (s.impact ? 95 : 0)) / (run ? 124 : 265));
    const punch = Math.sin(clamp(elapsed / 240) * Math.PI);
    const m = clamp((elapsed - 135) / 286);
    if (s.impact) pawn.rotation.z = Math.sin(t * Math.PI * 2) * 0.46 * (1 - t);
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
    if (moving)
      pawn.position.set(
        dx * (1 - t) ** (run ? 1 : 2),
        Math.abs(Math.sin(t * 2 * Math.PI)) *
          (/legs|quad|spider|biped/.test(chassisOf(s.bot).drive)
            ? 0.065
            : 0.015),
        dz * (1 - t) ** (run ? 1 : 2),
      );
    const u = clamp(elapsed / 415);
    for (const stroll of strolls) stroll(u);
    if (crossing) crossing(run ? clamp(elapsed / 124) : u);
    const busy = stage.tick(elapsed);
    return m < 1 || busy;
  };
}

// The pawn is parented to its destination deck. Start it on its old one.
function travel(s, { from, to, kind }, pawn) {
  const x = from[0] - to[0],
    z = from[1] - to[1];
  const y = level(from) - level(to);
  const link = kind === "climb" && connectorAt(s, from);
  if (link === "elevators")
    box(pawn, 0x00cdfa, 0, -0.044, 0, 0.956, 0.114, 0.956);
  return (t) => {
    const landing = kind === "drop";
    const u = landing ? clamp(t / 0.78) : t;
    const travel = u * u * (3 - 2 * u);
    let lift = y * (1 - (landing ? u * u : travel));
    if (link === "stairs" || link === "ladders")
      lift += 0.079 * Math.abs(Math.sin(u * Math.PI * 4));
    pawn.position.set(x * (1 - travel), lift, z * (1 - travel));
    if (landing) pawn.scale.y = 1 - arc(span(t, 0.78, 1)) * 0.15;
  };
}
