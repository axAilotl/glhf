import {
  WIDTH,
  HEIGHT,
  tileId,
  atFloor,
  floorOf,
  CONNECTORS,
} from "./board.js";

// Render the starting deck from a listing without loading a replay or WebGL.
const ink = "#313743";
const themes = {
  warehouse: ["#e4d9c8", "#aa7646", "#715036"],
  office: ["#ecece3", "#7f9baf", "#43617b"],
  server: ["#40586e", "#69e0eb", "#1c3046"],
  diner: ["#fff5dc", "#ff7854", "#ac332b"],
  city: ["#d1ded9", "#588792", "#284561"],
  desert: ["#fee5ac", "#e99150", "#995435"],
};

export function previewBoard(canvas, board) {
  const ctx = canvas.getContext("2d");
  const level = floorOf(board.start);
  const [floor, wall, side] = themes[board.theme];
  const cells = new Map();
  for (const key of [
    "voids",
    "walls",
    "crates",
    "repairs",
    "boosts",
    "boxesAt",
    "ammoAt",
    "dronesAt",
    "workers",
  ])
    for (const p of board[key]) cells.set(tileId(p), key);
  for (const key of CONNECTORS)
    for (const p of board[key]) cells.set(tileId(atFloor(p, level)), "lift");
  for (const p of board.spawns.slice(0, board.count))
    cells.set(tileId(p), "picket");
  for (const key of ["start", "dock", "packageAt"])
    cells.set(tileId(board[key]), key);

  const colors = {
    start: "#ff5c14",
    packageAt: "#ffd122",
    dock: "#08c889",
    workers: "#ffce3b",
    picket: "#e84252",
    dronesAt: "#20bea9",
    lift: "#9f8ceb",
    repairs: "#06c681",
    ammoAt: "#fd71ac",
    boxesAt: "#4997ff",
    boosts: "#fbab29",
  };
  // A footprint projects to a 40 × 19 diamond. Paint back-to-front.
  function polygon(color, ...points) {
    ctx.beginPath();
    for (let i = 0; i < points.length; i += 2)
      ctx.lineTo(points[i], points[i + 1]);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
  function block(size, base, height, top, left, right) {
    const y = -base,
      z = y - height,
      depth = 0.475 * size;
    polygon(left, -size, y, 0, y + depth, 0, z + depth, -size, z);
    polygon(right, 0, y + depth, size, y, size, z, 0, z + depth);
    polygon(top, -size, z, 0, z - depth, size, z, 0, z + depth);
  }
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) {
      const cell = cells.get(tileId(atFloor([x, y], level)));
      if (cell === "voids") continue;
      ctx.setTransform(
        1,
        0,
        0,
        1,
        HEIGHT * 20 + (x - y) * 20,
        32 + (x + y) * 9.5,
      );
      block(20, 0, 8, floor, "#5e6264", ink);
      if ((x + y) % 2) block(20, 8, 0, "#191a1813");
      if (cell === "walls") {
        block(19.5, 8, 20, wall, side, side);
        polygon("#080d2944", 0, -18.7, 19.5, -28, 19.5, -8, 0, 1.3);
      } else if (cell === "crates" || cell === "packageAt") {
        block(15, 8, 16, colors[cell] || "#ed9b4b", "#cd7736", "#a65722");
        polygon("#fff2b4", -9, -27, -5, -29, 10, -22, 6, -20);
      } else if (["picket", "workers", "start", "dronesAt"].includes(cell)) {
        const bot = cell === "start" || cell === "dronesAt";
        block(11, 8, 9, colors[cell], ink, ink);
        block(
          bot ? 11 : 8,
          19,
          bot ? 9 : 7,
          bot ? colors[cell] : "#ffe6bc",
          bot ? ink : "#d48e68",
          bot ? colors[cell] : "#b36845",
        );
        if (!bot) block(10, 26, 3, colors[cell], colors[cell], colors[cell]);
      } else if (cell) block(16, 8, 3, colors[cell], ink, ink);
    }
}
