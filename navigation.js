import {
  Gamepad2,
  UsersRound,
  Bot,
  Tv,
  Globe,
  MessagesSquare,
  ArrowLeft,
  Dices,
  PanelsTopLeft,
  FolderOpen,
  History,
  Film,
} from "lucide";
import { dailyPath } from "./clip-link.js";
import { $, icon } from "./ui.js";
import "./navigation.css";

const labels = {
  solo: "Solo",
  multiplayer: "Multiplayer",
  agents: "Agent Arena",
  "parcel-center": "Parcel Center",
  community: "Community",
  feedback: "Feedback",
};
const section = location.pathname.split("/")[1];
const arena = !!document.querySelector("meta[name=glhf][content=multiplayer]");
export const daily = location.pathname.replace(/\/$/, "") === dailyPath;
export const communityPlayer = daily || (arena && section === "replay");
const page = communityPlayer
  ? "community"
  : arena
    ? "multiplayer"
    : Object.hasOwn(labels, section)
      ? section
      : "solo";
// Practice is a part of Solo with its own list of recordings.
const practice = section === "practice";
const returnLabels = {
  ...labels,
  practice: "Practice",
  daily: "Daily top five",
  clip: "Clip",
  recording: "Replay",
};
const clip = new URLSearchParams(location.search).has("clip");
const source = daily
  ? "daily"
  : communityPlayer
    ? clip
      ? "clip"
      : "recording"
    : practice
      ? "practice"
      : page;
const game = !practice && (page === "solo" || page === "multiplayer");
const pending = "glhf-next-page";
const back = $("#nav-back");

// Save only the source section. The browser owns the actual return address,
// including a private room fragment, scroll position and the previous query.
try {
  const from = JSON.parse(sessionStorage.getItem(pending));
  sessionStorage.removeItem(pending);
  if (
    from?.path === location.pathname &&
    Object.hasOwn(returnLabels, from.page) &&
    Date.now() - from.time < 30000 &&
    performance.getEntriesByType("navigation")[0]?.type === "navigate"
  ) {
    history.replaceState(
      { ...history.state, returnTo: from.page, depth: 1 },
      "",
    );
  }
} catch {
  /* Links also work with browser storage disabled. */
}

export function returnToPreviousPage() {
  if (back.hidden) return false;
  history.go(-history.state.depth);
  return true;
}
function syncBack() {
  const previous = history.state?.returnTo;
  back.hidden = !Object.hasOwn(returnLabels, previous);
  if (!back.hidden) {
    back.innerHTML =
      icon(ArrowLeft) + "<span>Back to " + returnLabels[previous] + "</span>";
    back.onclick = returnToPreviousPage;
  }
}
syncBack();
addEventListener("popstate", syncBack);
const nav = $("#site-header");
const symbols = {
  solo: Gamepad2,
  multiplayer: UsersRound,
  agents: Bot,
  "parcel-center": Tv,
  community: Globe,
  feedback: MessagesSquare,
  editor: Dices,
  foundry: PanelsTopLeft,
  maps: FolderOpen,
  soloFilms: History,
  matchFilms: Film,
};
for (const link of nav.querySelectorAll("[data-section]")) {
  const id = link.dataset.section;
  link.insertAdjacentHTML("afterbegin", icon(symbols[id]));
  if (id === page) link.setAttribute("aria-current", "page");
}
if (game) {
  const local = page === "solo" ? "soloFilms" : "matchFilms";
  const link = nav.querySelector('[data-section="' + local + '"]');
  const button = document.createElement("button");
  button.id = "history";
  button.innerHTML = link.innerHTML;
  button.title = button.textContent;
  link.replaceWith(button);
} else if (communityPlayer) {
  $("#site-actions").replaceChildren($("#sound"));
  const kind = daily || clip ? "highlight" : "replay";
  nav
    .querySelector(`a[href="/community?kind=${kind}"]`)
    .setAttribute("aria-current", "page");
} else if (page === "parcel-center") {
  $("#site-actions").replaceChildren($("#sound"));
} else if (!practice) $("#site-actions").replaceChildren();

// Only protect an active game. Recordings and the gallery use ordinary links.
export function keepGameOpen(on) {
  for (const link of nav.querySelectorAll("a")) {
    link.target = on ? "_blank" : "_self";
    link.rel = "noopener";
  }
}

// Use the current editable board when its editor is already loaded. Modified
// clicks still open the standalone URL via the browser's usual controls.
export function localTool(name, button) {
  const link = nav.querySelector('[data-section="' + name + '"]');
  link.addEventListener("click", (e) => {
    const target = $(button);
    if (!target || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.button)
      return;
    e.preventDefault();
    target.click();
  });
}
document.addEventListener("click", (e) => {
  if (
    e.defaultPrevented ||
    e.button ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.shiftKey
  )
    return;
  const link = e.target.closest("a[href]");
  if (
    !link ||
    link.hasAttribute("download") ||
    link.target === "_blank" ||
    link.origin !== location.origin
  )
    return;
  if (
    link.getAttribute("aria-current") === "page" &&
    link.closest("#site-pages") &&
    link.pathname === location.pathname &&
    !location.hash
  ) {
    e.preventDefault();
    window.scrollTo(0, 0);
    return;
  }
  if (
    link.pathname === location.pathname &&
    link.search === location.search &&
    link.hash
  ) {
    // In-page jumps need no separate return step.
    const target = document.getElementById(link.hash.slice(1));
    if (target) {
      e.preventDefault();
      target.scrollIntoView();
      history.replaceState(history.state, "", link.href);
    }
    return;
  }
  try {
    sessionStorage.setItem(
      pending,
      JSON.stringify({ page: source, path: link.pathname, time: Date.now() }),
    );
  } catch {}
});
