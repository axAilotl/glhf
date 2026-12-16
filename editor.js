import {
  Bot,
  RobotVacuum,
  Package,
  Flag,
  Square,
  BrickWall,
  SquareDashed,
  Box,
  PackageOpen,
  HeartPulse,
  Boxes,
  Zap,
  HardHat,
  Megaphone,
  Undo2,
  Redo2,
  Route,
  Dices,
  Check,
  TriangleAlert,
  Save,
  CopyPlus,
  Share2,
  Elevator,
  StairsArrowUpRight,
  TriangleRight,
  WavesLadder,
  Layers,
  LayersPlus,
  LayersMinus,
} from "lucide";
import {
  WIDTH,
  HEIGHT,
  ANCHORS,
  LAYERS,
  MAP_FIELDS,
  MAX_SPAWNS,
  MAX_DRONES,
  distance,
  CONNECTORS,
  floorOf,
  atFloor,
  same,
  maps,
  stages,
  preset,
  validateMap,
  path,
} from "./board.js";
import { tierFor, tiers } from "./patrol.js";
import { icon, show, modal } from "./ui.js";
import { mapThemes } from "./shared-map.js";
import { generateMission } from "./mission-generator.js";
import "./editor.css";

const palette = {
  walls: [
    "Wall",
    BrickWall,
    "A portal can cross one wall. Double it to stop jumps.",
  ],
  crates: [
    "Crate",
    Box,
    "A breakable shortcut. The main route must stay open.",
  ],
  voids: ["Void", SquareDashed, "Remove the floor to carve out a gap."],
  floor: ["Erase", Square, "Restore a walkable tile or remove an item."],
  start: ["Robot", Bot, "Move the starting position."],
  packageAt: ["Parcel", Package, "Move the parcel onto a free tile."],
  dock: ["Dock", Flag, "Choose where to deliver the parcel."],
  workers: [
    "Worker",
    HardHat,
    "Place up to four workers for optional rescues.",
  ],
  boxesAt: [
    "Disguise",
    PackageOpen,
    "Up to two boxes, at least 6 tiles from the robot.",
  ],
  repairs: [
    "Repair",
    HeartPulse,
    "Restore health. Keep 3 tiles from the robot.",
  ],
  ammoAt: ["Ammo", Boxes, "Restock your tool. Keep 3 tiles from the robot."],
  boosts: ["Boost", Zap, "Grant extra movement. Keep 3 tiles from the robot."],
  elevators: [
    "Elevator",
    Elevator,
    "Connect both levels here. All robots can ride.",
  ],
  ramps: [
    "Ramp",
    TriangleRight,
    "A sloped passage between levels for every robot.",
  ],
  stairs: [
    "Stairs",
    StairsArrowUpRight,
    "A shortcut for walkers and tracked robots.",
  ],
  ladders: [
    "Ladder",
    WavesLadder,
    "A climbing shortcut. Tracked robots cannot climb.",
  ],
  dronesAt: [
    "Service bot",
    RobotVacuum,
    "Neutral service bots wander on their own. Keep 3 tiles from the start.",
  ],
  spawns: [
    "Picketer",
    Megaphone,
    "Place spawns in order, at least 7 tiles from the robot.",
  ],
};
const symbols = Object.fromEntries(
  Object.entries(palette).map(([key, [, component]]) => [key, icon(component)]),
);
const tileName = (type) => (type === "floor" ? "Floor" : palette[type][0]);

function tileIndex(board) {
  const tiles = new Map();
  for (const key of MAP_FIELDS) {
    const pts = ANCHORS.includes(key) ? [board[key]] : (board[key] ?? []);
    pts.forEach((p, i) => {
      tiles.set(String(p), { key, i });
      if (CONNECTORS.includes(key))
        tiles.set(String(atFloor(p, 1)), { key, i });
    });
  }
  return tiles;
}

// Use the editor palette for both the full preview and saved-map thumbnails.
export function mapPreview(board, compact = false, floor = 0) {
  const tiles = tileIndex(board);
  const cells = Array.from({ length: WIDTH * HEIGHT }, (_, n) => {
    const { key, i } = tiles.get(
      atFloor([n % WIDTH, Math.floor(n / WIDTH)], floor).toString(),
    ) ?? { key: "floor" };
    const spawn = key === "spawns";
    const tier = spawn
      ? ' data-tier="' +
        tierFor(i, board.difficulty) +
        '"' +
        (i >= board.count ? ' class="inactive"' : "")
      : "";
    return `<span data-kind="${key}"${tier}>${compact || key === "floor" ? "" : symbols[key]}</span>`;
  });
  return `<span class="map-grid map-preview${compact ? " miniature" : ""}" role="img" aria-label="Map preview · Level ${floor}" data-theme="${board.theme}" style="--columns:${WIDTH}">${cells.join("")}</span>`;
}

function route(board) {
  const blocked = [
    ...board.walls,
    ...board.voids,
    ...board.crates,
    ...board.workers,
  ];
  return [
    ...path(board.start, board.packageAt, blocked, board),
    ...path(board.packageAt, board.dock, blocked, board),
  ];
}

function toolbar() {
  return `
 <div class="map-editor">
 <form class="map-generator" aria-label="Map generator">
 <label>Theme<select id="map-theme">${Object.entries(mapThemes)
   .map(([id, theme]) => `<option value="${id}">${theme}</option>`)
   .join("")}</select></label>
 <label>Map height<select id="map-floors"><option value="1">1 level</option><option value="2">2 levels</option></select></label>
 <label>Density<select id="map-density"><option value="light">Light</option><option value="normal" selected>Normal</option><option value="dense">Dense</option></select></label>
 <label>Seed<input id="map-seed" type="number" inputmode="numeric" min="0" max="4294967295" step="1" required placeholder="Enter seed"></label>
 <button id="map-generate" class="outline" title="Generate a map with this seed">Use seed</button>
 <button type="button" id="map-roll" class="dark" title="Generate a map with a random seed">${icon(Dices)} Roll map</button>
 </form>
 <div class="map-options" aria-label="Stage templates">
 ${maps.map((layout, i) => `<button data-layout="${layout}" id="${i === 1 ? "extra" : "preset" + i}">${stages[layout].floors === 2 ? icon(Layers) : ""}${layout}</button>`).join("")}
 <button id="clear" title="Remove terrain, items and characters">Clear</button>
 </div>
 <div class="map-shell">
 <section class="map-table">
 <div class="row">
 <div class="map-controls floor-controls" role="group" aria-label="Edit level">
 <button data-edit-floor="0">Level 0</button>
 <button data-edit-floor="1">Level 1</button>
 <button id="add-floor" aria-label="Add level 1" title="Add an upper level">${icon(LayersPlus)} Level 1</button>
 <button id="remove-floor" aria-label="Remove level 1" title="Remove level 1 and its links">${icon(LayersMinus)}</button>
 </div>
 <div class="map-controls">
 <button id="route" aria-pressed="false">${icon(Route)} Route</button>
 <button id="undo" aria-label="Undo" title="Undo">${icon(Undo2)}</button>
 <button id="redo" aria-label="Redo" title="Redo">${icon(Redo2)}</button>
 </div></div>
 <div class="map-grid" aria-label="Map tiles" style="--columns:${WIDTH}"></div>
 <div class="map-population">
 <label>Picketers <select aria-label="Picketer count" id="population"></select></label>
 <p>Picketers activate in placement order. All service bots roam.</p>
 </div>
 </section>
 <section class="map-tools">
 <div class="row"><h3>Paint tiles</h3><small>Tap or drag</small></div>
 <div class="map-palette">
 ${Object.entries(palette)
   .map(
     ([key, [name, , description]]) =>
       `<button data-tool="${key}" data-kind="${key}" title="${description}"><i>${symbols[key]}</i><span>${name}${key === "dronesAt" ? ' <span id="drone-count"></span>' : ""}</span></button>`,
   )
   .join("")}
 </div>
 <p class="map-guide"></p>
 </section>
 </div>
 <div class="map-footer">
 <div aria-live="polite" id="validation"></div>
 <div class="map-actions">
 <input type="text" id="map-name" maxlength="60" aria-label="Map name" placeholder="Name your map">
 <button id="save-map" class="outline"></button>
 <button id="save-map-copy" class="outline" aria-label="Save as a new map" title="Save as a new map" hidden>${icon(CopyPlus)}</button>
 <button id="share-map" class="outline">${icon(Share2)} Share</button>
 <button class="primary" id="save">Use map</button>
 </div>
 </div></div>`;
}
export function openEditor(s, { title, record, store, share, use }) {
  let board = structuredClone(
    Object.fromEntries(
      [...MAP_FIELDS, "layout", "theme", "count"].map((key) => [
        key,
        s[key] ?? [],
      ]),
    ),
  );
  board.floors = s.floors ?? 1;
  let floor = floorOf(board.start),
    tool = "walls",
    preview = false,
    stroke;
  const undo = [],
    redo = [];
  show("Map editor", toolbar());
  const get = (query) => modal.querySelector(query);
  const all = (query) => modal.querySelectorAll(query);
  const root = get(".map-editor");
  const name = get("#map-name");
  const seedField = get("#map-seed");
  const floorsField = get("#map-floors");
  const densityField = get("#map-density");
  let draft = { title, record };
  function showDraft() {
    name.value = draft.title ?? "";
    seedField.value = draft.seed ?? "";
    densityField.value = draft.density ?? "normal";
    floorsField.value = board.floors;
  }
  showDraft();
  const grid = get(".map-grid");
  const cells = [];
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) {
      const b = document.createElement("button");
      b.dataset.cell = x + "," + y;
      b.tabIndex = x === 0 && y === 0 ? 0 : -1;
      grid.append(b);
      cells.push(b);
    }
  function selectTool(name) {
    tool = name;
    all("[data-tool]").forEach((b) =>
      b.setAttribute("aria-pressed", b.dataset.tool === tool),
    );
    get(".map-guide").textContent = palette[tool][2];
  }
  function draw(note, success = false) {
    const problem = validateMap(board);
    const tiles = tileIndex(board);
    const tilesInRoute = preview && !problem ? route(board) : [];
    const trace = new Set(tilesInRoute.map(String));
    const duplex = board.floors === 2;
    grid.dataset.theme = board.theme;
    grid.dataset.floor = floor;
    grid.setAttribute("aria-label", "Map tiles · Level " + floor);
    get("#map-theme").value = board.theme;
    get("#add-floor").hidden = duplex;
    get("#remove-floor").hidden = !duplex;
    for (const button of all("[data-edit-floor]")) {
      const level = Number(button.dataset.editFloor);
      button.hidden = level === 1 && !duplex;
      button.setAttribute("aria-pressed", level === floor);
      button.title = ANCHORS.filter((k) => floorOf(board[k]) === level)
        .map(tileName)
        .join(" · ");
    }
    for (const key of CONNECTORS)
      get('[data-tool="' + key + '"]').hidden = !duplex;
    if (!duplex && CONNECTORS.includes(tool)) selectTool("walls");
    for (const [n, b] of cells.entries()) {
      b.dataset.cell = atFloor(
        [n % WIDTH, Math.floor(n / WIDTH)],
        floor,
      ).toString();
      const p = b.dataset.cell;
      const { key, i } = tiles.get(p) ?? { key: "floor" };
      const spawn = key === "spawns";
      const inactive = spawn && i >= board.count;
      b.classList.toggle("inactive", inactive);
      b.classList.toggle("on-route", trace.has(p));
      const tier = spawn ? tierFor(i, s.difficulty) : null;
      if (tier) b.dataset.tier = tier;
      else delete b.dataset.tier;
      const label =
        tileName(key) +
        (spawn
          ? " " +
            (i + 1) +
            " · " +
            tiers[tier].name +
            (inactive ? " (reserve)" : "")
          : "") +
        " · " +
        p;
      if (b.title === label) continue;
      b.title = label;
      b.setAttribute("aria-label", label);
      b.dataset.kind = key;
      b.innerHTML = spawn ? String(i + 1) : key === "floor" ? "" : symbols[key];
    }
    all("[data-layout]").forEach((b) =>
      b.setAttribute("aria-pressed", board.layout === b.dataset.layout),
    );
    get("#route").setAttribute("aria-pressed", preview);
    get("#undo").disabled = !undo.length;
    get("#redo").disabled = !redo.length;
    get("#drone-count").textContent = board.dronesAt.length + "/" + MAX_DRONES;
    const population = get("#population");
    if (population.options.length !== board.spawns.length + 1)
      population.replaceChildren(
        ...Array.from(
          { length: board.spawns.length + 1 },
          (_, n) => new Option(n, n),
        ),
      );
    population.value = String(board.count);
    get("#save-map").innerHTML =
      icon(Save) + (draft.record ? " Update map" : " Save map");
    get("#save-map-copy").hidden = !draft.record;
    for (const button of all(".map-actions button"))
      button.disabled = !!problem;
    const status = get("#validation");
    status.classList.toggle("invalid", !!problem || (!!note && !success));
    status.innerHTML = icon(
      status.classList.contains("invalid") ? TriangleAlert : Check,
    );
    status.append(
      (!success && note) ||
        problem ||
        note ||
        (preview
          ? "All-robot route · " + tilesInRoute.length + " steps"
          : "Parcel and dock reachable"),
    );
  }
  // Edits within one draft share its latest save record. Each roll starts
  // a separate draft, so saving it cannot update the previous map.
  function snapshot() {
    draft.title = name.value;
    return { board: structuredClone(board), floor, draft };
  }
  function remember() {
    undo.push(snapshot());
    if (undo.length > 50) undo.shift();
    redo.length = 0;
  }
  function rewind(from, to) {
    if (!from.length) return;
    to.push(snapshot());
    ({ board, floor, draft } = from.pop());
    showDraft();
    draw();
  }
  function paint(cell) {
    if (!cell || !stroke || stroke.visited.has(cell)) return;
    stroke.visited.add(cell);
    const p = cell.dataset.cell.split(",").map(Number);
    const previous = cell.dataset.kind;
    const key = stroke.brush;
    if (previous === key) return;
    if (ANCHORS.includes(previous)) {
      draw(
        "Move the " + tileName(previous).toLowerCase() + " with its own tool.",
      );
      return;
    }
    if (CONNECTORS.includes(key)) {
      const other = atFloor(p, 1 - floor);
      const occupied = tileIndex(board).get(String(other));
      if (occupied && !CONNECTORS.includes(occupied.key)) {
        draw(
          "Clear the " +
            tileName(occupied.key).toLowerCase() +
            " on level " +
            (1 - floor) +
            " first.",
        );
        return;
      }
    }
    const capacity = board.floors === 2 ? MAX_SPAWNS : 12;
    if (key === "spawns" && board.spawns.length >= capacity) {
      draw("This map already has " + capacity + " picketers.");
      return;
    }
    if (key === "dronesAt") {
      if (board.dronesAt.length >= MAX_DRONES) {
        draw("This map already has " + MAX_DRONES + " service bots.");
        return;
      }
      if (distance(board.start, p) < 3) {
        draw("Keep service bots at least 3 tiles from the robot.");
        return;
      }
    }
    if (!stroke.changed) remember();
    stroke.changed = true;
    board.layout = "Custom";
    // A link occupies one landing on each level but is stored only once.
    if (previous !== "floor") {
      const old = CONNECTORS.includes(previous) ? atFloor(p, 0) : p;
      board[previous] = board[previous].filter((q) => !same(old, q));
    }
    if (ANCHORS.includes(key)) board[key] = p;
    else if (key !== "floor") {
      if (key === "spawns" && board.count === board.spawns.length)
        board.count++;
      board[key].push(CONNECTORS.includes(key) ? atFloor(p, 0) : p);
    }
    board.count = Math.min(board.count, board.spawns.length, capacity);
    draw();
  }
  function begin(cell, erase) {
    stroke = {
      last: cell,
      visited: new Set(),
      changed: false,
      brush:
        erase || (!ANCHORS.includes(tool) && cell.dataset.kind === tool)
          ? "floor"
          : tool,
    };
    paint(cell);
  }
  function tileAt(x, y) {
    return document.elementFromPoint(x, y)?.closest("[data-cell]");
  }
  grid.oncontextmenu = (e) => e.preventDefault();
  grid.onpointerdown = (e) => {
    const cell = e.target.closest("[data-cell]");
    if (!cell || !e.isPrimary || ![0, 2].includes(e.button)) return;
    e.preventDefault();
    grid.setPointerCapture(e.pointerId);
    begin(cell, e.button === 2);
  };
  grid.onpointermove = (e) => {
    if (!stroke || !e.isPrimary || ANCHORS.includes(stroke.brush)) return;
    const next = tileAt(e.clientX, e.clientY);
    if (!next || next === stroke.last) return;
    // A fast drag can skip several cells between pointer events.
    const [x, y] = stroke.last.dataset.cell.split(",").map(Number);
    const [toX, toY] = next.dataset.cell.split(",").map(Number);
    const steps = Math.max(Math.abs(toX - x), Math.abs(toY - y));
    for (let i = 1; i <= steps; i++) {
      const col = Math.round(x + ((toX - x) * i) / steps);
      const row = Math.round(y + ((toY - y) * i) / steps);
      paint(cells[row * WIDTH + col]);
    }
    stroke.last = next;
  };
  grid.onlostpointercapture = () => (stroke = null);
  grid.onclick = (e) => {
    if (e.detail === 0 && e.target.dataset.cell) {
      begin(e.target, false);
      stroke = null;
    }
  };
  grid.onkeydown = (e) => {
    const idx = cells.indexOf(e.target);
    const step = {
      ArrowDown: WIDTH,
      ArrowUp: -WIDTH,
      ArrowLeft: -1,
      ArrowRight: 1,
    }[e.key];
    if (
      !step ||
      idx < 0 ||
      !cells[idx + step] ||
      (Math.abs(step) === 1 &&
        Math.floor(idx / WIDTH) !== Math.floor((idx + step) / WIDTH))
    )
      return;
    e.preventDefault();
    cells[idx].tabIndex = -1;
    cells[idx + step].tabIndex = 0;
    cells[idx + step].focus();
  };
  root.onkeydown = (e) => {
    if (e.target === name || e.target === seedField) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      get(e.shiftKey ? "#redo" : "#undo")?.click();
    }
  };
  all("[data-tool]").forEach(
    (b) => (b.onclick = () => selectTool(b.dataset.tool)),
  );
  for (const button of all("[data-edit-floor]")) {
    button.onclick = () => {
      floor = Number(button.dataset.editFloor);
      draw();
    };
  }
  get("#map-theme").onchange = (e) => {
    remember();
    board.theme = e.target.value;
    board.layout = "Custom";
    draw();
  };
  get("#add-floor").onclick = () => {
    remember();
    floor = 1;
    board.floors = 2;
    floorsField.value = board.floors;
    board.layout = "Custom";
    selectTool("elevators");
    draw();
  };
  get("#remove-floor").onclick = () => {
    const anchor = ANCHORS.find((key) => floorOf(board[key]) === 1);
    if (anchor) {
      draw("Move the " + tileName(anchor).toLowerCase() + " to level 0 first.");
      return;
    }
    if (board.spawns.filter((p) => !floorOf(p)).length > 12) {
      draw("Keep at most 12 picketers on level 0 first.");
      return;
    }
    remember();
    for (const key of LAYERS)
      board[key] = CONNECTORS.includes(key)
        ? []
        : board[key].filter((p) => !floorOf(p));
    board.count = Math.min(board.count, board.spawns.length);
    board.floors = 1;
    floorsField.value = board.floors;
    board.layout = "Custom";
    floor = 0;
    draw("Level 1 removed. Undo to restore it.", true);
  };
  function replaceBoard(stage, nextDraft) {
    remember();
    const count = board.spawns.length ? board.count : s.count;
    board = { ...stage, count: Math.min(stage.spawns.length, count) };
    floor = floorOf(board.start);
    if (nextDraft || draft.seed !== undefined) draft = nextDraft ?? {};
    showDraft();
    draw(
      nextDraft && "Generated " + nextDraft.title + ". Undo to restore.",
      true,
    );
  }
  function generate(seed) {
    const density = densityField.value;
    try {
      const { title, ...stage } = generateMission({
        theme: board.theme,
        floors: Number(floorsField.value),
        density,
        seed,
      });
      replaceBoard(stage, { title, seed, density });
    } catch (error) {
      draw(error.message);
    }
  }
  get(".map-generator").onsubmit = (event) => {
    event.preventDefault();
    generate(seedField.valueAsNumber);
  };
  get("#map-roll").onclick = () =>
    generate(crypto.getRandomValues(new Uint32Array(1))[0]);
  for (const button of all("[data-layout]"))
    button.onclick = () => replaceBoard(preset(button.dataset.layout));
  get("#clear").onclick = () => {
    const blank = preset("Dock 01");
    for (const key of LAYERS) blank[key] = [];
    replaceBoard({ ...blank, layout: "Custom", theme: board.theme });
  };
  get("#population").onchange = (e) => {
    remember();
    board.count = Number(e.target.value);
    draw();
  };
  get("#route").onclick = () => {
    preview = !preview;
    draw();
  };
  get("#undo").onclick = () => rewind(undo, redo);
  get("#redo").onclick = () => rewind(redo, undo);
  function persist(previous) {
    try {
      draft.record = store(board, name.value, previous);
      name.value = draft.record.title;
      draw("Saved to My maps on this browser.", true);
    } catch (error) {
      draw(error.message);
    }
  }
  get("#save-map").onclick = () => persist(draft.record);
  get("#save-map-copy").onclick = () => persist(null);
  get("#share-map").onclick = () => {
    // Keep the draft, selected brush and undo stack while the link dialog is open.
    const offset = modal.scrollTop;
    share(board, name.value, () => {
      show("Map editor", "");
      get("article").append(root);
      modal.scrollTop = offset;
    });
  };
  get("#save").onclick = async () => {
    if (validateMap(board)) return;
    const applied = await use(
      draft.record ? { ...board, layout: "Custom" } : board,
      draft.record,
    );
    if (!root.isConnected) return;
    if (applied) modal.close();
    else draw("Setup changed. Save your work and reopen it from My maps.");
  };
  selectTool(tool);
  draw();
}
