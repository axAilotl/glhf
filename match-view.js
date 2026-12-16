import { rejectAgentKey } from "./private-text.js";
import { inside } from "./board-size.js";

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
export function lineAvailable(log, s, id, channel) {
  return !log.some(
    (c) =>
      c.round === s.round &&
      c.seat === id &&
      (channel === "ping" ? !!c.ping : !c.ping && c.channel === channel),
  );
}
export function addComms(log, s, id, args, seq) {
  const seat = s.seats.find((x) => x.id === id);
  const { channel = "Team", ping } = args;
  if (s.phase !== "playing" || !seat || !["All", "Team"].includes(channel))
    throw Error("Choose Team or All during play.");
  const entry = { seat: id, channel, round: s.round, at: seat.pos, seq };
  if (ping != null) {
    if (
      channel !== "Team" ||
      args.text != null ||
      !["GO", "HOLD", "PASS", "HELP"].includes(ping) ||
      !inside(s.board, args.at)
    )
      throw Error("Ping a team tile with GO, HOLD, PASS or HELP.");
    entry.ping = ping;
    entry.at = args.at;
  } else {
    entry.text = messageText(args.text, 160);
    entry.messageSource = messageSource(args.messageSource);
  }
  if (!lineAvailable(log, s, id, ping ? "ping" : channel))
    throw Error("One line per channel and one ping per seat each round.");
  log.push(entry);
  return entry;
}
// A bad optional line should cost neither a move nor the channel quota.
// Only validated text is staged. Commit it after playMatch accepts the play.
export function playAttachments(
  { state, comms, seq, recordSources },
  id,
  args,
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
    if (channel && !lineAvailable(comms, state, id, channel)) {
      alreadySent.push(key);
      continue;
    }
    try {
      if (channel)
        addComms(
          pending,
          state,
          id,
          { channel, text, messageSource: args.messageSource },
          seq + 1,
        );
      else {
        submission.note = messageText(text, 180);
        if (recordSources || args.messageSource !== undefined)
          submission.messageSource = messageSource(args.messageSource);
      }
    } catch (error) {
      // Return just the field and validation reason to the caller.
      omitted[key] = error.message;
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

// field already carries both deck diagrams, all workers, and the patrol.
// Preserve route order so remainingByRoute and target indices stay usable.
export function compactView({
  board,
  workers,
  patrol,
  patrolReport,
  options,
  ...view
}) {
  const routes = options.routes.map(
    ({ path, tailPath, tail, cost, sprint, ...route }) => ({
      ...route,
      ...(tail.length && { tail }),
    }),
  );
  return { ...view, compact: true, options: { ...options, routes } };
}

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
