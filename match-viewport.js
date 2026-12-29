import * as T from "three";
import { boardGuide } from "./board-guide.js";
import { markerTag, placeLabels, nameTag } from "./board-labels.js";
import { lensView, pointCamera } from "./camera-lens.js";
import { boardOrbit } from "./orbit.js";
import { floorOf, has, same } from "./board.js";
import {
  terrainLayer,
  piecesLayer,
  cratesLayer,
  courierModel,
  doubleModel,
  patrolModel,
  workerModel,
} from "./match-terrain.js";
import { createStage, stageActor } from "./effect-stage.js";
import {
  catchUp,
  climbs,
  crossing,
  follows,
  legsOf,
  inStep,
  matchStep,
  onScreen,
  onFoot,
} from "./match-pace.js";
import { absence, vitals } from "./match-vitals.js";
import { scarLayer } from "./scar-layer.js";
import { createStrain } from "./frame-strain.js";
import { cheerAt, createVenue, tensionAt } from "./venue.js";
import { clearance, openClearance } from "./decks.js";
import {
  BOTH,
  alphaSeal,
  coveredAbove,
  deckHits,
  onDeck,
  pieceHit,
  createFade,
  fadedPiece,
  fadedTerrain,
  paleShadow,
} from "./deck-fade.js";
import { arc, clamp, ease } from "./effect-primitives.js";
import { growAt, stillLabels } from "./moment-effects.js";
import { createRenderer, finished, lightScene } from "./look.js";
import { batchTerrain, disposeBatches } from "./terrain-batch.js";
import { drawBlast, drawPath } from "./route-layer.js";
import { createTileLights } from "./tile-light.js";
import { markTile } from "./tile-paint.js";
import { roundsText } from "./blast.js";
import { actor, badge, objectives, patrolLabel, seat } from "./match-hud.js";
import { isRumble } from "./modes/scenarios.js";
import { safe } from "./ui.js";

// Pixels per tile at which a courier is big enough to carry a health bar.
const closeUp = 34;
const still = matchMedia("(prefers-reduced-motion: reduce)");
const nearest = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const piece = (s, id) =>
  actor(s, id) ??
  s.workers.find((w) => w.id === id) ??
  s.doubles.find((d) => d.id === id);

// The floor to show: 0, 1, or both of them together.
export { BOTH };

// Geometry is frozen at launch. Keep the decks cached across seat changes,
// replacing only the simulation pieces, highlights and projected labels.
export function createViewport(
  element,
  board,
  { inspect, hover, focusChanged, stepped, showed, settled, grabbed },
  { broadcast = false, watching = broadcast, sides, free, buttons } = {},
) {
  const renderer = createRenderer();
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-label", "Isometric match board");
  const labels = document.createElement("div");
  labels.className = "mp-labels";
  if (element) element.append(canvas);
  const guide =
    !broadcast && element
      ? boardGuide(element, board.width, board.height)
      : null;
  if (element) element.append(labels);
  if (broadcast) renderer.setSize(1280, 720, false);
  const scene = new T.Scene(),
    cam = new T.OrthographicCamera();
  // The terrain never moves during a turn. Cache its shadow map until the
  // next state arrives, so hovering and orbiting need only the color pass.
  renderer.shadowMap.autoUpdate = false;
  const lighting = lightScene(scene, "board", {
    reach: Math.max(board.width, board.height) * 0.73,
    detail: broadcast ? 2048 : 1536,
  });
  const world = new T.Group();
  scene.add(world);
  const venue = watching ? createVenue(board, sides) : null;
  if (venue) scene.add(venue.root);
  const center = [(board.width - 1) / 2, (board.height - 1) / 2];
  world.position.set(-center[0], 0, -center[1]);
  let deck, focus, follow, state, frame, preview, scars;
  // The steps still to be shown, and how far along them the board is.
  let run = null,
    clock = 0,
    rate = 1,
    tilePx = 40,
    desk = 0;
  // What the screen last asked for, and whether the camera rides along with
  // whoever is acting. `eye` eases towards its subject.
  let view,
    // The step a board without motion has jumped over.
    jumped = null,
    lens = null,
    // Whoever flies the lens, for as long as the viewer leaves it to them.
    pilot = null,
    riding = false,
    eye = null;
  const orbit = boardOrbit(canvas, {
    width: board.width,
    height: board.height,
    maxZoom: 5,
    refresh: render,
    active: () => true,
    grabbed,
    inspect: (event) => {
      const tiles = hit(event);
      inspect(tiles, event.pointerType, tiles.some(opened));
    },
  });
  orbit.reset();
  const decks = new Map();
  const gl = renderer.getContext();
  const fade = createFade(gl.getParameter(gl.SAMPLES));
  const seal = alphaSeal(),
    pale = paleShadow();
  scene.add(seal);
  let fading = false,
    words = [];
  // Focus chooses the interactive deck. Keep both decks in world space,
  // except for a broadcast shot composed around a single floor at y=0.
  const stacked = () => deck === BOTH || (!broadcast && board.floors > 1);
  const shown = (p) => onDeck(deck, p);
  const drawnHere = (p) => stacked() || shown(p);
  const gap = () => (stacked() ? openClearance : clearance);
  const level = (p) => (floorOf(p) - (stacked() ? 0 : deck)) * gap();
  const dynamic = new T.Group(),
    overlay = new T.Group(),
    path = new T.Group();
  const stage = createStage();
  const facing = (node) => node.quaternion.copy(cam.quaternion);
  // Directions outlive the models, which are rebuilt for every step.
  const headings = new Map();
  const tileLights = createTileLights();
  const bodies = [],
    pens = [],
    robots = [],
    patrol = [],
    extras = [],
    tags = [];
  world.add(dynamic, overlay, path);
  // Couriers read as figures even with the whole of a large map in view.
  const bold = () => Math.max(1, Math.min(1.6, 52 / tilePx));
  // The buttons over the board, as boxes in the picture. Measured once for each
  // state, because reading a size forces layout.
  let taken = null;
  function measured() {
    const board = canvas.getBoundingClientRect();
    return [...(buttons?.() ?? [])].map((el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      return {
        ...{ left: left - board.left, right: right - board.left },
        ...{ top: top - board.top, bottom: bottom - board.top },
      };
    });
  }
  // Twelve robots share the board of a rumble with the names of its spots.
  function crowd(plane) {
    if (!isRumble(state.mode)) return;
    const half = (tilePx * bold()) / 2;
    const { clientWidth: w, clientHeight: h } = canvas;
    const figures = robots
      .filter(({ body }) => body.visible)
      .map(({ body }) => {
        const { x, z } = body.position;
        const [at, feet] = plane(x, z, footing(body));
        const [, head] = plane(x, z, footing(body) + 1.2 * bold());
        const middle = ((at + 1) * w) / 2;
        return {
          ...{ left: middle - half, right: middle + half },
          ...{ top: ((1 - head) * h) / 2, bottom: ((1 - feet) * h) / 2 },
        };
      });
    taken ??= measured();
    return { taken, seen: [...figures, ...(guide?.ticks() ?? [])] };
  }
  function projectLabels() {
    const { clientWidth: w, clientHeight: h } = canvas;
    const plane = (x, y, z) => {
      const p = new T.Vector3(x - center[0], z, y - center[1]).project(cam);
      return [p.x, p.y];
    };
    const anchor = (tag) => {
      const { at, height, body, marker, unit } = tag;
      if (marker) {
        const { x, z } = unit.body.position;
        return covered(unit) && plane(x, z, footing(unit.body) + 0.55);
      }
      if (!body) return plane(at[0], at[1], level(at) + height);
      const grown = robots.some((r) => r.body === body) ? bold() : 1;
      const { x, z } = body.position;
      return plane(x, z, footing(body) + height * grown);
    };
    for (const tag of tags)
      if (tag.spot)
        tag.ground = () => plane(tag.at[0], tag.at[1], level(tag.at));
    placeLabels(tags, w, h, words, anchor, crowd(plane));
  }
  // How high the floor under a piece is, without the bounce of its walk.
  const footing = (body) =>
    stacked() ? body.position.y - (body.userData.bounce ?? 0) : 0;
  const toward = new T.Vector3();
  // Whether something solid upstairs lies between a point and the camera.
  const roofed = (from) =>
    coveredAbove(from, toward, center, fade, board, state.crates, view.pins);
  // A unit out of focus that something hides: the floor above, or another unit.
  function covered({ a, body }) {
    if (!body.visible || (a.id === focal() && shown(a.pos))) return false;
    const chest = new T.Vector3(
      body.position.x - center[0],
      footing(body) + 0.55,
      body.position.z - center[1],
    );
    if (roofed(chest)) return true;
    return [...robots, ...patrol, ...extras].some((other) => {
      if (other.body === body || !other.body.visible) return false;
      const d = new T.Vector3(
        other.body.position.x - center[0],
        footing(other.body) + 0.55,
        other.body.position.z - center[1],
      );
      const seen = fade.seenAt(d, false);
      d.sub(chest);
      const along = d.dot(toward);
      return (
        along > 0.3 &&
        seen > 0.55 &&
        d.addScaledVector(toward, -along).length() < 0.55 * bold()
      );
    });
  }
  // Whoever is acting in the step on screen, or the piece being followed.
  const playing = () => run?.findLast((s) => s.from <= clock);
  const lead = (step) =>
    !follow || follow === "active"
      ? (step.after.lastEvent?.seat ?? state.activeSeat)
      : follow;
  // The unit that keeps the attention, whichever floor it is on.
  function focal() {
    const step = playing();
    if (step) return lead(step);
    if (follow && follow !== "active") return follow;
    return view.replayFocus
      ? (state.lastEvent?.seat ?? state.activeSeat)
      : state.activeSeat;
  }
  const spot = (p) => [p[0], p[1], level(p)];
  // Resets to the middle of everything in view.
  const middle = () => [...center, stacked() ? openClearance / 2 : 0];
  function subject() {
    const rest = focus ? spot(focus) : middle();
    if (!follow) return rest;
    const step = playing();
    // Hold the landing shot through the commentary, even after the turn passed.
    if (!step && follow === "active" && view?.replayFocus)
      return spot(view.replayFocus);
    const id = step
      ? lead(step)
      : follow === "active"
        ? state.activeSeat
        : follow;
    const unit = [...robots, ...patrol].find(({ a }) => a.id === id);
    if (unit?.body.visible) {
      const { x, z } = unit.body.position;
      return [x, z, footing(unit.body)];
    }
    return rest;
  }
  // What a pilot has to know: the size of the picture, and how far the step on
  // screen has come. A board at rest is past it.
  function fly(ms) {
    const step = playing();
    lens = pilot.tick(ms, {
      width: element.clientWidth,
      height: element.clientHeight,
      clock: step ? clock - step.from : Infinity,
    });
    return pilot.moving;
  }
  // Glide rather than cut. Returns whether the view is still moving.
  function pan(ms) {
    if (pilot) return fly(ms);
    const to = subject();
    eye ??= to;
    const k = still.matches ? 1 : 1 - Math.exp(-ms / 190);
    const rest = to.map((v, i) => v - eye[i]);
    if (Math.hypot(...rest) < 0.01) {
      eye = [...to];
      return false;
    }
    eye = eye.map((v, i) => v + rest[i] * k);
    return true;
  }
  // Move the see-through spots along with their units. Returns whether any
  // are still settling.
  function refocus(ms) {
    if (!stacked()) return (fading = false);
    if (deck !== BOTH) return (fading = fade.update([], null, ms, deck));
    const units = [...robots, ...patrol, ...extras]
      .filter(({ body }) => body.visible)
      .map(({ a, body }) => ({
        id: a.id,
        at: new T.Vector3(
          body.position.x - center[0],
          footing(body),
          body.position.z - center[1],
        ),
      }));
    const focus = pilot?.cast ?? focal();
    fading = fade.update(units, focus, still.matches ? Infinity : ms);
    return fading;
  }
  // The decks no longer move on a crossing. Switch which one is solid
  // when the followed piece reaches the other side.
  function deckNow() {
    const step = riding && playing();
    if (!step || view.floor === BOTH) return view.floor;
    const id = lead(step);
    const after = piece(step.after, id)?.pos,
      before = piece(step.before, id)?.pos;
    const cut = crossing(step, id);
    if (cut && clock - step.from < cut.at) return floorOf(before);
    return after || before ? floorOf(after ?? before) : view.floor;
  }
  function render(labelled = true) {
    const w = broadcast ? 1280 : element.clientWidth,
      h = broadcast ? 720 : element.clientHeight;
    if (!w || !h || !state) return;
    if (!broadcast) {
      const ratio = slow ? 1 : Math.min(window.devicePixelRatio, 2);
      if (
        canvas.width !== Math.floor(w * ratio) ||
        canvas.height !== Math.floor(h * ratio)
      )
        renderer.setSize(w * ratio, h * ratio, false);
    }
    let sees;
    if (lens) sees = lensView(lens, center);
    else {
      const p = (eye ??= subject());
      sees = orbit.frame(w, h, p[0] - center[0], p[1] - center[1], {
        ...(stacked() ? { above: openClearance, playerY: p[2] } : { deck }),
        below: desk,
      });
    }
    pointCamera(cam, sees, w / h);
    cam.getWorldDirection(toward).negate();
    fade.look(toward);
    venue?.look(toward);
    tilePx = h / sees.size;
    for (const { bar } of patrol) bar.quaternion.copy(cam.quaternion);
    for (const { rig, bar } of robots) {
      rig.scale.setScalar(bold());
      if (!bar) continue;
      bar.visible = tilePx >= closeUp;
      bar.quaternion.copy(cam.quaternion);
    }
    words = stage.letters(cam, w, h, pilot?.free ?? free);
    renderer.render(scene, cam);
    if (labelled && !broadcast) {
      guide?.draw(
        cam,
        w,
        h,
        deck,
        seat(state, state.selfSeat ?? state.activeSeat)?.pos,
      );
      projectLabels();
    }
  }
  const resize = new ResizeObserver(() => {
    for (const tag of tags) tag.size = null;
    taken = null;
    // The padding of the board is what the hosts at the bottom sit on.
    desk = parseFloat(getComputedStyle(element).paddingBottom);
    render();
  });
  if (!broadcast && element) resize.observe(element);
  // An upper tile cleared away to show the unit in focus below it.
  const opened = (p) =>
    deck === BOTH &&
    floorOf(p) === 1 &&
    fade.seenAt(
      new T.Vector3(p[0] - center[0], openClearance, p[1] - center[1]),
    ) < 0.1;
  // The tiles under the pointer, upper floor first. A tile that is hidden from
  // view is left out, so nobody acts on one they cannot see.
  function hit(e) {
    const marked = guide?.pick(e);
    if (marked) return [marked];
    const rect = canvas.getBoundingClientRect(),
      ray = new T.Raycaster();
    ray.setFromCamera(
      {
        x: ((e.clientX - rect.left) * 2) / rect.width - 1,
        y: 1 - ((e.clientY - rect.top) * 2) / rect.height,
      },
      cam,
    );
    const tiles = deckHits(ray.ray, center, deck, board, roofed);
    // A legal target wins over a walk behind its head. Bystanders leave
    // highlighted routes and other targets clickable.
    if (
      !view.targets.length &&
      view.routes.some((route) => has(tiles, route.to))
    )
      return tiles;
    const hit = pieceHit(
      ray,
      bodies,
      deck,
      roofed,
      (p) => !view.targets.length || has(view.targets, p),
    );
    return hit ? [hit.tile] : tiles;
  }
  canvas.addEventListener("pointermove", (e) => {
    if (!e.buttons && e.pointerType === "mouse") hover(hit(e));
  });
  for (const type of ["pointerleave", "pointerdown", "wheel"])
    canvas.addEventListener(type, () => hover([]));

  function tag(at, height, html, style, body, spot) {
    if (!body && (!at || !drawnHere(at))) return;
    const el = document.createElement("div");
    el.innerHTML = html;
    el.className = style;
    if (!shown(at)) {
      el.classList.add("mp-other-deck");
      el.dataset.level = "L" + floorOf(at);
    }
    labels.append(el);
    tags.push({ el, at, height, body, spot });
  }
  function renderTags(pins, pings) {
    labels.replaceChildren();
    taken = null;
    tags.length = 0;
    if (stacked())
      for (const unit of [...robots, ...patrol, ...extras])
        tags.push(markerTag(labels, unit));
    for (const { at, text, style } of stillLabels(jumped))
      tag(at, 1.9, text, style);
    for (const { a, body } of robots)
      tag(
        a.pos,
        a.carry ? 1.9 : 1.34,
        badge(a.id) + nameTag(a.id, safe(a.name), pilot?.named),
        a.id === state.activeSeat ? "mp-current" : "",
        body,
      );
    for (const { a, body } of patrol)
      tag(
        a.pos,
        1.86,
        safe(patrolLabel(state, a)),
        "mp-picketer" +
          (a.chaser ? " mp-chaser" : "") +
          (a.stun ? " mp-stunned" : ""),
        body,
      );
    for (const m of state.marks)
      tag(m.at, 1.2, "Mortar · " + roundsText(m.remaining), "mp-shell");
    for (const p of pings)
      tag(p.at, 1.68, p.seat + " · " + safe(p.ping), "mp-ping-label");
    // The spots of a rumble that nobody is on come first. They fit where they
    // belong, and the crowded ones look for room around them.
    const placed = isRumble(state.mode)
      ? pins.toSorted((a, b) => a.occupants.length - b.occupants.length)
      : pins;
    for (const pin of placed)
      tag(
        pin.at,
        1.15,
        safe(pin.tag ?? pin.label),
        "mp-objective " + (pin.team ? "side-" + pin.team : ""),
        null,
        isRumble(state.mode),
      );
    for (const w of state.workers)
      tag(
        w.pos,
        1.26,
        safe(w.name) + (w.leader ? " · " + safe(w.leader) : ""),
        "mp-staff",
      );
    for (const l of board.landmarks)
      if (
        !pins.some(
          (p) =>
            p.tiles?.some((q) => same(q, l.at)) ||
            same(p.at, l.at) ||
            (p.kind === "bus" && l.name === "Bus"),
        ) &&
        !state.workers.some((w) => same(w.pos, l.at))
      )
        tag(l.at, 1.25, safe(l.name), "mp-landmark");
    // Give tags on the focused floor priority within each group. A landmark
    // should never push a courier's badge out of view on either floor.
    if (stacked() && deck !== BOTH) {
      const rank = (t) =>
        t.marker ? 0 : (t.body ? 1 : 3) + Number(!shown(t.at));
      tags.sort((a, b) => rank(a) - rank(b));
    }
  }
  // Cover on either floor: one batch for both, which the shaders tell apart by
  // height.
  function batchCover(layer, parent, batches) {
    const open = stacked();
    const from = batches.length;
    batchTerrain(layer, parent, batches, open ? fadedTerrain : undefined);
    if (open)
      for (const batch of batches.slice(from)) batch.customDepthMaterial = pale;
  }
  function switchFloor() {
    const key = stacked() ? BOTH : deck;
    if (!decks.has(key)) {
      const group = new T.Group(),
        batches = [];
      const terrain = new T.Group();
      if (stacked()) {
        const upper = terrainLayer(board, 1, openClearance);
        upper.position.y = openClearance;
        terrain.add(terrainLayer(board, 0), upper);
      } else terrain.add(terrainLayer(board, deck));
      batchCover(terrain, group, batches);
      decks.set(key, { group, batches });
      world.add(group);
    }
    for (const [z, { group }] of decks) group.visible = z === key;
    seal.visible = stacked();
  }
  // The same pieces on whichever floors are in view, batched together.
  function layers(build) {
    const all = new T.Group();
    for (const z of stacked() ? [0, 1] : [deck]) {
      const layer = build(z);
      layer.position.y = level([0, 0, z]);
      all.add(layer);
    }
    return all;
  }
  // In the view of both floors a unit gives way to the one in focus.
  function yielding(body) {
    if (!stacked()) return;
    body.traverse((node) => {
      if (node.isMesh) node.material = fadedPiece(node.material);
    });
  }
  // A victim may be gone from the new frame. Build it from the one before.
  function ghostOf(s) {
    return (id, parent) => {
      const unit = piece(s, id);
      const at = unit?.pos && { ...unit, pos: [0, 0] };
      if (!at) return false;
      const build =
        at.kind === "picketer"
          ? patrolModel
          : at.kind === "worker"
            ? workerModel
            : at.kind === "double"
              ? doubleModel
              : courierModel;
      const { bar } = build(parent, at, s);
      if (bar) bar.visible = false;
      return true;
    };
  }
  // Lend the pieces on this deck to whichever effects need them.
  function cast() {
    const actors = new Map(
      [...robots, ...patrol, ...extras].map(
        ({ a, body, model, goo, bubble, cargo, held, build }) => [
          a.id,
          stageActor(
            a.pos,
            body,
            { model, goo, bubble, cargo, held, build: () => build },
            level(a.pos),
          ),
        ],
      ),
    );
    const driven = new Map();
    for (const step of run) {
      const moved = stage.play(step.effects, world, {
        deck: stacked() ? 0 : deck,
        both: stacked(),
        gap: gap(),
        find: (key) => actors.get(key),
        ghost: ghostOf(step.before),
        facing,
        start: step.from,
        // A pilot knows how close the shot is going to be.
        grow: growAt(pilot ? element.clientHeight / pilot.span : tilePx),
      });
      for (const [id, at] of moved)
        if (!driven.has(id)) driven.set(id, { from: step.from, at });
    }
    return driven;
  }
  // Every leg and change of direction a piece makes before an effect takes it.
  function direct(unit, driven) {
    const { id } = unit.a;
    unit.taken = driven.get(id)?.at ?? Infinity;
    const until = driven.get(id)?.from ?? Infinity;
    unit.origin = piece(run[0].before, id)?.pos;
    unit.out = absence(run, id);
    unit.legs = [];
    unit.turns = [];
    unit.lunges = [];
    for (const step of run) {
      const e = step.after.lastEvent;
      const at = piece(step.before, id)?.pos;
      if (e?.seat === id && e.target && at && !same(at, e.target)) {
        const [dx, dy] = [e.target[0] - at[0], e.target[1] - at[1]];
        if (dx || dy)
          unit.turns.push({ at: step.from, angle: Math.atan2(dx, dy) });
        if (step.from < until) unit.lunges.push(step.from);
      }
      if (step.from >= until) continue;
      for (const leg of legsOf(step, id)) {
        const from = step.from + leg.from;
        unit.legs.push({ ...leg, from, to: step.from + leg.to });
        if (onFoot(leg) && !leg.slide)
          unit.turns.push({
            at: from,
            angle: Math.atan2(leg.b[0] - leg.a[0], leg.b[1] - leg.a[1]),
          });
      }
    }
  }
  function pose(unit) {
    const { a, body, model, legs = [], turns = [], lunges = [] } = unit;
    unit.show?.(clock);
    unit.walking = false;
    body.userData.bounce = 0;
    const leg = legs.findLast(({ from }) => from <= clock) ?? legs[0];
    if (clock >= unit.taken) body.visible = true;
    else if (leg) {
      const t = clamp((clock - leg.from) / (leg.to - leg.from));
      const walk = onFoot(leg) && drawnHere(leg.a);
      const p = walk || t >= 0.5 ? leg.b : leg.a;
      body.visible = !!p && drawnHere(p);
      if (walk)
        body.position.set(
          leg.a[0] + t * (leg.b[0] - leg.a[0]),
          level(leg.a),
          leg.a[1] + t * (leg.b[1] - leg.a[1]),
        );
      else if (climbs(leg)) {
        const u = ease(t);
        body.position.set(
          leg.a[0] + u * (leg.b[0] - leg.a[0]),
          level(leg.a) + u * (level(leg.b) - level(leg.a)),
          leg.a[1] + u * (leg.b[1] - leg.a[1]),
        );
        model?.userData.stride?.((t * 2) % 1);
        unit.walking = t < 1;
      } else if (p) body.position.set(p[0], level(p), p[1]);
      unit.walking ||= walk && t > 0 && t < 1;
      if (model && walk && !leg.slide) {
        const swing = Math.sin(t * Math.PI * 2);
        model.userData.stride?.(t);
        const bounce = Math.abs(swing) * (a.team ? 0.07 : 0.11);
        body.position.y += body.userData.bounce = bounce;
        model.rotation.z = swing * (a.team ? 0.07 : 0.13);
      }
    }
    // Flying in from the other deck later on. Nothing is here until then.
    else if (unit.taken < Infinity)
      body.visible = !!unit.origin && drawnHere(unit.origin);
    // Knocked out. A stand-in takes the hit, and this one waits to come back.
    if (unit.out && clock >= unit.out.from)
      body.visible = clock >= unit.out.to && !!a.pos && drawnHere(a.pos);
    if (!model) return;
    let angle = headings.get(a.id) ?? model.rotation.y;
    for (const turn of turns)
      if (turn.at <= clock)
        angle +=
          nearest(turn.angle - angle) * ease(clamp((clock - turn.at) / 110));
    model.rotation.y = unit.heading = angle;
    const lunge = lunges.findLast((at) => at <= clock);
    if (lunge != null) model.rotation.x = arc((clock - lunge) / 420) * 0.3;
  }
  function lightTiles() {
    for (const { a, body, tile } of robots) {
      tile.visible = body.visible;
      const floor = Math.round(footing(body) / openClearance);
      tile.position.set(
        Math.round(body.position.x),
        floor * openClearance + 0.07,
        Math.round(body.position.z),
      );
      tileLights.turn(tile, a.team, a.id === state.activeSeat);
      yielding(tile);
    }
  }
  // Breathing, smoke and sparks between plays. Each piece keeps its own beat.
  function live(now) {
    venue?.live(now, cheerAt(run, clock), tensionAt(state));
    robots.forEach(({ a, model, fume, walking }, i) => {
      if (model && a.hp && !walking)
        model.userData.stride?.(
          Math.sin(now / 420 + i * 1.9) *
            (a.id === state.activeSeat ? 0.07 : 0.035),
        );
      fume?.(now + i * 370);
    });
  }
  const strain = createStrain();
  let drawn = 0,
    slow = false;
  const hideVenue = () => venue && (venue.root.visible = false);
  function loop(now) {
    frame = requestAnimationFrame(loop);
    const ms = Math.min(now - drawn, 1000);
    // Idling needs fewer frames than a play does.
    if (!run && ms < 40 && !(ms > 14 && drifting())) return;
    drawn = now;
    // A machine without a real GPU gets plays with resting shadows and no
    // idling, so taps and keys never wait behind a queue of frames.
    if (!slow && (slow = strain(ms))) hideVenue();
    if (!run) {
      const panning = pan(ms);
      const moving = refocus(ms) || panning;
      if (slow && !moving) cancelAnimationFrame(frame);
      live(now);
      return render(moving);
    }
    advance(Math.min(ms, 400) * rate);
    play(now, ms);
  }
  function advance(ms) {
    const { from, slow } = playing() ?? {};
    clock = slow
      ? from + inStep(onScreen(clock - from, slow) + ms, slow)
      : clock + ms;
  }
  const drifting = () => {
    if (pilot) return fading || pilot.moving;
    const to = subject();
    return fading || Math.hypot(...to.map((v, i) => v - eye[i])) > 0.02;
  };
  function play(now, ms = 0) {
    for (const step of run)
      if (!step.heard && step.from <= clock) {
        step.heard = true;
        stepped(step.before, step.after);
      }
    const floor = deckNow();
    if (floor !== deck) {
      deck = floor;
      rebuild();
    }
    for (const unit of [...robots, ...patrol, ...extras]) pose(unit);
    live(now);
    scars?.show(clock);
    const busy = stage.tick(clock);
    renderer.shadowMap.needsUpdate ||= !slow;
    const { from, length } = run.at(-1);
    if (!busy && clock >= from + length) {
      settle();
      run = null;
      riding = false;
      renderer.shadowMap.needsUpdate = true;
      if (deck !== view.floor) {
        deck = view.floor;
        rebuild();
      }
    }
    lightTiles();
    pan(ms);
    refocus(ms);
    render();
    showed?.(run, clock);
    if (!run) settled();
  }
  function settle() {
    for (const { a, heading } of [...robots, ...patrol])
      if (heading != null) headings.set(a.id, heading);
  }
  // Carry on from wherever the board is. A redraw of the same step, or the
  // next poll, must not cut short what is still playing.
  function schedule(old, frames, speed, slow) {
    const now = performance.now();
    let left = run?.filter((s) => s.from + s.end > clock) ?? [];
    const last = frames.at(-1) ?? state;
    if (left.at(-1)?.after.runId !== state.runId) left = [];
    const steps = [];
    let before = left.at(-1)?.after ?? old;
    for (const after of frames) {
      if (follows(before, after)) steps.push(matchStep(before, after));
      else if (before && after.seq !== before.seq)
        steps.length = left.length = 0;
      before = after;
    }
    if ((steps.at(-1) ?? left.at(-1))?.after.seq !== last.seq)
      steps.length = left.length = 0;
    const offset = left.length ? clock - left[0].from : 0;
    const queue = [...left, ...steps];
    // A jump somewhere else in the match. Let the frame say who faces where.
    if (!queue.length && old && old.seq !== state.seq) headings.clear();
    if (still.matches) {
      if (queue.length || old?.seq !== state.seq) jumped = queue.at(-1);
      queue.slice(-3).forEach((s) => s.heard || stepped(s.before, s.after));
      return void (run = null);
    }
    jumped = null;
    let from = 0;
    run = queue.length
      ? queue.map((step, i) => {
          // Smoke from the last step may still be clearing when this one starts.
          if (i === left.length) from = Math.max(from, offset);
          const placed = { ...step, from };
          from += step.length;
          return placed;
        })
      : null;
    if (slow && steps.length) run.at(-1).slow = slow;
    clock = offset;
    rate = speed * catchUp(from - offset);
    drawn = now;
  }
  function update(
    next,
    {
      floor,
      pins,
      pings,
      routes,
      targets,
      frames = [],
      speed = 1,
      slow,
      replayFocus,
    },
  ) {
    cancelAnimationFrame(frame);
    if (run) settle();
    const old = state;
    state = next;
    // Ride along when following someone, or when the screen changes floors
    // because of the play itself. Choosing a floor by hand cuts straight to it.
    if (follow) riding = true;
    else if (frames.length) riding ||= deck != null && floor !== deck;
    else if (floor !== view?.floor) riding = false;
    view = { floor, pins, pings, routes, targets, replayFocus };
    if (replayFocus) focus = replayFocus;
    else if (follow)
      focus =
        actor(state, follow === "active" ? state.activeSeat : follow)?.pos ??
        focus;
    schedule(old, frames, speed, slow);
    deck = deckNow();
    rebuild();
    if (run) play(performance.now());
    else {
      lightTiles();
      if (still.matches) pan(0);
      refocus(0);
      render();
      settled();
    }
    if (!broadcast && !still.matches) frame = requestAnimationFrame(loop);
  }
  // Someone on the way to the other deck still belongs on this one until the
  // crossing, unless an effect already shows them leaving.
  function leaving(id) {
    return !!run?.some(
      (step) =>
        !step.effects.some(
          (e) =>
            (e.id === id && (e.recoil || e.kind === "fall")) ||
            (e.other === id && (e.kind === "Transpose" || e.carry)),
        ) && legsOf(step, id).some((leg) => leg.a && leg.b && drawnHere(leg.a)),
    );
  }
  function rebuild() {
    const { pins, pings, routes, targets } = view;
    guide?.highlight(null);
    guide?.targets(targets);
    const statesOf = (a) => (run ? vitals(run, a.id) : undefined);
    const here = (a) => a.pos && (drawnHere(a.pos) || leaving(a.id));
    stage.clear();
    switchFloor();
    dynamic.clear();
    disposeBatches(pens);
    robots.length = patrol.length = extras.length = bodies.length = 0;
    batchTerrain(
      layers((z) => piecesLayer(state, z, pins)),
      dynamic,
      pens,
      stacked() ? fadedPiece : undefined,
    );
    batchCover(
      layers((z) => cratesLayer(state, z)),
      dynamic,
      pens,
    );
    scars = scarLayer(state, {
      run,
      shown: drawnHere,
      level,
      faded: stacked(),
    });
    if (scars) {
      dynamic.add(scars.mesh);
      pens.push(scars.mesh);
    }
    for (const a of state.seats)
      if (here(a)) {
        const model = courierModel(dynamic, a, state, statesOf(a));
        model.body.position.set(a.pos[0], 0, a.pos[1]);
        robots.push({ a, tile: tileLights.add(dynamic, a.team), ...model });
      }
    for (const a of state.patrol)
      if (here(a)) {
        const unit = { a, ...patrolModel(dynamic, a, state, statesOf(a)) };
        if (a.chaser) patrol.unshift(unit);
        else patrol.push(unit);
      }
    for (const [list, build] of [
      [state.workers, workerModel],
      [state.doubles, doubleModel],
    ])
      for (const a of list)
        if (here(a))
          extras.push({ a, ...build(dynamic, a, state, statesOf(a)) });
    for (const { a, body } of [...robots, ...patrol, ...extras]) {
      body.position.y = level(a.pos);
      body.userData.target = { tile: a.pos };
      bodies.push(body);
      yielding(body);
    }
    renderTags(pins, pings);
    path.clear();
    preview = null;
    overlay.clear();
    for (const r of routes)
      if (shown(r.to))
        markTile(
          overlay,
          r.sprint ? "sprint" : "walk",
          r.to[0],
          r.to[1],
          level(r.to) + 0.11,
        );
    for (const p of targets)
      if (shown(p)) markTile(overlay, "target", p[0], p[1], level(p) + 0.15);
    renderer.shadowMap.needsUpdate = true;
    if (run) {
      const driven = cast();
      for (const unit of [...robots, ...patrol, ...extras])
        direct(unit, driven);
    } else
      for (const { a, model } of [...robots, ...patrol])
        if (model && headings.has(a.id)) model.rotation.y = headings.get(a.id);
  }
  function updateMessages(pins, pings) {
    renderTags(pins, pings);
    projectLabels();
  }
  function highlight(route) {
    if (route === preview) return;
    preview = route;
    drawPath(path, seat(state, state.selfSeat)?.pos, route, shown, level);
    render();
  }
  function aim(tiles) {
    if (same(preview?.[0]?.at, tiles[0].at)) return;
    preview = tiles;
    drawBlast(path, tiles, shown, level);
    render();
  }
  function lookAt(p, id) {
    focus = p;
    follow = id;
    if (p)
      orbit.focus(
        Math.min(3, Math.max(1.7, (board.width * 40) / canvas.clientWidth)),
      );
    else orbit.rotate(0);
    if (still.matches) eye = null;
    focusChanged(follow);
  }
  // Hand the camera to a pilot, or back to the viewer, who carries on from the
  // same picture.
  function setPilot(next) {
    if (pilot && !next && lens) {
      eye = middle();
      orbit.adopt(lens, center);
      lens = pilot = null;
      render();
    }
    pilot = next;
  }
  function destroy() {
    cancelAnimationFrame(frame);
    resize.disconnect();
    stage.dispose();
    disposeBatches(pens);
    for (const { batches } of decks.values()) disposeBatches(batches);
    venue?.dispose();
    pale.dispose();
    seal.geometry.dispose();
    seal.material.dispose();
    seal.dispose();
    tileLights.dispose();
    lighting.dispose();
    renderer.dispose();
    if (element) element.replaceChildren();
  }
  function shoot(before, after, ms, floor, now, nextLens) {
    if (nextLens) lens = nextLens;
    if (state !== after || deck !== floor || (run && ms < clock)) {
      if (run) settle();
      run = null;
      state = before;
      update(after, {
        floor,
        // A rumble is fought over spots that only its pins draw.
        pins: isRumble(after.mode) ? objectives(after) : [],
        pings: [],
        targets: [],
        routes: [],
        frames: after === before ? [] : [after],
      });
    }
    if (run) {
      clock = ms;
      play(now);
    } else {
      live(now);
      render(false);
    }
    return finished(renderer);
  }
  function point(x, y, z = 0) {
    const v = new T.Vector3(x - center[0], z, y - center[1]).project(cam);
    return [(1 + v.x) * 960, (1 - v.y) * 540];
  }
  function tilePoint(p, zOffset = 0.4) {
    if (!p) return null;
    return point(p[0], p[1], level(p) + zOffset);
  }
  function seatPoint(id, zOffset = 1.25) {
    const unit = robots.find(({ a }) => a.id === id);
    if (!unit?.body?.visible) return null;
    return point(
      unit.body.position.x,
      unit.body.position.z,
      footing(unit.body) + zOffset,
    );
  }
  return {
    canvas,
    get words() {
      return words;
    },
    shoot,
    point,
    tilePoint,
    seatPoint,
    update,
    updateMessages,
    highlightGrid: guide?.highlight,
    highlight,
    aim,
    destroy,
    hideVenue,
    setPilot,
    lookAt,
    rotate: orbit.rotate,
    zoom: orbit.zoom,
  };
}
