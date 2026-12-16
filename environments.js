import { box, group, cyl } from "./models.js";
import { carton } from "./pieces.js";
import { themes } from "./themes.js";
import * as cyberpunk from "./environments/cyberpunk.js";
import * as space from "./environments/space.js";
import * as forest from "./environments/forest.js";
import * as lab from "./environments/lab.js";
import * as factory from "./environments/factory.js";
import * as airport from "./environments/airport.js";
export { floorDetail } from "./environments/details.js";

function burger(g, y) {
  for (const [color, r, h] of [
    [0xda7a22, 0.235, 0.08],
    [0x4e9b25, 0.257, 0.05],
    [0x61301e, 0.237, 0.1],
    [0xffb500, 0.253, 0.044],
    [0xcc3414, 0.23, 0.045],
    [0xf6a735, 0.245, 0.12],
  ]) {
    cyl(g, color, 0, y + h / 2, 0, r, h, "y", 16);
    y += h;
  }
  for (let i = -1; i <= 1; i++)
    box(g, 0xffeaae, i * 0.088, y, 0, 0.04, 0.02, 0.075);
}
function server(g, x, y) {
  box(g, 0x172539, 0, 0.584, 0, 0.86, 1.17, 0.8, 0.045);
  box(g, 0x2e4253, 0, 1.18, 0, 0.9, 0.065, 0.84, 0.024);
  for (let i = 0; i < 5; i++) {
    box(g, 0x405165, 0, 0.176 + i * 0.207, 0.409, 0.72, 0.154, 0.03);
    box(g, 0x111d2c, -0.094, 0.176 + i * 0.207, 0.434, 0.453, 0.077, 0.018);
    box(
      g,
      (i + x + y) % 3 ? 0x47ffff : 0xffb218,
      0.245,
      0.176 + i * 0.207,
      0.434,
      0.08,
      0.055,
      0.02,
    );
  }
  for (let j of [-1, 1])
    box(g, 0x47ffff, j * 0.429, 0.59, 0.29, 0.029, 1.06, 0.042);
}

function diner(g, x, y) {
  box(g, 0xe64227, 0, 0.33, 0, 0.89, 0.66, 0.84, 0.059);
  box(g, 0xffcf42, 0, 0.51, 0, 0.92, 0.104, 0.87);
  box(g, 0xfff1dc, 0, 0.687, 0, 0.982, 0.111, 0.963, 0.03);
  if ((x + y) % 2) burger(g, 0.75);
  else {
    cyl(g, 0xd12223, 0, 0.914, 0, 0.139, 0.334);
    cyl(g, 0xfff4dc, 0, 1.092, 0, 0.16, 0.033);
    cyl(g, 0xe63617, 0, 1.19, 0, 0.029, 0.22);
  }
}

function desert(g, x, y) {
  const clay = (x + y) % 2 ? 0xc77542 : 0xd9985f;
  box(g, clay, 0, 0.436, 0, 0.966, 0.872, 0.95, 0.047);
  box(g, 0xffda95, 0, 0.888, 0, 1, 0.093, 0.986, 0.022);
  if ((x * 3 + y) % 5 === 0) {
    cyl(g, 0xa84e2a, 0, 1, 0, 0.21, 0.22, "y", 10);
    cyl(g, 0x368651, 0, 1.27, 0, 0.105, 0.48, "y", 9);
    for (const side of [-1, 1]) {
      box(g, 0x368651, side * 0.13, 1.23, 0, 0.25, 0.095, 0.12, 0.038);
      cyl(g, 0x368651, side * 0.21, 1.31, 0, 0.064, 0.22, "y", 9);
    }
  } else if ((x + y) % 3) {
    for (let j of [-1, 1])
      box(g, 0x654029, j * 0.19, 0.334, 0.48, 0.33, 0.655, 0.044);
    box(g, 0x285a63, 0, 0.71, 0.55, 0.85, 0.08, 0.29).rotation.x = 0.22;
  } else {
    for (let side of [-1, 1])
      box(g, clay, side * 0.33, 1.018, 0, 0.248, 0.237, 0.918, 0.02);
  }
}

function warehouseBackdrop(world) {
  box(world, 0x93999c, 0, -0.1, 0, 24, 0.2, 24);
  box(world, 0x60676e, 0, 3, -7, 24, 6, 0.2);
  for (let i = -9; i < 10; i++) box(world, 0x444e56, i, 3, -6.86, 0.08, 6, 0.1);
  box(world, 0x232931, 0, 1.6, -6.6, 4, 3.2, 0.3);
  for (let i = 0; i < 12; i++)
    box(world, 0xb8bdba, 0, 1.7 + i * 0.13, -6.4, 3.65, 0.11, 0.16);
  for (let j of [-1, 1]) {
    box(world, 0xffb322, 1.6 * j, 0.01, 0, 0.12, 0.02, 14);
    for (let z = -5; z <= 6; z += 2) {
      for (let x of [2.6, 4.6])
        box(world, 0x263d50, x * j, 2.5, z, 0.13, 5, 0.13);
      for (let y = 0; y < 5; y += 1.5) {
        box(world, 0xf46719, j * 3.6, y + 0.1, z, 2.19, 0.18, 2);
        for (let i = 0; i < 2; i++)
          for (let k = 0; k < 2; k++)
            carton(world, j * (3 + i), y + 0.2, z - 0.45 + k * 0.91, 0.86);
      }
    }
  }
  for (let x = -8; x <= 8; x += 2)
    box(world, 0xbfc9ce, x, 5.4, 0, 0.14, 0.24, 16);
  for (let z = -6; z <= 6; z += 3)
    box(world, 0xffffff, 0, 5.2, z, 2.1, 0.09, 0.49);
  carton(world, 1.18, 0, -1);
  carton(world, 1.92, 0, -1);
  carton(world, 1.55, 0.72, -1);
}

function serverBackdrop(world) {
  for (const j of [-1, 1])
    box(world, 0x47ffff, j * 1.38, 0.012, 0, 0.058, 0.02, 22);
}

function desertBackdrop(world) {
  for (let i = 0; i < 4; i++)
    box(world, 0xb37543, i * 2 - 4, 1, -10, 2, 3 + (i % 2), 1);
}

function dinerBackdrop(world) {
  const logo = group(world, 0.88, 0.01, -2);
  logo.scale.setScalar(5);
  burger(logo, 0);
  for (let i = -6; i <= 6; i++)
    box(world, i % 2 ? 0xfff5dd : 0xf44024, i * 0.66, 3, -4, 0.66, 1.4, 1);
}

function leaves(g, x, y, z) {
  for (let i = 0; i < 5; i++) {
    const a = i * 2.4,
      tilt = i * 0.16;
    const leaf = box(
      g,
      i % 2 ? 0x43a462 : 0x1c774e,
      x + Math.sin(a) * tilt * 0.17,
      y,
      z + Math.cos(a) * tilt * 0.17,
      0.094,
      0.325,
      0.091,
      0.038,
    );
    leaf.rotation.order = "YXZ";
    leaf.rotation.y = a;
    leaf.rotation.x = tilt;
  }
}

function office(g, x, y) {
  if ((x + y * 3) % 4 === 0) {
    // File cabinet with color-coded handles and a succulent.
    box(g, 0x134c52, 0, 0.469, 0, 0.8, 0.937, 0.758, 0.041);
    for (let i = 0; i < 3; i++) {
      box(g, 0x30797a, 0, 0.176 + i * 0.286, 0.382, 0.749, 0.249, 0.068);
      box(
        g,
        i === 2 ? 0xfcb43e : 0xf3edcc,
        0,
        0.207 + i * 0.286,
        0.429,
        0.3,
        0.069,
        0.038,
      );
    }
    cyl(g, 0xce603f, -0.175, 1.021, 0, 0.132, 0.2, "y", 9);
    leaves(g, -0.175, 1.209, 0);
    box(g, 0xf6d09a, 0.155, 0.981, 0.085, 0.29, 0.08, 0.38);
    return;
  }
  const fabric = (x + y) % 2 ? 0x216b70 : 0x27546c;
  box(g, fabric, 0, 0.471, -0.385, 0.964, 0.926, 0.133, 0.028);
  box(g, 0xffbc60, 0, 0.929, -0.385, 0.965, 0.048, 0.136);
  box(g, fabric, -0.407, 0.361, 0, 0.115, 0.709, 0.835);
  box(g, 0x38444e, 0.337, 0.199, 0, 0.156, 0.398, 0.56);
  box(g, 0xe1a45e, 0, 0.431, 0.027, 0.871, 0.094, 0.69, 0.022);
  box(g, 0x18273a, -0.058, 0.64, -0.071, 0.051, 0.367, 0.08);
  box(g, 0x18273a, -0.058, 0.777, -0.068, 0.473, 0.336, 0.068, 0.02);
  box(g, 0x52e3d9, -0.058, 0.777, -0.026, 0.392, 0.247, 0.022);
  box(g, 0xe1e4d2, -0.062, 0.497, 0.222, 0.39, 0.046, 0.148);
  cyl(g, 0xd24629, 0.273, 0.561, 0.16, 0.068, 0.175, "y", 10);
  cyl(g, 0x4c2c20, 0.273, 0.652, 0.16, 0.057, 0.015, "y", 10);
  box(g, 0xffdb77, 0.302, 0.797, -0.313, 0.119, 0.14, 0.025).rotation.z = -0.15;
}

function city(g, x, y) {
  const planter = (x + y) % 3;
  if (planter) {
    box(g, 0x374859, 0, 0.227, 0, 0.889, 0.453, 0.838, 0.037);
    box(g, 0x81502d, 0, 0.287, 0, 0.924, 0.178, 0.862);
    box(g, 0xf5c483, 0, 0.47, 0, 0.961, 0.096, 0.883, 0.025);
    box(g, 0x206445, 0, 0.671, 0, 0.83, 0.35, 0.748, 0.104);
    for (const side of [-1, 1]) {
      box(
        g,
        side === 1 ? 0x4b973a : 0x71b74a,
        side * 0.173,
        0.804,
        -0.014,
        0.43,
        0.33,
        0.58,
        0.088,
      );
      box(
        g,
        planter === 1 ? 0xfc6583 : 0xffd441,
        side * 0.223,
        0.96,
        side * 0.134,
        0.098,
        0.09,
        0.098,
        0.028,
      );
    }
    return;
  }
  // A news kiosk, down to the folded papers and striped canopy.
  box(g, 0x23445c, 0, 0.505, 0, 0.849, 1, 0.662, 0.035);
  box(g, 0x152735, 0, 0.637, 0.332, 0.705, 0.384, 0.034);
  box(g, 0xe9f1e6, 0, 0.375, 0.376, 0.908, 0.07, 0.231);
  for (let i = -1; i <= 1; i++) {
    box(
      g,
      [0xdf5131, 0x4ba0bd, 0xf3b247][i + 1],
      i * 0.214,
      0.521,
      0.394,
      0.186,
      0.229,
      0.065,
    ).rotation.x = -0.29;
    box(g, 0xffedd2, i * 0.214, 0.566, 0.434, 0.139, 0.046, 0.022);
  }
  for (let i = -2; i <= 2; i++)
    box(
      g,
      i % 2 ? 0xffebe2 : 0xdc4223,
      i * 0.19,
      1.009,
      0.048,
      0.19,
      0.134,
      0.942,
    ).rotation.x = 0.18;
}

function skyline(g, theme) {
  const city = theme === "city";
  for (let i = -5; i <= 5; i++) {
    const height = city ? 2.8 + ((i * i) % 5) * 1.7 : 3.85;
    const x = i * 1.95;
    box(g, i % 2 ? 0x385b74 : 0x526781, x, height / 2, -9.6, 1.92, height, 1.2);
    if (city) {
      for (let j = 1; j < height - 0.5; j++)
        for (const side of [-1, 1])
          box(
            g,
            (j + i) % 3 ? 0x85becb : 0xffd678,
            x + side * 0.46,
            j,
            -8.986,
            0.605,
            0.556,
            0.046,
          );
    } else {
      box(g, 0x92dce0, x, 2.09, -8.976, 1.8, 2.803, 0.069);
      box(g, 0xdde8dc, x, 2.6, -8.928, 1.8, 0.094, 0.069);
    }
  }
  if (city) {
    for (const j of [-1, 1]) {
      box(g, 0x34414d, j * 1.254, 0.019, -1, 0.127, 0.039, 15);
      box(g, 0xe0b370, j * 1.062, 0.019, -1, 0.056, 0.039, 15);
      for (let z = -6; z <= 2; z += 4) {
        cyl(g, 0x1e3443, j * 1.671, 1.58, z, 0.063, 3.15, "y", 8);
        box(g, 0x1e3443, j * 1.334, 3.129, z, 0.759, 0.109, 0.16);
        box(g, 0xffebad, j * 1.102, 3.05, z, 0.41, 0.12, 0.284);
      }
    }
  } else {
    box(g, 0xcdd3ca, 0, 3.695, -1.422, 22, 0.13, 16);
    for (let z = -7; z <= 3; z += 2) {
      box(g, 0x28384b, 0, 3.565, z, 2.69, 0.12, 0.62);
      box(g, 0xffffff, 0, 3.466, z, 2.427, 0.116, 0.492);
    }
    box(g, 0xdf8240, 0, 0.019, -1, 2.48, 0.039, 15);
  }
}

// Every registered theme needs a solid one-tile prop and a setup banner.
const art = {
  warehouse: {
    prop: (g) => carton(g, 0, 0, 0, 0.89),
    backdrop: warehouseBackdrop,
  },
  server: { prop: server, backdrop: serverBackdrop },
  diner: { prop: diner, backdrop: dinerBackdrop },
  desert: { prop: desert, backdrop: desertBackdrop },
  office: { prop: office, backdrop: (g) => skyline(g, "office") },
  city: { prop: city, backdrop: (g) => skyline(g, "city") },
  cyberpunk,
  space,
  forest,
  lab,
  factory,
  airport,
};

export function prop(g, theme, x, y, deck = 0) {
  art[theme].prop(g, x, y, deck);
}

// The corridor behind a stage name: cover on both sides, then the view.
export function scenery(world, theme) {
  if (theme !== "warehouse") {
    box(world, themes[theme].floor[0], 0, -0.06, 0, 22, 0.12, 24);
    for (let z = -4; z <= 3; z++)
      for (const j of [-1, 1]) {
        const g = group(world, j * 2.7, 0, z * 1.91);
        g.rotation.y = (-j * Math.PI) / 2;
        g.scale.setScalar(2);
        prop(g, theme, z + 6, 1);
        if (theme === "desert" && z % 2 === 0)
          prop(group(g, 0, 0.94, 0), theme, 1, 0);
      }
  }
  art[theme].backdrop(world);
}
