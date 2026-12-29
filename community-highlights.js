import {
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  Play,
  Share2,
  Tv,
} from "lucide";
import { icon, safe } from "./ui.js";
import { clipLink, dailyPath } from "./clip-link.js";
import { chassisLabel } from "./drives.js";
import { clipLabel, openClipTitle } from "./highlight-picks.js";
import { openTitle } from "./result-title.js";
import { spoiler } from "./spoilers.js";
import { previewBoard } from "./community-board.js";
import { likeButton } from "./reaction.js";
import { share } from "./sharing.js";

const clipName = (clip) => spoiler(clip.title, openClipTitle(clip));
const matchLabel = (goal, layout) =>
  safe(layout && layout !== goal ? goal + " · " + layout : goal);

// One card per public match. Every cut has its own deep link. A heart
// always belongs to the source recording, including on the Replays tab.
export function highlightCard(item) {
  const { board, id, clips, models } = item;
  const path = "/replay/" + id;
  const [lead, ...more] = clips;
  const date = new Date(item.created);
  const url = clipLink(path, lead);
  const node = document.createElement("article");
  node.className = "community-card feature-card";
  node.innerHTML = `
    <a href="${url}" data-open>
      <div class="post-art post-film" data-theme="${board.theme}">
        <canvas width="520" height="284"></canvas>
        ${lead.bot ? `<img loading="lazy" src="/community-art/${safe(chassisLabel(lead.bot))}.webp" alt="">` : ""}
        <small>${safe(clipLabel(lead))}</small>
        <span class="feature-play">${icon(Play)} Watch clip</span>
        <small>Round ${lead.round}</small>
      </div>
      <div class="post-caption">
        <div class="feature-kicker">${matchLabel(item.goal, item.layout)}</div>
        <h2>${clipName(lead)}</h2>
        <p>${spoiler(item.title, openTitle(item))}</p>
        <div class="feature-roster">${safe(models?.join(" · ") || item.agentName)}</div>
      </div>
    </a>
    ${more.length ? `<div class="feature-list">${more.map((clip) => `<a href="${clipLink(path, clip)}" title="${safe(clipLabel(clip))}">${icon(Play)} <span>${clipName(clip)}</span><b>R${clip.round}</b></a>`).join("")}</div>` : ""}
    <div class="feature-foot">
      <time datetime="${date.toISOString()}">${date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</time>
      <div class="feature-links">
        <button type="button" aria-label="Share highlight" title="Share highlight">${icon(Share2)}</button>
        <a href="${path}">Full replay ${icon(ArrowUpRight)}</a>
      </div>
    </div>`;
  previewBoard(node.querySelector("canvas"), board);
  node.querySelector("button").onclick = () =>
    share("replay", null, { title: openClipTitle(lead), url });
  node.querySelector(".feature-links").prepend(likeButton(path, item.likes));
  return node;
}

// The index supplies the same ranked cuts the player uses. Fetch a recording
// only when the viewer chooses a clip or starts the entire show.
export function dailyPicks(root, featured) {
  const { clips = [], day, earlier, later } = featured ?? {};
  const date =
    day &&
    new Intl.DateTimeFormat("en", {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(day));
  const arrow = (to, label, shape) =>
    to
      ? `<a href="/community?kind=highlight&amp;day=${to}" aria-label="${label}" title="${label}">${icon(shape)}</a>`
      : "";
  root.innerHTML = `
    <div class="daily-header">
      <h1>Daily top five<span>.</span></h1>
      ${date ? `<div class="daily-date">${arrow(earlier, "Previous day", ChevronLeft)}<time datetime="${day}">${date}</time>${arrow(later, "Next day", ChevronRight)}</div>` : ""}
      ${clips.length ? `<a class="dark" id="cut-play" href="${dailyPath}?day=${day}">${icon(Play)} ${clips.length === 1 ? "Play clip" : "Play all " + clips.length}</a><a class="outline" href="/parcel-center?day=${day}">${icon(Tv)} Parcel Center</a>` : ""}
    </div>
    ${
      clips.length
        ? `<ol class="daily-row">${clips
            .map(
              ({ id, clip, goal, layout }, i) => `
      <li><a href="${clipLink("/replay/" + id, clip)}" data-clip="${i}" title="${safe(openClipTitle(clip)).replaceAll('"', "&quot;")}">
        <div class="daily-art">
          <b>0${i + 1}</b>
          ${clip.bot ? `<img src="/community-art/${encodeURIComponent(chassisLabel(clip.bot))}.webp" alt="">` : ""}
          ${icon(Play)}
        </div>
        <div class="daily-name"><small>${safe(clipLabel(clip))} · R${clip.round}</small>
          <strong>${clipName(clip)}</strong>
          ${clip.reason ? `<p>${spoiler(clip.reason)}</p>` : ""}
          <span>${matchLabel(goal, layout)}</span>
        </div>
      </a></li>`,
            )
            .join("")}</ol>`
        : "<p>No picks for this day yet.</p>"
    }`;
}
