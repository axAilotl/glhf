import { likeButton } from "./reaction.js";
import {
  Check,
  Download,
  ExternalLink,
  FileUp,
  Link2,
  Pencil,
  Save,
  Share2,
  Trash2,
  ArrowRight,
} from "lucide";
import { MAP_FIELDS, HEIGHT, WIDTH, floorOf } from "./board.js";
import { openEditor, mapPreview } from "./editor.js";
import { normalizeMap, mapThemes as themes } from "./shared-map.js";
import { downloadMap, readMapFile } from "./map-file.js";
import { share, openLinks } from "./sharing.js";
import { $, icon, modal, show, safe } from "./ui.js";
import "./map-library.css";

const key = "glhf-maps-1";
const activeKey = "glhf-active-map";
const mapName = (title, board) =>
  (typeof title === "string" && title.trim().slice(0, 60)) ||
  themes[board.theme] + " remix";

function library() {
  const saved = JSON.parse(localStorage.getItem(key) || "[]");
  if (!Array.isArray(saved)) throw Error("Unable to read My maps.");
  return saved;
}

function write(records) {
  try {
    localStorage.setItem(key, JSON.stringify(records));
  } catch {
    throw Error("Could not save changes. Check this browser’s storage space.");
  }
}

// A map contains its own picketer count. The mission brief and loadout stay local.
function store(board, title, previous) {
  const data = normalizeMap(board);
  const list = library();
  const id = previous?.id ?? crypto.randomUUID();
  if (
    previous &&
    !list.some((r) => r.id === id && r.updated === previous.updated)
  )
    throw Error("This map changed in another tab. Save it as a new map.");
  const base = mapName(title, data);
  let name = base;
  for (let n = 2; list.some((r) => r.id !== id && r.title === name); n++) {
    const suffix = " (" + n + ")";
    name = base.slice(0, 60 - suffix.length) + suffix;
  }
  const record = { id, title: name, updated: Date.now(), data };
  write([record, ...list.filter((r) => r.id !== id)]);
  return record;
}

export function mapIdentity(board) {
  return JSON.stringify([
    board.theme,
    board.floors ?? 1,
    ...MAP_FIELDS.map((k) => board[k] ?? []),
  ]);
}

export function savedMap(s) {
  if (s.layout !== "Custom") return;
  try {
    const current = mapIdentity(s);
    const matches = library().filter((r) => mapIdentity(r.data) === current);
    return (
      matches.find((r) => r.id === sessionStorage.getItem(activeKey)) ??
      matches.find((r) => r.data.count === s.count) ??
      matches[0]
    );
  } catch {
    // A storage error should not stop the player from using the current setup.
    return;
  }
}

// Distinguish copies with the same geometry without adding browser IDs to the room.
function selectMap(use, board, record) {
  if (record) sessionStorage.setItem(activeKey, record.id);
  return use(board);
}

function publish(board, title, onBack) {
  const data = normalizeMap(board);
  share("map", data, { title: mapName(title, data), onBack });
}

export function editMap(board, use, record, title = record?.title) {
  openEditor(board, {
    use: (map, saved) => selectMap(use, map, saved),
    record,
    title,
    store,
    share: publish,
  });
}

function summary(board) {
  return (
    themes[board.theme] +
    (board.floors === 2 ? " · 2 levels" : "") +
    " · " +
    board.count +
    " picketer" +
    (board.count === 1 ? "" : "s")
  );
}

function row({ title, data }, index, difficulty) {
  return `<div class="saved-map">
  <button data-load-map="${index}" title="Use this map">
   ${mapPreview({ ...data, difficulty }, true, floorOf(data.start))}
   <span><strong>${safe(title)}</strong><small>${summary(data)}</small></span>
  </button>
  <div class="row">
   <button data-edit-map="${index}" title="Edit map" aria-label="Edit map">${icon(Pencil)}</button>
   <button data-share-map="${index}" title="Share map" aria-label="Share map">${icon(Share2)} Share</button>
   <button data-download-map="${index}" title="Download map file" aria-label="Download map">${icon(Download)} Download</button>
   <button data-delete-map="${index}" title="Delete map" aria-label="Delete map">${icon(Trash2)}</button>
  </div>
 </div>`;
}

function confirmDelete(record, back) {
  show(
    "Delete map?",
    `<p class="map-notice">Remove <b>${safe(record.title)}</b> from this browser? Existing links will keep working.</p>
 <div class="row"><button id="cancel-delete" class="outline">Cancel</button><button id="confirm-delete" class="dark">${icon(Trash2)} Delete map</button></div>`,
  );
  $("#cancel-delete").onclick = back;
  $("#confirm-delete").onclick = () => {
    try {
      const current = library();
      if (
        current.some((r) => r.id === record.id && r.updated !== record.updated)
      )
        throw Error(
          "This map changed in another tab. Reopen My maps and try again.",
        );
      write(current.filter((r) => r.id !== record.id));
      back();
    } catch (error) {
      $(".map-notice").textContent = error.message;
      $("#confirm-delete").disabled = true;
    }
  };
}

async function applyMap(use, board, record) {
  const notice = $(".map-notice");
  const applied = await selectMap(use, board, record);
  if (!notice.isConnected) return;
  if (applied) modal.close();
  else notice.textContent = "Setup changed. Reopen My maps to apply this map.";
}

export function openMapLibrary(s, use) {
  let maps;
  try {
    maps = library().map((r) => ({ ...r, data: normalizeMap(r.data) }));
  } catch {
    show("My maps", "<p>Could not read maps saved in this browser.</p>");
    return;
  }
  const back = () => openMapLibrary(s, use);
  show(
    "My maps",
    `<div class="row map-library-tools">
 <small>Saved on this browser</small>
 <button class="textbtn" id="map-links">${icon(Link2)} My links</button></div>
 <div class="saved-maps">${maps.map((record, i) => row(record, i, s.difficulty)).join("") || "<p>Save a map in the editor or load a map file to keep a copy here.</p>"}</div>
 <p class="map-notice" aria-live="polite"></p>
 <div class="map-library-actions">
 <button id="edit-current" class="outline">${icon(Pencil)} Edit current map</button>
 <button id="load-map-file" class="outline">${icon(FileUp)} Load map file</button>
 <input id="import-map" type="file" accept=".json,application/json" hidden>
 </div>
 <a class="textbtn" href="/multiplayer?foundry" target="_blank" rel="noopener">Open multiplayer Map Foundry ${icon(ExternalLink)}</a>
 <a id="browse-maps" class="textbtn" href="/community?kind=map" target="_blank" rel="noopener">Browse community maps ${icon(ExternalLink)}</a>`,
  );
  $("#map-links").onclick = () => openLinks("map", back);
  $("#edit-current").onclick = () => editMap(s, use, savedMap(s));
  const input = $("#import-map");
  $("#load-map-file").onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    input.value = "";
    try {
      const { title, data } = await readMapFile(file);
      if (!modal.open || !input.isConnected) return;
      if (data.mode) {
        sessionStorage.glhfArenaImport = JSON.stringify({
          kind: "map",
          title,
          data,
        });
        location.href = "/multiplayer?import";
        return;
      }
      const copy = store(data, title);
      back();
      $(".map-notice").textContent = "Saved “" + copy.title + "” to My maps.";
    } catch (error) {
      if (modal.open && input.isConnected)
        $(".map-notice").textContent = error.message;
    }
  };
  maps.forEach((record, i) => {
    const { data, title } = record;
    $('[data-load-map="' + i + '"]').onclick = () =>
      applyMap(use, data, record);
    $('[data-edit-map="' + i + '"]').onclick = () =>
      editMap({ ...data, difficulty: s.difficulty }, use, record);
    $('[data-share-map="' + i + '"]').onclick = () =>
      publish(data, title, back);
    $('[data-download-map="' + i + '"]').onclick = () => {
      try {
        downloadMap(title, data);
      } catch (error) {
        $(".map-notice").textContent = error.message;
      }
    };
    $('[data-delete-map="' + i + '"]').onclick = () =>
      confirmDelete(record, back);
  });
}

export function openSharedMap({ title, data }, change, difficulty) {
  const board = normalizeMap(data);
  const preview = { ...board, difficulty };
  const name = mapName(title, board);
  const setup = $("#my-maps");
  const use = (map) => (!setup || setup.isConnected) && change(map);
  show(
    "Shared map",
    `<section class="shared-map">
   <div class="row map-credit"><div><strong>${safe(name)}</strong><small>${summary(board)} · ${WIDTH}&nbsp;×&nbsp;${HEIGHT}</small></div></div>
   ${
     board.floors === 2
       ? `<div class="map-controls preview-levels" role="group" aria-label="Preview level">
   ${[0, 1].map((level) => `<button data-preview-floor="${level}" aria-pressed="${level === floorOf(board.start)}">Level ${level}</button>`).join("")}
   </div>`
       : ""
   }
   ${mapPreview(preview, false, floorOf(board.start))}
   <div class="map-key"><span>Robot</span><span>Parcel</span><span>Dock</span></div>
   <div class="row shared-map-actions">
   <button class="outline" id="copy-map">${icon(Save)} Save copy</button>
   <button class="outline" id="remix-map">${icon(Pencil)} Remix</button>
   <button class="outline" id="download-map" aria-label="Download map">${icon(Download)} Download</button>
   </div>
   <p class="map-notice" aria-live="polite"></p>
   <button class="primary" id="play-map">Use map ${icon(ArrowRight)}</button>
 </section>`,
  );
  $(".map-credit").append(likeButton());
  const floors = modal.querySelectorAll("[data-preview-floor]");
  for (const button of floors)
    button.onclick = () => {
      for (const other of floors)
        other.setAttribute("aria-pressed", button === other);
      $(".shared-map .map-preview").outerHTML = mapPreview(
        preview,
        false,
        Number(button.dataset.previewFloor),
      );
    };
  let copy;
  $("#play-map").onclick = () => applyMap(use, board, copy);
  $("#remix-map").onclick = () => editMap(preview, use, null, name);
  $("#download-map").onclick = () => downloadMap(name, board);
  $("#copy-map").onclick = (e) => {
    try {
      copy = store(board, name);
      e.currentTarget.disabled = true;
      e.currentTarget.innerHTML = icon(Check) + "Saved";
      $(".map-notice").textContent = "Saved to My maps.";
    } catch (error) {
      $(".map-notice").textContent = error.message;
    }
  };
}
