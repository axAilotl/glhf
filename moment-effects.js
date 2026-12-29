// The big moments of a match: a knock-out, a delivery and points on the board.
// They follow the rules of gear-effects.js and run longer than any gear does.
import { pieces } from "./frame-facts.js";
import { hurt } from "./landing.js";
import { liveries, teams } from "./livery.js";
import {
  arc,
  burst,
  clamp,
  ease,
  flare,
  ring,
  span,
  springy,
} from "./effect-primitives.js";
import { pixels, wordSize } from "./pixel-text.js";

const white = 0xffffff,
  ink = 0x152134,
  gold = 0xffc21a,
  closing = 0xff2f45,
  smoke = [0x8d8790, 0x6b6671, 0xc9c0b4];

const during = (step, from, to) => (t) => step(span(t, from, to));
const all =
  (...steps) =>
  (t) => {
    for (const step of steps) step?.(t);
  };
const lighter = (team) => liveries[team]?.light ?? gold;

// What a moment spells out, in the colour of the side it belongs to, and how
// big its cubes are. The letters of a knock-out are for whoever did it.
const words = {
  ko: ({ by }) => ({ text: "KO", team: by, size: 0.15 }),
  deliver: ({ team, text = "+1" }) => ({ text, team, size: 0.2 }),
  score: ({ team, points }) => ({ text: "+" + points, team, size: 0.15 }),
};
// How far above its tile a word starts, and how far it floats up.
const above = 1.7,
  rise = 0.35;
// Effects are drawn bigger when the board is further away, at this many pixels
// per tile.
export const growAt = (tilePx) => Math.max(1.4, Math.min(2.3, 72 / tilePx));

// A word springs past its size before it settles.
const pop = Math.max(...Array.from({ length: 50 }, (_, i) => springy(i / 50)));
// From the middle of a word to its edges once it has settled, with the dark rim.
const reach = (text, size) => wordSize(text).map((n) => ((n + 0.7) / 2) * size);

// The letters over the board during a step: where they stand and the space they
// take. A picketer goes down without any.
export function lettersOf(effects) {
  return effects.flatMap((e) => {
    if (!words[e.kind] || (e.kind === "ko" && !e.team)) return [];
    const { text, size } = words[e.kind](e);
    return [
      {
        at: e.at,
        height: (grow) => above * grow + rise,
        room: (grow) => reach(text, size).map((n) => n * grow * pop),
      },
    ];
  });
}

// The same moments for a board that doesn't move, one label for each, and what
// everyone else lost.
export function stillLabels(step) {
  if (!step) return [];
  const { before, after, effects } = step;
  const label = (at, text, team) => ({
    at,
    text,
    style: "mp-moment" + (team ? " side-" + team : ""),
  });
  const down = new Set(effects.flatMap((e) => (e.kind === "ko" ? e.id : [])));
  const find = (s, id) => pieces(s).find((u) => u.id === id);
  return [
    ...effects.flatMap((e) => {
      if (!words[e.kind]) return [];
      const { text, team } = words[e.kind](e);
      // The tick in cubes stands for a parcel that is on its way.
      return [label(e.at, text === "*" ? "Dispatched" : text, team)];
    }),
    ...hurt(before, after)
      .filter((id) => !down.has(id))
      .map((id) => {
        const [was, now] = [find(before, id), find(after, id)];
        return label(now.pos ?? was.pos, "−" + (was.hp - now.hp) + " HP");
      }),
  ];
}

// Cubes that spell a word, facing the camera, with a dark block behind each.
function word(kit, e) {
  const { text, team, size } = words[e.kind](e);
  const color = lighter(team);
  const spots = pixels(text);
  // Above the head and the name tag of whoever stands there, at any zoom.
  const sign = kit.sign(kit.point(e.at), {
    height: above * kit.grow,
    reach: reach(text, size),
    rise,
  });
  const cubes = (paint) =>
    kit.swarm(
      "box",
      spots.map(() => paint),
      sign,
      true,
    );
  const back = cubes(ink),
    front = cubes(color);
  spots.forEach(([x, y], i) => {
    back.put(i, x * size, y * size, -size * 0.5, size * 1.7);
    front.put(i, x * size, y * size, size * 0.4, size * 1.1);
  });
  back.done();
  front.done();
  return (t) => {
    sign.visible = t > 0 && t < 1;
    kit.facing?.(sign);
    sign.position.y = rise * ease(t);
    sign.scale.setScalar(
      springy(clamp(t * 3.4)) * (1 - span(t, 0.88, 1)) || 0.001,
    );
  };
}
// A shaft of light that opens wide and thins out.
function pillar(kit, at, color, { height = 3, wide = 0.8 } = {}) {
  const light = kit.add("tube", color, [1, 1, 1], [at.x, at.y, at.z], 0.7);
  return (t) => {
    light.visible = t > 0 && t < 1;
    const w = wide * kit.grow * (0.35 + 0.65 * springy(clamp(t * 2.5)));
    light.scale.set(w, height * kit.grow, w);
    light.material.opacity = 0.7 * (1 - ease(t));
  };
}

export const moments = {
  // The hit sends the robot up and away from whoever did it. It comes down
  // hard, falls apart, and the shock of it runs over the floor.
  ko(kit, e) {
    if (!kit.shown(e.at)) return;
    const color = teams[e.team] ?? gold,
      bright = lighter(e.team);
    const at = kit.point(e.at),
      chest = kit.point(e.at, 0.62);
    const body = kit.group();
    const drawn = kit.ghost(e.id, body);
    drawn?.position.set(0, -0.5, 0);
    const from = e.from ? kit.point(e.from) : at;
    const away = at.clone().sub(from).setY(0);
    if (away.lengthSq()) away.normalize().multiplyScalar(0.55);
    const rest = at
      .clone()
      .add(away)
      .setY(at.y + 0.3);
    const down = 0.42;
    const steps = [
      flare(kit, chest, bright, { size: 2.6 }),
      during(
        ring(kit, kit.point(e.at, 0.12), color, { from: 0.2, to: 1.7 }),
        0,
        0.4,
      ),
      during(
        burst(kit, chest, {
          colors: [color, bright, white, gold],
          n: 16,
          speed: 1,
          height: 0.9,
          size: 0.17,
        }),
        0,
        0.5,
      ),
      during(
        ring(kit, rest.clone().setY(at.y + 0.12), white, {
          from: 0.15,
          to: 1.1,
        }),
        down,
        0.7,
      ),
      during(flare(kit, rest, 0xffb347, { size: 1.7 }), down, 0.75),
      during(
        burst(kit, rest, {
          colors: [color, color, 0x39424f, 0xaab4c0, bright],
          n: 22,
          speed: 0.8,
          height: 0.75,
          size: 0.2,
        }),
        down,
        0.95,
      ),
      during(
        burst(kit, rest, {
          colors: smoke,
          n: 10,
          speed: 0.55,
          height: 0.5,
          size: 0.36,
          shape: "ball",
        }),
        down,
        1,
      ),
      e.team && word(kit, e),
    ];
    return (t) => {
      for (const step of steps) step?.(t);
      const u = clamp(t / down);
      body.visible = !!drawn && t > 0 && t < down;
      body.position.lerpVectors(at, rest, u);
      body.position.y = at.y + 0.5 + arc(u) * 1.05 - u * 0.2;
      body.rotation.set(away.z * u * 9, u * 5, -away.x * u * 9);
    };
  },
  // The area closes on a robot outside it. Red light, a shudder, and two
  // shutters slide in over the hole it drops through.
  closed(kit, e) {
    if (!kit.shown(e.at)) return;
    const at = kit.point(e.at);
    const body = kit.group();
    const drawn = kit.ghost(e.id, body);
    const shutters = [-1, 1].map((d) => {
      const door = kit.group(kit.scene, at.toArray());
      kit.add("box", 0x3a2430, [0.5, 0.08, 0.98], [0, 0.06, 0], 1, door);
      for (const z of [-0.3, 0, 0.3])
        kit.add("box", closing, [0.42, 0.03, 0.1], [0, 0.11, z], 1, door);
      return { door, d };
    });
    const drop = 0.24,
      shutAt = 0.62;
    const steps = [
      flare(kit, kit.point(e.at, 0.62), closing, { size: 2.4 }),
      pillar(kit, at, closing, { height: 2.2 }),
      during(
        ring(kit, kit.point(e.at, 0.14), closing, { from: 0.2, to: 1 }),
        0,
        0.5,
      ),
      during(
        burst(kit, kit.point(e.at, 0.16), {
          colors: [closing, teams[e.team] ?? gold, white],
          n: 9,
          speed: 0.6,
          height: 0.4,
          size: 0.13,
        }),
        shutAt,
        1,
      ),
    ];
    return (t) => {
      for (const step of steps) step(t);
      const fall = span(t, drop, shutAt);
      const size = 1 - fall * fall;
      body.visible = !!drawn && size > 0;
      body.position.copy(at);
      body.position.x += Math.sin(t * 90) * 0.05 * (1 - fall) * Number(t > 0);
      body.rotation.y = fall * 2.4;
      body.scale.setScalar(size || 0.001);
      for (const { door, d } of shutters) {
        door.visible = t > drop && t < 1;
        door.position.x = at.x + d * (0.25 + 0.5 * (1 - ease(fall)));
        door.scale.x = 0.2 + 0.8 * ease(fall);
      }
    };
  },
  // A capture or a dispatched parcel: light up the spot and let it rain.
  deliver(kit, e) {
    if (!kit.shown(e.at)) return;
    const color = teams[e.team] ?? gold,
      bright = lighter(e.team);
    const floor = kit.point(e.at, 0.12),
      top = kit.point(e.at, 1);
    return all(
      flare(kit, top, bright, { size: 3 }),
      pillar(kit, kit.point(e.at), bright),
      ...[0, 0.16, 0.32].map((lag, i) =>
        during(
          ring(kit, floor, i % 2 ? white : color, { from: 0.3, to: 2 }),
          lag,
          lag + 0.42,
        ),
      ),
      ...[0.04, 0.34].map((lag) =>
        during(
          burst(kit, top, {
            colors: [color, bright, gold, white],
            n: 34,
            speed: 1.25,
            height: 1.5,
            size: 0.15,
          }),
          lag,
          lag + 0.62,
        ),
      ),
      word(kit, e),
    );
  },
  // Points for holding a place. The whole of it lights up in team colour.
  score(kit, e) {
    const color = teams[e.team],
      bright = lighter(e.team);
    const tiles = e.tiles.filter(kit.shown).map((p) => {
      const at = kit.point(p, 0.13);
      return kit.add("disc", bright, [0, 0, 0], at.toArray(), 0.7);
    });
    if (!tiles.length) return;
    return all(
      (t) => {
        for (const tile of tiles) {
          tile.visible = t > 0 && t < 1;
          const d = 0.94 * springy(clamp(t * 2));
          tile.scale.set(d || 0.001, 0.03, d || 0.001);
          tile.material.opacity = 0.7 * (1 - t);
        }
      },
      kit.shown(e.at) && word(kit, e),
    );
  },
};
