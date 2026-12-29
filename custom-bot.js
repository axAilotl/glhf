// Tier 3. A custom chassis is put together from what its key names: a motion to
// stand on, a frame of one of three sizes and three levels of armor. The same
// key always builds the same robot. Everything faces +z and its hand is on +x.
import {
  group,
  box,
  cyl,
  brass,
  cyan,
  gold,
  ink,
  metal,
  orange,
  rubber,
  silver,
  white,
} from "./primitives.js";
import { crawlers, run, runners, wrist } from "./express.js";
import { attachJetpack } from "./mobility-gear.js";
import { thruster } from "./overhead.js";
import { hound, joint, link } from "./robot-parts.js";
import { march, shell, strut } from "./stampede.js";

// livery.js knows these colours as the main coat, the dark one and the pale one.
const paint = orange,
  trim = 0x116265,
  plate = white,
  sides = [-1, 1];
const wave = (t) => Math.sin(t * 2 * Math.PI);

// `scale` is for whatever carries the frame. The rest is the frame itself.
const frames = {
  small: { scale: 0.82, wide: 0.96, tall: 0.56, deep: 0.9, arm: 0.82 },
  medium: { scale: 1, wide: 1.24, tall: 0.74, deep: 1.1, arm: 0.96 },
  large: { scale: 1.18, wide: 1.54, tall: 0.92, deep: 1.32, arm: 1.1 },
};

function wheel(parent, j, x, y, z, r, width) {
  const g = group(parent, x, y, z);
  cyl(g, rubber, 0, 0, 0, r, width, "x", 24);
  for (let i = 0; i < 4; i++)
    box(g, ink, 0, 0, 0, width * 0.96, r * 2.12, r * 0.34, 0.02).rotation.x =
      (i * Math.PI) / 4;
  cyl(g, plate, (j * width) / 2, 0, 0, r * 0.62, 0.05, "x", 20);
  cyl(g, paint, j * (width / 2 + 0.03), 0, 0, r * 0.4, 0.05, "x", 6);
  // One bolt off the middle, so a turning wheel is seen to turn.
  cyl(g, ink, j * (width / 2 + 0.03), r * 0.5, 0, r * 0.1, 0.04, "x", 8);
  return g;
}

// What a robot stands on. Each builds it for a medium frame and returns the
// height the frame sits at and how a step looks, with t from 0 to 1. A robot at
// rest rocks a few hundredths either side of 0.
const drives = {
  wheels(g) {
    const wheels = [],
      forks = [];
    box(g, ink, 0, 0.5, 0, 0.86, 0.26, 1.5, 0.08);
    for (const k of sides) {
      cyl(g, metal, 0, 0.42, k * 0.64, 0.09, 1.5, "x", 12);
      for (const j of sides) {
        const fork = group(g, j * 0.84, 0.42, k * 0.64);
        if (k > 0) forks.push(fork);
        wheels.push(wheel(fork, j, 0, 0, 0, 0.42, 0.34));
        box(fork, paint, 0, 0.47, 0, 0.4, 0.07, 0.72, 0.03);
        box(fork, paint, 0, 0.4, k * 0.4, 0.4, 0.2, 0.08, 0.03);
      }
    }
    return {
      deck: 0.66,
      stride(t) {
        for (const w of wheels) w.rotation.x = t * 4 * Math.PI;
        for (const fork of forks) fork.rotation.y = wave(t) * 0.16;
      },
    };
  },
  // Three wheels a side on rocker arms, so it can walk over what is in the way.
  rover(g) {
    const wheels = [],
      rockers = [];
    box(g, ink, 0, 0.86, 0, 0.8, 0.2, 1.2, 0.07);
    cyl(g, metal, 0, 0.84, 0, 0.1, 1.6, "x", 12);
    for (const j of sides) {
      const rocker = group(g, j * 0.78, 0.84, 0);
      rockers.push({ rocker, j });
      cyl(rocker, paint, 0, 0, 0, 0.19, 0.18, "x", 8);
      for (const [z, y, long, tilt] of [
        [0.47, -0.2, 1.02, 0.5],
        [-0.24, -0.14, 0.62, -0.5],
        [-0.7, -0.32, 0.6, 0.44],
      ])
        box(rocker, silver, 0, y, z, 0.13, 0.14, long, 0.04).rotation.x = tilt;
      for (const z of [0.92, -0.16, -0.94]) {
        box(rocker, metal, j * 0.06, -0.42, z, 0.09, 0.3, 0.13, 0.03);
        wheels.push(wheel(rocker, j, j * 0.2, -0.55, z, 0.29, 0.24));
      }
    }
    return {
      deck: 0.92,
      stride(t) {
        for (const w of wheels) w.rotation.x = t * 6 * Math.PI;
        for (const { rocker, j } of rockers)
          rocker.rotation.x = j * wave(t) * 0.09;
      },
    };
  },
  quad(g) {
    const legs = [];
    box(g, ink, 0, 1.13, 0, 1.1, 0.3, 1.5, 0.1);
    for (const j of sides)
      for (const k of sides) {
        const hip = group(g, j * 0.67, 1.13, k * 0.6);
        hound(hip);
        legs.push({ hip, j, k });
      }
    return {
      deck: 1.16,
      stride(t) {
        for (const { hip, j, k } of legs) {
          hip.rotation.x = wave(t) * j * k * 0.42;
          hip.position.y = 1.13 + Math.max(0, j * k * wave(2 * t)) * 0.13;
        }
      },
    };
  },
  // Three feet are always down: the middle one of a side with the outer two of
  // the other.
  spider(g) {
    const legs = [];
    cyl(g, ink, 0, 0.62, 0, 0.6, 0.24, "y", 6);
    for (const j of sides)
      for (const k of [-1, 0, 1]) {
        const turn = j > 0 ? -k * 0.62 : Math.PI + k * 0.62;
        const leg = group(g, j * 0.46, 0.64, k * 0.42);
        leg.rotation.y = turn;
        const slim = group(leg);
        slim.scale.z = 0.56;
        link(slim, 0, 0, 0.36, 0.56);
        link(slim, 0.36, 0.56, 0.68, -0.5);
        joint(slim, 0, 0, 0.18);
        joint(slim, 0.36, 0.56, 0.16);
        cyl(leg, rubber, 0.69, -0.56, 0, 0.1, 0.14, "y", 10);
        legs.push({ leg, turn, pair: j * (k ? 1 : -1) });
      }
    const pose = (t, crouch = 0) => {
      for (const { leg, turn, pair } of legs) {
        leg.rotation.y = turn + wave(t) * pair * 0.24;
        leg.rotation.z = Math.max(0, pair * wave(t)) * 0.4 + crouch;
      }
    };
    return {
      deck: 0.66,
      stride: pose,
      // Its leap: the legs fold up under it in the air.
      special: (t) => pose(0, Math.sin(t * Math.PI) * 0.6),
    };
  },
  biped(g) {
    const legs = runners(g);
    box(g, ink, 0, 1.3, 0, 0.78, 0.28, 0.52, 0.1);
    cyl(g, metal, 0, 1.46, 0, 0.3, 0.12);
    return { deck: 1.46, stride: (t) => run(legs, wave(t)) };
  },
  treads(g) {
    const wheels = crawlers(g);
    box(g, ink, 0, 0.5, 0, 1.1, 0.4, 1.4, 0.1);
    box(g, paint, 0, 0.68, 0, 1.62, 0.09, 1.7, 0.03);
    return {
      deck: 0.7,
      stride(t) {
        for (const w of wheels) w.rotation.x = t * 4 * Math.PI;
      },
    };
  },
  hover(g) {
    const flames = [];
    box(g, ink, 0, 0.2, 0, 0.9, 0.24, 1, 0.08);
    for (const j of sides)
      for (const k of sides) {
        flames.push(thruster(g, j * 0.74, k * 0.6, 0.74));
        box(g, metal, j * 0.4, 0.22, k * 0.4, 0.5, 0.1, 0.16, 0.03).rotation.y =
          -j * k * 0.7;
      }
    return {
      deck: 0.3,
      lift: 0.52,
      stride(t) {
        for (const flame of flames)
          flame.scale.y = 1 + wave(t) * 0.5 + Math.sin(t * Math.PI) ** 2 * 0.9;
      },
    };
  },
  "heavy-biped"(g) {
    const legs = sides.map((j) => strut(g, j));
    cyl(g, metal, 0, 1.1, 0, 0.28, 1.4, "x");
    cyl(g, ink, 0, 1.24, 0, 0.52, 0.3, "y", 12);
    return { deck: 1.34, stride: (t) => march(legs, wave(t)) };
  },
};

// The frame shows its works until something is bolted over them.
const armors = {
  none(g, { wide, tall, deep }) {
    box(g, ink, 0, tall / 2, -0.02, wide * 0.7, tall * 0.86, deep * 0.76, 0.06);
    for (const j of sides) {
      for (const k of sides)
        box(
          g,
          paint,
          j * (wide / 2 - 0.06),
          tall / 2,
          k * (deep / 2 - 0.06),
          0.12,
          tall,
          0.12,
          0.03,
        );
      for (const y of [0.06, tall - 0.02])
        box(g, paint, j * (wide / 2 - 0.06), y, 0, 0.12, 0.11, deep, 0.03);
      cyl(
        g,
        brass,
        j * wide * 0.37,
        tall * 0.45,
        0,
        tall * 0.17,
        deep * 0.62,
        "z",
        16,
      );
      box(
        g,
        cyan,
        j * wide * 0.37,
        tall * 0.45,
        0,
        tall * 0.36,
        tall * 0.36,
        0.09,
      );
    }
    for (const k of sides)
      box(
        g,
        paint,
        0,
        tall - 0.02,
        k * (deep / 2 - 0.06),
        wide,
        0.11,
        0.12,
        0.03,
      );
    for (let i = -1; i <= 1; i++)
      box(
        g,
        i ? metal : cyan,
        i * wide * 0.17,
        tall * 0.5,
        deep * 0.37,
        wide * 0.11,
        tall * 0.42,
        0.05,
        0.015,
      );
    return 0;
  },
  light(g, { wide, tall, deep }) {
    box(g, paint, 0, tall / 2, 0, wide, tall, deep, 0.1);
    box(g, ink, 0, tall * 0.16, 0, wide * 1.02, tall * 0.14, deep * 1.02, 0.03);
    // A chest plate and a panel on either flank.
    const chest = group(g, 0, tall * 0.58, deep / 2 + 0.03);
    chest.rotation.x = -0.12;
    box(chest, plate, 0, 0, 0, wide * 0.72, tall * 0.62, 0.09, 0.035);
    box(chest, trim, 0, tall * 0.02, 0.05, wide * 0.5, tall * 0.26, 0.04, 0.02);
    for (let i = -1; i <= 1; i++)
      box(
        chest,
        cyan,
        i * wide * 0.13,
        tall * 0.02,
        0.075,
        wide * 0.07,
        tall * 0.12,
        0.02,
      );
    for (const j of sides) {
      box(
        g,
        plate,
        j * (wide / 2 + 0.01),
        tall * 0.58,
        -0.04,
        0.08,
        tall * 0.52,
        deep * 0.66,
        0.03,
      );
      for (const k of sides)
        cyl(
          g,
          metal,
          j * (wide / 2 + 0.06),
          tall * 0.58,
          k * deep * 0.24 - 0.04,
          0.04,
          0.03,
          "x",
          6,
        );
    }
    return 0.05;
  },
  heavy(g, { wide, tall, deep }) {
    box(g, trim, 0, tall / 2, 0, wide, tall, deep, 0.08);
    // A sloped front, thick shoulders and a skirt that hangs over the drive.
    const z = deep / 2;
    shell(g, paint, 0, 0, 0, wide * 0.8, [
      [z - 0.06, -0.06],
      [z - 0.06, tall],
      [z + 0.04, tall],
      [z + 0.27, tall * 0.4],
      [z + 0.13, -0.06],
    ]);
    const nose = group(g, 0, tall * 0.7, z + 0.2);
    nose.rotation.x = -0.36;
    box(nose, ink, 0, 0, 0, wide * 0.56, tall * 0.24, 0.07, 0.02);
    box(nose, cyan, 0, 0, 0.035, wide * 0.46, tall * 0.08, 0.02);
    for (const j of sides) {
      const x = j * (wide / 2 + 0.09);
      shell(g, paint, x, 0, 0, 0.2, [
        [-z - 0.04, tall * 0.1],
        [-z - 0.04, tall * 0.86],
        [-z * 0.6, tall * 1.18],
        [z * 0.5, tall * 1.18],
        [z + 0.1, tall * 0.7],
        [z * 0.8, tall * 0.02],
      ]);
      box(
        g,
        plate,
        j * (wide / 2 + 0.22),
        tall * 0.72,
        -0.02,
        0.05,
        tall * 0.17,
        deep * 0.82,
        0.02,
      );
      for (const k of [-1, 0, 1])
        cyl(
          g,
          silver,
          j * (wide / 2 + 0.22),
          tall * 0.36,
          k * deep * 0.27,
          0.055,
          0.04,
          "x",
          6,
        );
    }
    box(g, ink, 0, tall + 0.03, -deep * 0.1, wide * 0.8, 0.08, deep * 0.7);
    return 0.2;
  },
};

// A size is known by its face too: one big lens, two eyes or a long slit.
const faces = {
  small(g) {
    box(g, paint, 0, 0, 0, 0.8, 0.62, 0.66, 0.16);
    cyl(g, ink, 0, 0, 0.32, 0.28, 0.14, "z", 24);
    cyl(g, plate, 0, 0, 0.37, 0.24, 0.08, "z", 24);
    cyl(g, ink, 0, 0, 0.4, 0.2, 0.06, "z", 24);
    cyl(g, cyan, 0, 0, 0.43, 0.13, 0.04, "z", 24);
    return 0.62;
  },
  medium(g) {
    box(g, paint, 0, 0, 0, 0.98, 0.62, 0.72, 0.14);
    box(g, ink, 0, 0.01, 0.3, 0.86, 0.4, 0.2, 0.08);
    for (const j of sides)
      box(g, cyan, j * 0.2, 0.02, 0.4, 0.14, 0.24, 0.04, 0.02);
    return 0.62;
  },
  large(g) {
    box(g, paint, 0, 0, 0, 1.12, 0.52, 0.8, 0.1);
    box(g, trim, 0, 0.2, 0.06, 1.18, 0.16, 0.84, 0.05);
    box(g, ink, 0, -0.02, 0.36, 0.98, 0.22, 0.14, 0.05);
    box(g, cyan, 0, -0.02, 0.43, 0.78, 0.075, 0.03);
    box(g, metal, 0, -0.19, 0.4, 0.4, 0.06, 0.05);
    return 0.52;
  },
};
function headOn(body, { size, armor }, top) {
  cyl(body, ink, 0, top + 0.04, 0, 0.2, 0.2);
  const head = group(body, 0, 0, 0.06);
  const tall = faces[size](head);
  head.position.y = top + 0.1 + tall / 2;
  for (const j of sides) {
    const x = j * { small: 0.42, medium: 0.51, large: 0.58 }[size];
    cyl(head, plate, x, 0, 0, 0.15, 0.08, "x", 20);
    cyl(head, ink, x + j * 0.04, 0, 0, 0.08, 0.03, "x", 12);
  }
  if (armor === "heavy")
    box(head, plate, 0, tall / 2 + 0.01, 0.12, 0.9, 0.1, 0.86, 0.03);
  else {
    cyl(head, ink, -0.26, tall / 2 + 0.14, -0.14, 0.028, 0.32, "y", 8);
    cyl(head, paint, -0.26, tall / 2 + 0.32, -0.14, 0.065, 0.11, "y", 12);
  }
  return { head, top: head.position.y + tall / 2 };
}

// The hand on its right holds what is in use. The rack on its left holds the
// other of its two pieces of gear, muzzle up.
function handOn(body, { arm: size, tall }, x, item, tool) {
  const arm = group(body, x, tall * 0.74, 0.04);
  arm.scale.setScalar(size);
  cyl(arm, ink, 0, 0, 0, 0.24, 0.2, "x", 16);
  cyl(arm, paint, 0.09, 0, 0, 0.17, 0.08, "x", 16);
  link(arm, 0.14, 0, 0.32, -0.42);
  link(arm, 0.32, -0.42, 0.54, 0.02);
  joint(arm, 0.32, -0.42, 0.18);
  wrist(arm, item, tool, 0.56, 0.26, 0.1);
  return arm;
}
function rackOn(body, { arm: size, tall }, x, stowed) {
  const rack = group(body, -x, tall * 0.62, -0.1);
  rack.scale.setScalar(size);
  box(rack, ink, -0.08, 0, 0, 0.2, 0.42, 0.5, 0.05);
  box(rack, metal, -0.2, -0.1, 0, 0.14, 0.1, 0.56, 0.03);
  for (const k of sides)
    box(rack, gold, -0.22, 0.02, k * 0.24, 0.24, 0.16, 0.07, 0.02);
  if (!stowed) return;
  rack.add(stowed);
  stowed.position.set(-0.28, 0.16, 0);
  stowed.rotation.set(-0.16, 0, 1.45);
  stowed.scale.setScalar(0.6);
}

// How high the top of a head may be. The rest is up to the antenna.
const tallest = 3.05;

export function customBot(
  root,
  item,
  tool,
  { motion, size, armor, stowed, jetpack },
) {
  const frame = frames[size];
  const { scale, wide, tall, deep } = frame;
  // The drive swings under the body. A hover drive carries both off the floor.
  const chassis = group(root),
    under = group(chassis);
  under.scale.setScalar(scale);
  const { deck, lift = 0, stride, special } = drives[motion](under);
  const body = group(chassis, 0, deck * scale);
  box(body, ink, 0, 0, 0, wide * 0.94, 0.12, deep * 0.94, 0.04);
  const bulge = armors[armor](group(body, 0, 0.05), frame);
  const back = -deep / 2;
  box(body, ink, 0, tall * 0.55, back, wide * 0.56, tall * 0.5, 0.1, 0.03);
  for (let i = -1; i <= 1; i++)
    box(
      body,
      metal,
      0,
      tall * (0.55 + i * 0.14),
      back - 0.05,
      wide * 0.46,
      tall * 0.06,
      0.04,
    );
  const { head, top } = headOn(body, { size, armor }, tall + 0.05);
  // The health bar hangs just above. A tall build is drawn a little smaller.
  chassis.scale.setScalar(Math.min(1, tallest / (body.position.y + top)));
  const side = wide / 2 + bulge + 0.08;
  const arm = handOn(body, frame, side, item, tool);
  rackOn(body, frame, side, stowed);
  if (jetpack) attachJetpack(body, [tall * 0.6, back - 0.26, wide * 0.56]);
  const walks = !["wheels", "rover", "treads", "hover"].includes(motion);
  root.userData.stride = (t) => {
    const move = wave(t);
    stride(t);
    if (lift) {
      const go = Math.sin(t * Math.PI) ** 2;
      chassis.position.y = lift + move * 0.18;
      chassis.rotation.x = go * 0.26;
    } else if (walks) {
      body.rotation.y = move * 0.08;
      body.position.y = deck * scale - Math.abs(move) * 0.05;
    } else body.rotation.x = move * 0.03;
    head.rotation.y = -move * 0.12;
    head.rotation.z = move * 0.05;
    arm.rotation.x = -move * 0.14;
  };
  root.userData.stride(0);
  if (special) root.userData.special = special;
  return root;
}
