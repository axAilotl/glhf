import { same } from "./board.js";
import { $, safe, show, modal } from "./ui.js";
import { badge, tileName, seat } from "./match-hud.js";
import { modelLabel } from "./arena-public.js";
import { hostNames, replayTrack } from "./broadcast.js";
import { hostLines } from "./play-calls.js";
import { chatChannels, liveDisplayText } from "./match-view.js";

// Keep spectator commentary and the picket line distinct from player speech.
export function radioBadge(c) {
  if (c.channel === "Booth") return '<b class="seat-badge booth">Booth</b>';
  if (c.channel === "Picket")
    return '<b class="seat-badge picket">' + safe(c.seat) + "</b>";
  return badge(c.seat);
}
export function speaker(s, c) {
  if (c.channel === "Booth") return hostNames[c.host] + " · " + c.source;
  if (c.channel === "Picket") {
    const u = s.patrol.find((u) => u.id === c.seat);
    return [u?.chaser ? "Chaser" : (u?.name ?? "Picketer"), c.source, c.order]
      .filter(Boolean)
      .join(" · ");
  }
  const a = seat(s, c.seat);
  const name = a?.name ?? c.seat;
  return a?.model ? name + " · " + modelLabel(a.model) : name;
}
export function channelName(c) {
  return c.channel === "Team" ? "Team " + c.seat[0] : c.channel;
}
// Keep labels outside speech text so that they never enter the voice queue.
function sourceLabels(c) {
  const tags = [];
  if (c.actionSource && c.actionSource !== "unknown")
    tags.push("action " + c.actionSource);
  if (c.messageSource && c.messageSource !== "unknown")
    tags.push("text " + c.messageSource);
  return tags.length ? " · " + safe(tags.join(" · ")) : "";
}
export function decision(e) {
  if (!e) return;
  if (e.action === "ride")
    return {
      seat: e.seat,
      round: e.round,
      seq: e.seq,
      turnIndex: e.turnIndex,
      channel: "Belt",
      text: e.message,
      action: e.action,
    };
  const channel = e.timeout
    ? "Timeout"
    : e.note
      ? "Note"
      : e.action === "wait"
        ? "Wait"
        : "Action";
  if (channel === "Action" && (!e.actionSource || e.actionSource === "unknown"))
    return;
  return {
    seat: e.seat,
    round: e.round,
    seq: e.seq,
    turnIndex: e.turnIndex,
    channel,
    ...(e.actionSource && { actionSource: e.actionSource }),
    ...(e.note && { messageSource: e.messageSource ?? "unknown" }),
    text: e.idleAtSpawn
      ? [e.message, e.note].filter(Boolean).join(" · ")
      : e.timeout
        ? "Clock expired"
        : (e.note ?? (channel === "Action" ? e.message : "Ended turn")),
    action: e.action,
  };
}
export function replayLog(recording, frames = [], clip) {
  const tape = replayTrack(recording, frames, clip);
  const log = [
      ...tape.public,
      ...(clip ? tape.booth : hostLines(frames, tape.booth)),
    ],
    turns = new Map();
  for (const e of tape.events) {
    const key = e.seat + "-" + e.turnIndex;
    if (!turns.has(key)) turns.set(key, []);
    const turn = turns.get(key);
    if (e.action !== "ride") turn.push(e);
    const entry = decision(e);
    if (entry) {
      if (entry.channel === "Wait" && !e.idleAtSpawn)
        entry.text =
          turn.length === 1
            ? "Passed without acting"
            : "Ended turn after " +
              (turn.length - 1) +
              " recorded step" +
              (turn.length === 2 ? "" : "s");
      log.push(entry);
    }
  }
  return {
    log: log.sort((a, b) => a.seq - b.seq),
    summary(id) {
      const rows = tape.events.filter((e) => !id || e.seat === id);
      const calls = tape.public.filter((c) => !id || c.seat === id);
      const passes = rows.filter(
        (e) =>
          e.action === "wait" &&
          !e.timeout &&
          turns.get(e.seat + "-" + e.turnIndex).length === 1,
      );
      return [
        [rows.filter((e) => e.from && e.action !== "ride").length, "Steps"],
        [rows.filter((e) => e.action === "climb").length, "Climbs"],
        [passes.length, "Wait only"],
        [rows.filter((e) => e.timeout).length, "Timeouts"],
        [calls.filter((c) => c.channel === "All").length, "All chat"],
        [
          calls.filter((c) => c.channel === "Team" && !c.ping).length,
          "Team calls",
        ],
        [calls.filter((c) => c.ping).length, "Pings"],
        [rows.filter((e) => e.note).length, "Notes"],
      ];
    },
  };
}
// The timeline gives a reviewer access to the whole recording, including
// lines earlier than a shared moment and tactical calls on the same step.
export function openLog(s, replay, liveNotes) {
  if (replay?.playing) replay.toggle();
  const items = replay?.log ?? liveLog(s, liveNotes);
  show(
    "Match transcript",
    `<div id="match-log">
 <div class="row"><select aria-label="Filter by player"><option value="">Everyone</option>${s.seats.map((a) => `<option value="${a.id}">${a.id} · ${safe(a.name)}</option>`).join("")}</select>
 <select aria-label="Filter by channel"><option value="">Every channel</option>${[...new Set(items.map(channelName))].map((k) => `<option>${safe(k)}</option>`).join("")}</select></div>
 <p>${s.broadcast ? (chatChannels(s.mode).includes("Team") ? "Team and All chat." : "All chat.") : "This match captured All chat only."} ${replay ? "Select a line to jump to that frame." : "Live snapshot · notes since joining."} Action and text sources are self-reported. Unlabeled sources are unknown.${items.some((c) => c.channel === "Booth") ? " Booth credits name each host and source." : ""}</p>
 <div class="log-counts"></div>
 <div class="log-entries"></div></div>`,
  );
  const [player, channel] = document.querySelectorAll("#match-log select");
  const list = $("#match-log .log-entries");
  function draw() {
    if (replay)
      $("#match-log .log-counts").innerHTML = replay
        .summary(player.value)
        .map(([n, label]) => `<div><strong>${n}</strong>${label}</div>`)
        .join("");
    const rows = items.filter(
      (c) =>
        (!player.value || player.value === c.seat) &&
        (!channel.value || channel.value === channelName(c)),
    );
    const tag = replay ? "button" : "div";
    list.innerHTML =
      rows
        .map(
          (
            c,
          ) => `<${tag} data-frame="${c.seq}" ${c.channel === "Booth" ? "" : `data-player="${c.seat}"`}>${radioBadge(c)}
   <span><small>R${c.round} · #${c.seq} · ${safe(channelName(c))}${c.action ? " · " + safe(c.action) : ""}${sourceLabels(c)}</small><strong>${safe(speaker(s, c))}</strong>
   ${safe(c.text ?? c.ping + " · " + tileName(c.at))}</span></${tag}>`,
        )
        .join("") || "<p>No entries yet.</p>";
  }
  player.onchange = channel.onchange = draw;
  draw();
  if (replay)
    list.onclick = (e) => {
      const row = e.target.closest("[data-frame]");
      if (!row) return;
      modal.close();
      replay.seek(Number(row.dataset.frame), row.dataset.player);
    };
}

// Commentary can arrive between moves, behind a newer chat message.
// Merge the current spectator track even when no board frame changed.
function liveLog(s, notes) {
  return [...s.comms, ...notes, ...(s.booth ?? [])].sort(
    (a, b) => a.seq - b.seq,
  );
}

// Replay data includes future turns. The running feed and voice queue only
// get rows up to the cursor. A movement note belongs to the whole command,
// even when a multi-step sprint arrives in a single live update.
export function spectatorFeed() {
  const notes = [];
  let lastSeq = -1;
  return {
    liveNotes: notes,
    entries(s, replay, frames) {
      if (replay) return replay.log.filter((c) => c.seq <= replay.index);
      for (const frame of [...frames, s]) {
        if (lastSeq >= frame.seq) continue;
        const note = decision(frame.lastEvent);
        if (note) notes.push(note);
        lastSeq = frame.seq;
      }
      return liveLog(s, notes);
    },
  };
}
export { liveDisplayText };
export function feedRow(s, c, replay) {
  const channel = c.channel === "Booth" ? speaker(s, c) : channelName(c);
  const who =
    c.channel === "Booth"
      ? ""
      : safe(seat(s, c.seat)?.name ?? speaker(s, c)) + " · ";
  const action = c.action ? " · " + safe(c.action) : "";
  const meta = `R${c.round}${c.at ? " · " + tileName(c.at) : ""}`;
  const tag = replay
    ? `<button data-jump="${c.seq}" ${c.channel === "Booth" ? "" : `data-player="${c.seat}"`} title="Jump to step ${c.seq}">#${c.seq}</button>`
    : "";
  const shown = c.ping ? "" : liveDisplayText(s, c, replay);
  const body = c.ping
    ? `<button data-at="${c.at}">${safe(c.ping)} ${safe(s.board.landmarks.find((l) => same(l.at, c.at))?.name)} ↗</button>`
    : shown !== c.text
      ? `<span title="${safe(c.text)}">${safe(shown)}</span>`
      : safe(shown);
  return `<div class="line-${c.channel}">${radioBadge(c)}<span><small>${who}<strong>${safe(channel)}</strong>${action}${s.selfSeat ? "" : sourceLabels(c)} · ${meta}${tag}</small>${body}</span></div>`;
}
