import { box, cyl, group } from "./models.js";

const ink = 0x202638,
  white = 0xfff7db;
const purple = 0x8741cf,
  blue = 0x2877e9,
  red = 0xcc2146;
const lime = 0xabdf2c,
  yellow = 0xffb60c;

export function carton(g, x, y, z, size = 0.72) {
  box(g, 0xc2864c, x, y + size / 2, z, size, size, size, 0.02);
  box(g, 0xeac283, x, y + size / 2, z, size * 0.2, size + 0.01, size + 0.012);
  box(g, 0xfff6da, x + 0.16, y + size * 0.62, z + size / 2, 0.18, 0.12, 0.02);
}

export function breakable(g) {
  const crate = group(g);
  box(crate, 0xb45014, 0, 0.36, 0, 0.8, 0.72, 0.8, 0.025);
  for (const side of [-1, 1]) {
    for (const z of [-1, 1]) {
      box(crate, 0xf68b26, 0.373 * side, 0.36, 0.373 * z, 0.09, 0.7, 0.09);
    }
    box(crate, ink, 0, 0.37 + side * 0.308, 0, 0.85, 0.094, 0.85);
    box(crate, white, 0, 0.744, 0, 0.134, 0.043, 0.88).rotation.y = side * 0.79;
    for (const y of [0, Math.PI / 2]) {
      const face = group(crate);
      face.rotation.y = y;
      for (const j of [-1, 1])
        box(
          face,
          0xffcc50,
          0,
          0.35,
          side * 0.407,
          0.08,
          0.596,
          0.023,
        ).rotation.z = j * 0.92;
    }
  }
  return crate;
}

export function pickup(g, kind, occupied) {
  const item = group(g);
  const color =
    kind === "repair"
      ? 0x079d57
      : kind === "boost"
        ? 0xffaa00
        : kind === "ammo"
          ? 0xc92786
          : 0x1784fb;
  box(item, color, 0, 0.037, 0, 0.85, 0.074, 0.85, 0.036);
  if (occupied) return;
  if (kind === "ammo") {
    box(item, ink, 0, 0.237, 0, 0.65, 0.347, 0.54, 0.043);
    box(item, color, 0, 0.38, 0, 0.662, 0.143, 0.558, 0.032);
    for (const i of [-1, 0, 1]) {
      box(item, white, i * 0.16, 0.452, 0, 0.077, 0.015, 0.323);
      box(item, white, i * 0.16, 0.237, 0, 0.077, 0.121, 0.56);
    }
  } else if (kind === "repair") {
    box(item, 0x094c3b, 0, 0.258, 0, 0.68, 0.36, 0.55, 0.068);
    box(item, 0x04a85d, 0, 0.344, 0, 0.68, 0.23, 0.55, 0.063);
    for (const j of [0, 1])
      box(item, white, 0, 0.462, 0, 0.12, 0.026, 0.416).rotation.y =
        (j * Math.PI) / 2;
    for (const side of [-1, 1])
      box(item, white, 0.19 * side, 0.277, 0, 0.091, 0.09, 0.564);
  } else if (kind === "boost") {
    for (let i = 0; i < 2; i++)
      for (const side of [-1, 1]) {
        box(
          item,
          ink,
          side * 0.145,
          0.091,
          0.22 - i * 0.324,
          0.414,
          0.05,
          0.17,
        ).rotation.y = -side * 0.52;
        box(
          item,
          white,
          side * 0.145,
          0.133,
          0.22 - i * 0.324,
          0.37,
          0.044,
          0.103,
        ).rotation.y = -side * 0.52;
      }
    cyl(item, ink, 0, 0.189, -0.255, 0.157, 0.251, "y", 12);
    cyl(item, yellow, 0, 0.388, -0.255, 0.145, 0.214, "y", 12);
    cyl(item, ink, 0, 0.52, -0.255, 0.065, 0.05, "y", 12);
  } else {
    box(item, 0xffd396, 0, 0.21, 0, 0.5, 0.28, 0.45, 0.03);
    for (const side of [-1, 1]) {
      box(item, 0xffe1a3, side * 0.34, 0.42, 0, 0.28, 0.05, 0.45).rotation.z =
        side * 0.54;
      box(item, 0x1266de, 0.09 * side, 0.49, 0, 0.09, 0.25, 0.09).rotation.z =
        -side * 0.75;
    }
    box(item, 0x1266de, 0, 0.56, 0, 0.09, 0.36, 0.09);
  }
}

// `lost` pips next to the live ones show what a hit has just taken.
export function healthBar(g, height, hp, max, color, lost = 0) {
  const bar = group(g, 0, height, 0);
  const width = 0.82,
    step = (width - 0.04) / max;
  box(bar, ink, 0, 0, 0, width, 0.154, 0.02);
  for (let j = 0; j < max; j++) {
    box(
      bar,
      j < hp ? color : j < hp + lost ? 0xffffff : 0x4a4c56,
      (j - (max - 1) / 2) * step,
      0,
      0.017,
      step - 0.029,
      0.09,
      0.015,
    );
  }
  bar.children.forEach((pip) => {
    pip.castShadow = false;
    pip.receiveShadow = false;
  });
  return bar;
}

// Sign stripes, silhouettes and bar lengths independently communicate tier.
export function picketer(g, unit, threat, alert) {
  const person = group(g),
    body = group(person);
  const { tier } = unit;
  const coat = threat ? 0xe92319 : [purple, blue, red][tier - 1];
  const skin = [0xfdc194, 0xaa6942, 0xd19c60][tier - 1];
  const build = [0.48, 0.52, 0.68][tier - 1];
  body.rotation.y = (-unit.face * Math.PI) / 2;
  for (const side of [-1, 1]) {
    box(body, ink, side * build * 0.27, 0.105, 0.035, 0.19, 0.21, 0.29, 0.04);
    box(
      body,
      coat,
      side * (build / 2 + 0.05),
      0.446,
      0,
      0.148,
      0.39,
      0.22,
      0.05,
    );
  }
  box(body, coat, 0, 0.428, 0, build, 0.53, 0.42, 0.078);
  box(body, skin, 0, 0.802, 0, 0.49, 0.41, 0.46, 0.091);
  box(body, ink, 0, 0.835, 0.204, 0.511, 0.14, 0.1, 0.033);
  if (tier === 1) {
    box(body, 0x5c269b, 0, 0.993, 0, 0.55, 0.202, 0.53, 0.073);
    box(body, 0x46205d, 0, 0.954, 0.286, 0.55, 0.06, 0.193);
  } else if (tier === 2) {
    box(body, 0x293572, 0, 1.005, 0, 0.56, 0.215, 0.525, 0.075);
    box(body, 0x47ffff, 0, 0.843, 0.259, 0.43, 0.063, 0.025);
    for (const side of [-1, 1]) {
      cyl(body, blue, side * 0.27, 0.846, 0.024, 0.114, 0.083, "x", 10);
      box(body, 0xb4f4ff, side * 0.14, 0.451, 0.222, 0.07, 0.411, 0.026);
    }
    cyl(body, ink, -0.262, 0.891, -0.244, 0.023, 0.53);
    cyl(body, blue, -0.262, 1.166, -0.244, 0.04, 0.065);
  } else {
    box(body, ink, 0, 1.017, 0, 0.624, 0.253, 0.616, 0.102);
    box(body, red, 0, 1.104, 0, 0.164, 0.16, 0.63, 0.05);
    box(body, ink, 0, 0.405, 0, build + 0.023, 0.18, 0.44, 0.022);
    for (const side of [-1, 1])
      box(body, ink, side * 0.371, 0.626, 0, 0.203, 0.17, 0.39, 0.048);
  }
  const sign = group(person, 0.332, 1.197, 0);
  box(sign, 0x65391a, 0, -0.446, 0, 0.056, 0.87, 0.05);
  box(sign, white, 0, 0, 0, 0.602, 0.327, 0.064, 0.025);
  for (let k = 0; k < tier; k++)
    box(
      sign,
      coat,
      (k - (tier - 1) / 2) * 0.15,
      0,
      0.036,
      0.084,
      0.226,
      0.015,
    ).rotation.z = -0.35;
  if (alert || unit.stun) {
    const c = unit.stun ? 0x47ffff : 0xff3720;
    box(person, c, -0.202, 1.343, 0, 0.113, 0.219, 0.116);
    box(person, c, -0.202, 1.165, 0, 0.113, 0.076, 0.116);
  }
  const paint = threat ? 0xff4a24 : coat;
  const bar = healthBar(person, 1.6, unit.hp, unit.maxHP, paint);
  return { person, sign, bar, paint };
}

export function worker(g, hp) {
  const crew = group(g);
  cyl(crew, 0x168961, 0, 0.033, 0, 0.406, 0.06, "y", 8);
  for (const side of [-1, 1]) {
    box(crew, ink, side * 0.134, 0.199, 0.02, 0.204, 0.32, 0.274, 0.041);
    box(
      crew,
      0x126169,
      side * 0.28,
      0.535,
      0,
      0.15,
      0.399,
      0.194,
      0.039,
    ).rotation.z = side * 0.32;
  }
  box(crew, lime, 0, 0.497, 0, 0.5, 0.471, 0.406, 0.068);
  box(crew, white, 0, 0.467, 0, 0.515, 0.081, 0.418, 0.024);
  box(crew, 0xe7aa78, 0, 0.857, 0, 0.452, 0.392, 0.43, 0.085);
  for (const side of [-1, 1])
    box(crew, ink, side * 0.093, 0.865, 0.217, 0.04, 0.087, 0.023);
  cyl(crew, yellow, 0, 0.997, 0, 0.367, 0.083, "y", 12);
  cyl(crew, yellow, 0, 1.096, 0, 0.279, 0.157, "y", 12);
  box(crew, 0xffce44, 0, 1.141, 0, 0.103, 0.121, 0.55, 0.04);
  const maxHP = 4,
    paint = 0x1bf47b;
  return { crew, bar: healthBar(g, 1.37, hp, maxHP, paint), paint, maxHP };
}
