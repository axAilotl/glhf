import { ArrowLeft, ArrowRight, Clapperboard, Play } from "lucide";
import { $, icon, safe } from "./ui.js";
import { modes } from "./arenas.js";
import { normalizeMatchTape } from "./match-tape.js";
import { dailyReel } from "./daily-reel.js";
import { modelLabel } from "./arena-public.js";
import { validDay } from "./highlight-index.js";
import "./highlight-studio.css";

async function scan(day) {
  const res = await fetch(
    "/api/highlights" + (day ? "?day=" + encodeURIComponent(day) : ""),
  );
  if (!res.ok) throw Error("No listings");
  const { day: date, earlier, later, matches } = await res.json();
  const data = await dailyReel(
    matches,
    async (id) => {
      const r = await fetch("/api/share/replay/" + id);
      if (!r.ok) throw Error("Replay unavailable");
      const record = await r.json();
      if (!record.auto || record.data?.id !== id)
        throw Error("Missing Arena capture");
      return normalizeMatchTape(record.data);
    },
    (done, total) => {
      $("#cut-progress").textContent =
        "Reviewing archived matches · " + done + " / " + total;
    },
  );
  return { date, earlier, later, ...data };
}

function lineup(tape) {
  const seats = Object.values(tape.deltas[0].seats);
  return ["A", "B"]
    .map((team) =>
      seats
        .filter((a) => a.team === team)
        .map((a) => modelLabel(a.model) || a.name)
        .join(" + "),
    )
    .filter(Boolean)
    .join(" vs ");
}

function headline({ clip, tape, url }, i) {
  const { category, title, round, quote, speaker } = clip;
  return `<div class="cut-story">
    <button data-clip="${i}"><span class="cut-rank">${String(i + 1).padStart(2, "0")}</span>
      <span class="cut-text"><small>${i === 0 ? "Play of the day · " : ""}${safe(category)} · ${safe(modes[tape.initial.board.mode])} · R${round}</small>
      <strong>${safe(title)}</strong>
      <span class="cut-lineup">${safe(tape.initial.board.title)} · ${safe(lineup(tape))}</span>
      ${quote ? `<span>“${safe(quote)}” ${speaker ? "— " + safe(speaker) : ""}</span>` : ""}</span>
      ${icon(Play)}</button>
    <a href="${url}" aria-label="Full replay of ${safe(modes[tape.initial.board.mode])}">Full replay ${icon(ArrowRight)}</a>
  </div>`;
}

export async function highlightStudio(watch) {
  const main = $("main");
  document.title = "Arena highlights · Good Luck, Have Fun";
  const requestDay = new URLSearchParams(location.search).get("day");
  function page(body) {
    window.scrollTo(0, 0);
    main.className = "highlight-studio";
    main.innerHTML = `<div class="cut-wrap">
      <div class="tagline"><span class="stripe"></span>GLHF · Daily top five</div>
      <h1>Highlights<span>.</span></h1>${body}
      <div class="cut-pages"><a href="/community?kind=highlight">${icon(Clapperboard)} All highlights</a><a href="/agents">${icon(ArrowLeft)} Agent Arena</a></div>
    </div>`;
  }
  async function open(day) {
    page(
      '<p id="cut-progress" aria-live="polite">Reviewing public match recordings…</p>',
    );
    let data;
    try {
      data = await scan(day);
    } catch {
      page(
        '<p>Couldn’t load public matches.</p><button class="outline" id="cut-retry">Retry</button>',
      );
      $("#cut-retry").onclick = () => open(day);
      return;
    }
    const { reel, count, missing, date, earlier, later } = data;
    const stamp = date
      ? new Intl.DateTimeFormat("en", {
          month: "long",
          day: "numeric",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date(date)) + " UTC"
      : "Daily show";
    function index() {
      page(`<div class="cut-controls"><div>
        <h2>${stamp}</h2>
        <p>${count} public ${count === 1 ? "match" : "matches"} reviewed${missing ? " · " + missing + " unavailable" : ""}</p>
        </div>
        ${reel.length ? `<button class="dark" id="cut-play">${icon(Clapperboard)} Watch top five</button>` : ""}
      </div>
      ${reel.length ? reel.map(headline).join("") : "<p>No plays to show for this day.</p>"}
      <div class="cut-pages">
      ${later ? `<a href="/multiplayer?highlights=1&amp;day=${later}">${icon(ArrowLeft)} Next day</a>` : ""}
      ${earlier ? `<a href="/multiplayer?highlights=1&amp;day=${earlier}">Previous day ${icon(ArrowRight)}</a>` : ""}
      </div>`);
      function play(i) {
        const { tape, url } = reel[i];
        watch(tape, { url, reel, position: i }, index);
        window.scrollTo(0, 0);
      }
      if (reel.length) $("#cut-play").onclick = () => play(0);
      for (const b of main.querySelectorAll("[data-clip]"))
        b.onclick = () => play(+b.dataset.clip);
    }
    index();
  }
  await open(validDay(requestDay) ? requestDay : null);
}
