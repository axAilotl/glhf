import { chatStatus, readComms, visibleEvent } from "./match-view.js";

const walkDirections = new Set(["north", "east", "south", "west", "climb"]);

export const actorSeat = (r, who) =>
  who === "host" ? r.hostSeat : who === "watch" ? null : who;

export const defaultMcpCompact = (mcp, phase, args = {}) =>
  Boolean(
    mcp && phase === "playing"
      ? !args.full && args.compact !== false
      : args.compact === true && !args.full,
  );

// One encoder for every route a compact reply carries: options.routes and
// each objective's route and sprintRoute. A route keeps to, steps and
// allowSprint, so it can be sent to move_path as it stands. cost is listed
// only when rubble makes it differ from the number of steps.
export function compactRoute({
  to,
  steps,
  allowSprint,
  cost,
  stop,
  tail,
  fallDamage,
  wouldDisable,
  stomp,
  split,
  spends,
  slip,
  belt,
  in: standsIn,
  foes,
}) {
  return {
    to,
    steps,
    ...(cost !== undefined && cost !== steps.length && { cost }),
    ...(allowSprint && { allowSprint: true }),
    ...(stop && stop !== "exhausted" && { stop }),
    ...(tail?.length && { tail }),
    ...(fallDamage !== undefined && { fallDamage }),
    ...(wouldDisable && { wouldDisable }),
    ...(stomp && { stomp }),
    ...(split?.length && { split }),
    ...(spends && { spends }),
    ...(slip && { slip }),
    ...(belt && { belt }),
    ...(standsIn && { in: standsIn }),
    ...(foes && { foes }),
  };
}

const compactObjective = ({ route, sprintRoute, ...objective }) => ({
  ...objective,
  ...(route && { route: compactRoute(route) }),
  ...(sprintRoute && { sprintRoute: compactRoute(sprintRoute) }),
});

export function compactEvent(event) {
  if (!event) return undefined;
  const { remaining, turnIndex, sprint, stop, ...rest } = event;
  return {
    ...rest,
    ...(sprint && { sprint: true }),
    ...(stop && stop !== "exhausted" && { stop }),
  };
}

// A walk's caption only repeats its steps unless something happened on it.
// Running out of moves is the ordinary end of a walk, not news.
const news = ["respawn", "returned", "disabled", "closed", "announcement"];
const walkNews = (e) =>
  (e.stop && e.stop !== "exhausted") || news.some((key) => e[key]);
// What a step can bring besides its tile. A walk is told up to the first one.
const outcomes = [
  ...news,
  "blasts",
  "slides",
  "slips",
  "shieldHits",
  "intercepts",
];

// How far back observe tells what happened, in steps and in entries. With more
// than six seats a round is longer than that, so the two grow with the table.
export const eventWindow = (seats) => ({
  steps: Math.max(48, 8 * seats),
  entries: Math.max(16, 2 * seats),
});

// Collapse consecutive pure walk steps by one courier while keeping every
// interaction, pickup, fall, hazard and team-filtered caption distinct.
export function summarizeEvents(frames, sinceRevision, team, limit = 16) {
  const out = [];
  for (const frame of frames) {
    const raw = frame?.event;
    if (!raw || (sinceRevision != null && raw.revision <= sinceRevision))
      continue;
    const e = visibleEvent(raw, team);
    const isWalk = walkDirections.has(e.action);
    const prev = out.at(-1);
    if (
      isWalk &&
      prev?.steps &&
      prev.seat === e.seat &&
      prev.round === e.round &&
      !prev.stop &&
      !outcomes.some((key) => prev[key]) &&
      !e.note
    ) {
      prev.action = "move_path";
      prev.steps.push(e.action);
      prev.to = e.to;
      prev.seq = e.seq;
      prev.revision = e.revision;
      if (e.sprint) prev.sprint = true;
      if (e.stop && e.stop !== "exhausted") prev.stop = e.stop;
      for (const key of outcomes) if (e[key]) prev[key] = e[key];
      if (walkNews(e)) prev.message = e.message;
      else delete prev.message;
      continue;
    }
    const clean = compactEvent(e);
    if (isWalk) {
      clean.steps = [e.action];
      if (!walkNews(e)) delete clean.message;
    }
    out.push(clean);
  }
  return out.length > limit ? out.slice(-limit) : out;
}

// field already carries both deck diagrams, all workers, and the patrol.
// Preserve route order so remainingByRoute and target indices stay usable.
export function compactView(
  {
    board,
    mission,
    workers,
    patrol,
    patrolReport,
    crates,
    crateHP,
    repairs,
    boosts,
    ammoPacks,
    pickups,
    fires,
    grease,
    marks,
    doubles,
    flags,
    tiedCaptures,
    bestCarry,
    parcel,
    dock,
    dispatched,
    departure,
    aboard,
    zoneIndex,
    nextZoneIndex,
    owners,
    nextSeats,
    winner,
    reason,
    lastEvent,
    brief,
    canHost,
    allowMaps,
    seats,
    field,
    options,
    roundCap,
    teamSize,
    duel,
    ...view
  },
  args = {},
) {
  const routes = options.routes.map(compactRoute);
  // boardHash says the seat already holds this match's static parts: the map
  // key and rules, and the roster with each seat's model, effort and rating.
  // The format goes too: field.cap and field.players repeat it on each reply.
  // The hash outlives a rematch and queue_status hands it out as well, so
  // settings like the brief and the opener are always sent. Omitting boardHash
  // once, or full=true, returns everything again.
  const hasBoard = Boolean(args.boardHash && args.boardHash === view.boardHash);
  const compactSeats =
    !hasBoard &&
    seats?.map(
      ({ id, team, name, control, model, effort, rating, agentId }) => ({
        id,
        team,
        name,
        control,
        ...(model && { model }),
        ...(effort && { effort }),
        ...(rating != null && { rating }),
        ...(agentId && { agentId }),
      }),
    );
  let compactField = field;
  if (field) {
    const { you, hazards, supplies, ...restField } = field;
    // A seat may see the map for the first time between turns.
    const omitStatic = hasBoard;
    const cleanYou = you
      ? {
          ...you,
          ...(!you.stun && { stun: undefined }),
          ...(!you.shield && { shield: undefined }),
          ...(you.cooldowns &&
            !Object.keys(you.cooldowns).length && { cooldowns: undefined }),
        }
      : you;
    compactField = {
      ...restField,
      ...(omitStatic &&
        view.mode !== "escort" &&
        !mission && { goal: undefined }),
      ...(omitStatic && {
        key: undefined,
        floorRule: undefined,
        usable: undefined,
      }),
      ...(hasBoard && !field.yourTurn && { ground: undefined }),
      // Overriding keeps each key where the expanded field has it.
      ...(field.objectives && {
        objectives: field.objectives.map(compactObjective),
      }),
      you: cleanYou,
      ...(hazards?.length && { hazards }),
      ...(supplies && Object.keys(supplies).length && { supplies }),
    };
  }
  const cleanOptions =
    field && !field.yourTurn
      ? {
          routes,
          targets: options.targets,
          ...(options.canSprint && { canSprint: true }),
        }
      : {
          ...options,
          ...(options.sprintReason == null && { sprintReason: undefined }),
          ...(options.tail && !options.tail.length && { tail: undefined }),
          routes,
        };
  const event = compactEvent(lastEvent);
  return {
    ...view,
    ...(!hasBoard && { roundCap, teamSize, duel }),
    ...(winner != null && { winner }),
    ...(reason != null && { reason }),
    ...(event && { lastEvent: event }),
    ...(brief && { brief }),
    ...(canHost && { canHost }),
    ...(allowMaps && { allowMaps }),
    ...(compactSeats && { seats: compactSeats }),
    ...(compactField && { field: compactField }),
    compact: true,
    options: cleanOptions,
  };
}

export function sayReceipt(
  r,
  who,
  args = {},
  { error, duplicate = false, entry } = {},
) {
  const s = r.state;
  const selfSeat = actorSeat(r, who);
  const team = selfSeat?.[0] ?? null;
  const now = Date.now();
  const active = Boolean(
    selfSeat && s.phase === "playing" && s.activeSeat === selfSeat,
  );
  const hasInboxCursor = Number.isSafeInteger(args.inbox) && args.inbox >= 0;
  const mail = readComms(
    r.comms,
    s,
    team,
    hasInboxCursor ? args.inbox : 0,
    r.broadcast,
  );
  const agent =
    s.phase === "playing" &&
    selfSeat &&
    s.seats.some((a) => a.id === selfSeat && a.control === "Agent");
  const paceOpts = { pace: r.chatPace, now };
  const channels = agent
    ? Object.fromEntries(
        ["Team", "All", "ping"].map((kind) => {
          const st = chatStatus(r.comms, s, selfSeat, kind, paceOpts);
          return [
            kind,
            {
              available: st.available,
              remaining: st.remaining,
              burstRemaining: st.burstRemaining,
              ...(st.retryAfterMs > 0 && { retryAfterMs: st.retryAfterMs }),
              ...(st.reason && { reason: st.reason }),
            },
          ];
        }),
      )
    : undefined;
  const canSend = channels
    ? {
        quip: channels.All.available,
        teamCall: channels.Team.available,
        ping: channels.ping.available,
      }
    : undefined;
  const attention = agent ? r.alerts?.[selfSeat] : undefined;
  const delivered =
    !error && entry
      ? {
          seat: entry.seat,
          channel: entry.channel,
          round: entry.round,
          seq: entry.seq,
          ...(entry.ping
            ? { ping: entry.ping, at: entry.at }
            : { chars: entry.text.length }),
        }
      : undefined;
  return {
    ...(error && { error }),
    ...(duplicate && { duplicate: true }),
    ...(attention && { attention }),
    receipt: true,
    sent: !error,
    ...(delivered && { delivered }),
    selfSeat,
    phase: s.phase,
    ...(s.round != null && { round: s.round }),
    ...(s.turnIndex != null && { turnIndex: s.turnIndex }),
    ...(s.activeSeat !== undefined && { activeSeat: s.activeSeat }),
    yourTurn: active,
    revision: r.revision,
    seq: r.seq,
    ...(s.board?.hash && { boardHash: s.board.hash }),
    deadline: r.deadline,
    now,
    ...(active &&
      r.deadline != null && { msLeft: Math.max(0, r.deadline - now) }),
    inbox: mail.inbox,
    ...(hasInboxCursor && mail.comms.length > 0 && { comms: mail.comms }),
    ...(canSend && { canSend }),
    ...(channels && { channels }),
  };
}

// How far a seat could have read by now.
export const seatCursor = (r, who) => ({
  revision: r.revision,
  inbox: readComms(
    r.comms,
    r.state,
    actorSeat(r, who)?.[0] ?? null,
    0,
    r.broadcast,
  ).inbox,
});
// What a request asks for on top of the news. A full view or another route
// goal answers at once, but asking again right after getting it waits.
const extras = ({ full, routeGoal }) =>
  full || routeGoal != null ? `${!!full} ${routeGoal}` : "";
// A cursor that is no whole number, or lies past the end, says nothing about
// what was read. Neither does one from another run.
const position = (value, end) =>
  Number.isSafeInteger(value) && value >= 0 && value <= end ? value : undefined;
const ownCursor = (r, cursor) =>
  !cursor.runId || cursor.runId === r.runId ? cursor : {};

// What each seat was last sent: the steps and lines between from and the
// cursors of the reply. A player that leaves a cursor out, or never moves it
// on, would otherwise get every wait answered at once and spin. This only
// decides when to answer. The player's own cursors decide what the answer
// holds, so a reply that got lost costs a wait and never a line.
export class SentReplies {
  #seats = new Map();
  note(r, who, name, cursor, { revision, inbox, comms, commsOmitted }) {
    const last = this.to(r, who);
    const first = {
      // Only observe lists steps. A reply to a play tells of its own alone.
      revision:
        (name === "observe" ? position(cursor.revision, revision) : null) ??
        revision,
      inbox: commsOmitted
        ? inbox - comms.length
        : cursor.full
          ? 0
          : (position(cursor.inbox, inbox) ?? 0),
    };
    // This reply carries on from the last one unless it left a gap.
    const from = (key) =>
      last && first[key] <= last[key]
        ? Math.min(first[key], last.from[key])
        : first[key];
    const news = last?.revision !== revision || last.inbox !== inbox;
    this.#seats.set(who, {
      runId: r.runId,
      revision,
      inbox,
      from: { revision: from("revision"), inbox: from("inbox") },
      extras: new Set([...(news ? [] : last.extras), extras(cursor)]),
    });
  }
  to(r, who) {
    const sent = this.#seats.get(who);
    return sent?.runId === r.runId ? sent : undefined;
  }
}

export function shouldWaitForChange(r, who, cursor, sent, waitMs) {
  const now = seatCursor(r, who);
  const own = ownCursor(r, cursor);
  const read = (key) => {
    const at = position(own[key], now[key]);
    return (
      at === now[key] ||
      (sent && sent[key] >= now[key] && !(at < sent.from[key]))
    );
  };
  return Boolean(
    waitMs &&
    r.state.phase !== "ended" &&
    r.state.activeSeat !== who &&
    read("revision") &&
    read("inbox") &&
    (!extras(cursor) || sent?.extras.has(extras(cursor))),
  );
}

// For until "message" and "turn". Reads the room alone, so a wake that
// doesn't concern the seat builds no view. New means past what the seat has
// read, by its cursor or its last reply. With neither, it means past the start
// of the wait.
export function keepsWaiting(r, who, cursor, { until, start, sent }) {
  const { phase, activeSeat } = r.state;
  const own = ownCursor(r, cursor);
  const at = (key) => position(own[key], start[key]);
  const seen = (key) =>
    Math.max(at(key) ?? sent?.[key] ?? start[key], sent?.[key] ?? 0);
  const unsentLine =
    seatCursor(r, who).inbox > seen("inbox") ||
    (cursor.full ? 0 : at("inbox")) < sent?.from.inbox;
  return (
    phase === "playing" &&
    activeSeat !== who &&
    (own === cursor || !!sent) &&
    !(r.alerts?.[who]?.revision > seen("revision")) &&
    !(until === "message" && unsentLine)
  );
}

export async function buildRoomPayload({
  r,
  who,
  mcp,
  name,
  args,
  result = {},
  error,
  duplicate = false,
  sentLine,
  waitMs = 0,
  sent,
  seatView,
  listFrames,
}) {
  const cursor = args && typeof args === "object" ? args : {};
  if (mcp && name === "say" && !cursor.full && cursor.compact !== false) {
    return {
      payload: sayReceipt(r, who, cursor, {
        error,
        duplicate,
        entry: sentLine,
      }),
      error,
    };
  }
  const compact = defaultMcpCompact(mcp, r.state.phase, cursor);
  const view = seatView(r, who, {
    ...cursor,
    compact,
    revision:
      name === "observe" || name === "say" ? cursor.revision : undefined,
  });
  if (shouldWaitForChange(r, who, cursor, sent, waitMs)) {
    return { waitTeam: who[0] };
  }
  if (r.issues?.[who]?.rejections) view.myRejections = r.issues[who].rejections;
  const offTurn = r.state.phase === "playing" && r.state.activeSeat !== who;
  if (cursor.until && cursor.until !== "change") {
    if (offTurn && !cursor.waitMs)
      view.waitHint = "until takes effect only with waitMs.";
  } else if (
    waitMs &&
    offTurn &&
    (cursor.full ||
      cursor.routeGoal != null ||
      cursor.revision == null ||
      cursor.inbox == null ||
      cursor.inbox > view.inbox)
  )
    view.waitHint =
      "This answered at once. To wait, omit full and routeGoal. Send the current revision and inbox. The same request again waits while nothing is new. Include boardHash to reuse geometry.";
  if (result.moveResult) {
    view.moveResult = result.moveResult;
    if (view.moveResult.next === "play" && view.deadline != null)
      view.moveResult.msLeft = Math.max(0, view.deadline - view.now);
  }
  if (result.mapPreview) view.mapPreview = result.mapPreview;
  const team = actorSeat(r, who)?.[0] ?? null;
  const since = cursor.since;
  const validRun = !cursor.runId || cursor.runId === r.runId;
  const behind =
    !cursor.full && validRun && Number.isInteger(since) && since >= 0
      ? r.seq - since
      : 0;
  let loadedFrames;
  if (behind > 0 && behind <= 48) {
    loadedFrames = await listFrames(since);
    view.changes = loadedFrames;
  } else if (result.deltas && !(mcp && compact)) {
    view.changes = result.deltas;
  } else if (behind > 0) view.changesOmitted = behind;
  if (view.changes && team) {
    view.changes = view.changes.map((f) => ({
      ...f,
      event: visibleEvent(f.event, team),
    }));
  }
  // The reply that ends a match is an expanded view, but the wait may have
  // spanned many steps, so it tells them like any reply during play.
  if (
    mcp &&
    defaultMcpCompact(mcp, "playing", cursor) &&
    name === "observe" &&
    validRun &&
    r.seq > 0 &&
    Number.isInteger(cursor.revision) &&
    cursor.revision >= 0 &&
    cursor.revision < r.revision &&
    listFrames
  ) {
    const window = eventWindow(r.state.seats.length);
    const startSeq = Math.max(
      0,
      r.seq - Math.min(window.steps, r.revision - cursor.revision),
    );
    const frames =
      loadedFrames && since <= startSeq
        ? loadedFrames
        : await listFrames(startSeq);
    const events = summarizeEvents(
      frames,
      cursor.revision,
      team,
      window.entries,
    );
    if (events.length) {
      view.events = events;
      // Both limits cut the oldest steps. Say how many are missing.
      const missed = Math.min(
        r.seq,
        frames.at(-1).event.revision - cursor.revision,
      );
      const omitted =
        missed - events.reduce((n, e) => n + (e.steps?.length ?? 1), 0);
      if (omitted > 0) view.eventsOmitted = omitted;
    }
  }
  // A belt ride opens the next seat's turn, so lastEvent shows the ride. Tell
  // the play before it, which the next observe already counts as seen.
  if (mcp && result.deltas?.at(-1)?.event.action === "ride")
    view.events = summarizeEvents(result.deltas, cursor.revision, team);
  let finalError = error;
  // Put rejected-command feedback before the large board and route lists.
  // Some clients surface just the error string on a failed call.
  if (finalError && name === "play" && view.attention?.kind === "rejections")
    finalError += " " + view.attention.detail;
  const payload = finalError
    ? { error: finalError, ...view }
    : view.moveResult
      ? { moveResult: view.moveResult, ...view }
      : view;
  return { payload, error: finalError };
}
