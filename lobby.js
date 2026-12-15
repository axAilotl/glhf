import {
  ArrowRight,
  BrainCircuit,
  Bot,
  Box,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Flag,
  Gamepad2,
  FolderOpen,
  Minus,
  Pencil,
  Plus,
  Rotate3d,
  Users,
  Warehouse,
  Wrench,
} from "lucide";
import {
  chassis,
  bots,
  kits,
  kitStats,
  stages,
  maps,
  preset,
  weapons,
  utilities,
} from "./catalog.js";
import { goals } from "./game.js";
import { editMap, openMapLibrary, savedMap } from "./map-library.js";
import { thumbs } from "./scene.js";
import { $, icon, modal, show, textPrompt, safe } from "./ui.js";
function choices(s, field, label, items, i, extra = "") {
  return `<section><div class="row"><h3>${icon(i)}${label}</h3><small>${extra}</small></div><div class="pick ${field === "bot" ? "bot" : "gear"}">${items.map((v) => `<button data-field="${field}" data-value="${v}" class="choice ${s[field] === v ? "on" : ""}" aria-pressed="${s[field] === v}" title="${kits[v] || chassis[v]}"><img src="${thumbs[v]}" alt="">${v}</button>`).join("")}</div></section>`;
}
export function lobby(s, { linked, change, send, unlocked }) {
  const selected = savedMap(s);
  const moves = s.maxMoves + (s.maxMoves === 1 ? " move" : " moves");
  $("#overlay").innerHTML =
    `<div class="tagline"><i class="stripe"></i>Unit 0${bots.indexOf(s.bot) + 1} &nbsp; / &nbsp; Level ${s.level}</div>
 <h1>${s.bot}</h1><div class="sub">${chassis[s.bot]}</div>
 <div class="bot-spec"><span>${s.maxHP} HP</span><span>${moves} / round</span></div>
 <div class="space"></div><div class="hint">${icon(Rotate3d)} Drag to rotate</div>
 <div class="arrows"><button id="prev" aria-label="Previous chassis">${icon(ChevronLeft)}</button><button id="next" aria-label="Next chassis">${icon(ChevronRight)}</button></div>`;
  const ammo = s.maxAmmo ? s.maxAmmo + " ammo" : "Melee";
  $("aside").innerHTML =
    `<div class="row"><h2>Mission setup</h2><span class="pill">${icon(linked ? Bot : Gamepad2)}${linked ? "Co-op" : "Solo"}</span></div>
 ${choices(s, "bot", "Chassis", bots, Bot, "Lv " + s.level + " · " + s.maxHP + " HP · " + s.maxMoves + " moves")}
 ${choices(
   s,
   "weapon",
   "Weapon",
   weapons.filter((v) => v !== "Boinger" || unlocked),
   Box,
   ammo + " · " + kitStats[s.weapon].damage + " dmg",
 )}
 ${choices(s, "utility", "Utility", utilities, Wrench, "Free swap")}
 <p class="explain"><b>${s.gear}</b> · ${kits[s.gear]}</p>
 <section><div class="row"><h3>${icon(Warehouse)}Stage</h3><div class="map-stage-tools"><button class="textbtn" id="my-maps">${icon(FolderOpen)} My maps</button><button class="textbtn" id="edit">${icon(Pencil)} Edit map</button></div></div>
 <button class="banner" id="map"><img src="${thumbs[s.theme]}" alt=""><div><small>${s.layout}</small>${safe(stages[s.layout]?.title ?? selected?.title ?? "Custom delivery")}</div>${icon(ChevronRight)}</button></section>
 <section class="settings">
 <div class="row"><h3>${icon(Flag)}Eval</h3><button id="brief" class="textbtn">${icon(ClipboardList)}${s.brief ? "Edit brief" : "Add brief"}</button><select aria-label="Evaluation">${goals.map((v) => "<option " + (s.goal === v ? "selected" : "") + ">" + v + "</option>").join("")}</select></div>
 <div class="row"><h3>${icon(Users)}Picketers</h3><button id="ai" type="button" aria-label="Live picketer AI" aria-pressed="${s.liveAI}" title="Toggle Cloudflare team orders and improvised dialogue. Both settings include directional memory.">${icon(BrainCircuit)}${s.liveAI ? "Live AI" : "Local"}</button><div class="counter"><button aria-label="Fewer picketers" id="minus" ${!s.count ? "disabled" : ""}>${icon(Minus)}</button><b>${s.count}</b><button aria-label="More picketers" id="plus" ${s.count >= s.spawns.length ? "disabled" : ""}>${icon(Plus)}</button></div></div>
 </section><button class="primary" id="go">Start eval ${icon(ArrowRight)}</button>`;
  for (const [id, d] of [
    ["#prev", -1],
    ["#next", 1],
  ])
    $(id).onclick = () =>
      change({
        bot: bots[(bots.indexOf(s.bot) + d + bots.length) % bots.length],
      });
  $("#plus").onclick = () => change({ count: s.count + 1 });
  $("#minus").onclick = () => change({ count: s.count - 1 });
  $("aside select").onchange = (e) => change({ goal: e.target.value });
  $("#brief").onclick = () =>
    textPrompt(
      "Mission brief",
      "Public instructions for your agent. These appear in the replay.",
      s.brief,
      400,
      (brief) => change({ brief }),
    );
  // An agent may have changed setup or launched while the editor was open.
  const libraryButton = $("#my-maps");
  const use = (board) => libraryButton.isConnected && change(board);
  libraryButton.onclick = () => openMapLibrary(s, use);
  $("#edit").onclick = () => editMap(s, use, savedMap(s));
  $("#map").onclick = () => {
    show(
      "Choose stage",
      maps
        .map(
          (m) =>
            `<button class="banner" data-map="${m}"><img src="${thumbs[stages[m].theme]}" alt=""><div><small>${stages[m].title}</small>${m}</div>${icon(ChevronRight)}</button>`,
        )
        .join(""),
    );
    document.querySelectorAll("[data-map]").forEach(
      (b) =>
        (b.onclick = () => {
          modal.close();
          change(preset(b.dataset.map));
        }),
    );
  };
  $("#ai").onclick = () => change({ liveAI: !s.liveAI });
  $("#go").onclick = () => send("launch");
  document.querySelectorAll(".choice").forEach(
    (b) =>
      (b.onclick = () => {
        const { field, value } = b.dataset;
        change({ [field]: value, ...(field !== "bot" ? { gear: value } : {}) });
      }),
  );
}
