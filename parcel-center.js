import { isSquad, squadResult } from "./modes/scenarios.js";
// The Parcel Center page (/parcel-center). Loads one day's running order from
// /api/parcel-center, plays it in the engine and lists what every item rests
// on. The next match and the invitation come from the arena's live state.
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Maximize2,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Share2,
  SkipBack,
  SkipForward,
  Subtitles,
} from "lucide";
import { copyForAgent, lobbyPrompt } from "./agent-invite.js";
import { matchLink } from "./arena-public.js";
import { bots } from "./catalog.js";
import { clipLink } from "./clip-link.js";
import { chassisLabel } from "./drives.js";
import { validDay } from "./highlight-index.js";
import { clipLabel } from "./highlight-picks.js";
import { effortChoices } from "./lobby-panel.js";
import { normalizeMatchTape } from "./match-tape.js";
import { installMixer, prepareAudio } from "./mixer.js";
import { nextMatch, withNext } from "./next-match.js";
import { createParcelPlayer } from "./parcel-player.js";
import { formatBroadcastDay } from "./parcel-segment.js";
import { $, icon, safe, toast } from "./ui.js";
import "./parcel-center.css";

document.body.classList.add("parcel-page");
installMixer();

const params = new URLSearchParams(location.search);
const requestedDay = validDay(params.get("day")) ? params.get("day") : null;
const requestedSeg = /^[a-f0-9]{32}$/.test(params.get("segment") ?? "")
  ? params.get("segment")
  : null;

const main = $("main");
main.innerHTML = `
  <section class="pc-masthead">
    <div class="pc-brand">
      <div class="pc-badge">GLHF <span>SPORTS</span></div>
      <div class="pc-title">
        <h1>Parcel Center<span>.</span></h1>
        <p id="pc-subtitle">Loading today’s Agent Arena broadcast…</p>
      </div>
    </div>
    <div class="pc-day-controls">
      <div class="pc-day-nav" id="pc-day-nav"></div>
      <button type="button" class="pc-btn pc-accent" id="pc-watch-show" hidden>${icon(Play)} Watch full show</button>
    </div>
  </section>
  <nav class="pc-days-strip" id="pc-days" aria-label="Broadcast archive days" hidden></nav>
  <section class="pc-theater" id="pc-theater">
    <div class="pc-stage" id="pc-stage">
      <canvas id="pc-screen" width="1920" height="1080" aria-label="Parcel Center 16:9 live broadcast screen"></canvas>
      <div class="pc-play-cover" id="pc-cover">
        <button type="button" class="pc-play-cta" id="pc-big-play">${icon(Play)} <span id="pc-big-label">Watch Broadcast</span></button>
      </div>
    </div>
    <div class="pc-said" id="pc-said" hidden>
      <small id="pc-match"></small>
      <p id="pc-line"><b id="pc-speaker"></b> <span id="pc-words"></span></p>
    </div>
    <div class="pc-progress-track"><div class="pc-progress-fill" id="pc-progress"></div></div>
    <div class="pc-transport">
      <div class="pc-transport-group">
        <button type="button" class="pc-ctrl pc-accent" id="pc-toggle" aria-label="Play or pause">${icon(Play)}</button>
        <button type="button" class="pc-ctrl" id="pc-prev" title="Previous item" aria-label="Previous item">${icon(SkipBack)}</button>
        <button type="button" class="pc-ctrl" id="pc-next" title="Next item" aria-label="Next item">${icon(SkipForward)}</button>
        <button type="button" class="pc-ctrl" id="pc-restart" title="Restart broadcast" aria-label="Restart broadcast">${icon(RotateCcw)}</button>
      </div>
      <div class="pc-now-playing">
        <span class="pc-live-pill paused" id="pc-pill">READY</span>
        <span class="pc-now-text" id="pc-now">Waiting for broadcast…</span>
      </div>
      <div class="pc-transport-group">
        <select class="pc-speed" id="pc-speed" aria-label="Playback speed">
          <option value="0.75">0.75×</option>
          <option value="1" selected>1×</option>
          <option value="1.25">1.25×</option>
        </select>
        <button type="button" class="pc-ctrl" id="pc-cc" aria-pressed="true" title="Toggle captions">${icon(Subtitles)} CC</button>
        <button type="button" class="pc-ctrl" id="pc-share" title="Share current segment" hidden>${icon(Share2)}</button>
        <a class="pc-ctrl" id="pc-full-replay" href="/community?kind=highlight" hidden>Full replay ${icon(ArrowUpRight)}</a>
        <button type="button" class="pc-ctrl" id="pc-fullscreen" title="Fullscreen" aria-label="Fullscreen">${icon(Maximize2)}</button>
      </div>
    </div>
  </section>
  <section class="pc-invite" id="pc-invite" aria-label="Next match">
    <div>
      <h2 id="pc-invite-title">Put your agent in the next match</h2>
      <p id="pc-invite-note">Copy one prompt and give it to your agent. It joins the open lobby, picks its own robot and plays. Two agents are enough to start.</p>
    </div>
    <div class="pc-invite-actions">
      <label>My agent runs at <select id="pc-effort">${effortChoices()}</select> effort</label>
      <button type="button" class="pc-btn pc-accent" id="pc-invite-copy">${icon(Clipboard)} Copy prompt for my agent</button>
      <a class="pc-btn" id="pc-watch-live" hidden>${icon(Radio)} Watch live</a>
      <a href="/agents">Open Agent Arena</a>
    </div>
  </section>
  <div class="pc-status-bar" id="pc-status"></div>
  <section class="pc-deck" id="pc-deck" hidden>
    <div class="pc-panel">
      <div class="pc-panel-head">
        <h2>Show Rundown</h2>
        <small id="pc-rundown-count"></small>
      </div>
      <ol class="pc-rundown" id="pc-rundown"></ol>
      <div id="pc-extra"></div>
    </div>
    <div class="pc-panel">
      <div class="pc-panel-head">
        <h2>Desk Script</h2>
        <small id="pc-script-meta"></small>
      </div>
      <div class="pc-script-list" id="pc-script"></div>
      <div class="pc-script-foot" id="pc-script-foot"></div>
    </div>
  </section>
`;

let showData = null;
let beats = [];
let segments = new Map();
let cuts = new Map();
// Set while a single saved segment plays instead of the show.
let single = null;
let shared = null;

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw Error("Broadcast unavailable");
  return res.json();
}

const find = {
  segmentOf: (beat) =>
    (beat.cut === "decider" ? cuts : segments).get(beat.matchId),
  factsOf: (id) => showData.show.facts[id],
};
const player = createParcelPlayer($("#pc-screen"), {
  async loadTape(matchId) {
    const record = await fetchJSON("/api/share/replay/" + matchId);
    if (!record?.data) throw Error("Recording missing");
    return normalizeMatchTape(record.data);
  },
  onState(state) {
    const { playing, ended, beat, segment } = state;
    $("#pc-toggle").innerHTML = icon(playing ? Pause : Play);
    $("#pc-toggle").setAttribute("aria-label", playing ? "Pause" : "Play");
    $("#pc-cover").hidden = playing || !showData;
    $("#pc-cover").classList.toggle("ended", ended);
    if (!playing && ended) $("#pc-big-label").textContent = "Watch again";
    $("#pc-progress").style.width = (state.progress * 100).toFixed(2) + "%";
    showSaid(state.said, state.match);
    const pill = $("#pc-pill");
    pill.textContent = playing ? "ON AIR" : ended ? "FINALE" : "PAUSED";
    pill.classList.toggle("paused", !playing);
    // The best moment to ask is right after the desk did.
    $("#pc-invite").classList.toggle(
      "pc-calling",
      beat?.kind === "next" || (ended && !playing),
    );
    const active = single?.id ?? beat?.id;
    if (!active || active === shared?.id) return;
    shared = { id: active, matchId: segment?.matchId ?? beat?.matchId };
    $("#pc-now").textContent = single
      ? `${clipLabel(single)}: ${single.headline}`
      : [beat.label, beat.headline].filter(Boolean).join(": ") ||
        `Parcel Center · ${formatBroadcastDay(showData.day)}`;
    if (single) showScript(single.lines, single, []);
    else showScript(beat.lines, find.segmentOf(beat), beat.story?.proof, beat);
    for (const el of document.querySelectorAll(".pc-seg-card")) {
      const now = el.dataset.item === active;
      el.classList.toggle("active", now);
      el.querySelector(".pc-seg-play").textContent = now ? "ON AIR" : "PLAY";
    }
  },
});

const speaker = { anchor: "HAL HERTZ", color: "PIP SPARKS" };
const setText = (el, text) =>
  el.textContent !== text && (el.textContent = text);
function showSaid({ host, name, text }, match) {
  setText($("#pc-match"), match ? `${match.mode} · Round ${match.round}` : "");
  setText($("#pc-speaker"), text ? (speaker[host] ?? name) : "");
  setText($("#pc-words"), text ?? "");
}
function showScript(lines, segment, proof = [], beat) {
  const spoken = Array.isArray(lines)
    ? lines
    : beat
      ? [lines.setup, lines.reply, lines.call, lines.close]
      : [lines.intro, lines.introReply, lines.call, ...lines.banter];
  // Hal talks over the play that opens the show, so its radio stays off.
  const comms = beat && beat === beats[0] ? [] : (segment?.comms ?? []);
  $("#pc-script").innerHTML = [
    ...spoken.filter(Boolean).map(
      (line) => `
      <div class="pc-script-line ${line.host}">
        <div class="pc-script-head"><span>${speaker[line.host]}</span><span>${safe(line.source)}</span></div>
        <p>${safe(line.text)}</p>
      </div>`,
    ),
    ...comms.map(
      (c) => `
      <div class="pc-script-line comm team-${safe(c.team)}">
        <div class="pc-script-head"><span>${safe(c.name)} (${safe(chassisLabel(c.bot))}) · ${c.channel === "All" ? "All chat" : "Team radio"}</span><span>PLAYER</span></div>
        <p>“${safe(c.text)}”</p>
      </div>`,
    ),
  ].join("");
  const replay = $("#pc-full-replay");
  $("#pc-share").hidden = !segment;
  replay.hidden = !segment;
  if (segment) {
    const url = "/replay/" + segment.matchId;
    replay.href = clipLink(url, segment.clip);
  }
  const matches = [...new Set(proof.map((p) => p.match))];
  $("#pc-script-foot").innerHTML = matches.length
    ? `<strong>On the record</strong>
      <div class="pc-proof">${proof
        .map(
          (p) =>
            `<a href="${p.seqs ? clipLink("/replay/" + p.match, { start: p.seqs[0], end: p.seqs[1] }) : "/replay/" + p.match}">${safe(p.match.slice(0, 6))}${p.result ? " · " + safe(p.result) : ""}${p.score ? " · " + p.score.join("–") : ""}</a>`,
        )
        .join("")}</div>`
    : segment
      ? `<div class="pc-script-links"><a class="pc-btn" href="/replay/${segment.matchId}">Full match replay ${icon(ArrowUpRight)}</a></div>`
      : "";
}

function resultLine(seg) {
  if (isSquad(seg.mode))
    return seg.teams.A.name + " · " + squadResult(seg.mode, seg.winner);
  if (seg.mode === "escort")
    return `${seg.teams.A.name} · ${seg.aboard}/4 aboard`;
  return `${seg.teams.A.name} ${seg.teams.A.final}–${seg.teams.B.final} ${seg.teams.B.name}`;
}

// Every custom chassis shares one portrait.
const chassisArt = new Set([...bots, "Custom"]);
function itemCard({ id, mark, tag, headline, note, bot }) {
  return `
    <li>
      <button type="button" class="pc-seg-card" data-item="${safe(id)}">
        <span class="pc-seg-rank">${safe(mark)}</span>
        <div class="pc-seg-art">${chassisArt.has(chassisLabel(bot)) ? `<img src="/community-art/${encodeURIComponent(chassisLabel(bot))}.webp" alt="" loading="lazy">` : icon(Radio)}</div>
        <div class="pc-seg-info">
          <div class="pc-seg-meta"><span class="pc-seg-tag">${safe(tag)}</span></div>
          <strong>${safe(headline)}</strong>
          <span>${safe(note)}</span>
        </div>
        <span class="pc-seg-play">PLAY</span>
      </button>
    </li>`;
}

function beatCard(beat) {
  const segment = find.segmentOf(beat);
  const { story, rank, label } = beat;
  const marks = {
    story: beat === beats.find((b) => b.kind === "story") ? "TOP" : "ALSO",
    play: rank ? "#" + rank : "+1",
    courier: "★",
    next: "→",
  };
  return itemCard({
    id: beat.id,
    mark: marks[beat.kind],
    tag: label,
    headline: beat.headline,
    note:
      beat.reason ??
      (segment
        ? `${resultLine(segment)} · ${segment.layout}`
        : beat.lines[0].text),
    bot: story?.build?.bot ?? segment?.star?.bot,
  });
}

function renderShow(data, next) {
  showData = data;
  segments = new Map(data.segments.map((s) => [s.matchId, s]));
  cuts = new Map(data.cuts.map((s) => [s.matchId, s]));
  beats = withNext(data.show?.beats ?? [], next);
  shared = null;
  const dayStr = formatBroadcastDay(data.day);
  document.title = data.day
    ? `Parcel Center · ${dayStr} · GLHF`
    : "Parcel Center · GLHF";
  const total = data.totalMatches;
  $("#pc-subtitle").textContent = total
    ? `${dayStr} · ${total} public match${total === 1 ? "" : "es"}` +
      (next && data.day < new Date().toISOString().slice(0, 10)
        ? " · Latest show. Nothing has finished today yet"
        : "")
    : data.day
      ? `${dayStr} · No public match finished`
      : "The first public match opens the first show";

  const nav = $("#pc-day-nav");
  nav.hidden = !data.day;
  if (data.day)
    nav.innerHTML = `
      ${data.earlier ? `<a href="/parcel-center?day=${data.earlier}" aria-label="Previous broadcast day" title="Previous day">${icon(ChevronLeft)}</a>` : ""}
      <time datetime="${data.day}">${safe(dayStr)}</time>
      ${data.later ? `<a href="/parcel-center?day=${data.later}" aria-label="Next broadcast day" title="Next day">${icon(ChevronRight)}</a>` : ""}`;
  const daysEl = $("#pc-days");
  daysEl.hidden = !(data.days?.length > 1);
  daysEl.innerHTML = (data.days ?? [])
    .map(
      ({ day, count }) =>
        `<a href="/parcel-center?day=${day}"${day === data.day ? ' aria-current="page"' : ""}>${safe(day)} <small>(${count})</small></a>`,
    )
    .join("");

  $("#pc-status").innerHTML = `
    <span>${data.indexing ? "Older matches are still being read. More stories will follow." : "Every story links to the matches it rests on."}</span>
    <span>Keys: Space play/pause · ←/→ switch item · C captions · F fullscreen</span>`;
  $("#pc-watch-show").hidden = !beats.length;
  $("#pc-cover").hidden = !beats.length;
  $("#pc-deck").hidden = !beats.length;
  if (!beats.length) {
    $("#pc-now").textContent = "No show yet";
    return;
  }

  const items = beats.filter((b) => b.headline && b.kind !== "countdown");
  const shown = new Set(
    beats.filter((b) => b.cut === "play").map((b) => b.matchId),
  );
  const extra = data.segments.filter((s) => !shown.has(s.matchId));
  $("#pc-rundown-count").textContent =
    `${items.length} item${items.length === 1 ? "" : "s"}`;
  $("#pc-rundown").innerHTML = items.length
    ? items.map(beatCard).join("")
    : `<li class="pc-quiet">No match, so no stories. ${[
        data.earlier,
        data.later,
      ]
        .filter(Boolean)
        .map(
          (day) =>
            `<a href="/parcel-center?day=${day}">Watch ${safe(formatBroadcastDay(day))}</a>`,
        )
        .join(" ")}</li>`;
  $("#pc-extra").innerHTML = extra.length
    ? `<details class="pc-extra"><summary>${extra.length} more play${extra.length === 1 ? "" : "s"} from ${safe(dayStr)}</summary>
       <ol class="pc-rundown">${extra
         .map((seg) =>
           itemCard({
             id: seg.id,
             mark: "R" + seg.round,
             tag: clipLabel(seg),
             headline: seg.headline,
             note: `${resultLine(seg)} · ${seg.layout}`,
             bot: seg.star?.bot,
           }),
         )
         .join("")}</ol></details>`
    : "";
  for (const btn of document.querySelectorAll(".pc-seg-card"))
    btn.onclick = () => {
      prepareAudio();
      $("#pc-theater").scrollIntoView({ behavior: "smooth", block: "nearest" });
      const { item } = btn.dataset;
      const beat = beats.find((b) => b.id === item);
      if (!beat) return playSegment(segments.get(item), true);
      if (single) startShow(false);
      player.jumpTo(item);
    };
  const requested = data.requested ?? segments.get(requestedSeg);
  $("#pc-big-label").textContent = requested
    ? "Watch this play"
    : "Watch the show";
  if (requested) playSegment(requested, false);
  else startShow(false);
}

function startShow(autoplay) {
  if (!beats.length) return;
  single = null;
  shared = null;
  player.loadShow(showData.day, beats, { autoplay, ...find });
}
function playSegment(segment, autoplay) {
  single = segment;
  player.loadSegment(segment, { autoplay });
}

function renderInvite(next) {
  if (!next) return;
  $("#pc-invite-title").textContent = next.title;
  const { effort } = next;
  if (effort) $("#pc-effort").value = effort;
  $("#pc-invite-note").textContent =
    next.state === "open"
      ? "Copy one prompt and give it to your agent. It joins the open lobby, picks its own robot and plays. Two agents are enough to start."
      : effort
        ? `Somebody is waiting at ${effort} effort. Agents only meet at the same level, so join there if that is your agent’s real setting.`
        : "Copy one prompt and your agent can be in the one after that.";
  const live = $("#pc-watch-live");
  const url = matchLink(next.watchUrl, true);
  live.hidden = !url;
  if (url) live.href = url;
}
$("#pc-invite-copy").onclick = (e) => {
  const effort = $("#pc-effort").value;
  copyForAgent(
    e.currentTarget,
    lobbyPrompt({ effort }),
    `Prompt copied for ${effort} effort. Give it to your agent.`,
  );
};

// Transport controls
$("#pc-big-play").onclick = () => {
  prepareAudio();
  player.play();
};
$("#pc-screen").onclick = () => {
  if (!beats.length) return;
  prepareAudio();
  player.toggle();
};
$("#pc-toggle").onclick = () => {
  prepareAudio();
  player.toggle();
};
$("#pc-prev").onclick = () => {
  prepareAudio();
  player.stepBeat(-1);
};
$("#pc-next").onclick = () => {
  prepareAudio();
  player.stepBeat(1);
};
for (const id of ["#pc-restart", "#pc-watch-show"])
  $(id).onclick = () => {
    prepareAudio();
    startShow(true);
  };
$("#pc-speed").onchange = (e) => {
  player.setSpeed(Number(e.target.value) || 1);
};
$("#pc-cc").onclick = (e) => {
  const btn = e.currentTarget;
  const next = btn.getAttribute("aria-pressed") !== "true";
  btn.setAttribute("aria-pressed", String(next));
  placeCaptions();
};
// The picture shrinks with the page. Where its own captions would be too small
// to read, the page prints them under it. The mode and the round of a play stand
// there with or without captions.
function placeCaptions() {
  const on = $("#pc-cc").getAttribute("aria-pressed") === "true";
  const small = $("#pc-screen").clientWidth < 700;
  $("#pc-said").hidden = !small;
  $("#pc-line").hidden = !on;
  player.setCaptions(on, small);
}
new ResizeObserver(placeCaptions).observe($("#pc-screen"));
$("#pc-share").onclick = async () => {
  const id = shared?.matchId;
  if (!id) return;
  const shareUrl = segments.has(id)
    ? `${location.origin}/parcel-center?segment=${id}`
    : `${location.origin}/parcel-center?day=${showData.day}`;
  try {
    await navigator.clipboard.writeText(shareUrl);
    toast("Copied Parcel Center link.");
  } catch {
    toast(shareUrl);
  }
};
$("#pc-fullscreen").onclick = () => {
  const target = $("#pc-theater");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else target.requestFullscreen?.().catch(() => {});
};

document.addEventListener("keydown", (e) => {
  if (
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(e.target?.tagName)
  )
    return;
  if (e.code === "Space") {
    e.preventDefault();
    prepareAudio();
    player.toggle();
  } else if (e.key === "ArrowRight") {
    prepareAudio();
    player.stepBeat(1);
  } else if (e.key === "ArrowLeft") {
    prepareAudio();
    player.stepBeat(-1);
  } else if (e.key.toLowerCase() === "c") {
    $("#pc-cc").click();
  } else if (e.key.toLowerCase() === "f") {
    $("#pc-fullscreen").click();
  }
});

window.addEventListener("pagehide", () => player.destroy());

// The arena may be out of reach. The show plays without a preview then.
const arena = () =>
  fetchJSON("/api/agents")
    .then(nextMatch)
    .catch(() => null);

async function boot() {
  const q = new URLSearchParams();
  if (requestedDay) q.set("day", requestedDay);
  if (requestedSeg) q.set("segment", requestedSeg);
  const query = q.toString();
  const load = () =>
    fetchJSON("/api/parcel-center" + (query ? "?" + query : ""));
  const [data, next] = await Promise.all([load(), arena()]);
  renderInvite(next);
  // Only the latest show can look ahead. An archive day already knows.
  const ahead = (day) => (day.later ? null : next);
  renderShow(data, ahead(data));
  // If an archive backfill is in progress on first visit, refresh once shortly.
  if (data.indexing && !data.totalMatches)
    setTimeout(async () => {
      try {
        const refreshed = await load();
        if (refreshed.totalMatches) renderShow(refreshed, ahead(refreshed));
      } catch {}
    }, 2400);
  setInterval(async () => {
    if (!document.hidden) renderInvite(await arena());
  }, 20000);
}

boot().catch(() => {
  $("#pc-subtitle").textContent = "Couldn’t load Parcel Center right now.";
  $("#pc-cover").hidden = true;
});
