import { matchMinutes } from "./turn-clock.js";
import {
  Trash2,
  Download,
  Upload,
  Share2,
  Save,
  Undo2,
  Dices,
  Lock,
  Pencil,
  Route,
  ArrowRight,
  Repeat2,
} from "lucide";
import { $, show, modal, safe, icon } from "./ui.js";
import {
  makeArena,
  normalizeArena,
  generator,
  newMap,
  recipes,
  themes,
  modes,
} from "./arenas.js";
import { clockVersion } from "./arena-clock.js";
import { atFloor, floorOf, same } from "./board.js";
import { groundTiles } from "./ground.js";
import { priceArena } from "./route-budget.js";
import {
  lockAt,
  lockedRooms,
  presetMap,
  roomId,
  sizeTitles,
} from "./foundry/recipes.js";
import { convertMode } from "./foundry/convert.js";
import { palette, paint, toggleRoom, cellsFor } from "./foundry/paint.js";
import { downloadMap, readMapFile } from "./map-file.js";
import "./foundry.css";

const savedKey = "glhf-arenas-1";
export function savedArenas() {
  try {
    const saved = JSON.parse(localStorage.getItem(savedKey) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}
const options = (labels) =>
  Object.entries(labels)
    .map(([k, v]) => `<option value="${k}">${safe(v)}</option>`)
    .join("");
const choices = (values) =>
  options(Object.fromEntries(values.map((v) => [v, v])));
const btn = (id, label, svg = "", kind = "") =>
  `<button id="fy-${id}" class="${kind}" title="${label}" aria-label="${label}">${svg ? icon(svg) : ""}${label}</button>`;
const select = (id, title, opts) =>
  `<label>${title}<select id="fy-${id}">${opts}</select></label>`;
const el = (id) => $("#fy-" + id);
const value = (id) => el(id).value;
function writeLibrary(records) {
  try {
    localStorage.setItem(savedKey, JSON.stringify(records));
  } catch {
    throw Error("This browser is out of storage. Download a copy instead.");
  }
}
const optionLabels = (keys, labels) =>
  options(Object.fromEntries(keys.map((k) => [k, labels[k]])));
const recipeList = Object.fromEntries(
  Object.entries(recipes).map(([k, v]) => [k, v.title]),
);
// Seeds from before the current generator still rebuild the same map.
const generators = {
  [generator]: "Current",
  4: "Version 4",
  3: "Version 3",
  2: "Original",
};

export function openFoundry(initial, onUse, onShare) {
  let b = initial ? normalizeArena(initial) : makeArena(),
    valid = b,
    analysis,
    issue;
  let floor = 0,
    tool = "inspect",
    routes = false,
    swap = false,
    zoom = false,
    seedEdited = false,
    themeEdited = false;
  let focus = [0, 0],
    history = [];
  show(
    "Map Foundry",
    `
    <div class="foundry">
      <div class="fy-config">
        ${select("recipe", "Recipe", options(recipeList))}
        ${select("mode", "Mode", "")}
        ${select("size", "Footprint", options(sizeTitles))}
        ${select("theme", "Theme", choices(themes))}
        ${select("density", "Density", choices(["light", "normal", "dense"]))}
        ${select("generator", "Generator", options(generators))}
        <label>Seed<input id="fy-seed" type="number" min="0" max="4294967295" step="1"></label>
        ${btn("roll", "New layout", Dices, "dark")}
      </div>
      <div class="fy-convert">
        ${select("convert", "Convert this board to", "")}
        ${btn("convert-go", "Convert board", Repeat2)}
        <p>Keeps the walls, gaps, lifts and name. Places new pads and objectives you can paint.</p>
      </div>
      <div class="fy-how">Roll a new layout or enter a seed to reproduce one. For a seed from an older map, choose the generator it came from. Reroll unlocked keeps marked rooms. Seed 1 loads the preset.</div>
      <div class="fy-body">
        <div class="fy-plot">
          <div class="fy-tools">
            ${btn("ground", "L0")}${btn("upper", "L1")}${btn("zoom", "2×")}
            <div class="space"></div>
            ${btn("route", "Show routes", Route)}
            ${btn("edit", "Edit", Pencil)}${btn("lock", "Lock room", Lock)}${btn("undo", "Undo", Undo2)}
          </div>
          <div id="fy-editor" hidden>
            <select id="fy-brush" aria-label="Paint tool"></select>
            <span id="fy-brush-hint"></span>
          </div>
          <div id="fy-scroll">
            <div id="fy-grid" tabindex="0" role="application" aria-label="Arena grid. Use arrows to inspect tiles and Space to apply the selected tool."></div>
          </div>
          <div class="fy-readout"><span id="fy-position"></span><span id="fy-locks"></span></div>
          <div id="fy-legend"></div>
        </div>
        <div class="fy-summary">
          <label>Map name<input id="fy-name" maxlength="60"></label>
          <div id="fy-price" aria-live="polite"></div>
          <div class="fy-details" hidden id="fy-details">
            <select id="fy-bot" aria-label="Travel time by courier"></select>
            ${btn("swap", "Swap sides")}
            <p id="fy-cost"></p>
          </div>
          <div class="fy-tools">${btn("reroll", "Reroll unlocked", Dices)}${btn("preset", "Preset")}</div>
          ${btn("use", "Use in lobby", ArrowRight, "primary")}
          <div class="fy-files">
            ${btn("save", "Save", Save)}${btn("share", "Share", Share2)}
            ${btn("import", "Import", Upload)}${btn("export", "Download", Download)}
            <input id="fy-file" type="file" accept=".json,application/json" hidden>
          </div>
          <div class="fy-tools">
            <select id="fy-saved" aria-label="Saved arenas"></select>
            ${btn("load", "Load")}${btn("delete", "Delete", Trash2)}
          </div>
          <p id="fy-status" aria-live="polite"></p>
        </div>
      </div>
    </div>`,
  );
  el("generator").value = generator;
  const status = (msg = "") => {
    el("status").textContent = msg;
  };
  const protect =
    (fn) =>
    async (...args) => {
      try {
        if (args[0]?.type !== "pointermove") status();
        await fn(...args);
      } catch (error) {
        if (el("status")) status(error.message);
      }
    };
  const click = (id, fn) => (el(id).onclick = protect(fn));
  const pressed = (id, on) => el(id).setAttribute("aria-pressed", String(on));
  el("use").hidden = !onUse;
  el("share").hidden = !onShare;
  function savedOptions() {
    const entries = savedArenas();
    el("saved").innerHTML = entries.length
      ? options(entries.map((b) => b.title))
      : choices(["Saved arenas"]);
    for (const k of ["load", "delete", "saved"])
      el(k).disabled = !entries.length;
  }
  function recipeOptions() {
    const r = recipes[value("recipe")];
    // A converted board can play a mode its recipe never rolls.
    const extra =
      value("recipe") === b.recipe && !r.modes.includes(b.mode) ? [b.mode] : [];
    el("mode").innerHTML = optionLabels([...r.modes, ...extra], modes);
    el("theme").value = r.theme;
    el("size").value = r.size;
  }
  function seedMode(edited) {
    seedEdited = edited;
    const label = seedEdited ? "Use seed" : "New layout";
    const button = el("roll");
    button.lastChild.textContent = button.title = label;
    button.setAttribute("aria-label", label);
  }
  function sync() {
    seedMode(false);
    el("recipe").value = b.recipe;
    recipeOptions();
    for (const key of ["theme", "mode", "size", "density", "seed"])
      el(key).value = b[key];
    el("name").value = b.title;
    el("convert").innerHTML = optionLabels(
      Object.keys(modes).filter((k) => k !== b.mode),
      modes,
    );
    el("brush").innerHTML = options(palette(b));
    el("brush").value = "walls";
    focus = atFloor([0, 0], floor);
    tool = "inspect";
    validate();
  }
  function remember() {
    history.push(structuredClone(b));
    if (history.length > 35) history.shift();
  }
  function replace(next) {
    remember();
    b = next;
    sync();
  }
  function roll(keep, preset = false) {
    const recipe = value("recipe"),
      mode = value("mode");
    const opts = preset
      ? presetMap(recipe, mode)
      : newMap({
          recipe,
          mode,
          size: value("size"),
          density: value("density"),
          // The seed picks a theme until someone chooses one.
          theme: keep || themeEdited ? value("theme") : undefined,
          generatorVersion: Number(value("generator")),
          seed: keep
            ? (b.seed + 1) >>> 0
            : seedEdited
              ? el("seed").valueAsNumber
              : crypto.getRandomValues(new Uint32Array(1))[0],
          locks: keep ? b.locks : [],
          base: keep ? b : undefined,
        });
    let next;
    try {
      next = makeArena(opts);
    } catch (error) {
      if (error.at) {
        issue = error;
        floor = floorOf(error.at);
        focus = error.at;
        update();
      }
      throw error;
    }
    if (keep) next.title = b.title;
    replace(next);
    status(
      next.attempt
        ? "Repaired on attempt " + (next.attempt + 1) + "."
        : "Seed " + b.seed + " · " + b.layout,
    );
  }
  function convert() {
    const cleared = groundTiles(b).length;
    replace(convertMode(b, value("convert"), clockVersion));
    status(
      "Converted to " +
        modes[b.mode] +
        ". " +
        (cleared && !groundTiles(b).length
          ? "Rubble, belts and team ramps are cleared. "
          : "") +
        "Undo brings the last board back.",
    );
  }
  function validate() {
    analysis = undefined;
    issue = undefined;
    try {
      valid = normalizeArena(b);
      b = structuredClone(valid);
    } catch (e) {
      valid = null;
      issue = e;
    }
    update();
  }
  function update() {
    el("undo").disabled = !history.length;
    for (const k of ["use", "share", "save", "export", "route"])
      el(k).disabled = !valid;
    for (const [key, on] of Object.entries({
      ground: floor === 0,
      upper: floor === 1,
      edit: tool === "paint",
      lock: tool === "lock",
      route: routes && !!valid,
      zoom,
    }))
      pressed(key, on);
    el("editor").hidden = tool === "inspect";
    el("brush").hidden = tool !== "paint";
    el("brush-hint").textContent =
      tool === "lock"
        ? b.mode === "escort"
          ? "Select a room to keep both floors on reroll."
          : "Keep both floors and the matching room on the other side."
        : "Click or drag to paint. Right-click to clear.";
    const hint = el("price");
    if (valid) {
      const n = b.mode === "escort" ? 2 : 4,
        turns = b.roundCap * n;
      const cost =
        b.mode === "hill"
          ? b.schedule
              .map((s) => "R" + s.start + "–" + s.end + " · " + safe(s.name))
              .join("<br>")
          : b.mode === "escort"
            ? "2 aboard by R" + b.price.legs[0] + " · 4 by R" + b.price.legs[1]
            : b.mode === "ctf"
              ? "Longest capture · " + b.price.legs[0] + " rounds"
              : "Opening · " +
                b.price.legs[0] +
                " rounds &nbsp; Rotation · " +
                b.price.legs[1];
      hint.innerHTML = `<strong>${b.roundCap} rounds</strong><p>${turns} turns · up to ${matchMinutes(b.roundCap, n)} min at the default clock</p><div>${cost}</div><small>${b.hash.slice(0, 8)} · ${b.width} × ${b.height} × 2</small>`;
    } else hint.textContent = issue.message;
    hint.classList.toggle("bad", !valid);
    el("details").hidden = !routes || !valid;
    if (routes && valid) {
      analysis ??= priceArena(b);
      const bot = value("bot");
      el("bot").innerHTML =
        b.mode === "escort"
          ? options({ all: "Two couriers" })
          : choices(Object.keys(analysis.byBot));
      if (Object.hasOwn(analysis.byBot, bot)) el("bot").value = bot;
      else if (b.mode !== "escort") el("bot").value = "Stampede";
    }
    el("locks").textContent = lockedRooms(b).size + " locked";
    el("legend").textContent = b.landmarks
      .map((l) => l.name + " L" + floorOf(l.at))
      .join("  ·  ");
    draw();
  }
  function costAndRoutes() {
    if (!valid || !routes) return [];
    const bot = value("bot"),
      times = analysis.byBot[bot],
      all = analysis.routes[bot];
    const side = +swap;
    el("swap").hidden = b.mode === "escort";
    if (b.mode === "escort") {
      el("cost").textContent =
        "Blue dispatch · gold convoy. Both seat assignments verified.";
      return all;
    }
    if (b.mode === "ctf") {
      const [out, back] = times[side];
      el("cost").textContent =
        (swap ? "B" : "A") +
        " · " +
        out +
        " out + " +
        back +
        " loaded. Dotted alternate.";
      return all.slice(side * 3, side * 3 + 3);
    }
    el("cost").textContent =
      (swap ? "B" : "A") +
      " · " +
      times.join(" / ") +
      " rounds · " +
      (b.mode === "hill" ? "arrival and transfers" : "opening and rotation");
    const transfers = (swap && analysis.away[bot]) || all.slice(2);
    return [all[side], ...transfers];
  }
  let cells;
  const grid = el("grid");
  function inspect(p) {
    focus = p;
    const label = cells.get(String(p))?.label ?? "Floor";
    el("position").textContent =
      "L" +
      floor +
      " [" +
      p.slice(0, 2) +
      "] · " +
      label +
      " · Room " +
      (roomId(b, p) + 1);
    const cursor = el("cursor");
    // An absolute child needs both ends, or it runs to the far corner.
    cursor.style.gridArea = [p[1] + 1, p[0] + 1, p[1] + 2, p[0] + 2].join("/");
  }
  function draw() {
    cells = cellsFor(b, floor);
    grid.style.setProperty("--w", b.width);
    grid.style.setProperty("--h", b.height);
    grid.dataset.theme = b.theme;
    grid.dataset.zoom = zoom;
    grid.dataset.tool = tool;
    const squares = [],
      locked = lockAt(b);
    for (let y = 0; y < b.height; y++)
      for (let x = 0; x < b.width; x++) {
        const p = atFloor([x, y], floor),
          c = cells.get(String(p));
        const cls = [
          locked(p) ? "locked" : "",
          same(issue?.at, p) ? "invalid" : "",
          y % 5 === 0 && y < b.height - 2 ? "room-top" : "",
        ].join(" ");
        squares.push(
          `<span data-plot="${p}" class="${cls}" style="background-color:${c?.color ?? "var(--tile)"}">${c?.mark ?? ""}</span>`,
        );
      }
    const line = costAndRoutes()
      .map((path, i) => {
        let up = true,
          d = "";
        for (const p of path) {
          if (floorOf(p) !== floor) {
            up = true;
            continue;
          }
          d += (up ? "M" : "L") + (p[0] + 0.5) + " " + (p[1] + 0.5) + " ";
          up = false;
        }
        return `<path stroke="${["#085bcc", "#f45708", "#116c46", "#8541ae"][i % 4]}" ${i >= 2 ? 'stroke-dasharray=".3 .2"' : ""} d="${d}"/>`;
      })
      .join("");
    grid.innerHTML =
      squares.join("") +
      `<svg viewBox="0 0 ${b.width} ${b.height}" fill="none" stroke-linejoin="round" stroke-linecap="round">${line}</svg><i id="fy-cursor"></i>`;
    inspect(focus);
  }
  let gesture;
  function apply(p, clear = false) {
    if (tool === "lock") toggleRoom(b, p);
    else paint(b, p, clear ? "floor" : value("brush"));
  }
  function tile(e) {
    const box = grid.getBoundingClientRect();
    const x = Math.floor(((e.clientX - box.left) * b.width) / box.width),
      y = Math.floor(((e.clientY - box.top) * b.height) / box.height);
    if (x >= 0 && y >= 0 && x < b.width && y < b.height)
      return atFloor([x, y], floor);
  }
  grid.oncontextmenu = (e) => e.preventDefault();
  grid.onpointerdown = protect((e) => {
    const p = tile(e);
    if (!p) return;
    inspect(p);
    grid.focus({ preventScroll: true });
    if (tool === "inspect") return;
    remember();
    apply(p, e.button === 2);
    grid.setPointerCapture(e.pointerId);
    gesture = { p, clear: e.button === 2 };
    draw();
  });
  grid.onpointermove = protect((e) => {
    const p = tile(e);
    if (!p) return;
    inspect(p);
    if (gesture && tool === "paint" && !same(gesture.p, p)) {
      gesture.p = p;
      apply(p, gesture.clear);
      draw();
    }
  });
  grid.onlostpointercapture = () => {
    if (gesture) {
      gesture = null;
      validate();
    }
  };
  grid.onkeydown = protect((e) => {
    let [x, y] = focus;
    if (e.key === "ArrowRight") x++;
    else if (e.key === "ArrowLeft") x--;
    else if (e.key === "ArrowUp") y--;
    else if (e.key === "ArrowDown") y++;
    else if ([" ", "Enter"].includes(e.key)) {
      if (tool !== "inspect") {
        remember();
        apply(focus);
        validate();
      }
    } else return;
    e.preventDefault();
    inspect(
      atFloor(
        [
          Math.max(0, Math.min(b.width - 1, x)),
          Math.max(0, Math.min(b.height - 1, y)),
        ],
        floor,
      ),
    );
    el("cursor").scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  for (const [i, k] of ["ground", "upper"].entries())
    click(k, () => {
      floor = i;
      focus = atFloor(focus, i);
      update();
    });
  for (const [k, name] of [
    ["edit", "paint"],
    ["lock", "lock"],
  ])
    click(k, () => {
      tool = tool === name ? "inspect" : name;
      update();
    });
  click("zoom", () => {
    zoom = !zoom;
    update();
  });
  click("route", () => {
    routes = !routes;
    update();
  });
  click("swap", () => {
    swap = !swap;
    draw();
  });
  click("undo", () => {
    b = history.pop();
    sync();
  });
  click("roll", () => roll(false));
  click("preset", () => roll(false, true));
  click("reroll", () => roll(true));
  click("convert-go", convert);
  el("recipe").onchange = () => {
    recipeOptions();
    themeEdited = false;
    status("Choose New layout to replace the displayed board.");
  };
  for (const key of ["mode", "size", "density", "generator", "seed"])
    el(key).onchange = () =>
      status("Choose New layout to apply these settings.");
  el("seed").oninput = () => {
    seedMode(!!el("seed").value || el("seed").validity.badInput);
  };
  el("theme").onchange = () => {
    themeEdited = true;
    remember();
    b.theme = value("theme");
    validate();
  };
  el("name").onchange = () => {
    b.title = value("name").trim();
    validate();
  };
  el("bot").onchange = draw;
  click("save", () => {
    const next = [valid, ...savedArenas().filter((v) => v.hash !== valid.hash)];
    writeLibrary(next);
    savedOptions();
    status("Saved in this browser. Sharing is optional.");
  });
  click("load", () => replace(normalizeArena(savedArenas()[+value("saved")])));
  click("delete", () => {
    const list = savedArenas(),
      n = +value("saved");
    if (confirm("Remove " + list[n].title + " from this browser?")) {
      list.splice(n, 1);
      writeLibrary(list);
      savedOptions();
    }
  });
  click("export", () => downloadMap(valid.title, valid));
  click("import", () => el("file").click());
  el("file").onchange = protect(async () => {
    const file = el("file").files[0];
    if (!file) return;
    el("file").value = "";
    const { data } = await readMapFile(file);
    replace(normalizeArena(data));
  });
  click("use", async () => {
    modal.close();
    await onUse(valid);
  });
  click("share", async () => {
    const snapshot = valid;
    await onShare(snapshot, () => openFoundry(snapshot, onUse, onShare));
  });
  sync();
  savedOptions();
}
