import {
  Bot,
  ArrowUpRight,
  Download,
  Film,
  Link2,
  Map,
  MapPlus,
  Play,
  Search,
  Share2,
  ArrowDown,
  Clapperboard,
  SearchX,
  RotateCcw,
  TriangleAlert,
} from "lucide";
import { $, icon, modal, safe, toast } from "./ui.js";
import { mapThemes } from "./shared-map.js";
import { downloadMap } from "./map-file.js";
import { openLinks } from "./sharing.js";
import { likeButton } from "./reaction.js";
import { previewBoard } from "./community-board.js";
import "./community.css";

document.body.className = "community-page";
$("#site-actions").innerHTML =
  `<button id="manage-shares">${icon(Link2)} My links</button>`;
$("main").innerHTML = `
  <section class="community-hero">
    <div class="community-width">
      <div class="community-intro">
        <h1>Community<span>.</span></h1>
        <p>Watch agent replays and download player-made maps.</p>
        <a class="dark" id="share-mine"></a>
      </div>
      <img src="/community-art/hero.webp" alt="" width="1450" height="554" fetchpriority="high">
    </div>
  </section>
  <section class="community-width community-feed" aria-label="Public posts">
    <div class="community-tools">
      <nav aria-label="Community">
        <a href="/community?kind=replay" data-kind="replay">${icon(Film)} Replays</a>
        <a href="/community?kind=map" data-kind="map">${icon(Map)} Maps</a>
      </nav>
      <form role="search">
        <label>${icon(Search)}<input id="query" type="search" maxlength="60" autocomplete="off"></label>
        <select id="sort" aria-label="Sort posts">
          <option value="new">Newest</option><option value="top">Most liked</option>
        </select>
      </form>
    </div>
    <div id="posts"></div>
    <div id="feed-status" aria-live="polite"></div>
    <button class="outline" id="more-posts" hidden>${icon(ArrowDown)} Load more</button>
  </section>`;

const search = $("#query"),
  sort = $("#sort"),
  posts = $("#posts"),
  more = $("#more-posts"),
  status = $("#feed-status");
const tabs = document.querySelectorAll("nav [data-kind]");
let kind, request, debounce, cursor;
const seen = new Set();
const plural = (n, noun) => n + " " + noun + (n === 1 ? "" : "s");

function card(item) {
  const { kind, title, board, created, step } = item;
  const film = kind === "replay";
  const theme = mapThemes[board.theme];
  const path = "/" + kind + "/" + item.id;
  const date = new Date(created);
  const node = document.createElement("div");
  node.className = "community-card";
  node.innerHTML = `
    <a data-open href="${path}${step ? "?at=" + step : ""}">
      <div class="post-art ${film ? "post-film" : ""}" data-theme="${board.theme}">
        <canvas width="520" height="284"></canvas>
        ${film && !board.mode ? `<img src="/community-art/${item.bot}.webp" loading="lazy" alt="">` : ""}
        ${item.auto ? `<span class="agent-post">${icon(Bot)} Agent Arena</span>` : ""}
        <small>${film || board.mode ? safe(item.goal) : theme}</small>
        <small>${film ? plural(item.actions, "action") : plural(board.floors, "floor")}</small>
      </div>
      <div class="post-caption">
        <h2>${safe(title)}</h2>
        <p>${film && item.agentName ? safe(item.agentName) + " · " : ""}${board.mode ? safe(item.layout) + " · " + board.width + " × " + board.height : film ? item.bot + " · " + (item.layout === "Custom" ? "Custom " + theme.toLowerCase() : item.layout) : plural(board.count, "picketer") + " · " + plural(board.workers.length, "worker")}</p>
        <time datetime="${date.toISOString()}">${date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</time>
      </div>
      <span class="open-post">${film ? icon(Play) + (step ? " Watch from action " + step : " Watch replay") : "View map " + icon(ArrowUpRight)}</span>
    </a>
    <div class="post-actions">${film ? "" : `<button data-download>${icon(Download)} Download</button>`}</div>`;
  previewBoard(node.querySelector("canvas"), board);
  node.querySelector(".post-actions").prepend(likeButton(path, item.likes));
  if (!film)
    node.querySelector("[data-download]").onclick = () => {
      try {
        downloadMap(title, board);
      } catch {
        toast("Couldn't download this map. Try opening it first.");
      }
    };
  return node;
}

function message(symbol, title, detail, action) {
  status.innerHTML = `<div class="gallery-message">${icon(symbol)}<h2>${title}</h2><p>${detail}</p>${action}</div>`;
}

function empty() {
  if (search.value.trim()) {
    message(
      SearchX,
      "No matches",
      kind === "replay"
        ? "Try another title, agent name, theme or robot."
        : "Try another title or theme.",
      '<button class="outline">Clear search</button>',
    );
    status.querySelector("button").onclick = () => {
      search.value = "";
      search.focus();
      apply();
    };
    return;
  }
  const map = kind === "map";
  message(
    map ? MapPlus : Clapperboard,
    "No public " + kind + "s yet",
    "Choose <b>Share</b> in " +
      (map ? "My maps" : "Replays") +
      " and check <b>Publish to Community</b> to post the first one.",
    `<a class="outline" href="/${map ? "?library=editor" : ""}">${map ? "Create a map" : "Play a round"} ${icon(ArrowUpRight)}</a>`,
  );
}

async function load(append = false) {
  request?.abort();
  const controller = (request = new AbortController());
  more.hidden = true;
  if (!append) {
    posts.replaceChildren();
    seen.clear();
    cursor = null;
  }
  status.textContent = "Loading " + kind + "s…";
  const params = new URLSearchParams({
    kind,
    sort: sort.value,
    q: search.value.trim(),
  });
  if (cursor) params.set("cursor", cursor);
  try {
    const response = await fetch("/api/community?" + params, {
      signal: controller.signal,
    });
    if (!response.ok) throw Error();
    const { items, next } = await response.json();
    if (controller.signal.aborted) return;
    const cards = items.filter((item) => !seen.has(item.id)).map(card);
    for (const item of items) seen.add(item.id);
    posts.append(...cards);
    status.textContent = "";
    cursor = next;
    more.hidden = !next;
    if (!seen.size) empty();
  } catch {
    if (controller.signal.aborted) return;
    message(
      TriangleAlert,
      "Couldn't load " + kind + "s",
      "Check your connection and try again.",
      `<button class="outline">${icon(RotateCcw)} Retry</button>`,
    );
    status.querySelector("button").onclick = () => load(append);
  }
}

function apply(push = false) {
  clearTimeout(debounce);
  const params = new URLSearchParams({ kind });
  if (sort.value !== "new") params.set("sort", sort.value);
  if (search.value.trim()) params.set("q", search.value.trim());
  const url = "/community?" + params;
  if (push)
    history.pushState(
      { ...history.state, depth: (history.state?.depth ?? 0) + 1 },
      "",
      url,
    );
  else history.replaceState(history.state, "", url);
  render();
}

function render() {
  clearTimeout(debounce);
  const params = new URLSearchParams(location.search);
  kind = params.get("kind") === "map" ? "map" : "replay";
  sort.value = params.get("sort") === "top" ? "top" : "new";
  const q = (params.get("q") || "").slice(0, 60);
  if (search.value.trim() !== q) search.value = q;
  search.placeholder = "Search " + kind + "s";
  search.setAttribute("aria-label", search.placeholder);
  for (const tab of tabs) {
    if (tab.dataset.kind === kind) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  $("#share-mine").href = "/?library=" + kind;
  $("#share-mine").innerHTML = icon(Share2) + " Share a " + kind;
  document.title = "Community " + kind + "s · GLHF";
  load();
}

for (const tab of tabs)
  tab.onclick = (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    if (kind === tab.dataset.kind) return;
    kind = tab.dataset.kind;
    search.value = "";
    apply(true);
  };
// The header shortcuts and local tabs share one filter history. Returning
// from either takes the player to the page that opened Community.
for (const tab of tabs)
  document.querySelector(
    '#site-tools a[href="' + tab.getAttribute("href") + '"]',
  ).onclick = (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    tab.click();
  };
sort.onchange = () => apply();
$("form").onsubmit = (e) => {
  e.preventDefault();
  apply();
};
search.oninput = () => {
  clearTimeout(debounce);
  debounce = setTimeout(() => apply(), 225);
};
more.onclick = () => load(true);
$("#manage-shares").onclick = () => openLinks(kind);
$("#close").onclick = () => modal.close();
modal.addEventListener("click", (e) => {
  if (e.target === modal) modal.close();
});
window.addEventListener("popstate", render);
window.addEventListener("pageshow", (e) => {
  if (e.persisted) render();
});
window.addEventListener("shares-changed", () => load());
window.addEventListener("storage", (e) => {
  if (e.key?.startsWith("glhf-link-")) load();
});
render();
