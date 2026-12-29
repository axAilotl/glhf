// The arena around a match that is being watched: stands with a crowd, boards
// in both team colours, light towers and the hall floor. It stays outside the
// board, throws no shadow and takes no clicks. One draw per kind and side, so
// a whole side can step aside when it would stand in front of the play.
import * as T from "three";
import { haze } from "./effect-primitives.js";
import { liveries, teams } from "./livery.js";
import { deciding } from "./match-outcome.js";
import { isCoop, isRumble } from "./modes/scenarios.js";

const steps = 7,
  tread = 1,
  rise = 0.4,
  // From the edge of the board to the boards and to the first row.
  apron = 1.15,
  front = 2.1,
  ground = -0.38;
// Lower than this a camera would look at the back of the stands nearest to it.
const clearView = 0.44;
const shirts = {
  ...Object.fromEntries(
    Object.entries(liveries).map(([side, { flat, glow }]) => [
      side,
      [flat, glow],
    ]),
  ),
  B: [0xe84627, 0xff7a5c],
};
// How wide a block of a rumble's fans is, in tiles.
const fanBlock = 6;
const others = [0x5b6472, 0x7b8494, 0x424a58, 0x9a8f86, 0x6b5d73];
const skins = [0xf1c7a0, 0xc98d62, 0x8d5a3b, 0xe0ac84];
const noise = (n) => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

// Half of a spectator, shoulders or a head: a block without its underside.
function block(w, y, h, d) {
  const shape = new T.BoxGeometry(w, h, d).translate(0, y + h / 2, 0);
  // Six indices per face, in the order +x -x +y -y +z -z.
  const index = [...shape.index.array];
  index.splice(18, 6);
  return shape.setIndex(index);
}

export function createVenue({ width, height, mode }, playing) {
  const root = new T.Group();
  const shapes = {
    box: new T.BoxGeometry(1, 1, 1),
    body: block(0.4, 0, 0.44, 0.3),
    head: block(0.24, 0.46, 0.24, 0.24),
    floor: new T.CircleGeometry(1, 40).rotateX(-Math.PI / 2),
    beam: haze(
      new T.CylinderGeometry(0.16, 1, 1, 14, 1, true).translate(0, -0.5, 0),
      (_, y) => 0.24 * (1 + y) ** 1.6,
    ),
  };
  const solid = new T.MeshLambertMaterial(),
    lamp = new T.MeshBasicMaterial();
  const veil = (color) =>
    new T.MeshBasicMaterial({
      color,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
    });
  // The stands are in the dark and only light up with the crowd.
  const seated = new T.MeshLambertMaterial();
  const hall = new T.MeshBasicMaterial({ color: 0x141a27 }),
    light = veil(0xfff3cf);
  const paint = new T.Color(),
    spot = new T.Object3D();
  const meshes = [];
  // `pieces` are [color, x, y, z, width, height, depth] in the side's own
  // frame: x runs along the edge and z leads away from the board.
  function swarm(parent, shape, material, pieces) {
    const mesh = new T.InstancedMesh(shape, material, pieces.length);
    pieces.forEach(([color, x, y, z, w = 1, h = 1, d = 1], i) => {
      spot.position.set(x, y, z);
      spot.scale.set(w, h, d);
      spot.updateMatrix();
      mesh.setMatrixAt(i, spot.matrix);
      mesh.setColorAt(i, paint.setHex(color));
    });
    meshes.push(mesh);
    parent.add(mesh);
    return mesh;
  }

  const floor = new T.Mesh(shapes.floor, hall);
  floor.position.y = ground;
  // Wide enough to fill the view at any angle.
  floor.scale.setScalar(90);
  root.add(floor);

  // Team A starts on the low x side. Its people sit on that half, and all
  // around when nobody plays against it.
  const alone = isCoop(mode);
  const sideOf = (x) => (alone || x < 0 ? "A" : "B");
  // Every robot of a rumble has its fans. They sit in blocks around the floor.
  const letters = isRumble(mode) && playing;
  const sides = [
    { turn: 0, long: width, deep: height, home: (x) => sideOf(x) },
    { turn: Math.PI, long: width, deep: height, home: (x) => sideOf(-x) },
    { turn: Math.PI / 2, long: height, deep: width, home: () => sideOf(1) },
    { turn: -Math.PI / 2, long: height, deep: width, home: () => sideOf(-1) },
  ].map(({ turn, long, deep, home: half }, s) => {
    const home = letters
      ? (x) =>
          letters[(s * 5 + Math.floor((x + long) / fanBlock)) % letters.length]
      : half;
    const side = new T.Group();
    side.rotation.y = turn;
    const edge = deep / 2;
    const stand = [],
      boards = [],
      crowd = [[], []],
      heads = [[], []];
    for (let r = 0; r < steps; r++) {
      const z = edge + front + (r + 0.5) * tread,
        top = ground + 0.35 + (r + 1) * rise,
        wide = long + 1 + r * 0.9;
      const tall = top - ground;
      stand.push([
        r % 2 ? 0x2a3345 : 0x333d52,
        0,
        top - tall / 2,
        z,
        wide,
        tall,
        tread,
      ]);
      const seats = Math.floor(wide / 0.62);
      for (let i = 0; i < seats; i++) {
        const n = s * 977 + r * 131 + i;
        const x = (i - (seats - 1) / 2) * 0.62;
        // Stairs, and a few empty seats.
        if (Math.abs((Math.abs(x) % 8) - 4) < 0.45 || noise(n) < 0.08) continue;
        const fan = noise(n + 0.5) < 0.55;
        const colors = fan ? shirts[home(x)] : others;
        const color = colors[Math.floor(noise(n + 0.7) * colors.length)];
        const beat = (i + r) % 2;
        crowd[beat].push([color, x, top, z]);
        heads[beat].push([
          skins[Math.floor(noise(n + 0.3) * skins.length)],
          x,
          top,
          z,
        ]);
      }
    }
    const panel = 2,
      count = Math.floor((long + 1.4) / panel);
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * panel;
      const z = edge + apron;
      boards.push([
        teams[home(x)],
        x,
        ground + 0.34,
        z,
        panel * 0.97,
        0.56,
        0.12,
      ]);
      // A bright stripe or a chevron pair on every other panel.
      if (i % 2)
        boards.push([
          0xffffff,
          x,
          ground + 0.34,
          z - 0.07,
          panel * 0.6,
          0.09,
          0.04,
        ]);
      else
        for (const d of [-0.32, 0, 0.32])
          boards.push([
            0xffffff,
            x + d,
            ground + 0.34,
            z - 0.07,
            0.12,
            0.3,
            0.04,
          ]);
    }
    swarm(side, shapes.box, solid, stand);
    swarm(side, shapes.box, lamp, boards);
    const people = [0, 1].map((beat) => {
      const group = new T.Group();
      swarm(group, shapes.body, seated, crowd[beat]);
      swarm(group, shapes.head, seated, heads[beat]);
      side.add(group);
      return group;
    });
    root.add(side);
    return { side, people, out: [Math.sin(turn), Math.cos(turn)] };
  });

  // A tower on each corner, with a bank of lamps turned to the middle.
  const towers = [-1, 1].flatMap((x) =>
    [-1, 1].map((z) => {
      const tower = new T.Group();
      tower.position.set(x * (width / 2 + 4.4), ground, z * (height / 2 + 4.4));
      tower.rotation.y = Math.atan2(-x, -z);
      swarm(tower, shapes.box, solid, [
        [0x39445a, 0, 3.6, 0, 0.34, 7.2, 0.34],
        [0x232b3b, 0, 7.3, 0.1, 2.9, 1.5, 0.3],
        [0x39445a, 0, 0.2, 0, 1.2, 0.4, 1.2],
      ]);
      swarm(
        tower,
        shapes.box,
        lamp,
        [-0.96, -0.32, 0.32, 0.96].flatMap((u) =>
          [-0.33, 0.33].map((v) => [0xfff6d8, u, 7.3 + v, 0.29, 0.5, 0.5, 0.1]),
        ),
      );
      const beam = new T.Mesh(shapes.beam, light);
      beam.position.set(0, 7.3, 0.4);
      beam.rotation.x = -0.95;
      beam.scale.set(2.6, 8, 2.6);
      tower.add(beam);
      root.add(tower);
      return { side: tower, out: [x * Math.SQRT1_2, z * Math.SQRT1_2] };
    }),
  );

  let energy = 0,
    last = 0;
  const venue = {
    root,
    // `toward` points from the board to the camera.
    look(toward) {
      const low = toward.y < clearView;
      for (const { side, out } of sides)
        side.visible = !low || toward.x * out[0] + toward.z * out[1] < 0;
      // A tower is tall enough to be in the way at any angle.
      for (const { side, out } of towers)
        side.visible = toward.x * out[0] + toward.z * out[1] < 0.35;
    },
    // The crowd sways, and jumps for `cheer` from 0 to 1. The boards flash with
    // it. `tension` keeps the people up without the lights.
    live(now, cheer = 0, tension = 0) {
      energy = Math.max(
        cheer,
        energy * Math.exp(-Math.max(0, now - last) / 700),
      );
      last = now;
      const stir = Math.max(energy, tension);
      const flash = 1 + energy * 0.55 * (0.5 + 0.5 * Math.sin(now / 70));
      lamp.color.setScalar(0.86 * flash);
      seated.color.setScalar(0.5 + 0.35 * stir);
      sides.forEach(({ people }, s) =>
        people.forEach((group, beat) => {
          const hop = Math.abs(Math.sin(now / 150 + beat * 1.57 + s * 0.8));
          const sway = 0.5 + 0.5 * Math.sin(now / 900 + beat * 3.14 + s);
          group.position.y = 0.03 * sway + 0.34 * stir * hop;
        }),
      );
    },
    dispose() {
      for (const mesh of meshes) mesh.dispose();
      for (const shape of Object.values(shapes)) shape.dispose();
      for (const paint of [solid, seated, lamp, hall, light]) paint.dispose();
      root.removeFromParent();
    },
  };
  // A still picture shows the crowd at rest.
  venue.live(0);
  return venue;
}

// Nobody sits through a last round that can still go either way. It gets louder
// with every turn of it.
export function tensionAt(s) {
  if (!deciding(s)) return 0;
  const n = s.seats.length;
  return 0.35 + (0.35 * ((s.turnIndex - 1) % n)) / n;
}

// How loud the arena is at one moment of a play, from the effects themselves.
const loud = {
  ko: 0.9,
  deliver: 1,
  won: 1,
  score: 0.45,
  impact: 0.3,
  Treadfefer: 0.3,
};
const holds = 1500;
export function cheerAt(run, clock) {
  let most = 0;
  for (const { effects, from } of run ?? [])
    for (const { kind, wait } of effects) {
      const age = clock - from - wait;
      if (loud[kind] && age >= 0 && age < holds)
        most = Math.max(most, loud[kind] * (1 - age / holds) ** 0.5);
    }
  return most;
}
