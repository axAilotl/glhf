import { WIDTH, HEIGHT, atFloor, floorOf, CONNECTORS } from "./board.js";
import { isRumble } from "./modes/scenarios.js";
import { themes, isTheme } from "./themes.js";

// Render the starting deck from a listing without loading a replay or WebGL.
const ink = "#313743";
// A gallery tab can be older than the theme of a newly published board.
const unknown = ["#e2e1da", "#8b9097", "#53585f"];

export function previewBoard(canvas, board, level) {
  const ctx = canvas.getContext("2d");
  function polygon(color, ...points) {
    ctx.beginPath();
    for (let i = 0; i < points.length; i += 2)
      ctx.lineTo(points[i], points[i + 1]);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
  drawBoard(
    board,
    (s, x, y) => ctx.setTransform(s, 0, 0, s, x, y),
    polygon,
    level,
  );
}

// Emit only projected coordinates and palette colors. The 520 × 284 fragment
// can be placed on the social card without including any user-supplied XML.
export function boardArt(board) {
  let svg = "",
    scale,
    left,
    top;
  function place(s, x, y) {
    scale = s;
    left = x;
    top = y;
  }
  function polygon(color, ...points) {
    if (!color) return;
    for (let i = 0; i < points.length; i++) {
      const p = (i % 2 ? top : left) + points[i] * scale;
      points[i] = Math.round(p * 100) / 100;
    }
    svg += `<path fill="${color}" d="M${points.join(" ")}Z"/>`;
  }
  drawBoard(board, place, polygon);
  return svg;
}

function drawBoard(board, place, polygon, level = floorOf(board.start)) {
  const tileId = String,
    w = board.width ?? WIDTH,
    h = board.height ?? HEIGHT,
    scale = (WIDTH + HEIGHT) / (w + h);
  const [floor, wall, side] = isTheme(board.theme)
    ? themes[board.theme].preview
    : unknown;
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
  for (const p of board.rubble ?? []) cells.set(tileId(p), "rubble");
  for (const { at } of board.belts ?? []) cells.set(tileId(at), "belt");
  for (const [team, ramps] of Object.entries(board.teamRamps ?? {}))
    for (const p of ramps) cells.set(tileId(atFloor(p, level)), "ramp" + team);
  for (const p of board.spawns.slice(0, board.count))
    cells.set(tileId(p), "picket");
  if (board.mode) {
    for (const zone of board.zones)
      for (const p of zone.tiles) cells.set(tileId(p), "zone");
    // Two sides stand apart by their figures. In a rumble everybody is a robot.
    for (const [side, pads] of Object.entries(board.pads))
      for (const p of pads)
        cells.set(
          tileId(p),
          side === "A" || isRumble(board.mode) ? "start" : "picket",
        );
    for (const p of board.bus) cells.set(tileId(p), "dock");
    for (const p of Object.values(board.chutes)) cells.set(tileId(p), "dock");
    for (const p of Object.values(board.flags))
      cells.set(tileId(p), "packageAt");
  }
  if (board.mode === "drill") {
    for (const p of board.fence) cells.set(tileId(p), "fence");
    cells.set(tileId(board.gate), "gate");
    cells.set(tileId(board.keyAt), "packageAt");
    for (const p of board.plates) cells.set(tileId(p), "zone");
  }
  if (board.mode === "flights") {
    for (const g of board.gates)
      for (const p of g.tiles) cells.set(tileId(p), "dock");
    for (const p of board.displays) cells.set(tileId(p), "lift");
    for (const p of board.customs) cells.set(tileId(p), "zone");
    for (const p of Object.values(board.depots))
      cells.set(tileId(p), "packageAt");
  }
  if (!board.mode || board.mode === "escort" || board.mode === "drill")
    for (const key of ["start", "dock", "packageAt"])
      cells.set(tileId(board[key]), key);

  const colors = {
    zone: "#f9be18",
    start: "#ff5c14",
    packageAt: "#ffd122",
    dock: "#08c889",
    workers: "#ffce3b",
    picket: "#e84252",
    dronesAt: "#20bea9",
    lift: "#9f8ceb",
    belt: "#8fa3b5",
    rampA: "#0082dc",
    rampB: "#e84627",
    repairs: "#06c681",
    ammoAt: "#fd71ac",
    boxesAt: "#4997ff",
    boosts: "#fbab29",
  };
  // A footprint projects to a 40 × 19 diamond. Paint back-to-front.
  function block(size, base, height, top, left, right) {
    const y = -base,
      z = y - height,
      depth = 0.475 * size;
    polygon(left, -size, y, 0, y + depth, 0, z + depth, -size, z);
    polygon(right, 0, y + depth, size, y, size, z, 0, z + depth);
    polygon(top, -size, z, 0, z - depth, size, z, 0, z + depth);
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const cell = cells.get(tileId(atFloor([x, y], level)));
      if (cell === "voids") continue;
      place(scale, (h + x - y) * 20 * scale, 32 + (x + y) * 9.5 * scale);
      block(20, 0, 8, floor, "#5e6264", ink);
      if ((x + y) % 2) block(20, 8, 0, "#191a1813");
      if (cell === "walls") {
        block(19.5, 8, 20, wall, side, side);
        polygon("#080d2944", 0, -18.7, 19.5, -28, 19.5, -8, 0, 1.3);
      } else if (cell === "fence" || cell === "gate") {
        block(
          16,
          8,
          10,
          cell === "gate" ? "#f27830" : "#aebbc4",
          "#687683",
          ink,
        );
      } else if (cell === "crates" || cell === "packageAt") {
        block(15, 8, 16, colors[cell] || "#ed9b4b", "#cd7736", "#a65722");
        polygon("#fff2b4", -9, -27, -5, -29, 10, -22, 6, -20);
      } else if (cell === "rubble") {
        block(17, 8, 3, "#8f8577", "#57514a", "#57514a");
        block(9, 11, 6, "#b0a594", "#7d7468", "#6f675d");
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
