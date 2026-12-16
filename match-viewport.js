import * as T from "three";
import { boardOrbit } from "./orbit.js";
import { atFloor, floorOf, same } from "./board.js";
import {
  terrainLayer,
  piecesLayer,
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
  matchStep,
  onFoot,
} from "./match-pace.js";
import { teams } from "./livery.js";
import { clearance } from "./decks.js";
import { arc, clamp, ease } from "./effect-primitives.js";
import { batchTerrain } from "./terrain-batch.js";
import { drawBlast, drawPath } from "./route-layer.js";
import { markTile } from "./tile-paint.js";
import { roundsText } from "./blast.js";
import { actor, badge, patrolLabel, seat } from "./match-hud.js";
import { safe } from "./ui.js";

// Pixels per tile at which a courier is big enough to carry a health bar.
const closeUp = 34;
const still = matchMedia("(prefers-reduced-motion: reduce)");
const nearest = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const piece = (s, id) =>
  actor(s, id) ??
  s.workers.find((w) => w.id === id) ??
  s.doubles.find((d) => d.id === id);

// Geometry is frozen at launch. Keep both decks cached across seat changes,
// replacing only the simulation pieces, highlights and projected labels.
export function createViewport(
  element,
  board,
  { inspect, hover, focusChanged, stepped },
) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-label", "Isometric match board");
  const labels = document.createElement("div");
  labels.className = "mp-labels";
  element.append(canvas, labels);
  const scene = new T.Scene(),
    cam = new T.OrthographicCamera();
  const light = new T.DirectionalLight(0xfff6dc, 2.5);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  // The terrain never moves during a turn. Cache its shadow map until the
  // next state arrives, so hovering and orbiting need only the color pass.
  renderer.shadowMap.autoUpdate = false;
  light.position.set(-9, 29, 14);
  light.castShadow = true;
  light.shadow.mapSize.set(1536, 1536);
  const span = Math.max(board.width, board.height) * 0.73;
  Object.assign(light.shadow.camera, {
    left: -span,
    right: span,
    top: span,
    bottom: -span,
    near: 0.2,
    far: 64,
  });
  light.shadow.normalBias = 0.024;
  scene.add(light, new T.HemisphereLight(0xfcfff9, 0xc2b8aa, 1.8));
  const world = new T.Group();
  scene.add(world);
  const center = [(board.width - 1) / 2, (board.height - 1) / 2];
  world.position.set(-center[0], 0, -center[1]);
  let deck, focus, follow, state, frame, preview;
  // The steps still to be shown, and how far along them the board is.
  let run = null,
    clock = 0,
    rate = 1,
    tilePx = 40;
  // What the screen last asked for, and whether the camera rides along with
  // whoever is acting. `eye` eases towards its subject, `rise` is the part of
  // a floor change it has covered.
  let view,
    riding = false,
    eye = null,
    rise = 0;
  const orbit = boardOrbit(canvas, {
    width: board.width,
    height: board.height,
    maxZoom: 5,
    refresh: render,
    active: () => true,
    inspect: (event) => inspect(hit(event), event.pointerType),
  });
  orbit.reset();
  const decks = new Map();
  const dynamic = new T.Group(),
    overlay = new T.Group(),
    path = new T.Group();
  const stage = createStage();
  const facing = (node) => node.quaternion.copy(cam.quaternion);
  // Directions outlive the models, which are rebuilt for every step.
  const headings = new Map();
  // The tile under a courier lights up in its team colour, brighter in turn.
  const pane = new T.PlaneGeometry(0.95, 0.95).rotateX(-Math.PI / 2);
  const rim = new T.RingGeometry(0.6, 0.7, 4, 1, Math.PI / 4).rotateX(
    -Math.PI / 2,
  );
  const paint = (color, opacity) =>
    new T.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
    });
  const lights = Object.fromEntries(
    Object.entries({ A: 0x3fa9ff, B: 0xff6152 }).map(([team, color]) => [
      team,
      {
        idle: paint(color, 0.55),
        turn: paint(color, 0.9),
        rim: paint(teams[team], 1),
      },
    ]),
  );
  function tileLight(team) {
    const tile = new T.Group();
    const fill = new T.Mesh(pane, lights[team].idle);
    const edge = new T.Mesh(rim, lights[team].rim);
    edge.position.y = 0.006;
    tile.add(fill, edge);
    dynamic.add(tile);
    return tile;
  }
  const pens = [],
    robots = [],
    patrol = [],
    extras = [],
    tags = [];
  world.add(dynamic, overlay, path);
  // Couriers read as figures even with the whole of a large map in view.
  const bold = () => Math.max(1, Math.min(1.6, 52 / tilePx));
  function projectLabels() {
    const { clientWidth: w, clientHeight: h } = canvas;
    const used = [];
    for (const tag of tags) {
      const { at, height, el, body } = tag;
      const { x, y } = new T.Vector3(
        (body ? body.position.x : at[0]) - center[0],
        height * (body && robots.some((r) => r.body === body) ? bold() : 1),
        (body ? body.position.z : at[1]) - center[1],
      ).project(cam);
      el.hidden =
        body?.visible === false || Math.abs(x) > 1.08 || Math.abs(y) > 1.08;
      if (el.hidden) continue;
      // Reading a size forces layout, so measure each label only once.
      tag.size ??= [el.offsetWidth, el.offsetHeight];
      const [width, heightPx] = tag.size;
      const anchorX = ((x + 1) * w) / 2 - width / 2;
      const anchorY = ((1 - y) * h) / 2 - heightPx;
      const trials = body
        ? [
            [0, 0],
            [-0.48, 0],
            [0.48, 0],
            [-0.85, 0],
            [0.85, 0],
            [0, -1],
            [-0.48, -1],
            [0.48, -1],
            [0, -2],
            [0, -3],
          ]
        : el.classList.contains("mp-landmark")
          ? [[0, 0]]
          : [
              [0, 0],
              [0, -1],
              [0, 1],
              [0, -2],
              [0, 2],
              [0, -3],
              [0, 3],
            ];
      let placed = false;
      for (const [dx, dy] of trials) {
        const left = Math.round(
          Math.max(0, Math.min(w - width, anchorX + dx * width)),
        );
        const top = Math.round(
          Math.max(0, Math.min(h - heightPx, anchorY + dy * (heightPx + 5))),
        );
        const right = left + width,
          bottom = top + heightPx;
        if (
          used.some(
            (box) =>
              top < box.bottom + 3 &&
              bottom > box.top - 3 &&
              left < box.right + 3 &&
              right > box.left - 3,
          )
        )
          continue;
        used.push({ left, right, top, bottom });
        el.style.transform = `translate(${left}px,${top}px)`;
        if (body) {
          // Keep displaced labels connected to the person in a crowd.
          const dx = anchorX - left;
          const dy = anchorY - top + 6;
          const line = Math.hypot(dx, dy);
          el.style.setProperty("--leader", line > 13 ? line + "px" : "0px");
          el.style.setProperty("--angle", Math.atan2(dy, dx) + "rad");
        }
        placed = true;
        break;
      }
      el.hidden = !placed;
    }
  }
  // Whoever is acting in the step on screen, or the piece being followed.
  const playing = () => run?.findLast((s) => s.from <= clock);
  const lead = (step) =>
    !follow || follow === "active"
      ? (step.after.lastEvent?.seat ?? state.activeSeat)
      : follow;
  function subject() {
    if (!follow) return focus ?? center;
    const step = playing();
    // Hold the landing shot through the commentary, even after the turn passed.
    if (!step && follow === "active" && view?.replayFocus)
      return view.replayFocus;
    const id = step
      ? lead(step)
      : follow === "active"
        ? state.activeSeat
        : follow;
    const unit = [...robots, ...patrol].find(({ a }) => a.id === id);
    if (unit?.body.visible) return [unit.body.position.x, unit.body.position.z];
    return focus ?? center;
  }
  // Glide rather than cut. Returns whether the view is still moving.
  function pan(ms) {
    const to = subject();
    eye ??= to;
    const k = still.matches ? 1 : 1 - Math.exp(-ms / 190);
    const [dx, dy] = [to[0] - eye[0], to[1] - eye[1]];
    if (Math.hypot(dx, dy) < 0.01) {
      eye = [...to];
      return false;
    }
    eye = [eye[0] + dx * k, eye[1] + dy * k];
    return true;
  }
  // Both decks are drawn at the same height. Rise half a floor on the one
  // being left and the rest on the other, and the cut between them is hidden.
  function deckNow() {
    const step = riding && playing();
    rise = 0;
    if (!step) return view.floor;
    const id = lead(step);
    const after = piece(step.after, id)?.pos,
      before = piece(step.before, id)?.pos;
    const cut = crossing(step, id);
    if (!cut) return after || before ? floorOf(after ?? before) : view.floor;
    const t = clock - step.from;
    if (t < cut.at) {
      rise = cut.up * clearance * 0.5 * ease(clamp(t / cut.at)) ** 2;
      return floorOf(before);
    }
    const rest = Math.max(200, Math.min(520, step.length - cut.at));
    rise = -cut.up * clearance * 0.5 * (1 - ease(clamp((t - cut.at) / rest)));
    return floorOf(after);
  }
  function render(labelled = true) {
    const w = element.clientWidth,
      h = element.clientHeight;
    if (!w || !h || !state) return;
    const ratio = slow ? 1 : Math.min(window.devicePixelRatio, 2);
    if (
      canvas.width !== Math.floor(w * ratio) ||
      canvas.height !== Math.floor(h * ratio)
    )
      renderer.setSize(w * ratio, h * ratio, false);
    const p = (eye ??= subject());
    const { at, from, size } = orbit.frame(
      w,
      h,
      p[0] - center[0],
      p[1] - center[1],
      deck,
    );
    from[1] += rise;
    at[1] += rise;
    cam.position.set(...from);
    cam.lookAt(...at);
    cam.left = -(cam.right = (size * w) / h / 2);
    cam.bottom = -(cam.top = size / 2);
    cam.updateProjectionMatrix();
    tilePx = h / size;
    for (const { bar } of patrol) bar.quaternion.copy(cam.quaternion);
    for (const { rig, bar } of robots) {
      rig.scale.setScalar(bold());
      if (!bar) continue;
      bar.visible = tilePx >= closeUp;
      bar.quaternion.copy(cam.quaternion);
    }
    renderer.render(scene, cam);
    if (labelled) projectLabels();
  }
  const resize = new ResizeObserver(() => {
    for (const tag of tags) tag.size = null;
    render();
  });
  resize.observe(element);
  function hit(e) {
    const rect = canvas.getBoundingClientRect(),
      ray = new T.Raycaster();
    ray.setFromCamera(
      {
        x: ((e.clientX - rect.left) * 2) / rect.width - 1,
        y: 1 - ((e.clientY - rect.top) * 2) / rect.height,
      },
      cam,
    );
    const p = ray.ray.intersectPlane(
      new T.Plane(new T.Vector3(0, 1, 0), 0),
      new T.Vector3(),
    );
    return atFloor(
      [Math.round(p.x + center[0]), Math.round(p.z + center[1])],
      deck,
    );
  }
  canvas.addEventListener("pointermove", (e) => {
    if (!e.buttons && e.pointerType === "mouse") hover(hit(e));
  });
  for (const type of ["pointerleave", "pointerdown", "wheel"])
    canvas.addEventListener(type, () => hover(null));

  function tag(at, height, html, style, body) {
    if (!body && (!at || floorOf(at) !== deck)) return;
    const el = document.createElement("div");
    el.innerHTML = html;
    el.className = style;
    labels.append(el);
    tags.push({ el, at, height, body });
  }
  function renderTags(pins, pings) {
    labels.replaceChildren();
    tags.length = 0;
    for (const { a, body } of robots)
      tag(
        a.pos,
        a.carry ? 1.9 : 1.34,
        badge(a.id),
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
    for (const pin of pins)
      tag(
        pin.at,
        1.15,
        safe(pin.label),
        "mp-objective " + (pin.team ? "side-" + pin.team : ""),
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
          (p) => same(p.at, l.at) || (p.kind === "bus" && l.name === "Bus"),
        ) &&
        !state.workers.some((w) => same(w.pos, l.at))
      )
        tag(l.at, 1.25, safe(l.name), "mp-landmark");
  }
  function dispose(batches) {
    for (const b of batches) b.dispose();
    batches.length = 0;
  }
  function switchFloor() {
    if (!decks.has(deck)) {
      const group = new T.Group(),
        batches = [];
      batchTerrain(terrainLayer(board, deck), group, batches);
      decks.set(deck, { group, batches });
      world.add(group);
    }
    for (const [z, { group }] of decks) group.visible = z === deck;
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
          stageActor(a.pos, body, {
            model,
            goo,
            bubble,
            cargo,
            held,
            build: () => build,
          }),
        ],
      ),
    );
    const driven = new Map();
    for (const step of run) {
      const moved = stage.play(step.effects, world, {
        deck,
        find: (key) => actors.get(key),
        ghost: ghostOf(step.before),
        facing,
        start: step.from,
        // Keep an effect readable when the whole of a large map is in view.
        grow: Math.max(1.4, Math.min(2.3, 72 / tilePx)),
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
    unit.walking = false;
    const leg = legs.findLast(({ from }) => from <= clock) ?? legs[0];
    if (clock >= unit.taken) body.visible = true;
    else if (leg) {
      const t = clamp((clock - leg.from) / (leg.to - leg.from));
      const walk = onFoot(leg) && floorOf(leg.a) === deck;
      const p = walk || t >= 0.5 ? leg.b : leg.a;
      body.visible = !!p && floorOf(p) === deck;
      if (walk)
        body.position.set(
          leg.a[0] + t * (leg.b[0] - leg.a[0]),
          0,
          leg.a[1] + t * (leg.b[1] - leg.a[1]),
        );
      else if (climbs(leg)) {
        const up = floorOf(leg.b) ? 1 : -1;
        const u = ease(t);
        body.position.set(
          leg.a[0] + u * (leg.b[0] - leg.a[0]),
          (t < 0.5 ? u : u - 1) * up * clearance,
          leg.a[1] + u * (leg.b[1] - leg.a[1]),
        );
        model?.userData.stride?.((t * 2) % 1);
        unit.walking = t < 1;
      } else if (p) body.position.set(p[0], 0, p[1]);
      unit.walking ||= walk && t > 0 && t < 1;
      if (model && walk && !leg.slide) {
        const swing = Math.sin(t * Math.PI * 2);
        model.userData.stride?.(t);
        body.position.y = Math.abs(swing) * (a.team ? 0.07 : 0.11);
        model.rotation.z = swing * (a.team ? 0.07 : 0.13);
      }
    }
    // Flying in from the other deck later on. Nothing is here until then.
    else if (unit.taken < Infinity)
      body.visible = !!unit.origin && floorOf(unit.origin) === deck;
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
      tile.position.set(
        Math.round(body.position.x),
        0.07,
        Math.round(body.position.z),
      );
      tile.children[0].material =
        lights[a.team][a.id === state.activeSeat ? "turn" : "idle"];
    }
  }
  // Breathing, smoke and sparks between plays. Each piece keeps its own beat.
  function live(now) {
    robots.forEach(({ a, model, fume, walking }, i) => {
      if (model && a.hp && !walking)
        model.userData.stride?.(
          Math.sin(now / 420 + i * 1.9) *
            (a.id === state.activeSeat ? 0.07 : 0.035),
        );
      fume?.(now + i * 370);
    });
  }
  let shown = 0,
    strained = 0,
    slow = false;
  function loop(now) {
    frame = requestAnimationFrame(loop);
    const gap = Math.min(now - shown, 1000);
    // Idling needs fewer frames than a play does.
    if (!run && gap < 40 && !(gap > 14 && drifting())) return;
    shown = now;
    // A machine without a real GPU gets plays with resting shadows and no
    // idling, so taps and keys never wait behind a queue of frames.
    strained = gap > 120 && gap < 1000 ? strained + 1 : 0;
    if (strained > 5) slow = true;
    if (!run) {
      const moving = pan(gap);
      if (slow && !moving) cancelAnimationFrame(frame);
      live(now);
      return render(moving);
    }
    clock += Math.min(gap, 400) * rate;
    play(now, gap);
  }
  const drifting = () => {
    const to = subject();
    return Math.hypot(to[0] - eye[0], to[1] - eye[1]) > 0.02;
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
    const busy = stage.tick(clock);
    renderer.shadowMap.needsUpdate ||= !slow;
    const { from, length } = run.at(-1);
    if (!busy && clock >= from + length) {
      settle();
      run = null;
      riding = false;
      rise = 0;
      renderer.shadowMap.needsUpdate = true;
      if (deck !== view.floor) {
        deck = view.floor;
        rebuild();
      }
    }
    lightTiles();
    pan(ms);
    render();
  }
  function settle() {
    for (const { a, heading } of [...robots, ...patrol])
      if (heading != null) headings.set(a.id, heading);
  }
  // Carry on from wherever the board is. A redraw of the same step, or the
  // next poll, must not cut short what is still playing.
  function schedule(old, frames, speed) {
    const now = performance.now();
    let left = run?.filter((s) => s.from + s.length > clock) ?? [];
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
      queue.slice(-3).forEach((s) => s.heard || stepped(s.before, s.after));
      run = null;
      return;
    }
    let from = 0;
    run = queue.length
      ? queue.map((step) => {
          const placed = { ...step, from };
          from += step.length;
          return placed;
        })
      : null;
    clock = offset;
    rate = speed * catchUp(from - offset);
    shown = now;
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
    schedule(old, frames, speed);
    deck = deckNow();
    rebuild();
    if (run) play(performance.now());
    else {
      lightTiles();
      if (still.matches) pan(0);
      render();
    }
    if (!still.matches) frame = requestAnimationFrame(loop);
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
        ) &&
        legsOf(step, id).some(
          (leg) => leg.a && leg.b && floorOf(leg.a) === deck,
        ),
    );
  }
  function rebuild() {
    const { pins, pings, routes, targets } = view;
    const here = (a) => a.pos && (floorOf(a.pos) === deck || leaving(a.id));
    stage.clear();
    switchFloor();
    dynamic.clear();
    dispose(pens);
    robots.length = patrol.length = extras.length = 0;
    batchTerrain(piecesLayer(state, deck, pins), dynamic, pens);
    for (const a of state.seats)
      if (here(a)) {
        const model = courierModel(dynamic, a);
        model.body.position.set(a.pos[0], 0, a.pos[1]);
        robots.push({ a, tile: tileLight(a.team), ...model });
      }
    for (const a of state.patrol)
      if (here(a)) {
        const unit = { a, ...patrolModel(dynamic, a, state) };
        if (a.chaser) patrol.unshift(unit);
        else patrol.push(unit);
      }
    for (const [list, build] of [
      [state.workers, workerModel],
      [state.doubles, doubleModel],
    ])
      for (const a of list)
        if (here(a)) extras.push({ a, ...build(dynamic, a, state) });
    renderTags(pins, pings);
    path.clear();
    preview = null;
    overlay.clear();
    for (const r of routes)
      if (floorOf(r.to) === deck)
        markTile(overlay, r.sprint ? "sprint" : "walk", r.to[0], r.to[1], 0.11);
    for (const p of targets)
      if (floorOf(p) === deck) markTile(overlay, "target", p[0], p[1], 0.15);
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
    drawPath(path, seat(state, state.selfSeat)?.pos, route, deck);
    render();
  }
  function aim(tiles) {
    if (same(preview?.[0]?.at, tiles[0].at)) return;
    preview = tiles;
    drawBlast(path, tiles, deck);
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
  function destroy() {
    cancelAnimationFrame(frame);
    resize.disconnect();
    stage.dispose();
    dispose(pens);
    for (const { batches } of decks.values()) dispose(batches);
    pane.dispose();
    rim.dispose();
    for (const set of Object.values(lights))
      for (const light of Object.values(set)) light.dispose();
    light.shadow.dispose();
    renderer.dispose();
    element.replaceChildren();
  }
  return {
    update,
    updateMessages,
    highlight,
    aim,
    destroy,
    lookAt,
    rotate: orbit.rotate,
    zoom: orbit.zoom,
  };
}
