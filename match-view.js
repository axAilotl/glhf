import { same } from "./board.js";
import { rejectAgentKey } from "./private-text.js";
import { inside } from "./board-size.js";
import { isRumble } from "./modes/scenarios.js";

// Per-channel limits: no per-round quota; bounded by length, rolling burst and
// per-seat match total so storage and replays stay within upload ceilings.
export const chatLimits = {
  Team: { chars: 500, burst: 4, windowMs: 15_000, match: 48 },
  All: { chars: 160, burst: 3, windowMs: 15_000, match: 36 },
  ping: { burst: 2, windowMs: 15_000, match: 30 },
  note: { chars: 180 },
  liveDisplayChars: 160,
};

// What a robot can send in a mode. In a rumble everybody is their own side, so
// there is nobody a Team line or a ping could reach. The first one is where a
// line without a channel goes.
export const chatChannels = (mode) =>
  isRumble(mode) ? ["All"] : ["Team", "All", "ping"];
const noTeam = "Nobody has teammates in Royal Rumble. Send your line to All.";

const fallbackPace = new WeakMap();
const paceStore = (log, pace) => {
  if (pace) return pace;
  let map = fallbackPace.get(log);
  if (!map) fallbackPace.set(log, (map = {}));
  return map;
};
const paceKey = (id, kind) => id + ":" + kind;
const kindOf = (entry) => (entry.ping ? "ping" : entry.channel);
const kindLabel = (kind) => (kind === "ping" ? "Team ping" : kind + " chat");
const normText = (text) => text.toLowerCase().replace(/\s+/g, " ").trim();

export function clipText(text, limit = chatLimits.liveDisplayChars) {
  if (typeof text !== "string" || text.length <= limit) return text;
  const slice = text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "");
  const cut = slice.lastIndexOf(" ");
  const head = cut >= Math.floor(limit * 0.6) ? slice.slice(0, cut) : slice;
  return head.trimEnd() + "…";
}

// Live spectators see compact player lines while replays, transcripts and
// teammates keep the full text. Commentary and picket radio stay intact.
export function liveDisplayText(s, c, replay) {
  if (
    !c?.text ||
    replay ||
    s?.selfSeat ||
    c.channel === "Booth" ||
    c.channel === "Picket"
  )
    return c?.text ?? "";
  return clipText(c.text, chatLimits.liveDisplayChars);
}
export function captionText(line) {
  if (!line?.text) return "";
  return line.channel === "Booth"
    ? line.text
    : clipText(line.text, chatLimits.liveDisplayChars);
}
export function speechText(line) {
  if (!line?.text) return "";
  return line.channel === "Booth"
    ? line.text
    : clipText(line.text, chatLimits.liveDisplayChars).replace(/…$/, "");
}
// What a viewer can hear or read as a line. Notes and moves are for the feed.
export const spokenChannels = ["Team", "All", "Picket", "Booth"];
export const spokenLine = (c) => c.text && spokenChannels.includes(c.channel);
// A script can send the same line to Team and All. It is one line all the same.
export const lineId = (c) => c.seq + "/" + (c.host ?? c.seat) + "/" + c.text;

// These are optional runner declarations. Never store arbitrary payloads or
// reject a command because its source is unknown.
export const actionSources = ["live", "scripted", "fallback", "unknown"];
export const messageSources = ["original", "templated", "unknown"];
export const actionSource = (value) =>
  actionSources.includes(value) ? value : "unknown";
export const messageSource = (value) =>
  messageSources.includes(value) ? value : "unknown";

export function lineText(value, limit) {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    /[\p{Cc}\p{Cf}]/u.test(value)
  )
    throw Error("Use plain text up to " + limit + " characters.");
  return value.trim();
}
export function messageText(value, limit) {
  if (value == null) throw Error("Send the line as text.");
  rejectAgentKey(value);
  if (
    typeof value === "string" &&
    /(?:[qsf]\.[0-9a-f]{64}|\/(?:mcp|room|arena)\/[0-9a-f]{32,}|multiplayer#[0-9a-f]{32})/i.test(
      value,
    )
  )
    throw Error("Keep private invitations and tickets out of game messages.");
  const text = lineText(value, limit);
  if (!text) throw Error("Write something first.");
  return text;
}
function matchesKind(c, id, kind) {
  return (
    c.seat === id &&
    (kind === "ping" ? !!c.ping : !c.ping && c.channel === kind)
  );
}
export function chatStatus(
  log,
  s,
  id,
  channel,
  { pace, now = Date.now() } = {},
) {
  const limit = chatLimits[channel];
  if (!limit?.match)
    return {
      available: false,
      remaining: 0,
      burstRemaining: 0,
      retryAfterMs: 0,
      reason: "Unknown chat channel.",
    };
  if (!chatChannels(s.mode).includes(channel))
    return {
      available: false,
      remaining: 0,
      burstRemaining: 0,
      retryAfterMs: 0,
      reason: noTeam,
    };
  let used = 0;
  for (const c of log) if (matchesKind(c, id, channel)) used++;
  const remaining = Math.max(0, limit.match - used);
  if (!remaining)
    return {
      available: false,
      remaining: 0,
      burstRemaining: 0,
      retryAfterMs: 0,
      reason:
        kindLabel(channel) +
        " match limit reached (" +
        limit.match +
        (channel === "ping" ? " pings" : " lines") +
        " per seat).",
    };
  const store = paceStore(log, pace);
  const recent = (store[paceKey(id, channel)] ?? []).filter(
    (e) => e.round === s.round && now - e.at < limit.windowMs,
  );
  const burstRemaining = Math.max(0, limit.burst - recent.length);
  if (!burstRemaining) {
    const retryAfterMs = Math.max(1, limit.windowMs - (now - recent[0].at));
    return {
      available: false,
      remaining,
      burstRemaining: 0,
      retryAfterMs,
      reason:
        kindLabel(channel) +
        " rate limit (" +
        limit.burst +
        " per " +
        limit.windowMs / 1000 +
        "s). Try again in " +
        Math.ceil(retryAfterMs / 1000) +
        "s.",
    };
  }
  return {
    available: true,
    remaining,
    burstRemaining,
    retryAfterMs: 0,
    reason: null,
  };
}
export function lineAvailable(log, s, id, channel, opts) {
  return chatStatus(log, s, id, channel, opts).available;
}
export function recordChatPace(log, pace, entries, now = Date.now()) {
  if (!entries.length) return;
  const store = paceStore(log, pace);
  for (const entry of entries) {
    const kind = kindOf(entry);
    const limit = chatLimits[kind];
    if (!limit?.windowMs) continue;
    const key = paceKey(entry.seat, kind);
    const active = (store[key] ?? []).filter(
      (e) => e.round === entry.round && now - e.at < limit.windowMs,
    );
    active.push({ at: now, round: entry.round });
    store[key] = active;
  }
}
function isDuplicate(log, s, id, entry) {
  const kind = kindOf(entry);
  for (let i = log.length - 1; i >= 0; i--) {
    const c = log[i];
    if (c.round !== s.round || !matchesKind(c, id, kind)) continue;
    if (kind === "ping") return c.ping === entry.ping && same(c.at, entry.at);
    return normText(c.text) === normText(entry.text);
  }
  return false;
}
function buildComms(log, s, id, args, seq, opts) {
  const seat = s.seats.find((x) => x.id === id);
  const { ping } = args,
    open = chatChannels(s.mode);
  const { channel = ping == null ? open[0] : "Team" } = args;
  if (s.phase !== "playing" || !seat || !["All", "Team"].includes(channel))
    throw Error("Choose Team or All during play.");
  if (!open.includes(ping == null ? channel : "ping")) throw Error(noTeam);
  const entry = { seat: id, channel, round: s.round, at: seat.pos, seq };
  if (ping != null) {
    if (args.text != null)
      throw Error("Send a ping without text. It takes ping and at.");
    if (
      channel !== "Team" ||
      !["GO", "HOLD", "PASS", "HELP"].includes(ping) ||
      !inside(s.board, args.at)
    )
      throw Error(
        "Ping your team with ping GO, HOLD, PASS or HELP and at, a tile [x,y] or [x,y,1].",
      );
    entry.ping = ping;
    entry.at = args.at;
  } else {
    entry.text = messageText(args.text, chatLimits[channel].chars);
    entry.messageSource = messageSource(args.messageSource);
  }
  if (isDuplicate(log, s, id, entry)) {
    const error = Error(
      ping != null
        ? "Duplicate Team ping. Choose a different call or tile."
        : "Duplicate " + channel + " message. Send a different line.",
    );
    error.duplicate = true;
    throw error;
  }
  const status = chatStatus(log, s, id, kindOf(entry), opts);
  if (!status.available) throw Error(status.reason);
  return entry;
}
export function addComms(log, s, id, args, seq, opts = {}) {
  const entry = buildComms(log, s, id, args, seq, opts);
  log.push(entry);
  recordChatPace(log, opts.pace, [entry], opts.now);
  return entry;
}
// A bad optional line should cost neither a move nor the channel quota.
// Only validated text is staged. Commit it after playMatch accepts the play.
export function playAttachments(
  { state, comms, seq, recordSources, chatPace },
  id,
  args,
  now = Date.now(),
) {
  const pending = [],
    alreadySent = [],
    omitted = {};
  // Resumed legacy rooms retain their event format when no labels are sent.
  const submission = {};
  if (recordSources || args.actionSource !== undefined)
    submission.actionSource = actionSource(args.actionSource);
  for (const [key, channel] of [
    ["teamCall", "Team"],
    ["quip", "All"],
    ["note", null],
  ]) {
    const text = args[key];
    if (text == null) continue;
    try {
      if (channel)
        pending.push(
          buildComms(
            comms,
            state,
            id,
            { channel, text, messageSource: args.messageSource },
            seq + 1,
            { pace: chatPace, now },
          ),
        );
      else {
        submission.note = messageText(text, chatLimits.note.chars);
        if (recordSources || args.messageSource !== undefined)
          submission.messageSource = messageSource(args.messageSource);
      }
    } catch (error) {
      if (error.duplicate) alreadySent.push(key);
      // Return just the field and validation or limit reason to the caller.
      else omitted[key] = error.message;
    }
  }
  return {
    pending,
    submission,
    feedback: {
      ...(alreadySent.length && { alreadySent }),
      ...(Object.keys(omitted).length && { omitted }),
    },
  };
}

export { compactView } from "./compact-view.js";

export function visibleEvent(event, team) {
  if (!team || !event || event.seat[0] === team) return event;
  const { note, messageSource, actionSource, ...visible } = event;
  return visible;
}
// Count only visible messages so even the cursor reveals no opposing calls.
export function readComms(log, s, team, since = 0, broadcast = false) {
  const spectator = broadcast && !team;
  const visible = log.filter(
    (c) =>
      spectator ||
      c.channel === "All" ||
      c.channel === "Picket" ||
      (team && c.seat[0] === team),
  );
  const inbox = visible.length;
  const comms = visible
    .slice(
      Number.isSafeInteger(since) && since >= 0 && since <= inbox ? since : 0,
    )
    .filter((c) => spectator || !c.ping || s.round - c.round < 2);
  return { inbox, comms };
}
