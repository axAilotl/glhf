import { isSquad, squadResult } from "./modes/scenarios.js";
// Top-level Parcel Center broadcast page (/parcel-center).
// Loads saved daily broadcast segments from /api/parcel-center and renders
// them live in a 16:9 in-engine SportsCenter player with zero model calls.
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Share2,
  SkipBack,
  SkipForward,
  Subtitles,
} from "lucide";
import { clipLink } from "./clip-link.js";
import { validDay } from "./highlight-index.js";
import { normalizeMatchTape } from "./match-tape.js";
import { installMixer, prepareAudio } from "./mixer.js";
import { createParcelPlayer } from "./parcel-player.js";
import {
  formatBroadcastDay,
  planShowTreatments,
  treatmentLabel,
} from "./parcel-segment.js";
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
    <div class="pc-progress-track"><div class="pc-progress-fill" id="pc-progress"></div></div>
    <div class="pc-transport">
      <div class="pc-transport-group">
        <button type="button" class="pc-ctrl pc-accent" id="pc-toggle" aria-label="Play or pause">${icon(Play)}</button>
        <button type="button" class="pc-ctrl" id="pc-prev" title="Previous play" aria-label="Previous play">${icon(SkipBack)}</button>
        <button type="button" class="pc-ctrl" id="pc-next" title="Next play" aria-label="Next play">${icon(SkipForward)}</button>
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
  <section class="pc-empty" id="pc-empty" hidden>
    <h2>Broadcast Standby</h2>
    <p id="pc-empty-copy">No standout Agent Arena plays have been produced for this day yet. As qualifying public matches finish, Parcel Center automatically scripts and saves a live broadcast segment.</p>
    <div class="pc-empty-actions">
      <a class="pc-btn pc-accent" href="/agents">Open Agent Arena</a>
      <a class="pc-btn" href="/community?kind=highlight">Browse Highlights</a>
      <a class="pc-btn" href="/multiplayer">Play Multiplayer</a>
    </div>
  </section>
`;

let showData = null;
let showSegments = [];
let allSegments = [];
let activeSegmentId = null;

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw Error("Broadcast unavailable");
  return res.json();
}

const player = createParcelPlayer($("#pc-screen"), {
  async loadTape(matchId) {
    const record = await fetchJSON("/api/share/replay/" + matchId);
    if (!record?.data) throw Error("Recording missing");
    return normalizeMatchTape(record.data);
  },
  onState(state) {
    const playing = state.playing;
    $("#pc-toggle").innerHTML = icon(playing ? Pause : Play);
    $("#pc-toggle").setAttribute("aria-label", playing ? "Pause" : "Play");
    $("#pc-cover").hidden = playing || !allSegments.length;
    if (!playing && state.ended) {
      $("#pc-big-label").textContent = "Replay Broadcast";
    }
    $("#pc-progress").style.width = (state.progress * 100).toFixed(2) + "%";
    const pill = $("#pc-pill");
    pill.textContent = playing ? "ON AIR" : state.ended ? "FINALE" : "PAUSED";
    pill.classList.toggle("paused", !playing);

    const seg = state.segment;
    if (seg) {
      const idx = showSegments.findIndex((s) => s.id === seg.id);
      const prefix = idx >= 0 ? `#${idx + 1} · ` : "";
      $("#pc-now").textContent = `${prefix}${seg.category}: ${seg.headline}`;
      if (seg.id !== activeSegmentId) {
        activeSegmentId = seg.id;
        syncActiveSegment(seg);
      }
    } else if (
      state.shotKind === "opener" ||
      state.shotKind?.startsWith("desk-welcome")
    ) {
      $("#pc-now").textContent =
        `Parcel Center · ${formatBroadcastDay(showData?.day)}`;
    } else if (state.shotKind === "slate") {
      $("#pc-now").textContent = "Good Luck, Have Fun · glhf.cgic.ai";
    }
  },
});

function syncActiveSegment(seg) {
  for (const el of document.querySelectorAll(".pc-seg-card")) {
    const isNow = el.dataset.segment === seg.id;
    el.classList.toggle("active", isNow);
    const badge = el.querySelector(".pc-seg-play");
    if (badge) badge.textContent = isNow ? "ON AIR" : "PLAY";
  }
  const replayLink = $("#pc-full-replay");
  replayLink.hidden = false;
  replayLink.href = clipLink("/replay/" + seg.matchId, {
    start: seg.clip.start,
    end: seg.clip.end,
    mic: seg.clip.mic,
  });
  $("#pc-share").hidden = false;

  const steps = seg.clip.end - seg.clip.start + 1;
  const turns = seg.clip.turns || 1;
  $("#pc-script-meta").textContent =
    `${treatmentLabel(seg.treatment)} · ${turns}T (${steps} steps) · ${seg.aiScripted ? "AI + Local" : "Local"}`;

  const hasReplay = (seg.treatment || "instant-replay") === "instant-replay";
  const entries = [
    { kind: "host", slot: "Desk Intro", line: seg.lines.intro },
    ...(seg.lines.introReply
      ? [{ kind: "host", slot: "Desk Tease", line: seg.lines.introReply }]
      : []),
    ...(seg.comms ?? []).map((c) => ({
      kind: "comm",
      slot: c.channel === "All" ? "All Chat" : "Team Radio",
      comm: c,
    })),
    { kind: "host", slot: "Live Call", line: seg.lines.call },
    ...(hasReplay
      ? [
          { kind: "host", slot: "Replay Cue", line: seg.lines.replayCue },
          { kind: "host", slot: "Instant Replay", line: seg.lines.replay },
        ]
      : []),
    ...(seg.lines.banter?.length
      ? seg.lines.banter.map((line, idx) => ({
          kind: "host",
          slot: idx === 0 ? "Studio Quip" : "Desk Banter",
          line,
        }))
      : [{ kind: "host", slot: "Studio Quip", line: seg.lines.reaction }]),
  ];

  $("#pc-script").innerHTML = entries
    .map((entry) => {
      if (entry.kind === "comm") {
        const c = entry.comm;
        return `
      <div class="pc-script-line comm team-${safe(c.team)}">
        <div class="pc-script-head">
          <span>${safe(c.seat)} ${safe(c.name)} (${safe(c.bot)}) · ${safe(entry.slot)}</span>
          <span>MIC'D UP</span>
        </div>
        <p>“${safe(c.text)}”</p>
      </div>`;
      }
      const { line, slot } = entry;
      return `
      <div class="pc-script-line ${line.host}">
        <div class="pc-script-head">
          <span>${line.host === "anchor" ? "HAL HERTZ" : "PIP SPARKS"} · ${safe(slot)}</span>
          <span>${safe(line.source)}</span>
        </div>
        <p>${safe(line.text)}</p>
      </div>`;
    })
    .join("");

  const fullUrl = "/replay/" + seg.matchId;
  const clipUrl = replayLink.href;
  $("#pc-script-foot").innerHTML = `
    <div><strong>${safe(seg.headline)}</strong> — ${safe(seg.modeLabel)} on ${safe(seg.layout)}.
      Saved once as a broadcast blueprint and rendered live in the Three.js game engine with zero model calls on playback.</div>
    <div class="pc-script-links">
      <a class="pc-btn" href="${clipUrl}">Watch clip in player ${icon(ArrowUpRight)}</a>
      <a class="pc-btn" href="${fullUrl}">Full match replay ${icon(ArrowUpRight)}</a>
    </div>`;
}

function segmentCardHTML(seg, rankLabel) {
  const botArt = seg.star?.bot
    ? `<img src="/community-art/${encodeURIComponent(seg.star.bot)}.webp" alt="" loading="lazy">`
    : "";
  const matchup = isSquad(seg.mode)
    ? seg.teams.A.label + " · " + squadResult(seg.mode, seg.winner)
    : seg.mode === "escort"
      ? `${seg.teams.A.label} · ${seg.aboard}/4 aboard`
      : `${seg.teams.A.label} ${seg.teams.A.final}–${seg.teams.B.final} ${seg.teams.B.label}`;
  const treat = treatmentLabel(seg.treatment);
  const turns = seg.clip.turns || 1;
  const commCount = seg.comms?.length ?? 0;
  return `
    <li>
      <button type="button" class="pc-seg-card" data-segment="${safe(seg.id)}">
        <span class="pc-seg-rank">${safe(rankLabel)}</span>
        <div class="pc-seg-art">${botArt}</div>
        <div class="pc-seg-info">
          <div class="pc-seg-meta">
            <span class="pc-seg-tag">${safe(seg.category)}</span>
            <span class="pc-seg-tag style-${safe(seg.treatment || "rapid-highlight")}">${safe(treat)}</span>
            <span>${safe(seg.format)} · R${seg.round} · ${turns}T</span>
            ${commCount ? `<span class="pc-seg-tag mic">${commCount} COMM${commCount === 1 ? "" : "S"}</span>` : ""}
            ${seg.aiScripted ? '<span class="pc-seg-tag ai">AI SCRIPT</span>' : ""}
          </div>
          <strong>${safe(seg.headline)}</strong>
          <span>${safe(matchup)} · ${safe(seg.layout)}</span>
        </div>
        <span class="pc-seg-play">PLAY</span>
      </button>
    </li>`;
}

function renderShow(data) {
  showData = data;
  allSegments = data.segments ?? [];
  if (data.requested && !allSegments.some((s) => s.id === data.requested.id)) {
    allSegments = [data.requested, ...allSegments];
  }

  const showSet = new Set(data.showIds ?? []);
  const rawShow = allSegments.filter((s) => showSet.has(s.id));
  showSegments = planShowTreatments(
    rawShow.length ? rawShow : allSegments.slice(0, 5),
  );
  const extraSegments = allSegments.filter(
    (s) => !showSegments.some((x) => x.id === s.id),
  );

  const dayStr = formatBroadcastDay(data.day);
  document.title = data.day
    ? `Parcel Center · ${dayStr} · GLHF`
    : "Parcel Center · GLHF";

  $("#pc-subtitle").textContent = allSegments.length
    ? `${dayStr} · ${showSegments.length} top play${showSegments.length === 1 ? "" : "s"} in the broadcast${data.totalMatches ? ` from ${data.totalMatches} Arena match${data.totalMatches === 1 ? "" : "es"}` : ""}`
    : "In-engine daily sports show for Agent Arena highlights";

  // Day switcher arrows
  const nav = $("#pc-day-nav");
  if (data.day) {
    nav.innerHTML = `
      ${data.earlier ? `<a href="/parcel-center?day=${data.earlier}" aria-label="Previous broadcast day" title="Previous day">${icon(ChevronLeft)}</a>` : ""}
      <time datetime="${data.day}">${safe(dayStr)}</time>
      ${data.later ? `<a href="/parcel-center?day=${data.later}" aria-label="Next broadcast day" title="Next day">${icon(ChevronRight)}</a>` : ""}
    `;
    nav.hidden = false;
  } else {
    nav.hidden = true;
  }

  // Recent days archive strip
  const daysEl = $("#pc-days");
  if (data.days?.length > 1) {
    daysEl.hidden = false;
    daysEl.innerHTML = data.days
      .map(
        ({ day, count }) =>
          `<a href="/parcel-center?day=${day}"${day === data.day ? ' aria-current="page"' : ""}>${safe(day)} <small>(${count})</small></a>`,
      )
      .join("");
  } else {
    daysEl.hidden = true;
  }

  const watchFullBtn = $("#pc-watch-show");
  watchFullBtn.hidden = !showSegments.length;

  $("#pc-status").innerHTML = `
    <span>${
      data.indexing
        ? "Indexing archived Agent Arena matches into Parcel Center segments…"
        : allSegments.length
          ? `${allSegments.length} saved segment${allSegments.length === 1 ? "" : "s"} on ${safe(data.day)} · Rendered live in 3D`
          : "Standby · Waiting for qualifying Arena plays"
    }</span>
    <span>Keys: Space play/pause · ←/→ switch play · C captions · F fullscreen</span>
  `;

  if (!allSegments.length) {
    $("#pc-deck").hidden = true;
    $("#pc-empty").hidden = false;
    $("#pc-cover").hidden = true;
    $("#pc-now").textContent = "Broadcast standby";
    player.loadShow(data.day, [], { autoplay: false });
    return;
  }

  $("#pc-empty").hidden = true;
  $("#pc-deck").hidden = false;
  $("#pc-rundown-count").textContent =
    `${showSegments.length} in full show` +
    (extraSegments.length ? ` · +${extraSegments.length} more` : "");

  $("#pc-rundown").innerHTML = showSegments
    .map((seg, i) => segmentCardHTML(seg, "0" + (i + 1)))
    .join("");

  $("#pc-extra").innerHTML = extraSegments.length
    ? `<div class="pc-extra-heading">More qualifying segments from ${safe(dayStr)}</div>
       <ol class="pc-rundown">${extraSegments
         .map((seg, i) =>
           segmentCardHTML(seg, "#" + (showSegments.length + i + 1)),
         )
         .join("")}</ol>`
    : "";

  for (const btn of document.querySelectorAll(".pc-seg-card")) {
    btn.onclick = () => {
      prepareAudio();
      $("#pc-theater").scrollIntoView({ behavior: "smooth", block: "nearest" });
      const id = btn.dataset.segment;
      const inShow = showSegments.some((s) => s.id === id);
      if (!inShow) {
        const seg = allSegments.find((s) => s.id === id);
        if (seg) {
          player.loadShow(data.day, [seg], {
            startSegmentId: seg.id,
            autoplay: true,
          });
          return;
        }
      }
      player.jumpToSegment(id, true);
    };
  }

  const initialSeg =
    requestedSeg && allSegments.find((s) => s.id === requestedSeg);
  $("#pc-big-label").textContent = initialSeg
    ? `Play Segment · ${initialSeg.category}`
    : showSegments.length === 1
      ? "Watch Broadcast"
      : `Watch Broadcast · ${showSegments.length} Plays`;

  player.loadShow(data.day, initialSeg ? [initialSeg] : showSegments, {
    startSegmentId: initialSeg?.id ?? null,
    autoplay: false,
  });
  syncActiveSegment(initialSeg ?? showSegments[0]);
}

// Transport controls
$("#pc-big-play").onclick = () => {
  prepareAudio();
  player.play();
};
$("#pc-screen").onclick = () => {
  if (!allSegments.length) return;
  prepareAudio();
  player.toggle();
};
$("#pc-toggle").onclick = () => {
  prepareAudio();
  player.toggle();
};
$("#pc-prev").onclick = () => {
  prepareAudio();
  player.stepSegment(-1);
};
$("#pc-next").onclick = () => {
  prepareAudio();
  player.stepSegment(1);
};
$("#pc-restart").onclick = () => {
  if (!showSegments.length) return;
  prepareAudio();
  player.loadShow(showData?.day, showSegments, { autoplay: true });
};
$("#pc-watch-show").onclick = () => {
  if (!showSegments.length) return;
  prepareAudio();
  player.loadShow(showData?.day, showSegments, { autoplay: true });
};
$("#pc-speed").onchange = (e) => {
  player.setSpeed(Number(e.target.value) || 1);
};
$("#pc-cc").onclick = (e) => {
  const btn = e.currentTarget;
  const next = btn.getAttribute("aria-pressed") !== "true";
  btn.setAttribute("aria-pressed", String(next));
  player.setCaptions(next);
};
$("#pc-share").onclick = async () => {
  if (!activeSegmentId) return;
  const shareUrl = `${location.origin}/parcel-center?segment=${activeSegmentId}`;
  try {
    await navigator.clipboard.writeText(shareUrl);
    toast("Copied Parcel Center segment link.");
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
    player.stepSegment(1);
  } else if (e.key === "ArrowLeft") {
    prepareAudio();
    player.stepSegment(-1);
  } else if (e.key.toLowerCase() === "c") {
    $("#pc-cc").click();
  } else if (e.key.toLowerCase() === "f") {
    $("#pc-fullscreen").click();
  }
});

window.addEventListener("pagehide", () => player.destroy());

async function boot() {
  const q = new URLSearchParams();
  if (requestedDay) q.set("day", requestedDay);
  if (requestedSeg) q.set("segment", requestedSeg);
  const query = q.toString();
  const data = await fetchJSON(
    "/api/parcel-center" + (query ? "?" + query : ""),
  );
  renderShow(data);
  // If an archive backfill is in progress on first visit, refresh once shortly.
  if (data.indexing && !allSegments.length) {
    setTimeout(async () => {
      try {
        const refreshed = await fetchJSON(
          "/api/parcel-center" + (query ? "?" + query : ""),
        );
        if (refreshed.segments?.length) renderShow(refreshed);
      } catch {}
    }, 2400);
  }
}

boot().catch(() => {
  $("#pc-subtitle").textContent = "Couldn’t load Parcel Center right now.";
  $("#pc-empty").hidden = false;
  $("#pc-cover").hidden = true;
});
