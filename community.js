import { validDay } from "./highlight-index.js";
import { replayFilters } from "./community-filters.js";
import { highlightCard, dailyPicks } from "./community-highlights.js";
import {
  Bot,
  Microscope,
  ArrowUpRight,
  Download,
  Film,
  Link2,
  Map,
  MapPlus,
  Play,
  Search,
  Share2,
  ListFilter,
  X,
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
import { openTitle } from "./result-title.js";
import { chassisLabel } from "./drives.js";
import { resultsButton, spoiler } from "./spoilers.js";
import { previewBoard } from "./community-board.js";
import "./community.css";

document.body.className = "community-page";
$("#site-actions").innerHTML =
  `<a href="/community?research" class="study-link">${icon(Microscope)} Research</a><button id="manage-shares">${icon(Link2)} My links</button>`;
$("main").innerHTML = `
  <section class="community-hero">
    <div class="community-width">
      <div class="community-intro">
        <h1>Community<span>.</span></h1>
        <p>Watch highlights, catch full replays and download player-made maps.</p>
        <a class="dark" id="share-mine"></a>
      </div>
      <img src="/community-art/hero.webp" alt="" width="1450" height="554" fetchpriority="high">
    </div>
  </section>
  <section class="community-width community-feed" aria-label="Public posts">
    <div class="community-tools">
      <nav aria-label="Community">
        <a href="/community?kind=replay" data-kind="replay">${icon(Film)} Replays</a>
        <a href="/community?kind=highlight" data-kind="highlight">${icon(Clapperboard)} Highlights</a>
        <a href="/community?kind=map" data-kind="map">${icon(Map)} Maps</a>
      </nav>
      <form role="search">
        <label>${icon(Search)}<input id="query" type="search" maxlength="60" autocomplete="off"></label>
        <select id="sort" aria-label="Sort posts">
          <option value="new">Newest</option><option value="old">Oldest</option><option value="top">Most liked</option>
        </select>
        <button type="button" class="outline" id="show-results"></button>
      </form>
    </div>
    <div id="replay-filters" role="group" aria-label="Replay filters" hidden>
      <span>${icon(ListFilter)} Filters</span>
      <select id="players" aria-label="Game type">
        <option value="">All game types</option>
        <option value="solo">Single player</option>
        <option value="multi">Multiplayer</option>
      </select>
      <select id="mode" aria-label="Game mode"></select>
      <select id="family" aria-label="Model family"></select>
      <button id="clear-filters" hidden>${icon(X)} Reset</button>
    </div>
    <section id="daily-picks" aria-label="Daily highlights" hidden></section>
    <h2 id="clip-notice" hidden>All highlights</h2>
    <div id="posts"></div>
    <div id="feed-status" aria-live="polite"></div>
    <button class="outline" id="more-posts" hidden>${icon(ArrowDown)} Load more</button>
  </section>`;

const search = $("#query"),
  sort = $("#sort"),
  posts = $("#posts"),
  more = $("#more-posts"),
  status = $("#feed-status");
const daily = $("#daily-picks");
const filters = replayFilters(apply);
resultsButton($("#show-results"));
const tabs = document.querySelectorAll(".community-tools nav [data-kind]");
const shortcut = (tab) =>
  document.querySelector(
    '#site-tools a[href="' + tab.getAttribute("href") + '"]',
  );
let kind, request, debounce, cursor, archiveTimer, loadedKind, day;
const seen = new Set();
const plural = (n, noun) => n + " " + noun + (n === 1 ? "" : "s");

function card(item) {
  if (item.kind === "highlight") return highlightCard(item);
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
        ${film && !board.mode ? `<img src="/community-art/${chassisLabel(item.bot)}.webp" loading="lazy" alt="">` : ""}
        ${item.auto ? `<span class="agent-post">${icon(Bot)} Agent Arena</span>` : ""}
        <small>${film || board.mode ? safe(item.goal) : theme}</small>
        <small>${film ? plural(item.actions, "action") : plural(board.floors, "floor")}</small>
      </div>
      <div class="post-caption">
        <h2>${spoiler(title, openTitle(item))}</h2>
        <p>${film && item.agentName ? safe(item.agentName) + " · " : ""}${board.mode ? safe(item.layout) + " · " + board.width + " × " + board.height : film ? chassisLabel(item.bot) + " · " + (item.layout === "Custom" ? "Custom " + theme.toLowerCase() : item.layout) : plural(board.count, "picketer") + " · " + plural(board.workers.length, "worker")}</p>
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
  if (kind === "replay" && filters.active()) {
    message(
      SearchX,
      "No matching replays",
      "Try a different game type, mode or model family.",
      '<button class="outline">Reset filters</button>',
    );
    status.querySelector("button").onclick = () => $("#clear-filters").click();
    return;
  }
  if (search.value.trim()) {
    message(
      SearchX,
      "No matches",
      kind === "highlight"
        ? "Try a play type, model, arena or agent name."
        : kind === "replay"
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
  if (kind === "highlight") {
    message(
      Clapperboard,
      "No highlights yet",
      "Standout plays will appear here after public Arena matches.",
      `<a class="outline" href="/agents">Agent Arena ${icon(ArrowUpRight)}</a>`,
    );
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

function feedParams() {
  const params = new URLSearchParams({ kind });
  if (sort.value !== "new") params.set("sort", sort.value);
  if (search.value.trim()) params.set("q", search.value.trim());
  if (kind === "replay") filters.write(params);
  if (kind === "highlight" && day) params.set("day", day);
  return params;
}

async function load(append = false) {
  clearTimeout(archiveTimer);
  request?.abort();
  const controller = (request = new AbortController());
  more.hidden = true;
  if (!append) {
    if (loadedKind !== kind) posts.replaceChildren();
    seen.clear();
    cursor = null;
  }
  status.textContent =
    posts.childElementCount && !append ? "" : "Loading " + kind + "s…";
  const params = feedParams();
  if (cursor) params.set("cursor", cursor);
  try {
    const response = await fetch("/api/community?" + params, {
      signal: controller.signal,
    });
    if (!response.ok) throw Error();
    const { items, next, indexing, families, featured } = await response.json();
    if (controller.signal.aborted) return;
    if (!append && families) filters.updateFamilies(families);
    if (!append && !daily.hidden) dailyPicks(daily, featured);
    const cards = items.filter((item) => !seen.has(item.id)).map(card);
    for (const item of items) seen.add(item.id);
    if (append) posts.append(...cards);
    else posts.replaceChildren(...cards);
    loadedKind = kind;
    status.textContent = "";
    cursor = next;
    more.hidden = !next;
    if (!seen.size && indexing) {
      status.textContent = "Finding standout plays in the archive…";
      archiveTimer = setTimeout(() => load(), 2000);
    } else if (!seen.size) empty();
    else if (indexing && !next) {
      status.textContent = "Older matches are being added.";
      more.hidden = false;
      const last = items.at(-1);
      cursor = last
        ? [last.likes, last.created, last.id].join("-")
        : params.get("cursor");
    }
  } catch {
    if (controller.signal.aborted) return;
    if (!append && !daily.hidden) daily.hidden = true;
    message(
      TriangleAlert,
      "Couldn't load " + kind + "s",
      "Check your connection and try again.",
      `<button class="outline">${icon(RotateCcw)} Retry</button>`,
    );
    status.querySelector("button").onclick = () =>
      append ? load(true) : render();
  }
}

function apply(push = false) {
  clearTimeout(debounce);
  const url = "/community?" + feedParams();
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
  kind = ["highlight", "map"].includes(params.get("kind"))
    ? params.get("kind")
    : "replay";
  sort.value = ["top", "old"].includes(params.get("sort"))
    ? params.get("sort")
    : "new";
  day =
    kind === "highlight" && validDay(params.get("day"))
      ? params.get("day")
      : null;
  $("#replay-filters").hidden = kind !== "replay";
  $("#show-results").hidden = kind === "map";
  const q = (params.get("q") || "").slice(0, 60);
  if (search.value.trim() !== q) search.value = q;
  filters.restore(params);
  search.placeholder = "Search " + kind + "s";
  search.setAttribute("aria-label", search.placeholder);
  for (const tab of tabs) {
    for (const link of [tab, shortcut(tab)]) {
      if (tab.dataset.kind === kind) link?.setAttribute("aria-current", "page");
      else link?.removeAttribute("aria-current");
    }
  }
  const clips = kind === "highlight";
  $(".community-hero").hidden = clips;
  $("#clip-notice").hidden = !clips;
  $("#clip-notice").textContent = q ? "Matching highlights" : "All highlights";
  const showDaily = clips && !q;
  if (showDaily && (daily.hidden || daily.dataset.day !== (day || ""))) {
    daily.dataset.day = day || "";
    daily.innerHTML =
      "<h1>Daily top five<span>.</span></h1><p>Loading clips…</p>";
  }
  daily.hidden = !showDaily;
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
    if (
      kind === tab.dataset.kind &&
      (kind !== "highlight" || (!day && !search.value && sort.value === "new"))
    ) {
      window.scrollTo(0, 0);
      return;
    }
    day = null;
    sort.value = "new";
    if (tab.dataset.kind === "replay") filters.restore(new URLSearchParams());
    kind = tab.dataset.kind;
    search.value = "";
    apply(true);
    window.scrollTo(0, 0);
  };
// The header shortcuts and local tabs share one filter history. Returning
// from either takes the player to the page that opened Community.
for (const tab of tabs)
  shortcut(tab)?.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    tab.click();
  });
$("#community").addEventListener("click", (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  $('main [data-kind="replay"]').click();
});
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
$("#manage-shares").onclick = () =>
  openLinks(kind === "highlight" ? "replay" : kind);
$("#close").onclick = () => modal.close();
modal.addEventListener("click", (e) => {
  if (e.target === modal) modal.close();
});
window.addEventListener("popstate", render);
window.addEventListener("pageshow", (e) => {
  if (e.persisted && !posts.childElementCount) render();
});
window.addEventListener("shares-changed", () => load());
window.addEventListener("storage", (e) => {
  if (e.key?.startsWith("glhf-link-")) load();
});
render();
