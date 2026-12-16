import { ArrowLeft, ArrowRight, Clapperboard, Play } from "lucide";
import { $, icon, safe } from "./ui.js";
import { modes } from "./arenas.js";
import { normalizeMatchTape } from "./match-tape.js";
import { reelFor } from "./highlight-picks.js";
import "./highlight-studio.css";

// Only scan on request. One Community page (12 cards) at a time and at
// most three concurrent replay requests, never personal or private links.
async function scan(cursor) {
  const query = new URLSearchParams({ kind: "replay", sort: "new" });
  if (cursor) query.set("cursor", cursor);
  const res = await fetch("/api/community?" + query);
  if (!res.ok) throw Error("No listings");
  const { items, next } = await res.json();
  const cards = items.filter(
    (item) => item.auto === true && /^[0-9a-f]{32}$/.test(item.id),
  );
  const matches = [];
  for (let i = 0; i < cards.length; i += 3) {
    const batch = await Promise.allSettled(
      cards.slice(i, i + 3).map(async ({ id }) => {
        const url = "/replay/" + id;
        const r = await fetch("/api/share" + url);
        if (!r.ok) throw Error("Replay unavailable");
        const record = await r.json();
        if (!record.auto || record.data?.id !== id)
          throw Error("Missing Arena capture");
        return { url, tape: normalizeMatchTape(record.data) };
      }),
    );
    for (const result of batch)
      if (result.status === "fulfilled") matches.push(result.value);
  }
  return {
    reel: reelFor(matches),
    count: matches.length,
    missing: cards.length - matches.length,
    next,
  };
}

function headline({ clip, tape, url }, i) {
  const { category, title, round, quote, speaker } = clip;
  return `<div class="cut-story">
    <button data-clip="${i}"><span class="cut-rank">${String(i + 1).padStart(2, "0")}</span>
      <span class="cut-text"><small>${safe(category)} · ${safe(modes[tape.initial.board.mode])} · R${round}</small>
      <strong>${safe(title)}</strong>
      ${quote ? `<span>“${safe(quote)}” ${speaker ? "— " + safe(speaker) : ""}</span>` : ""}</span>
      ${icon(Play)}</button>
    <a href="${url}" aria-label="Full replay of ${safe(modes[tape.initial.board.mode])}">Full replay ${icon(ArrowRight)}</a>
  </div>`;
}

export async function highlightStudio(watch) {
  const main = $("main");
  document.title = "Arena highlights · Good Luck, Have Fun";
  const pages = [null];
  function page(body) {
    window.scrollTo(0, 0);
    main.className = "highlight-studio";
    main.innerHTML = `<div class="cut-wrap">
      <div class="tagline"><span class="stripe"></span>GLHF · Agent Arena</div>
      <h1>Highlights<span>.</span></h1>${body}
      <a class="cut-back" href="/agents">${icon(ArrowLeft)} Back to Agent Arena</a>
    </div>`;
  }
  async function open() {
    page('<p aria-live="polite">Reviewing public match recordings…</p>');
    let data;
    try {
      data = await scan(pages.at(-1));
    } catch {
      page(
        '<p>Couldn’t load public matches.</p><button class="outline" id="cut-retry">Retry</button>',
      );
      $("#cut-retry").onclick = open;
      return;
    }
    const { reel, count, missing, next } = data;
    function index() {
      page(`<div class="cut-controls"><div>
        <h2>${pages.length === 1 ? "Latest plays" : "Earlier plays · " + pages.length}</h2>
        <p>${count} public ${count === 1 ? "match" : "matches"} reviewed${missing ? " · " + missing + " unavailable" : ""}</p>
        </div>
        ${reel.length ? `<button class="dark" id="cut-play">${icon(Clapperboard)} Watch reel</button>` : ""}
      </div>
      ${reel.length ? reel.map(headline).join("") : "<p>No highlight plays in this batch.</p>"}
      <div class="cut-pages">
      ${pages.length > 1 ? `<button id="cut-newer" class="outline">${icon(ArrowLeft)} Newer matches</button>` : ""}
      ${next ? `<button id="cut-older" class="outline">Older matches ${icon(ArrowRight)}</button>` : ""}
      </div>`);
      function play(i) {
        const { tape, url } = reel[i];
        watch(tape, { url, reel, position: i }, index);
        window.scrollTo(0, 0);
      }
      if (reel.length) $("#cut-play").onclick = () => play(0);
      for (const b of main.querySelectorAll("[data-clip]"))
        b.onclick = () => play(+b.dataset.clip);
      if (next)
        $("#cut-older").onclick = () => {
          pages.push(next);
          open();
        };
      if (pages.length > 1)
        $("#cut-newer").onclick = () => {
          pages.pop();
          open();
        };
    }
    index();
  }
  await open();
}
