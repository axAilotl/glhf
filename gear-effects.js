// How each effect looks. Solo, live matches and replays draw the same list, so
// a choreography only knows board coordinates and the pieces it may borrow.
// Every entry builds its props once and returns `(t) => void` for 0 to 1.
// An effect may have to wait for a footstep or an earlier hit. At exactly 0 it
// shows only what was already standing there, such as a victim or a crate.
import { Vector3 } from "three";
import { floorOf } from "./board.js";
import { alarm, slimeCoat, slimeColors } from "./gadget-models.js";
import { lightning, passengerModel } from "./gadget-layers.js";
import { glowing, teams } from "./livery.js";
import { breakable } from "./pieces.js";
import { box, cyl, cyan, gold, ink, orange, white } from "./primitives.js";
import { landsAt, lengthOf } from "./effect-timing.js";
import {
  arc,
  beam,
  burst,
  clamp,
  dissolve,
  ease,
  flare,
  projectile,
  ring,
  span,
  splat,
  springy,
  stream,
} from "./effect-primitives.js";

const party = [0xff5319, 0xffc11a, 0x8844ea, 0x27ddc2],
  stars = [0xffd83a, 0xffffff, orange],
  sauces = [0xff3b14, orange, gold],
  greases = [0x2b2416, 0x6b5a2a, 0xc9b458],
  wood = [0x8d421a, 0xffb821, 0xc2703a],
  dust = [0xe3b983, 0xffedcb, 0xb39883],
  glass = [0x47ffff, 0xb9f6ff, 0x15ccff],
  violet = 0x9111ff,
  pink = 0xfd457c;
const flags = { ...teams, parcel: 0xffbc00 };

const moment = (kind) => landsAt(kind) / lengthOf(kind);
const all =
  (...steps) =>
  (t) => {
    for (const step of steps) step?.(t);
  };
const during = (step, from, to) => (t) => step(span(t, from, to));
const heading = (a, b) => Math.atan2(b[0] - a[0], b[1] - a[1]);
const swing = (turn) => Math.atan2(Math.sin(turn), Math.cos(turn));

// Knock every victim at the moment of contact: a flash on the spot, its whole
// body lit for a blink, and a shove away from where the blow came from. One
// that is knocked out stands there until the hit, and then the `ko` takes over.
function strike(kit, e, colors, when, { n = 7, size = 0.16 } = {}) {
  const landed = Math.max(0.001, moment(e.kind));
  return all(
    ...(e.hits ?? [])
      .filter((h) => kit.shown(h.at))
      .map((h) => {
        const at = kit.point(h.at, 0.62);
        const chips = burst(kit, at, { colors, n, size });
        const flash = flare(kit, at, colors[0], { size: h.out ? 1 : 1.35 });
        const actor = h.out ? null : kit.actor(h.id);
        const ghost = h.out ? kit.ghost(h.id) : null;
        ghost?.position.copy(kit.point(h.at));
        const model = actor?.model;
        const lit = model && glowing(model, 0xffffff);
        const from = e.from ?? e.at ?? h.at;
        const push = new Vector3(h.at[0] - from[0], 0, h.at[1] - from[1]);
        if (push.lengthSq()) push.normalize().multiplyScalar(0.3);
        const home = model?.position.clone();
        return (t) => {
          chips(span(t, when, Math.min(1, when + 0.6)));
          flash(span(t, when, Math.min(1, when + 0.7)));
          if (ghost) ghost.visible = t < landed;
          if (!actor) return;
          const u = span(t, when, 1);
          actor.node.rotation.z = Math.sin(u * Math.PI * 4) * 0.24 * (1 - u);
          if (!model) return;
          lit(u > 0 ? Math.max(0, 1 - u * 3) : 0);
          // Out at once, back in its own time.
          const back = u && Math.min(1, u * 9) * (1 - ease(u));
          model.position.copy(home).addScaledVector(push, back);
        };
      }),
  );
}
// A weapon's muzzle, a little in front of the courier and at arm height.
function aim(kit, { from, to }, y = 0.62) {
  const a = kit.point(from, y),
    b = kit.point(to, y);
  const step = new Vector3().subVectors(b, a).setY(0);
  if (step.lengthSq()) a.add(step.normalize().multiplyScalar(0.42));
  return [a, b];
}
// A taut rope along the air route, between any two distances down it.
function rope(kit, points) {
  const anchors = points.map((p) => p.clone().setY(p.y + 0.5));
  const spot = (u, to) => {
    const leg = Math.min(Math.floor(u), anchors.length - 2);
    return to.lerpVectors(anchors[leg], anchors[leg + 1], u - leg);
  };
  const cords = anchors.slice(1).map(() => {
    const cord = kit.group();
    box(cord, 0x1a2531, 0, 0, 0, 0.075, 1, 0.075);
    for (let i = -2; i <= 2; i++)
      box(cord, 0xffd23a, 0, i * 0.2, 0, 0.09, 0.08, 0.09);
    cord.scale.set(kit.grow, 1, kit.grow);
    return cord;
  });
  const a = new Vector3(),
    b = new Vector3();
  return {
    spot,
    draw(from, to) {
      cords.forEach((cord, i) => {
        const lo = Math.max(from, i),
          hi = Math.min(to, i + 1);
        cord.visible = hi - lo > 0.01;
        if (cord.visible) beam(cord, spot(lo, a), spot(hi, b));
      });
    },
  };
}
// Follow the actual air route. A straight line between its ends could cut
// through a wall the simulated flight went around. A shove straight after the
// landing plays last, even if it changes floors again.
function route(kit, e) {
  const points = [e.from, ...(e.path ?? [e.to])].map((p) => kit.point(p));
  const last = points.length - 1;
  const recoil = [e.to, ...(e.recoil ?? [])].map((p) => kit.point(p));
  const end = e.recoil?.at(-1) ?? e.to;
  const actor = kit.shown(end) ? kit.drive(e.id, end) : null;
  // Watching the deck being left: the courier climbs or sinks out of view.
  const ghost = !actor && kit.shown(e.from) ? kit.ghost(e.id) : null;
  const landed = burst(kit, kit.point(e.to, 0.1), {
    colors: dust,
    n: 9,
    size: 0.15,
    height: 0.22,
  });
  return {
    points,
    last,
    bumped: recoil.length > 1,
    along(u, to) {
      const leg = Math.min(Math.floor(u), last - 1);
      return to.lerpVectors(points[leg], points[leg + 1], u - leg);
    },
    // `t` is the flight, `after` a shove straight after the landing.
    show(at, t, after) {
      if (kit.shown(e.to)) landed(after > 0 ? 1 : span(t, 0.86, 1));
      if (t === 1 && recoil.length > 1) {
        const u = after * (recoil.length - 1);
        const i = Math.min(Math.floor(u), recoil.length - 2);
        at.lerpVectors(recoil[i], recoil[i + 1], u - i);
      }
      actor?.place(at.x, at.y, at.z);
      if (ghost) {
        ghost.position.copy(at);
        ghost.visible = t < 0.96;
      }
      return actor;
    },
  };
}
// Split off the tail of the clock when somebody is waiting at the landing.
const legs = ({ bumped }, t) =>
  bumped ? [clamp(t / 0.78), span(t, 0.78, 1)] : [t, 0];

function jetpack(kit, e) {
  const path = route(kit, e);
  const at = new Vector3(),
    back = new Vector3();
  const flat = floorOf(e.from) === floorOf(e.to);
  const fly = (t, to) => {
    path.along(ease(t) * path.last, to);
    // Stay low approaching a shaft. Only rise once inside the opening.
    const height = flat
      ? 1.25
      : 0.12 + 0.43 * Math.max(0, to.y / kit.gap + kit.deck);
    to.y += height * arc(t);
    return to;
  };
  // Two nozzles, each a wide flame around a hot core.
  const jets = kit.prop();
  const flames = [-1, 1].flatMap((d) =>
    [
      [0xff5a14, 0.28, 1.1],
      [0xffc22e, 0.19, 0.74],
      [0xbdf6ff, 0.1, 0.4],
    ].map(([color, w, h]) => {
      const flame = kit.add(
        "cone",
        color,
        [w, h, w],
        [d * 0.17, -h / 2, 0],
        1,
        jets,
      );
      flame.rotation.x = Math.PI;
      return flame;
    }),
  );
  const embers = burst(kit, kit.point(e.from, 0.2), {
    colors: [0xff5a14, 0xffc22e, white],
    n: 12,
    speed: 0.6,
    height: 0.35,
    size: 0.13,
  });
  const blast = ring(kit, kit.point(e.from, 0.1), 0xffb347, {
    from: 0.15,
    to: 0.85,
  });
  // Smoke hangs where it was made, spreads, and thins out.
  const greys = [0xf4f4f0, 0xb4b9be, 0x7f868d];
  const trail = Array.from({ length: 18 }, (_, i) => ({
    born: (i / 18) * 0.62,
    drift: Math.sin(i * 2.4) * 0.16,
    puff: kit.add("ball", greys[i % 3], [0, 0, 0], [0, 0, 0], 0.8),
  }));
  return (elapsed) => {
    const [t, after] = legs(path, elapsed);
    embers(span(elapsed, 0, 0.42));
    blast(span(elapsed, 0, 0.38));
    for (const { puff, born, drift } of trail) {
      const u = span(elapsed, born, born + 0.38);
      puff.visible = u > 0 && u < 1;
      if (!puff.visible) continue;
      fly(legs(path, born)[0], back);
      puff.position.set(
        back.x + drift * (0.4 + u),
        Math.max(0.1 - (flat ? 0 : kit.gap), back.y - 0.05 - u * 0.2),
        back.z - drift * u,
      );
      puff.scale.setScalar((0.26 + 0.5 * u) * kit.grow);
      puff.material.opacity = 0.92 * (1 - u) ** 0.6;
    }
    fly(t, at);
    jets.visible = t > 0 && t < 1;
    jets.position.set(at.x, at.y + 0.22, at.z);
    flames.forEach((_, i) => {
      flames[i].scale.y =
        [1.1, 0.74, 0.4][i % 3] *
        kit.grow *
        (0.75 + 0.35 * Math.sin(elapsed * 190 + i * 2.1));
    });
    path.show(at, t, after);
  };
}

// The same trip on six legs: a crouch, a spring and dust at both ends.
function leap(kit, e) {
  const path = route(kit, e);
  const at = new Vector3();
  const flat = floorOf(e.from) === floorOf(e.to);
  const kick = burst(kit, kit.point(e.from, 0.1), {
    colors: dust,
    n: 10,
    speed: 0.6,
    height: 0.25,
    size: 0.15,
  });
  const push = ring(kit, kit.point(e.from, 0.1), white, { from: 0.2, to: 0.8 });
  return (elapsed) => {
    const [t, after] = legs(path, elapsed);
    const up = span(t, 0.16, 0.9);
    const from = kit.shown(e.from);
    if (from) kick(span(t, 0.16, 0.6));
    push(from ? span(t, 0.16, 0.5) : 0);
    path.along(ease(up) * path.last, at);
    at.y += (flat ? 1.15 : 0.3) * arc(up);
    const actor = path.show(at, t, after);
    const squash = arc(span(t, 0, 0.18)) * 0.16 + arc(span(t, 0.88, 1)) * 0.2;
    actor?.size(1 + squash * 0.5, 1 - squash);
    actor?.model?.userData.special?.(up);
  };
}

const ahead = new Vector3(0, 0, 1);
// Shoot the hook out, let it bite, then get yanked after it.
function grapple(kit, e) {
  const path = route(kit, e);
  const line = rope(kit, path.points);
  const hook = kit.prop();
  kit.add("box", 0xdfe6ee, [0.12, 0.12, 0.34], [0, 0, -0.1], 1, hook);
  for (let i = 0; i < 3; i++) {
    const claw = kit.group(hook);
    claw.rotation.z = (i * Math.PI * 2) / 3;
    const tine = kit.add(
      "box",
      gold,
      [0.08, 0.3, 0.1],
      [0, 0.14, 0.06],
      1,
      claw,
    );
    tine.rotation.x = -0.75;
  }
  const bite = path.points.at(-1).clone();
  bite.y += 0.5;
  const sparks = burst(kit, bite, { colors: [gold, white, 0xffec68], n: 10 });
  const clang = ring(kit, bite, 0xffec68, { from: 0.05, to: 0.5 });
  const crack = burst(kit, kit.point(e.from, 0.1), {
    colors: dust,
    n: 8,
    height: 0.25,
  });
  const tip = new Vector3(),
    at = new Vector3();
  const shot = 0.36,
    tug = 0.46;
  return (elapsed) => {
    const [t, after] = legs(path, elapsed);
    const out = span(t, 0.02, shot) ** 0.8 * path.last;
    // Slack for a beat, then all at once.
    const pulled = span(t, tug, 0.94) ** 1.8 * path.last;
    const flying = t > 0.02 && t < 0.94;
    if (flying) line.draw(pulled, out);
    else line.draw(0, 0);
    hook.visible = flying;
    if (flying) {
      line.spot(out, hook.position);
      line.spot(Math.max(0, out - 0.05), tip);
      tip.subVectors(hook.position, tip).normalize();
      if (tip.lengthSq()) hook.quaternion.setFromUnitVectors(ahead, tip);
    }
    sparks(span(t, shot, shot + 0.28));
    clang(span(t, shot, shot + 0.22));
    crack(span(t, tug, tug + 0.3));
    path.along(pulled, at);
    at.y += 0.3 * arc(pulled / path.last);
    const actor = path.show(at, t, after);
    // Braced against the rope, stretched by the pull, squashed by the stop.
    const brace = arc(span(t, shot, tug)),
      stretch = arc(span(t, tug, 0.94)),
      stop = arc(span(t, 0.94, 1));
    const tall = 1 - brace * 0.14 + stretch * 0.22 - stop * 0.2;
    actor?.size(2 - tall, tall);
    if (e.special) actor?.model?.userData.special?.(elapsed);
  };
}
// Toss a passenger off the forks, over the line, and onto the landing tile.
function toss(kit, e, height, spins) {
  const fell = floorOf(e.landing) !== floorOf(e.to);
  const seat = e.carry.kind === "bot" ? 0.58 : 0.416;
  const landed = kit.shown(e.landing) ? kit.actor(e.other) : null;
  if (!kit.shown(e.from) && !landed) return;
  const pivot = kit.group();
  passengerModel(kit.group(pivot, [0, -0.48, 0]), {
    kind: e.carry.kind,
    unit: e.carry.unit ?? e.carry,
  });
  const a = kit.point(e.from),
    b = kit.point(e.to);
  const touch = fell ? 0.63 : 0.8;
  const puff =
    kit.shown(e.landing) &&
    burst(kit, kit.point(e.landing, 0.1), { colors: dust, n: 9, height: 0.25 });
  return (t) => {
    const u = clamp(t / touch),
      drop = fell ? span(t, 0.63, 0.92) : 0;
    const bounce = fell ? 0 : arc(span(t, 0.8, 1)) * 0.21;
    const size = seat + (1 - seat) * u;
    pivot.position.set(
      a.x + (b.x - a.x) * u - 0.162 * (1 - u),
      a.y +
        1.204 * (1 - u) +
        arc(u) * height -
        kit.gap * drop * drop +
        0.48 * size * (1 - bounce),
      a.z + (b.z - a.z) * u,
    );
    const turn = Math.PI * 2 * spins * ease(u);
    pivot.rotation.set(
      Math.sign(b.z - a.z) * turn,
      0,
      -Math.sign(b.x - a.x) * turn,
    );
    pivot.scale.set(
      size * (1 + bounce / 2),
      size * (1 - bounce),
      size * (1 + bounce / 2),
    );
    pivot.visible = t < 1;
    if (landed) landed.node.visible = t >= 1;
    if (puff) puff(span(t, touch, 1));
  };
}
// A horizontal stack of rings closing in on the courier.
function pull(kit, a, b, color) {
  const hoops = [0, 0.28, 0.56].map((lag) => ({
    lag,
    mesh: kit.add("ring", color, [0.5, 1.6, 0.5], [0, 0, 0], 0.99),
  }));
  for (const { mesh } of hoops) {
    const d = new Vector3().subVectors(b, a).normalize();
    if (d.lengthSq())
      mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), d);
  }
  return (t) => {
    for (const { mesh, lag } of hoops) {
      const u = span(t, lag, lag + 0.44);
      mesh.visible = u > 0 && u < 1;
      mesh.position.lerpVectors(a, b, u);
      mesh.material.opacity = 0.9 * arc(u);
      const d = 0.75 - 0.35 * u;
      mesh.scale.set(d, 1.6, d);
    }
  };
}
// Bubble and Factory reset both blow up the shield the board already shows.
function inflate(kit, e) {
  const bubble = kit.actor(e.id)?.bubble;
  return (t) =>
    bubble?.scale.setScalar(Math.max(0.001, springy(span(t, 0, 0.75))));
}

// Warm up green, shed a few repair crosses, and cool off again.
function heal(kit, e) {
  if (!kit.shown(e.at)) return;
  const c = kit.point(e.at);
  const actor = kit.actor(e.id);
  const light = actor && glowing(actor.model ?? actor.node, 0x1dff7a);
  const column = kit.add(
    "disc",
    0x37ff8e,
    [0.62, 1.15, 0.62],
    [c.x, c.y + 0.7, c.z],
    0.3,
  );
  const halo = [0, 0.3].map((lag) =>
    during(
      ring(kit, kit.point(e.at, 0.1), 0x2bf587, { from: 0.2, to: 0.62 }),
      lag,
      lag + 0.5,
    ),
  );
  const crosses = Array.from({ length: 7 }, (_, i) => {
    const g = kit.prop();
    kit.add("box", 0x17d374, [0.22, 0.075, 0.075], [0, 0, 0], 1, g);
    kit.add("box", 0x17d374, [0.075, 0.22, 0.075], [0, 0, 0], 1, g);
    return { g, turn: i * 2.399, lag: 0.04 + i * 0.07 };
  });
  return all(...halo, (t) => {
    // Two soft pulses rather than one flash.
    light?.(t < 1 ? arc(t) * (0.7 + 0.3 * Math.cos(t * Math.PI * 4)) : 0);
    column.visible = t > 0 && t < 1;
    column.material.opacity = 0.3 * arc(t);
    for (const { g, turn, lag } of crosses) {
      const u = span(t, lag, lag + 0.48);
      g.visible = u > 0 && u < 1;
      if (!g.visible) continue;
      kit.facing?.(g);
      g.position.set(
        c.x + Math.cos(turn) * 0.5,
        c.y + 0.3 + u * 1.5,
        c.z + Math.sin(turn) * 0.5,
      );
      g.scale.setScalar(arc(u) ** 0.5 || 0.001);
    }
  });
}

// A glove on a spring, out to the end of its line and back. `aura` is the light
// that comes with a powered one.
function fist(kit, e, { glove: paint, cuff, coil: wire, sparks, aura }) {
  if (!kit.shown(e.to)) return;
  const hit = moment(e.kind),
    [a, b] = aim(kit, e);
  const glove = kit.prop();
  glove.rotation.y = heading(e.from, e.to);
  kit.add("box", paint, [0.44, 0.4, 0.4], [0, 0, 0], 1, glove);
  kit.add("box", paint, [0.17, 0.22, 0.24], [-0.25, 0.06, -0.04], 1, glove);
  kit.add("box", cuff, [0.36, 0.34, 0.12], [0, 0, -0.23], 1, glove);
  const coils = Array.from({ length: 7 }, () => {
    const coil = kit.add("ring", wire, [0.3, 1.3, 0.3]);
    const d = new Vector3().subVectors(b, a).normalize();
    coil.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), d);
    return coil;
  });
  const wham = ring(kit, b, sparks[0], { from: 0.1, to: 0.75 });
  const tip = new Vector3();
  const charge = aura && powered(kit, glove, aura);
  return all(
    (t) => {
      const out =
        t < hit ? (t / hit) ** 2 : 1 - ease(span(t, hit + 0.12, 0.92));
      const shake = t > hit ? Math.sin((t - hit) * 60) * 0.05 * (1 - t) : 0;
      tip.lerpVectors(a, b, Math.max(0, out * 0.86 + shake));
      glove.visible = t > 0 && t < 0.94;
      glove.position.copy(tip);
      coils.forEach((coil, i) => {
        coil.visible = t > 0 && t < 0.94;
        coil.position.lerpVectors(a, tip, i / coils.length);
      });
      charge?.(t, a, tip);
    },
    aura && flare(kit, a, aura, { size: 1.6 }),
    aura && during(flare(kit, b, aura, { size: 3 }), hit, 1),
    during(wham, hit, hit + 0.4),
    strike(kit, e, sparks, hit, { n: 8, size: 0.18 }),
  );
}
// Light around a glove, and the beam it leaves back to the hand.
function powered(kit, glove, color) {
  const shells = [
    [0.66, 0.42],
    [0.88, 0.22],
  ].map(([size, opacity]) =>
    kit.add("ball", color, [size, size, size], [0, 0, 0], opacity, glove),
  );
  const wake = kit.add("box", color, [0.26, 1, 0.26], [0, 0, 0], 0.5);
  return (t, hand, tip) => {
    wake.visible = glove.visible;
    if (wake.visible) beam(wake, hand, tip);
    wake.material.opacity = 0.5 * (1 - t);
    shells.forEach((shell, i) => {
      shell.material.opacity =
        [0.42, 0.22][i] * (1 + 0.35 * Math.sin(t * 70 + i));
    });
  };
}
// The bang of a shell or a rocket, over every tile it reaches.
function explosion(kit, center, tiles) {
  const at = kit.point(center, 0.14);
  // Every tile it reached goes up, a beat after the middle.
  const spread = (tiles ?? []).slice(1).map((p) => {
    const spot = kit.point(p, 0.12);
    const scorch = kit.add("disc", 0xff7a2e, [0, 0, 0], spot.toArray(), 0.8);
    const debris = burst(kit, spot, {
      colors: [0xe52f43, 0xffda76, 0x8d8790],
      n: 4,
      speed: 0.32,
      height: 0.62,
      size: 0.17,
    });
    return during(
      (t) => {
        debris(t);
        scorch.visible = t > 0 && t < 1;
        const d = 0.94 * springy(clamp(t * 1.8));
        scorch.scale.set(d || 0.001, 0.03, d || 0.001);
        scorch.material.opacity = 0.8 * (1 - t);
      },
      0.1,
      0.85,
    );
  });
  const wave = tiles
    ? { from: 0.3, to: 1.5, exact: true }
    : { from: 0.3, to: 1.5 };
  const flash = kit.add(
    "ball",
    0xffe14a,
    [1, 1, 1],
    [at.x, at.y + 0.2, at.z],
    0.9,
  );
  const puffs = burst(kit, at, {
    colors: [0x8d8790, 0xd9c8b4, 0x5f5a63],
    n: 14,
    speed: 0.95,
    height: 0.8,
    size: 0.4,
    shape: "ball",
  });
  const bits = burst(kit, at, {
    colors: [0xe52f43, 0xffda76, orange],
    n: 24,
    speed: 1.15,
    height: 1.4,
    size: 0.19,
  });
  return all(
    (t) => {
      const u = span(t, 0, 0.3);
      flash.visible = t > 0 && u < 1;
      flash.scale.setScalar((0.4 + u * 1.2) * kit.grow);
      flash.material.opacity = 0.9 * (1 - u);
    },
    flare(kit, kit.point(center, 0.7), 0xff8a2a, { size: tiles ? 5 : 3 }),
    bits,
    during(puffs, 0.05, 1),
    during(ring(kit, at, 0xe52f43, wave), 0, 0.7),
    ...spread,
  );
}

export const choreography = {
  Glock(kit, e) {
    if (!kit.shown(e.to)) return;
    const hit = moment("Glock"),
      [a, b] = aim(kit, e);
    const dart = kit.prop();
    dart.rotation.y = heading(e.from, e.to);
    kit.add("box", orange, [0.14, 0.14, 0.13], [0, 0, 0.17], 1, dart);
    kit.add("box", white, [0.1, 0.1, 0.28], [0, 0, 0], 1, dart);
    const tracer = kit.add("box", 0xffd83a, [0.07, 1, 0.07], [0, 0, 0], 0.75);
    const fly = projectile(dart, a, b);
    const pop = burst(kit, a, {
      colors: stars,
      n: 6,
      speed: 0.25,
      size: 0.16,
      height: 0.2,
    });
    const puff = ring(kit, a, 0xffe14a, { from: 0.05, to: 0.34 });
    return all(
      (t) => {
        fly(clamp(t / hit));
        tracer.visible = t > 0 && t < hit * 1.7;
        beam(
          tracer,
          a.clone().lerp(b, span(t, hit * 0.7, hit * 1.7)),
          a.clone().lerp(b, clamp(t / hit)),
        );
      },
      flare(kit, a, 0xffc22e, { size: 0.9 }),
      during(pop, 0, 0.5),
      during(puff, 0, 0.5),
      strike(kit, e, stars, hit, { n: 6 }),
    );
  },
  Gauss(kit, e) {
    const hit = moment("Gauss"),
      [a, b] = aim(kit, e);
    if (!kit.shown(e.to)) return;
    // A white core inside a wide soft sleeve reads as light on any floor.
    const rail = kit.add("box", white, [0.08, 1, 0.08], [0, 0, 0], 0.99);
    const sleeve = kit.add("box", cyan, [0.24, 1, 0.24], [0, 0, 0], 0.5);
    // The rail is there all at once. The charge and the flash show which end
    // fired it.
    const charge = kit.add("ball", cyan, [0, 0, 0], a.toArray(), 0.8);
    const flash = burst(kit, a, {
      colors: [cyan, white],
      n: 6,
      speed: 0.25,
      size: 0.16,
      height: 0.2,
    });
    return all(
      (t) => {
        charge.visible = t > 0 && t < hit;
        charge.scale.setScalar(0.4 * kit.grow * span(t, 0, hit));
        const spent = span(t, hit, 0.95);
        rail.visible = sleeve.visible = t >= hit && t < 0.95;
        beam(rail, a, b);
        beam(sleeve, a, b);
        const wide = 0.24 * kit.grow * (1 + spent);
        sleeve.scale.x = sleeve.scale.z = wide;
        rail.material.opacity = 1 - spent;
        sleeve.material.opacity = 0.5 * (1 - spent);
      },
      during(flare(kit, a, cyan, { size: 1.5 }), hit, 1),
      during(flash, hit, 0.8),
      strike(kit, e, [cyan, white], hit),
    );
  },
  Treadfefer(kit, e) {
    if (!kit.shown(e.to)) return;
    const hit = moment("Treadfefer"),
      [a, b] = aim(kit, e);
    const rocket = kit.prop();
    rocket.rotation.y = heading(e.from, e.to);
    kit.add("box", 0xe52f43, [0.2, 0.2, 0.24], [0, 0, 0.26], 1, rocket);
    kit.add("box", white, [0.16, 0.16, 0.36], [0, 0, 0], 1, rocket);
    kit.add("box", ink, [0.34, 0.06, 0.14], [0, 0, -0.16], 1, rocket);
    const fly = projectile(rocket, a, b);
    const smoke = kit.add("box", 0xd9dde2, [0.12, 1, 0.12], [0, 0, 0], 0.7);
    return all(
      (t) => {
        fly(clamp(t / hit));
        smoke.visible = t > 0 && t < hit * 1.6;
        beam(
          smoke,
          a.clone().lerp(b, span(t, hit * 0.6, hit * 1.6)),
          a.clone().lerp(b, clamp(t / hit)),
        );
      },
      flare(kit, a, 0xffc22e, { size: 1.2 }),
      during(explosion(kit, e.to, e.tiles), hit, 1),
      strike(kit, e, [0xe52f43, 0xffda76], hit),
    );
  },
  "Grease Gun"(kit, e) {
    if (!kit.shown(e.to)) return;
    const hit = moment("Grease Gun"),
      [a] = aim(kit, e);
    const squirt = stream(kit, a, kit.point(e.to, 0.12), greases, {
      n: 12,
      size: 0.2,
      height: 0.7,
    });
    const splats = (e.tiles ?? [e.to]).map((p) =>
      during(
        burst(kit, kit.point(p, 0.12), {
          colors: greases,
          n: 6,
          speed: 0.34,
          height: 0.35,
          size: 0.18,
        }),
        hit,
        Math.min(1, hit + 0.5),
      ),
    );
    return all(
      during(squirt, 0, 0.8),
      ...splats,
      strike(kit, e, greases, hit, { n: 5 }),
    );
  },
  // Far more rounds than aim. They fan out over the whole cone at any height,
  // and the gun drags its owner about.
  Glizzy(kit, e) {
    if (!kit.shown(e.from)) return;
    const hit = moment("Glizzy"),
      [a] = aim(kit, e);
    const me = kit.actor(e.id);
    const reach = (e.tiles ?? [e.to]).map((p) => [
      Math.hypot(p[0] - e.from[0], p[1] - e.from[1]),
      swing(heading(e.from, p) - heading(e.from, e.to)),
    ]);
    const far = Math.max(...reach.map(([d]) => d)),
      wide = Math.max(0.2, ...reach.map(([, turn]) => Math.abs(turn)));
    const rounds = Array.from({ length: 26 }, (_, i) => {
      // Neighbours in time point nowhere near each other.
      const turn = heading(e.from, e.to) + Math.sin(i * 2.4) * wide,
        d = far * (0.55 + ((i * 7) % 10) / 20);
      const b = new Vector3(
        e.from[0] + Math.sin(turn) * d,
        a.y - 0.45 + ((i * 3) % 7) * 0.16,
        e.from[1] + Math.cos(turn) * d,
      );
      const color = [0xffd83a, 0xff3b14, 0xfff2b0][i % 3];
      const from = i * 0.024;
      const tracer = kit.add("box", color, [0.075, 1, 0.075], [0, 0, 0], 0.9);
      return (t) => {
        const u = span(t, from, from + 0.2);
        tracer.visible = u > 0 && u < 1;
        beam(
          tracer,
          a.clone().lerp(b, clamp(u * 1.5 - 0.5)),
          a.clone().lerp(b, clamp(u * 1.5)),
        );
      };
    });
    const casings = burst(kit, a, {
      colors: [gold, 0xc9793a],
      n: 9,
      speed: 0.4,
      height: 0.7,
      size: 0.1,
    });
    return all(
      ...rounds,
      ...[0, 0.2, 0.4].map((lag, i) =>
        during(
          flare(kit, a, i % 2 ? 0xff7a1f : 0xffc22e, { size: 1.3 }),
          lag,
          lag + 0.5,
        ),
      ),
      during(casings, 0.05, 0.9),
      (t) => {
        if (me)
          me.node.rotation.y =
            t < 1 ? Math.sin(t * 58) * 0.16 * (1 - span(t, 0.55, 0.85)) : 0;
      },
      strike(kit, e, stars, hit, { n: 6 }),
    );
  },
  Chainsword(kit, e) {
    if (!kit.shown(e.from)) return;
    const pivot = kit.prop(kit.point(e.from, 0.58).toArray());
    const blade = kit.group(pivot, [0, 0, 0.62]);
    box(blade, ink, 0, 0, 0, 0.17, 0.13, 0.76, 0.05);
    box(blade, gold, 0, 0.02, 0, 0.1, 0.15, 0.66);
    for (let i = 0; i < 5; i++)
      for (const d of [-1, 1])
        box(blade, 0xdfe6ee, d * 0.12, 0, -0.28 + i * 0.14, 0.08, 0.09, 0.08);
    const sweep = ring(kit, kit.point(e.from, 0.56), 0xffe9a0, {
      from: 0.85,
      to: 1.05,
      opacity: 0.6,
    });
    const me = kit.actor(e.id);
    const start = heading(e.from, e.to);
    return all(
      (t) => {
        const turn = ease(clamp(t / 0.82)) * Math.PI * 4;
        pivot.visible = t > 0 && t < 0.9;
        pivot.rotation.y = start + turn;
        pivot.scale.setScalar(
          springy(clamp(t * 5)) * (1 - span(t, 0.78, 0.9)) || 0.001,
        );
        // Finish on the facing the board drew.
        if (me) me.node.rotation.y = t < 1 ? turn : 0;
      },
      during(sweep, 0.05, 0.85),
      strike(kit, e, [0xffe14a, white, orange], moment("Chainsword")),
    );
  },
  Boomer(kit, e) {
    if (!kit.shown(e.to)) return;
    const hit = moment("Boomer"),
      [a, b] = aim(kit, e);
    const disc = kit.prop();
    cyl(disc, 0xf52b66, 0, 0, 0, 0.27, 0.08, "y", 16);
    cyl(disc, white, 0, 0.02, 0, 0.19, 0.08, "y", 16);
    cyl(disc, 0xf52b66, 0, 0.04, 0, 0.1, 0.08, "y", 12);
    for (let i = 0; i < 4; i++)
      box(
        disc,
        gold,
        Math.cos((i * Math.PI) / 2) * 0.27,
        0,
        Math.sin((i * Math.PI) / 2) * 0.27,
        0.1,
        0.1,
        0.1,
        0.03,
      );
    const trail = [1, 2, 3].map((i) =>
      kit.add(
        "disc",
        0xff8ab0,
        [0.4 - i * 0.07, 0.03, 0.4 - i * 0.07],
        [0, 0, 0],
        0.5 - i * 0.12,
      ),
    );
    // Bow out to one side and come home along the other.
    const side = new Vector3(b.z - a.z, 0, a.x - b.x)
      .normalize()
      .multiplyScalar(0.42);
    const at = (t, to) => {
      const u = t < hit ? t / hit : 1 - span(t, hit, 0.94);
      to.lerpVectors(a, b, t < hit ? Math.sin((u * Math.PI) / 2) : u);
      return to.addScaledVector(side, arc(u) * (t < hit ? 1 : -1));
    };
    return all(
      (t) => {
        disc.visible = t > 0 && t < 0.94;
        at(t, disc.position);
        disc.rotation.set(0.25, t * 34, 0);
        trail.forEach((mesh, i) => {
          mesh.visible = t > 0.04 * (i + 1) && t < 0.94;
          at(Math.max(0, t - 0.035 * (i + 1)), mesh.position);
        });
      },
      strike(kit, e, [0xf52b66, gold, white], hit),
    );
  },
  // Lob a wobbling blob. The coat it leaves belongs to the board, so hold it
  // back until the splat and then let it bounce into place.
  Slime(kit, e) {
    if (!kit.shown(e.to)) return;
    const hit = moment("Slime"),
      [a, b] = aim(kit, e, 0.68);
    const blob = kit.prop();
    kit.add("ball", slimeColors[0], [0.46, 0.46, 0.46], [0, 0, 0], 1, blob);
    kit.add(
      "ball",
      slimeColors[1],
      [0.25, 0.25, 0.25],
      [0.12, 0.16, 0.06],
      1,
      blob,
    );
    kit.add(
      "ball",
      slimeColors[2],
      [0.22, 0.22, 0.22],
      [-0.18, -0.1, -0.1],
      1,
      blob,
    );
    const drips = [0.1, 0.19, 0.28].map((lag, i) => ({
      lag,
      mesh: kit.add("ball", slimeColors[i % 2], [
        0.17 - i * 0.03,
        0.17 - i * 0.03,
        0.17 - i * 0.03,
      ]),
    }));
    const height = 0.55 + a.distanceTo(b) * 0.16;
    const fly = projectile(blob, a, b, height);
    const mess = splat(kit, kit.point(e.to), slimeColors, {
      size: 1.12,
      n: 13,
    });
    const victim = e.hits?.find((h) => !h.out);
    const goo = victim && kit.actor(victim.id)?.goo;
    return all(
      (t) => {
        const u = clamp(t / hit);
        fly(u);
        const wobble = Math.sin(u * 22) * 0.16;
        blob.scale.set(1 + wobble, 1 - wobble, 1 + wobble);
        for (const { mesh, lag } of drips) {
          const v = u - lag;
          mesh.visible = v > 0 && u < 1;
          mesh.position.lerpVectors(a, b, Math.max(0, v));
          mesh.position.y += arc(v) * height - 0.05;
        }
        if (goo) {
          const s = span(t, hit, 0.95);
          goo.visible = s > 0;
          goo.scale.set(
            springy(s) || 0.001,
            Math.max(0.001, 2 * s - springy(s) * s),
            springy(s) || 0.001,
          );
          if (s === 1) goo.scale.setScalar(1);
        }
      },
      during(mess, hit, 1),
      strike(kit, e, slimeColors, hit, { n: 5 }),
    );
  },
  Bass(kit, e) {
    if (!kit.shown(e.from)) return;
    const at = kit.point(e.from, 0.32);
    const speaker = kit.prop(kit.point(e.from, 1.35).toArray());
    speaker.rotation.y = heading(e.from, e.to);
    box(speaker, 0x5726ae, 0, 0, 0, 0.44, 0.5, 0.26, 0.06);
    cyl(speaker, ink, 0, 0, 0.13, 0.17, 0.04, "z", 14);
    cyl(speaker, cyan, 0, 0, 0.15, 0.09, 0.05, "z", 12);
    const waves = [0, 0.18, 0.36].map((lag, i) =>
      during(
        ring(kit, at, [0x8a4dff, cyan, pink][i], {
          from: 0.35,
          to: 2.35,
          exact: true,
        }),
        lag,
        lag + 0.62,
      ),
    );
    const notes = [-1, 1, 0].map((d, i) => {
      const g = kit.prop();
      const color = [pink, 0x8a4dff, gold][i];
      kit.add("ball", color, [0.17, 0.14, 0.17], [0, 0, 0], 1, g);
      kit.add("box", color, [0.05, 0.3, 0.05], [0.07, 0.15, 0], 1, g);
      kit.add("box", color, [0.15, 0.08, 0.05], [0.12, 0.28, 0], 1, g);
      return { g, d, lag: 0.08 + i * 0.14 };
    });
    return all(
      ...waves,
      (t) => {
        const beat = 1 + Math.abs(Math.sin(t * Math.PI * 4)) * 0.22;
        speaker.visible = t > 0 && t < 0.9;
        speaker.scale.setScalar(beat * (1 - span(t, 0.75, 0.9)) || 0.001);
        for (const { g, d, lag } of notes) {
          const u = span(t, lag, lag + 0.6);
          g.visible = u > 0 && u < 1;
          g.position.set(
            at.x + d * (0.3 + u * 0.45),
            1.1 + u * 0.9,
            at.z + (d ? 0 : 0.5),
          );
          g.rotation.z = Math.sin(u * 9) * 0.3;
          g.scale.setScalar(arc(u) ** 0.5 || 0.001);
        }
      },
      strike(kit, e, [0x8a4dff, cyan, pink], moment("Bass")),
    );
  },
  Boinger: (kit, e) =>
    fist(kit, e, {
      glove: 0xf0232f,
      cuff: white,
      coil: 0xd7dee8,
      sparks: stars,
    }),
  Powerfist: (kit, e) =>
    fist(kit, e, {
      glove: 0x2f7bff,
      cuff: cyan,
      coil: 0x47ffff,
      sparks: [cyan, white, 0x1f61da],
      aura: 0x2f8bff,
    }),
  Flamer(kit, e) {
    if (!kit.shown(e.to)) return;
    const hit = moment("Flamer"),
      [a] = aim(kit, e);
    const b = kit.point(e.to, 0.12);
    const squirt = stream(kit, a, b, sauces, {
      n: 13,
      size: 0.21,
      height: 0.34,
    });
    const tiles = e.tiles ?? [e.to];
    const flares = tiles.map((p, i) => {
      const puff = burst(kit, kit.point(p, 0.15), {
        colors: sauces,
        n: 7,
        speed: 0.32,
        height: 0.6,
        size: 0.18,
      });
      const from = hit * (0.5 + (0.6 * i) / tiles.length);
      return during(puff, from, Math.min(1, from + 0.55));
    });
    return all(during(squirt, 0, 0.85), ...flares, strike(kit, e, sauces, hit));
  },
  Mortar(kit, e) {
    if (!kit.shown(e.to)) return;
    const hit = moment("Mortar"),
      [a] = aim(kit, e, 0.75);
    const b = kit.point(e.to, 0.34);
    const clock = kit.prop();
    alarm(kit.group(clock));
    clock.children[0].scale.setScalar(0.62);
    const fly = projectile(clock, a, b, 1.25 + a.distanceTo(b) * 0.2);
    const pop = burst(kit, a, {
      colors: [0xd9dde2, white],
      n: 6,
      speed: 0.3,
      height: 0.5,
      size: 0.2,
      shape: "ball",
    });
    const land = ring(kit, kit.point(e.to, 0.16), 0xe52f43, {
      from: 0.1,
      to: 0.62,
    });
    return all(
      (t) => {
        fly(t < hit ? t / hit : 0.999);
        clock.visible = t > 0 && t < 1;
        clock.rotation.x = clamp(t / hit) * Math.PI * 4;
        const s = span(t, hit, 1);
        clock.scale.set(1 + arc(s) * 0.25, 1 - arc(s) * 0.3, 1 + arc(s) * 0.25);
      },
      during(pop, 0, 0.5),
      during(land, hit, 1),
    );
  },
  Arc(kit, e) {
    if (!kit.shown(e.from)) return;
    const bolts = (e.arcs ?? [[e.from, e.to]])
      .filter(([a, b]) => kit.shown(a) && kit.shown(b))
      .map(([a, b], i) => {
        const pair = [0, 1].map((mirror) => {
          const g = kit.group(kit.scene, kit.point(a).toArray());
          lightning(g, a, b, mirror);
          return g;
        });
        const spark = burst(kit, kit.point(b, 0.65), {
          colors: [cyan, 0x6050ff, white],
          n: 7,
          size: 0.13,
          height: 0.45,
        });
        const glow = flare(kit, kit.point(b, 0.65), 0x6a7dff, { size: 1.6 });
        return { pair, spark, glow, lag: Math.min(0.3, i * 0.08) };
      });
    return all(
      (t) => {
        for (const { pair, spark, glow, lag } of bolts) {
          const u = span(t, lag, lag + 0.62);
          const frame = Math.floor(u * 9);
          pair.forEach((g, i) => {
            g.visible = u > 0 && u < 1 && frame % 2 === i && frame !== 5;
          });
          spark(span(t, lag + 0.05, lag + 0.65));
          glow(span(t, lag, lag + 0.7));
        }
      },
      strike(kit, e, [cyan, white], moment("Arc"), { n: 4 }),
    );
  },
  Transpose(kit, e) {
    const me = kit.drive(e.id, e.recoil?.at(-1) ?? e.to);
    const other = kit.drive(e.other, e.from);
    const routes = [
      [me, e.from, e.to, pink, 1],
      [other, e.to, e.from, cyan, -1],
    ];
    return all(
      ...routes.flatMap(([actor, from, to, color, side]) => {
        if (!kit.shown(from)) return [];
        const a = kit.point(from),
          b = kit.point(to);
        const across = new Vector3(b.z - a.z, 0, a.x - b.x)
          .normalize()
          .multiplyScalar(0.34 * side);
        const at = new Vector3();
        const trail = [1, 2, 3, 4].map((i) =>
          kit.add(
            "ball",
            color,
            [0.3 - i * 0.05, 0.3 - i * 0.05, 0.3 - i * 0.05],
            [0, 0, 0],
            0.8 - i * 0.14,
          ),
        );
        const pose = (t) => {
          at.lerpVectors(a, b, ease(t)).addScaledVector(across, arc(t));
          at.y += arc(t) * 0.8;
          return at;
        };
        return [
          (t) => {
            trail.forEach((mesh, i) => {
              mesh.visible = t > 0 && t < 1;
              mesh.position.copy(pose(Math.max(0, t - 0.07 * (i + 1)))).y +=
                0.4;
            });
            if (!actor) return;
            const p = pose(t);
            if (t < 1) actor.place(p.x, p.y, p.z);
            actor.size(1 - arc(t) * 0.55);
            // A bump straight after the trade shows once the swap is over.
            if (t === 1 && side === 1 && e.recoil?.length) {
              const end = kit.point(e.recoil.at(-1));
              actor.place(end.x, end.y, end.z);
            }
          },
          during(
            ring(kit, kit.point(from, 0.12), color, { from: 0.15, to: 0.8 }),
            0,
            0.6,
          ),
          during(
            burst(kit, kit.point(to, 0.5), {
              colors: [color, 0xa635db, white],
              n: 7,
            }),
            0.6,
            1,
          ),
        ];
      }),
    );
  },
  Double(kit, e) {
    if (!kit.shown(e.to)) return;
    const twin = kit.actor(e.other);
    const scan = [0, 0.22, 0.44].map((lag) => ({
      lag,
      mesh: kit.add("ring", 0x209aff, [0.95, 1.2, 0.95], [0, 0, 0], 0.99),
    }));
    const [a] = aim(kit, e);
    const beamUp = projectile(
      kit.add("ball", cyan, [0.22, 0.22, 0.22]),
      a,
      kit.point(e.to, 0.4),
      0.3,
    );
    return all(during(beamUp, 0, 0.22), (t) => {
      for (const { mesh, lag } of scan) {
        const u = span(t, lag, lag + 0.5);
        mesh.visible = u > 0 && u < 1;
        mesh.position.copy(kit.point(e.to, 0.08 + u * 1.15));
        mesh.material.opacity = 0.9 * (1 - u);
      }
      const k = Math.max(0.001, span(t, 0.2, 0.75));
      twin?.size(k < 1 ? Math.max(0.2, k) : 1, k);
      if (twin) twin.node.visible = t > 0.2;
    });
  },
  Forklift(kit, e) {
    if (e.drop) return toss(kit, e, 0.35, 0);
    if (!kit.shown(e.from)) return;
    const me = kit.actor(e.id);
    const { cargo } = me ?? {};
    const seat = cargo?.position.clone();
    const hit = moment("Forklift");
    const at = kit.point(e.to);
    const forks = kit.group(kit.scene, at.toArray());
    forks.rotation.y = heading(e.from, e.to);
    for (const d of [-1, 1]) {
      box(forks, gold, d * 0.17, 0.06, -0.1, 0.11, 0.07, 0.8);
      box(forks, ink, d * 0.17, 0.3, -0.48, 0.11, 0.56, 0.08);
    }
    const puff = burst(kit, kit.point(e.to, 0.08), {
      colors: dust,
      n: 7,
      height: 0.2,
    });
    return all(
      (t) => {
        const u = ease(clamp(t / hit));
        forks.visible = t < hit;
        forks.position.y = at.y + u * 0.9;
        if (!cargo) return;
        cargo.position.set(
          (e.to[0] - e.from[0]) * (1 - u) + seat.x * u,
          seat.y * u + arc(u) * 0.52,
          (e.to[1] - e.from[1]) * (1 - u) + seat.z * u,
        );
      },
      during(puff, 0, 0.7),
    );
  },
  Magnet(kit, e) {
    if (!kit.shown(e.from)) return;
    const hit = moment("Magnet");
    const a = kit.point(e.to, 0.45),
      b = kit.point(e.from, 0.7);
    const cargo = kit.prop();
    kit.add(
      "box",
      flags[e.cargo] ?? flags.parcel,
      [0.52, 0.52, 0.52],
      [0, 0, 0],
      1,
      cargo,
    );
    kit.add("box", white, [0.13, 0.54, 0.54], [0, 0, 0], 1, cargo);
    // Red horseshoe with pale tips, pointed at the parcel.
    const shoe = kit.prop(kit.point(e.from, 1.42).toArray());
    shoe.rotation.y = heading(e.from, e.to);
    box(shoe, 0xe8301e, 0, 0, -0.1, 0.52, 0.16, 0.17, 0.05);
    for (const d of [-1, 1]) {
      box(shoe, 0xe8301e, d * 0.19, 0, 0.07, 0.15, 0.16, 0.3, 0.03);
      box(shoe, white, d * 0.19, 0, 0.26, 0.16, 0.17, 0.12);
    }
    const fly = projectile(cargo, a, b, 0.55);
    const held = kit.actor(e.id)?.held;
    return all(
      (t) => {
        // Strain against the floor, then come loose.
        const u = span(t, 0.14, hit) ** 2;
        fly(u);
        cargo.visible = t < hit;
        if (held) held.visible = t >= hit;
        if (!u) cargo.position.copy(a).x += Math.sin(t * 120) * 0.04;
        cargo.rotation.y = u * Math.PI * 2;
        shoe.visible = t < 0.95;
        shoe.scale.setScalar(
          springy(clamp(t * 4)) * (1 - span(t, 0.85, 0.95)) || 0.001,
        );
      },
      during(pull(kit, a, kit.point(e.from, 0.9), 0xff5a45), 0, hit),
      during(
        burst(kit, b, { colors: [flags[e.cargo] ?? gold, white], n: 6 }),
        hit - 0.05,
        1,
      ),
    );
  },
  Portal(kit, e) {
    const end = e.recoil?.at(-1) ?? e.to;
    const actor = kit.shown(end) ? kit.drive(e.id, end) : null;
    const ghost = !actor && kit.shown(e.from) ? kit.ghost(e.id) : null;
    ghost?.position.copy(kit.point(e.from));
    const gates = [e.from, e.to].flatMap((p, i) => {
      if (!kit.shown(p)) return [];
      const g = kit.prop(kit.point(p, 0.09).toArray());
      for (let j = 0; j < 12; j++) {
        const spoke = kit.group(g);
        spoke.rotation.y = (j * Math.PI) / 6;
        box(spoke, i ? cyan : violet, 0.46, 0, 0, 0.1, 0.1, 0.21);
      }
      const pool = kit.add(
        "disc",
        i ? 0x8cf6ff : 0xb56bff,
        [0.86, 0.02, 0.86],
        [0, -0.04, 0],
        0.55,
        g,
      );
      return [{ g, pool, i, y: g.position.y }];
    });
    return (t) => {
      for (const { g, pool, i, y } of gates) {
        g.rotation.y = t * Math.PI * (i ? -1.5 : 1.5);
        g.position.y = y + arc(t) * 0.62;
        g.visible = i ? t > 0.36 && t < 1 : t > 0 && t < 0.64;
        pool.material.opacity =
          0.55 * (i ? 1 - span(t, 0.7, 1) : 1 - span(t, 0.4, 0.64));
      }
      const k = clamp((Math.abs(t - 0.5) - 0.055) / 0.445);
      if (ghost) {
        ghost.visible = t < 0.45;
        ghost.scale.setScalar(k || 0.001);
      }
      if (!actor) return;
      // Leave through one gate and pop out of the other.
      const at = t < 0.5 ? e.from : t < 1 ? e.to : end;
      const p = kit.point(at);
      actor.place(p.x, p.y, p.z);
      actor.size(kit.shown(at) ? k || 0.001 : 0.001);
    };
  },
  Jetpack: (kit, e) =>
    all((e.leap ? leap : jetpack)(kit, e), strike(kit, e, stars, 0.85)),
  Grapple: grapple,
  heal,
  // A strip of tape reels out to a teammate and the patch slaps on. The green
  // glow that follows is the same one every repair has.
  Hotfix(kit, e) {
    if (!kit.shown(e.to)) return;
    const hit = moment("Hotfix"),
      [a, b] = aim(kit, e, 0.7);
    const green = 0x17d374;
    const strip = kit.add("box", 0xc9d4e1, [0.16, 1, 0.05], [0, 0, 0]);
    const glow = kit.add("box", 0x37ff8e, [0.34, 1, 0.12], [0, 0, 0], 0.4);
    const patch = kit.prop();
    kit.add("box", white, [0.4, 0.4, 0.1], [0, 0, 0], 1, patch);
    kit.add("box", green, [0.3, 0.1, 0.13], [0, 0, 0], 1, patch);
    kit.add("box", green, [0.1, 0.3, 0.13], [0, 0, 0], 1, patch);
    const fly = projectile(patch, a, b, 0.18);
    const pop = burst(kit, b, {
      colors: [green, white, 0xc9d4e1],
      n: 8,
      speed: 0.4,
      size: 0.13,
    });
    const tail = new Vector3(),
      tip = new Vector3();
    const other = kit.actor(e.other);
    return all(
      (t) => {
        const u = ease(clamp(t / hit));
        fly(u);
        // Stuck on for a moment, a little larger, before it peels away.
        patch.visible = t > 0 && t < 0.85;
        kit.facing?.(patch);
        patch.scale.setScalar(
          (0.7 + 0.3 * u + 0.35 * arc(span(t, hit, hit + 0.25))) *
            (1 - span(t, 0.7, 0.85)) || 0.001,
        );
        tip.copy(patch.position);
        tail.lerpVectors(a, b, span(t, hit, 0.85));
        for (const mesh of [strip, glow]) {
          mesh.visible = t > 0 && t < 0.85;
          beam(mesh, tail, tip);
        }
        if (other)
          other.node.rotation.z =
            Math.sin(span(t, hit, 1) * Math.PI * 3) * 0.1 * (1 - t);
      },
      during(pop, hit, 1),
    );
  },
  // The case goes over in a gentle lob. The green glow follows.
  "Health Pack"(kit, e) {
    if (!kit.shown(e.to)) return;
    const hit = moment("Health Pack"),
      [a, b] = aim(kit, e, 0.7);
    const pack = kit.prop();
    kit.add("box", white, [0.46, 0.34, 0.24], [0, 0, 0], 1, pack);
    kit.add("box", 0xe32022, [0.24, 0.08, 0.27], [0, 0, 0], 1, pack);
    kit.add("box", 0xe32022, [0.08, 0.24, 0.27], [0, 0, 0], 1, pack);
    const fly = projectile(pack, a, b, 0.7);
    return all(
      (t) => {
        fly(clamp(t / hit));
        pack.rotation.y = clamp(t / hit) * Math.PI * 2;
      },
      during(
        burst(kit, b, {
          colors: [0x17d374, white, 0xe32022],
          n: 9,
          speed: 0.4,
          size: 0.14,
        }),
        hit,
        1,
      ),
    );
  },
  // The turret pops up, sweeps once and marks out what it covers.
  "Point Defense"(kit, e) {
    if (!kit.shown(e.from)) return;
    const hit = moment("Point Defense"),
      c = kit.point(e.from);
    const turret = kit.prop();
    kit.add("box", white, [0.3, 0.22, 0.3], [0, 0, 0], 1, turret);
    for (const d of [-1, 1])
      kit.add(
        "box",
        ink,
        [0.07, 0.07, 0.34],
        [d * 0.08, 0.02, 0.28],
        1,
        turret,
      );
    const reach = { from: 0.3, to: 1.5, exact: true };
    return all(
      (t) => {
        const up = springy(clamp(t / hit));
        turret.visible = t > 0 && t < 0.9;
        turret.position.set(c.x, c.y + 0.7 + up * 0.7, c.z);
        turret.rotation.y = ease(t) * Math.PI * 2;
        turret.scale.setScalar(up * (1 - span(t, 0.75, 0.9)) || 0.001);
      },
      during(ring(kit, kit.point(e.from, 0.12), gold, reach), 0, 0.7),
      during(ring(kit, kit.point(e.from, 0.12), white, reach), hit, 1),
    );
  },
  // A spark jumps to whoever gets the moves and runs down to the wheels.
  "Hyper Capacitor"(kit, e) {
    if (!kit.shown(e.to)) return;
    const hit = moment("Hyper Capacitor"),
      [a, b] = aim(kit, e, 0.8);
    const spark = kit.add("ball", cyan, [0.24, 0.24, 0.24]);
    const tail = kit.add("box", violet, [0.08, 1, 0.08], [0, 0, 0], 0.7);
    const fly = projectile(spark, a, b);
    return all(
      (t) => {
        fly(clamp(t / hit));
        tail.visible = t > 0 && t < hit * 1.5 && a.distanceTo(b) > 0.1;
        if (tail.visible)
          beam(
            tail,
            a.clone().lerp(b, span(t, hit * 0.5, hit * 1.5)),
            a.clone().lerp(b, clamp(t / hit)),
          );
      },
      during(flare(kit, b, cyan, { size: 1.7 }), hit, 1),
      during(
        burst(kit, kit.point(e.to, 0.15), {
          colors: [cyan, violet, white],
          n: 12,
          speed: 0.6,
          height: 0.4,
          size: 0.13,
        }),
        hit,
        1,
      ),
      during(
        ring(kit, kit.point(e.to, 0.1), cyan, { from: 0.15, to: 0.7 }),
        hit,
        1,
      ),
    );
  },
  // A cloud of cubes closes in on the weapon and clicks together.
  Nanoassembler(kit, e) {
    if (!kit.shown(e.from)) return;
    const hit = moment("Nanoassembler"),
      c = kit.point(e.from, 0.75);
    const cubes = Array.from({ length: 14 }, (_, i) => ({
      mesh: kit.add(
        "box",
        i % 2 ? 0x17d374 : cyan,
        [0.11, 0.11, 0.11],
        [0, 0, 0],
      ),
      turn: i * 2.399,
      high: ((i % 5) - 2) * 0.16,
    }));
    return all(
      (t) => {
        const near = ease(clamp(t / hit));
        for (const { mesh, turn, high } of cubes) {
          mesh.visible = t > 0 && t < hit;
          const wide = 0.75 * (1 - near) + 0.08;
          mesh.position.set(
            c.x + Math.cos(turn + t * 9) * wide,
            c.y + high * (1.4 - near),
            c.z + Math.sin(turn + t * 9) * wide,
          );
        }
      },
      during(flare(kit, c, 0x37ff8e, { size: 1.2 }), hit, 1),
      during(
        burst(kit, c, { colors: [gold, white, cyan], n: 7, size: 0.12 }),
        hit,
        1,
      ),
    );
  },
  Bubble(kit, e) {
    if (!kit.shown(e.from)) return;
    const suds = Array.from({ length: 6 }, (_, i) => ({
      mesh: kit.add("ball", glass[i % 3], [0, 0, 0], [0, 0, 0], 0.7),
      turn: i * 1.05,
      lag: 0.15 + i * 0.07,
    }));
    const c = kit.point(e.from);
    return all(inflate(kit, e), (t) => {
      for (const { mesh, turn, lag } of suds) {
        const u = span(t, lag, lag + 0.45);
        mesh.visible = u > 0 && u < 1;
        mesh.position.set(
          c.x + Math.cos(turn) * (0.4 + u * 0.35),
          c.y + 0.35 + u * 0.95,
          c.z + Math.sin(turn) * (0.4 + u * 0.35),
        );
        mesh.scale.setScalar(0.2 * kit.grow * arc(u) || 0.001);
      }
    });
  },
  // Factory reset: a scan line down the chassis and repair crosses rising.
  special(kit, e) {
    if (!kit.shown(e.from)) return;
    const me = kit.actor(e.id),
      c = kit.point(e.from);
    const crosses = Array.from({ length: 5 }, (_, i) => {
      const g = kit.prop();
      kit.add("box", 0x17d374, [0.24, 0.08, 0.08], [0, 0, 0], 1, g);
      kit.add("box", 0x17d374, [0.08, 0.24, 0.08], [0, 0, 0], 1, g);
      kit.facing?.(g);
      return { g, turn: i * 1.257, lag: 0.08 + i * 0.09 };
    });
    const scan = kit.add("ring", 0x3dffa2, [1.05, 1.6, 1.05], [0, 0, 0], 0.9);
    return all(inflate(kit, e), (t) => {
      me?.model?.userData.special?.(t);
      scan.visible = t > 0 && t < 0.7;
      scan.position.set(c.x, c.y + 1.25 * Math.abs(1 - (t / 0.7) * 2), c.z);
      for (const { g, turn, lag } of crosses) {
        const u = span(t, lag, lag + 0.5);
        g.visible = u > 0 && u < 1;
        g.position.set(
          c.x + Math.cos(turn) * 0.55,
          c.y + 0.35 + u * 1.1,
          c.z + Math.sin(turn) * 0.55,
        );
        g.scale.setScalar(arc(u) ** 0.5 || 0.001);
      }
    });
  },
  trample(kit, e) {
    const end = e.recoil?.at(-1) ?? e.to;
    const actor = kit.shown(end) ? kit.drive(e.id, end) : null;
    if (!kit.shown(e.to)) return;
    const hit = moment("trample");
    const a = kit.point(e.from),
      b = kit.point(e.to),
      at = new Vector3(),
      final = kit.point(end);
    return all(
      (t) => {
        const u = clamp(t / hit);
        at.lerpVectors(a, b, ease(u));
        if (t > 0.85) at.lerpVectors(b, final, span(t, 0.85, 1));
        actor?.place(at.x, at.y + arc(u) * 0.75, at.z);
        actor?.size(
          1 + arc(span(t, hit, 1)) * 0.08,
          1 - arc(span(t, hit, 1)) * 0.2,
        );
        actor?.model?.userData.special?.(t);
      },
      ...[0xff7a1f, 0xffe9c0].map((color, i) =>
        during(
          ring(kit, kit.point(e.to, 0.1), color, {
            from: 0.3,
            to: 1 + i * 0.5,
          }),
          hit + i * 0.08,
          1,
        ),
      ),
      during(
        burst(kit, kit.point(e.to, 0.2), {
          colors: [0x8d8790, 0x55525c],
          n: 9,
          speed: 0.6,
          height: 0.9,
          size: 0.22,
        }),
        hit,
        1,
      ),
      during(
        burst(kit, kit.point(e.to, 0.1), {
          colors: dust,
          n: 12,
          height: 0.3,
          speed: 0.7,
        }),
        hit,
        1,
      ),
      strike(kit, e, stars, hit * 0.9),
    );
  },
  shove(kit, e) {
    if (!kit.shown(e.to)) return;
    const hit = moment("shove"),
      [a, b] = aim(kit, e, 0.5);
    const me = kit.actor(e.id);
    const dx = Math.sign(e.to[0] - e.from[0]),
      dz = Math.sign(e.to[1] - e.from[1]);
    const palm = kit.prop();
    palm.rotation.y = heading(e.from, e.to);
    kit.add("box", 0xffc083, [0.36, 0.34, 0.12], [0, 0, 0], 1, palm);
    for (let i = -1; i <= 1; i++)
      kit.add("box", 0xffc083, [0.1, 0.2, 0.11], [i * 0.12, 0.24, 0], 1, palm);
    const mid = a.clone().lerp(b, 0.35);
    const lines = [-1, 0, 1].map((d) => {
      const line = kit.add(
        "box",
        white,
        [dx ? 0.55 : 0.06, 0.06, dz ? 0.55 : 0.06],
        [0, 0, 0],
        0.85,
      );
      return { line, d };
    });
    return all(
      (t) => {
        const push = arc(clamp(t / 0.75));
        palm.visible = t > 0 && t < 0.75;
        palm.position.copy(a).lerp(b, push * 0.62);
        for (const { line, d } of lines) {
          line.visible = t > hit && t < 0.95;
          line.material.opacity = 0.85 * (1 - t);
          line.position.set(
            mid.x + dx * t * 0.55 + dz * d * 0.27,
            0.45 + d * 0.16,
            mid.z + dz * t * 0.55 + dx * d * 0.27,
          );
        }
        if (me) me.node.rotation[dx ? "z" : "x"] = push * 0.2 * (dx ? -dx : dz);
      },
      during(ring(kit, mid, white, { from: 0.08, to: 0.45 }), hit, 0.8),
      during(
        burst(kit, kit.point(e.to, 0.08), {
          colors: dust,
          n: 8,
          height: 0.2,
          speed: 0.4,
        }),
        hit,
        1,
      ),
    );
  },
  throw(kit, e) {
    const reach = Math.hypot(e.to[0] - e.from[0], e.to[1] - e.from[1]);
    return toss(kit, e, 0.58 + reach * 0.23, 1);
  },
  // A puzzled speech bubble and circling birds. Deliberately not green.
  ask(kit, e) {
    if (!kit.shown(e.to)) return;
    const at = kit.point(e.to);
    const bubble = kit.prop([at.x, at.y + 2.75, at.z]);
    kit.add("box", white, [0.78, 0.66, 0.12], [0, 0, 0], 1, bubble);
    kit.add(
      "cone",
      white,
      [0.2, 0.26, 0.1],
      [0, -0.42, 0],
      1,
      bubble,
    ).rotation.z = Math.PI;
    for (const [x, y, w, h] of [
      [0, 0.2, 0.26, 0.09],
      [0.12, 0.1, 0.09, 0.2],
      [0.04, 0, 0.18, 0.09],
      [0, -0.07, 0.09, 0.12],
      [0, -0.2, 0.1, 0.1],
    ])
      kit.add("box", 0x7342d8, [w, h, 0.08], [x, y, 0.06], 1, bubble);
    const birds = [0, 1, 2].map((i) =>
      kit.add("ball", gold, [0.12, 0.12, 0.12], [0, 0, 0]),
    );
    return (t) => {
      kit.facing?.(bubble);
      bubble.scale.setScalar(
        springy(clamp(t * 2.6)) * (1 - span(t, 0.86, 1)) || 0.001,
      );
      birds.forEach((bird, i) => {
        const turn = i * 2.094 + t * 11;
        bird.visible = t > 0.16 && t < 1;
        bird.position.set(
          at.x + Math.cos(turn) * 0.42,
          at.y + 1.3,
          at.z + Math.sin(turn) * 0.42,
        );
      });
    };
  },
  // The carton drops over the courier and settles with its flaps open.
  box(kit, e) {
    if (!kit.shown(e.from)) return;
    const me = kit.actor(e.id),
      c = kit.point(e.from),
      hit = moment("box");
    const puff = burst(kit, kit.point(e.from, 0.08), {
      colors: dust,
      n: 10,
      height: 0.2,
      speed: 0.6,
    });
    const flaps = [-1, 1].map((d) => {
      const g = kit.group(kit.scene, [c.x + d * 0.4, c.y + 0.9, c.z]);
      box(g, 0xeac283, d * 0.14, 0, 0, 0.28, 0.04, 0.72);
      return { g, d };
    });
    return all(
      (t) => {
        const u = clamp(t / hit),
          squash = arc(span(t, hit, 0.85));
        if (me && t > 0 && t < 1) {
          me.place(c.x, c.y + (1 - u * u) * 1.5, c.z);
          me.size(1 + squash * 0.12, 1 - squash * 0.18);
        } else me?.size(1);
        for (const { g, d } of flaps) {
          g.visible = t > hit && t < 1;
          g.rotation.z = d * (1.3 - 1.3 * ease(span(t, hit, 0.95)));
        }
      },
      during(puff, hit, 1),
    );
  },
  handoff(kit, e) {
    if (!kit.shown(e.to)) return;
    const hit = moment("handoff"),
      color = flags[e.cargo] ?? gold;
    const flag = kit.prop();
    kit.add("box", color, [0.42, 0.42, 0.42], [0, 0, 0], 1, flag);
    kit.add("box", white, [0.1, 0.44, 0.44], [0, 0, 0], 1, flag);
    kit.add("box", ink, [0.05, 0.5, 0.05], [0, 0.42, 0], 1, flag);
    kit.add("box", color, [0.28, 0.18, 0.04], [0.15, 0.58, 0], 1, flag);
    const fly = projectile(
      flag,
      kit.point(e.from, 0.95),
      kit.point(e.to, 0.95),
      0.9,
    );
    const held = kit.actor(e.other)?.held;
    return all(
      (t) => {
        fly(ease(clamp(t / hit)));
        if (held) held.visible = t >= hit;
        // Nobody on the board holds it until it lands.
        flag.visible = t < hit;
        flag.rotation.y = t * 5;
      },
      during(
        burst(kit, kit.point(e.to, 1), {
          colors: [color, gold, white],
          n: 9,
          size: 0.14,
        }),
        hit - 0.1,
        1,
      ),
    );
  },

  // Consequences, mostly derived from what the board lost.
  impact(kit, e) {
    if (!kit.shown(e.at)) return;
    return all(
      explosion(kit, e.at, e.tiles),
      strike(kit, e, [0xe52f43, 0xffda76], 0.05),
    );
  },
  crate(kit, e) {
    if (!kit.shown(e.at)) return;
    const chips = burst(kit, kit.point(e.at, 0.4), {
      colors: wood,
      n: e.broke ? 16 : 7,
      size: e.broke ? 0.22 : 0.15,
      speed: e.broke ? 0.7 : 0.45,
      height: 0.8,
    });
    const whole = e.broke && kit.group(kit.scene, kit.point(e.at).toArray());
    if (whole) breakable(whole);
    // Stay in one piece until the hit lands.
    return all(during(chips, 0.04, 1), (t) => {
      if (!whole) return;
      const u = span(t, 0.04, 0.22);
      whole.visible = u < 1;
      whole.scale.set(1 + u * 0.2, 1 - u || 0.001, 1 + u * 0.2);
    });
  },
  burn(kit, e) {
    if (!kit.shown(e.at)) return;
    const flames = stream(
      kit,
      kit.point(e.at, 0.2),
      kit.point(e.at, 1.45),
      sauces,
      { n: 7, size: 0.26, height: 0 },
    );
    return all(
      flames,
      strike(kit, { ...e, hits: [e] }, sauces, 0.05, { n: 5 }),
    );
  },
  slip(kit, e) {
    if (!kit.shown(e.at)) return;
    const splash = burst(kit, kit.point(e.at, 0.12), {
      colors: greases,
      n: 8,
      speed: 0.5,
      height: 0.35,
      size: 0.17,
    });
    return all(
      during(splash, 0, 0.9),
      strike(kit, { ...e, hits: [e] }, greases, 0.05, { n: 4 }),
    );
  },
  bump(kit, e) {
    if (!kit.shown(e.at)) return;
    return all(
      strike(kit, { ...e, hits: [e] }, [0xff2318, 0xff7810, gold], 0.02, {
        n: 8,
      }),
      during(
        ring(kit, kit.point(e.at, 0.6), 0xff5a2e, { from: 0.1, to: 0.6 }),
        0,
        0.7,
      ),
    );
  },
  // Over the ledge. From above it tumbles away. From below it drops in.
  fall(kit, e) {
    const hit = moment("fall");
    const impact = strike(kit, e, stars, hit);
    const puff =
      kit.shown(e.to) &&
      burst(kit, kit.point(e.to, 0.1), {
        colors: dust,
        n: 12,
        speed: 0.6,
        height: 0.25,
        size: 0.18,
      });
    const land = kit.shown(e.to) ? kit.drive(e.id, e.to) : null;
    const pivot = !land && kit.shown(e.from) && e.id ? kit.group() : null;
    const body = pivot ? kit.ghost(e.id, pivot) : null;
    body?.position.set(0, -0.48, 0);
    const a = kit.point(e.from),
      b = kit.point(e.to);
    return (t) => {
      impact(t);
      puff && puff(span(t, hit, 1));
      if (land) {
        const u = clamp(t / hit);
        land.place(
          b.x + (a.x - b.x) * (1 - clamp(u * 2)),
          b.y + kit.gap * (1 - u * u),
          b.z + (a.z - b.z) * (1 - clamp(u * 2)),
        );
        land.size(1, 1 - arc(span(t, hit, 1)) * 0.22);
      }
      if (!body) return;
      const slide = clamp(t / 0.57),
        drop = span(t, 0.36, 0.97);
      pivot.position.set(
        a.x + (b.x - a.x) * slide,
        a.y + 0.48 + 0.24 * arc(slide) - kit.gap * drop * drop,
        a.z + (b.z - a.z) * slide,
      );
      const tilt = t * t * Math.PI * 1.88;
      pivot.rotation.set((b.z - a.z) * tilt, 0, -(b.x - a.x) * tilt);
      pivot.scale.setScalar(clamp((1 - t) * 6) || 0.001);
    };
  },
  // Scuffs run along the belt ahead of whoever it is carrying.
  ride(kit, e) {
    if (!kit.shown(e.to)) return;
    return stream(
      kit,
      kit.point(e.from, 0.12),
      kit.point(e.to, 0.12),
      [0xfff5d2, 0x8fa3b5],
      { n: 6, size: 0.12, height: 0 },
    );
  },
  rubble(kit, e) {
    if (!kit.shown(e.at)) return;
    return burst(kit, kit.point(e.at, 0.15), {
      colors: [0xa79d8f, 0x7d7468, 0xd6cbb9],
      n: 9,
      speed: 0.5,
      height: 0.25,
      size: 0.14,
    });
  },
  dissolve(kit, e) {
    if (!kit.shown(e.at)) return;
    const at = kit.point(e.at);
    const goo = kit.group(kit.scene, at.toArray());
    slimeCoat(goo, kit.actor(e.gone ? null : e.id)?.build?.());
    return dissolve(kit, goo, at, slimeColors);
  },
  block(kit, e) {
    if (!kit.shown(e.at)) return;
    const at = kit.point(e.at, 0.55);
    return all(
      ring(kit, at, 0x47ffff, { from: 0.5, to: 0.8, opacity: 0.8 }),
      burst(kit, at, { colors: glass, n: 5, speed: 0.5, size: 0.1 }),
    );
  },
  // Point Defense fires from its wearer and the thing bursts short of the robot
  // it was meant for.
  intercept(kit, e) {
    if (!kit.shown(e.at)) return;
    const a = kit.point(e.from, 1.2),
      b = kit.point(e.at, 1.15);
    const tracer = kit.add("box", gold, [0.06, 1, 0.06], [0, 0, 0], 0.9);
    return all(
      (t) => {
        tracer.visible = t > 0 && t < 0.35 && a.distanceTo(b) > 0.1;
        if (tracer.visible) beam(tracer, a, b);
      },
      flare(kit, b, 0xffc22e, { size: 1.1 }),
      burst(kit, b, { colors: [gold, white, orange], n: 7, size: 0.12 }),
    );
  },
  // A column of team light where a robot comes back.
  back(kit, e) {
    if (!kit.shown(e.at)) return;
    const color = teams[e.team],
      height = 2 * kit.grow;
    const light = kit.add(
      "disc",
      color,
      [1, 1, 1],
      kit.point(e.at, height / 2).toArray(),
      0.6,
    );
    return all(
      (t) => {
        const wide = 0.7 * kit.grow * (1 - ease(t));
        light.visible = t > 0 && t < 1;
        light.scale.set(wide, height, wide);
        light.material.opacity = 0.6 * (1 - t);
      },
      ring(kit, kit.point(e.at, 0.12), color, { from: 0.2, to: 0.9 }),
    );
  },
  pop(kit, e) {
    if (!kit.shown(e.at)) return;
    return all(
      burst(kit, kit.point(e.at, 0.6), {
        colors: glass,
        n: 10,
        speed: 0.7,
        height: 0.35,
        size: 0.12,
        shape: "ball",
      }),
      ring(kit, kit.point(e.at, 0.55), 0x47ffff, {
        from: 0.55,
        to: 0.85,
        opacity: 0.7,
      }),
    );
  },
  fizzle(kit, e) {
    if (!kit.shown(e.at)) return;
    const twin = kit.ghost(e.id);
    twin?.position.copy(kit.point(e.at));
    return all(
      burst(kit, kit.point(e.at, 0.5), {
        colors: [cyan, 0x209aff],
        n: 10,
        size: 0.12,
      }),
      (t) => {
        if (!twin) return;
        twin.visible = t < 0.6 && Math.floor(t * 20) % 3 !== 1;
        twin.scale.set(1 + t, Math.max(0.02, 1 - t * 1.6), 1 + t);
      },
    );
  },
  pickup: (kit, e) =>
    kit.shown(e.at)
      ? burst(kit, kit.point(e.at, 0.4), {
          colors: [white, cyan, gold],
          n: 9,
          size: 0.13,
        })
      : null,
  rescue: (kit, e) =>
    kit.shown(e.at)
      ? burst(kit, kit.point(e.at, 0.48), { colors: [cyan, 0x2fe285], n: 18 })
      : null,
  won: (kit, e) =>
    burst(kit, kit.point(e.at, 0.48), {
      colors: party,
      n: 52,
      speed: 1.6,
      height: 1.2,
    }),
};
