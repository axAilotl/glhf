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
  LockKeyhole,
  Gauge,
  ChevronsRight,
  Dices,
  Plus,
  Rotate3d,
  Users,
  Warehouse,
  Wrench,
} from "lucide";
import {
  chassis,
  upgrades,
  shoveRule,
  unlockedBot,
  difficulties,
  stats,
  soloBots as bots,
  sizeOf,
  driveOf,
  kits,
  kitStats,
  stages,
  maps,
  preset,
  weapons,
  soloUtilities as utilities,
} from "./catalog.js";
import { tierFor, tiers } from "./patrol.js";
import { goals } from "./game.js";
import { editMap, openMapLibrary, savedMap } from "./map-library.js";
import { thumbs } from "./scene.js";
import { $, icon, modal, show, textPrompt, safe } from "./ui.js";
function choices(s, field, label, items, i, extra = "") {
  return `<section><div class="row"><h3>${icon(i)}${label}</h3><small>${extra}</small></div><div class="pick ${field === "bot" ? "bot" : "gear"}">${items.map((v) => `<button data-field="${field}" data-value="${v}" class="choice ${s[field] === v ? "on" : ""}" aria-pressed="${s[field] === v}" title="${kits[v] || chassis[v]}"><img src="${thumbs[v]}" alt="">${v}</button>`).join("")}</div></section>`;
}
function fleet(s, wins) {
  const tier2 = Object.keys(upgrades)
    .map((bot) => {
      const locked = !unlockedBot(bot, wins);
      const info = upgrades[bot];
      return `<button class="choice ${locked ? "locked" : ""} ${s.bot === bot ? "on" : ""}" data-field="bot" data-value="${bot}" aria-pressed="${s.bot === bot}" title="${info.detail}"><img src="${thumbs[bot]}" alt=""><span>${bot}<small>${locked ? icon(LockKeyhole) + " " + wins + "/" + info.deliveries : info.title}</small></span></button>`;
    })
    .join("");
  return (
    choices(
      s,
      "bot",
      "Chassis",
      bots.filter((b) => !upgrades[b]),
      Bot,
      "Lv " +
        s.level +
        " · " +
        s.maxHP +
        " HP · " +
        s.maxMoves +
        (s.maxMoves === 1 ? " move" : " moves"),
    ) + `<div class="express-fleet">${tier2}</div>`
  );
}
function preview(bot, wins, level) {
  const info = upgrades[bot],
    specs = stats(bot, level);
  show(
    bot,
    `<div class="fleet-preview"><img src="${thumbs[bot]}" alt=""><small>Tier 2 · ${chassis[bot]} · ${sizeOf[bot]}, ${driveOf[bot]}</small><b>${specs.maxHP} HP · ${specs.maxMoves} ${specs.maxMoves === 1 ? "move" : "moves"} · Safe landing</b><p>${info.detail} ${shoveRule(bot)}</p>
   <button id="dismiss-fleet" class="dark">${icon(LockKeyhole)} ${wins} / ${info.deliveries} deliveries</button></div>`,
  );
  $("#dismiss-fleet").onclick = () => modal.close();
}
export function lobby(s, { linked, change, send, unlocked, wins }) {
  const available = bots.filter((b) => unlockedBot(b, wins));
  const mix = [1, 2, 3]
    .map(
      (rank) =>
        `<span title="${tiers[rank].name}" class="rank rank-${rank}">${s.spawns.slice(0, s.count).filter((_, i) => tierFor(i, s.difficulty) === rank).length} ${tiers[rank].name}</span>`,
    )
    .join("");
  const upgrade = upgrades[s.bot];
  const selected = savedMap(s);
  const moves = s.maxMoves + (s.maxMoves === 1 ? " move" : " moves");
  $("#overlay").innerHTML =
    `<div class="tagline"><i class="stripe"></i>Unit 0${bots.indexOf(s.bot) + 1} &nbsp; / &nbsp; Level ${s.level}</div>
 <h1>${s.bot}</h1><div class="sub">${chassis[s.bot]}</div>
 <div class="bot-spec"><span>${s.maxHP} HP</span><span>${moves} / round</span><span>${s.maxActions} action</span><span>${sizeOf[s.bot]}, ${driveOf[s.bot]}</span></div>
 <div class="space"></div>${upgrade ? `<div class="perk"><small>Tier 2 · ${upgrade.title} · Fall proof</small>${upgrade.detail} ${shoveRule(s.bot)}</div>` : ""}<div class="hint">${icon(Rotate3d)} Drag to rotate</div>
 <div class="arrows"><button id="prev" aria-label="Previous chassis">${icon(ChevronLeft)}</button><button id="next" aria-label="Next chassis">${icon(ChevronRight)}</button></div>`;
  const ammo = s.maxAmmo ? s.maxAmmo + " ammo" : "Melee";
  $("aside").innerHTML =
    `<div class="row"><h2>Mission setup</h2><span class="pill">${icon(linked ? Bot : Gamepad2)}${linked ? "Co-op" : "Solo"}</span></div>
 ${fleet(s, wins)}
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
 <section><div class="row"><h3>${icon(Warehouse)}Stage</h3><div class="map-stage-tools"><button class="textbtn" id="my-maps">${icon(FolderOpen)} My maps</button><button class="textbtn" id="edit">${icon(Dices)} Edit &amp; roll</button></div></div>
 <button class="banner" id="map"><img src="${thumbs[s.theme]}" alt=""><div><small><span>${s.layout}</span> · ${s.floors === 2 ? "Tier 2 / 2 floors" : "Tier 1"}</small>${safe(stages[s.layout]?.title ?? selected?.title ?? "Custom delivery")}</div>${icon(ChevronRight)}</button></section>
 <section class="settings">
 <div class="row"><h3>${icon(Flag)}Eval</h3><button id="brief" class="textbtn">${icon(ClipboardList)}${s.brief ? "Edit brief" : "Add brief"}</button><select aria-label="Evaluation">${goals.map((v) => "<option " + (s.goal === v ? "selected" : "") + ">" + v + "</option>").join("")}</select></div>
 <div class="row"><h3>${icon(ChevronsRight)}Sprint</h3><small>${s.goal === "Rush" ? "Unavailable in Rush" : "1 action → +2 steps"}</small><button type="button" aria-label="Sprint" aria-pressed="${s.goal !== "Rush" && !!s.sprintEnabled}" id="sprint" ${s.goal === "Rush" ? "disabled" : ""}>${s.goal !== "Rush" && s.sprintEnabled ? "On" : "Off"}</button></div>
 <div class="row"><h3>${icon(Users)}Picketers</h3><button id="ai" type="button" aria-label="Live picketer AI" aria-pressed="${s.liveAI}" title="Toggle Cloudflare team orders and improvised dialogue. Both settings include directional memory.">${icon(BrainCircuit)}${s.liveAI ? "Live AI" : "Local"}</button><div class="counter"><button aria-label="Fewer picketers" id="minus" ${!s.count ? "disabled" : ""}>${icon(Minus)}</button><b>${s.count}</b><button aria-label="More picketers" id="plus" ${s.count >= s.spawns.length ? "disabled" : ""}>${icon(Plus)}</button></div></div>
 <div class="row difficulty"><h3>${icon(Gauge)}Difficulty</h3><div class="modes">${difficulties.map((mode) => `<button data-difficulty="${mode}" aria-pressed="${mode === s.difficulty}">${mode}</button>`).join("")}</div></div>
 <div class="rank-mix">${mix}</div>
 </section><button class="primary" id="go">Start eval ${icon(ArrowRight)}</button>`;
  for (const [id, d] of [
    ["#prev", -1],
    ["#next", 1],
  ])
    $(id).onclick = () =>
      change({
        bot: available[
          (available.indexOf(s.bot) + d + available.length) % available.length
        ],
      });
  document
    .querySelectorAll("[data-difficulty]")
    .forEach(
      (b) => (b.onclick = () => change({ difficulty: b.dataset.difficulty })),
    );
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
      [1, 2]
        .map(
          (floors) =>
            '<section class="stage-shelf"><h3>Tier ' +
            floors +
            (floors === 1 ? " · Ground routes" : " · Two floors") +
            "</h3>" +
            maps
              .filter((m) => stages[m].floors === floors)
              .map(
                (m) =>
                  `<button class="banner" data-map="${m}"><img src="${thumbs[stages[m].theme]}" alt=""><div><small>${stages[m].title}</small>${m}</div>${icon(ChevronRight)}</button>`,
              )
              .join("") +
            "</section>",
        )
        .join(""),
    );
    document.querySelectorAll("[data-map]").forEach(
      (b) =>
        (b.onclick = () => {
          modal.close();
          const map = preset(b.dataset.map);
          change({
            ...map,
            count: s.floors === map.floors ? s.count : 7 * map.floors,
          });
        }),
    );
  };
  $("#sprint").onclick = () => change({ sprintEnabled: !s.sprintEnabled });
  $("#ai").onclick = () => change({ liveAI: !s.liveAI });
  $("#go").onclick = () => send("launch");
  document.querySelectorAll(".choice").forEach(
    (b) =>
      (b.onclick = () => {
        const { field, value } = b.dataset;
        if (field === "bot" && !unlockedBot(value, wins))
          return preview(value, wins, s.level);
        change({ [field]: value, ...(field !== "bot" ? { gear: value } : {}) });
      }),
  );
}
