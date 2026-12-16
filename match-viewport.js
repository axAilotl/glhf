import * as T from "three";
import { boardOrbit } from "./orbit.js";
import { atFloor, floorOf, same, distance } from "./board.js";
import {
  terrainLayer,
  piecesLayer,
  courierModel,
  doubleModel,
  patrolModel,
  workerModel,
} from "./match-terrain.js";
import { createStage, stageActor } from "./effect-stage.js";
import { matchGear } from "./match-effects.js";
import { batchTerrain } from "./terrain-batch.js";
import { drawPath, markTile } from "./route-layer.js";
import { actor, badge, patrolLabel, seat } from "./match-hud.js";
import { safe } from "./ui.js";

const piece = (s, id) =>
  actor(s, id) ??
  s.workers.find((w) => w.id === id) ??
  s.doubles.find((d) => d.id === id);

// Only split a patrol phase at a recorded turn in the path. A later courier
// event may still contain the previous patrol's path, e.g. after a shove.
function motionFrames(old, frames) {
  const steps = [old];
  for (const next of frames) {
    const prior = steps.at(-1);
    if (next.round !== prior.round || next.phase !== prior.phase) {
      const chaser = next.patrol.find((a) => a.chaser && a.path?.length === 2);
      const from = chaser && actor(prior, chaser.id)?.pos;
      if (
        from &&
        same(chaser.path[1], chaser.pos) &&
        distance(from, chaser.pos) === 2
      )
        steps.push({
          ...next,
          patrol: prior.patrol.map((a) =>
            a.id === chaser.id ? { ...a, pos: chaser.path[0] } : a,
          ),
        });
    }
    steps.push(next);
  }
  return steps;
}

// Geometry is frozen at launch. Keep both decks cached across seat changes,
// replacing only the simulation pieces, highlights and projected labels.
export function createViewport(
  element,
  board,
  { inspect, hover, focusChanged },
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
  const pens = [],
    robots = [],
    patrol = [],
    extras = [],
    tags = [];
  world.add(dynamic, overlay, path);
  function projectLabels() {
    const { clientWidth: w, clientHeight: h } = canvas;
    const used = [];
    for (const { at, height, el, body } of tags) {
      const { x, y } = new T.Vector3(
        (body ? body.position.x : at[0]) - center[0],
        height,
        (body ? body.position.z : at[1]) - center[1],
      ).project(cam);
      el.hidden = Math.abs(x) > 1.08 || Math.abs(y) > 1.08;
      if (el.hidden) continue;
      const width = el.offsetWidth,
        heightPx = el.offsetHeight;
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
  function render() {
    const w = element.clientWidth,
      h = element.clientHeight;
    if (!w || !h || !state) return;
    const ratio = Math.min(window.devicePixelRatio, 2);
    if (
      canvas.width !== Math.floor(w * ratio) ||
      canvas.height !== Math.floor(h * ratio)
    )
      renderer.setSize(w * ratio, h * ratio, false);
    const p = focus ?? center;
    const { at, from, size } = orbit.frame(
      w,
      h,
      p[0] - center[0],
      p[1] - center[1],
      deck,
    );
    cam.position.set(...from);
    cam.lookAt(...at);
    cam.left = -(cam.right = (size * w) / h / 2);
    cam.bottom = -(cam.top = size / 2);
    cam.updateProjectionMatrix();
    for (const { bar } of patrol) bar.quaternion.copy(cam.quaternion);
    renderer.render(scene, cam);
    projectLabels();
  }
  const resize = new ResizeObserver(render);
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
    if (!at || floorOf(at) !== deck) return;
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
  function cast(steps, frames, each) {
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
    let before = steps[0];
    for (const after of frames) {
      // Play, pause and speed changes hand over the frame already on screen.
      // Only a step to the very next event has something to show.
      if (after.seq === before.seq + 1 && after.runId === before.runId) {
        const at = steps.indexOf(after) - 1;
        for (const id of stage.play(matchGear(before, after), world, {
          deck,
          find: (key) => actors.get(key),
          ghost: ghostOf(before),
          facing,
          start: at * each,
        }))
          if (!driven.has(id)) driven.set(id, at);
      }
      before = after;
    }
    return driven;
  }
  function animate(old, frames, speed) {
    if (
      !old ||
      !frames?.length ||
      frames.length > 6 ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return render();
    const steps = motionFrames(old, frames);
    const length = steps.length - 1,
      each = frames.length === 1 ? (length === 1 ? 195 : 155) : 99;
    const driven = cast(steps, frames, each);
    const motions = [];
    for (const { a, model, body } of [...robots, ...patrol, ...extras]) {
      // Walk as far as the step whose effect takes over.
      const until = driven.get(a.id) ?? length;
      const points = steps.slice(0, until + 1).map((s) => piece(s, a.id)?.pos);
      if (points.some((p) => !p || floorOf(p) !== deck)) continue;
      if (points.some((p, i) => i && distance(p, points[i - 1]) > 1)) continue;
      if (points.length > 1 && points.some((p) => !same(p, a.pos)))
        motions.push({ points, model, body, until });
    }
    if (!motions.length && !stage.busy) return render();
    const start = performance.now();
    function advance(now) {
      const elapsed = Math.max(0, now - start) * speed;
      const u = Math.min(length, elapsed / each);
      const index = Math.min(length - 1, Math.floor(u)),
        t = u - index;
      for (const { points, model, body, until } of motions) {
        if (index >= until) continue;
        const a = points[index],
          b = points[index + 1],
          dx = b[0] - a[0],
          dy = b[1] - a[1];
        body.position.set(
          a[0] + t * dx,
          Math.sin(t * Math.PI) * 0.04,
          a[1] + t * dy,
        );
        if (model && (dx || dy)) {
          model.rotation.y = Math.atan2(dx, dy);
          model.userData.stride?.(t);
        }
      }
      // Nothing is drawn again once the last piece has come to rest.
      const more = stage.tick(elapsed) || u < length;
      if (!more) renderer.shadowMap.needsUpdate = true;
      render();
      if (more) frame = requestAnimationFrame(advance);
    }
    advance(start);
  }
  function update(
    next,
    { floor, pins, pings, routes, targets, frames, speed = 1, replayFocus },
  ) {
    cancelAnimationFrame(frame);
    stage.clear();
    const old = state;
    state = next;
    deck = floor;
    if (replayFocus) focus = replayFocus;
    else if (follow)
      focus =
        actor(state, follow === "active" ? state.activeSeat : follow)?.pos ??
        focus;
    switchFloor();
    dynamic.clear();
    dispose(pens);
    robots.length = patrol.length = extras.length = 0;
    batchTerrain(piecesLayer(state, deck, pins), dynamic, pens);
    for (const a of state.seats)
      if (a.pos && floorOf(a.pos) === deck) {
        const model = courierModel(dynamic, a);
        model.body.position.set(a.pos[0], 0, a.pos[1]);
        robots.push({ a, ...model });
      }
    for (const a of state.patrol)
      if (a.pos && floorOf(a.pos) === deck) {
        const unit = { a, ...patrolModel(dynamic, a, state) };
        if (a.chaser) patrol.unshift(unit);
        else patrol.push(unit);
      }
    for (const [list, build] of [
      [state.workers, workerModel],
      [state.doubles, doubleModel],
    ])
      for (const a of list)
        if (a.pos && floorOf(a.pos) === deck)
          extras.push({ a, ...build(dynamic, a, state) });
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
    animate(old, frames, speed);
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
  function lookAt(p, id) {
    focus = p;
    follow = id;
    if (p)
      orbit.focus(
        Math.min(3, Math.max(1.7, (board.width * 40) / canvas.clientWidth)),
      );
    else orbit.rotate(0);
    focusChanged(follow);
  }
  function destroy() {
    cancelAnimationFrame(frame);
    resize.disconnect();
    stage.dispose();
    dispose(pens);
    for (const { batches } of decks.values()) dispose(batches);
    light.shadow.dispose();
    renderer.dispose();
    element.replaceChildren();
  }
  return {
    update,
    updateMessages,
    highlight,
    destroy,
    lookAt,
    rotate: orbit.rotate,
    zoom: orbit.zoom,
  };
}
