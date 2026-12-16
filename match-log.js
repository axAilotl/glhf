import { $, safe, show, modal } from "./ui.js";
import { badge, tileName, seat } from "./match-hud.js";
import { modelLabel } from "./arena-public.js";

export function speaker(s, c) {
  const a = seat(s, c.seat);
  const name = a?.name ?? c.seat;
  return a?.model ? name + " · " + modelLabel(a.model) : name;
}
export function channelName(c) {
  return c.channel === "Team" ? "Team " + c.seat[0] : c.channel;
}
export function decision(e) {
  if (!e?.note && !e?.timeout && e?.action !== "wait") return;
  return {
    seat: e.seat,
    round: e.round,
    seq: e.seq,
    channel: e.timeout ? "Timeout" : e.note ? "Note" : "Wait",
    text: e.idleAtSpawn
      ? [e.message, e.note].filter(Boolean).join(" · ")
      : e.timeout
        ? "Clock expired"
        : (e.note ?? "Ended turn"),
    action: e.action,
  };
}
export function replayLog(tape) {
  const log = [...tape.public],
    turns = new Map();
  for (const e of tape.events) {
    const key = e.seat + "-" + e.turnIndex;
    if (!turns.has(key)) turns.set(key, []);
    const turn = turns.get(key);
    turn.push(e);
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
      const passes = rows.filter(
        (e) =>
          e.action === "wait" &&
          !e.timeout &&
          turns.get(e.seat + "-" + e.turnIndex).length === 1,
      );
      return [
        [rows.filter((e) => e.from).length, "Steps"],
        [rows.filter((e) => e.action === "climb").length, "Climbs"],
        [passes.length, "Wait only"],
        [rows.filter((e) => e.timeout).length, "Timeouts"],
      ];
    },
  };
}
// The timeline gives a reviewer access to the whole recording, including
// lines earlier than a shared moment and tactical calls on the same step.
export function openLog(s, replay, liveNotes) {
  if (replay?.playing) replay.toggle();
  const items =
    replay?.log ?? [...s.comms, ...liveNotes].sort((a, b) => a.seq - b.seq);
  show(
    "Match transcript",
    `<div id="match-log">
 <div class="row"><select aria-label="Filter by player"><option value="">Every player</option>${s.seats.map((a) => `<option value="${a.id}">${a.id} · ${safe(a.name)}</option>`).join("")}</select>
 <select aria-label="Filter by channel"><option value="">Every channel</option>${[...new Set(items.map(channelName))].map((k) => `<option>${k}</option>`).join("")}</select></div>
 <p>${s.broadcast ? "Team and All chat." : "This match captured All chat only."} ${replay ? "Select a line to jump to that frame." : "Live snapshot · notes since joining"}</p>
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
          ) => `<${tag} data-frame="${c.seq}" data-player="${c.seat}">${badge(c.seat)}
   <span><small>R${c.round} · #${c.seq} · ${channelName(c)}${c.action ? " · " + safe(c.action) : ""}</small><strong>${safe(speaker(s, c))}</strong>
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
