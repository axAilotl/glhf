import { ArrowUpRight, Play, Share2 } from "lucide";
import { icon, safe } from "./ui.js";
import { clipLink } from "./clip-link.js";
import { previewBoard } from "./community-board.js";
import { likeButton } from "./reaction.js";
import { share } from "./sharing.js";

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
        ${lead.bot ? `<img loading="lazy" src="/community-art/${safe(lead.bot)}.webp" alt="">` : ""}
        <small>${safe(lead.category)}</small>
        <span class="feature-play">${icon(Play)} Watch clip</span>
        <small>Round ${lead.round}</small>
      </div>
      <div class="post-caption">
        <div class="feature-kicker">${safe(item.goal)} · ${safe(item.layout)}</div>
        <h2>${safe(lead.title)}</h2>
        <p>${safe(item.title)}</p>
        <div class="feature-roster">${safe(models?.join(" · ") || item.agentName)}</div>
      </div>
    </a>
    ${more.length ? `<div class="feature-list">${more.map((clip) => `<a href="${clipLink(path, clip)}" title="${safe(clip.category)}">${icon(Play)} <span>${safe(clip.title)}</span><b>R${clip.round}</b></a>`).join("")}</div>` : ""}
    <div class="feature-foot">
      <time datetime="${date.toISOString()}">${date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</time>
      <div class="feature-links">
        <button type="button" aria-label="Share highlight" title="Share highlight">${icon(Share2)}</button>
        <a href="${path}">Full replay ${icon(ArrowUpRight)}</a>
      </div>
    </div>`;
  previewBoard(node.querySelector("canvas"), board);
  node.querySelector("button").onclick = () =>
    share("replay", null, { title: lead.title, url });
  node.querySelector(".feature-links").prepend(likeButton(path, item.likes));
  return node;
}
