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
const walkNews = (e) =>
  (e.stop && e.stop !== "exhausted") ||
  e.disabled ||
  e.announcement ||
  e.respawn;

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
      !prev.respawn &&
      !prev.disabled &&
      !prev.announcement &&
      !prev.blasts &&
      !prev.slides &&
      !e.note
    ) {
      prev.action = "move_path";
      prev.steps.push(e.action);
      prev.to = e.to;
      prev.seq = e.seq;
      prev.revision = e.revision;
      if (e.sprint) prev.sprint = true;
      if (e.stop && e.stop !== "exhausted") prev.stop = e.stop;
      if (e.respawn) prev.respawn = e.respawn;
      if (e.disabled) prev.disabled = e.disabled;
      if (e.announcement) prev.announcement = e.announcement;
      if (e.blasts) prev.blasts = e.blasts;
      if (e.slides) prev.slides = e.slides;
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
    marks,
    doubles,
    flags,
    tiedCaptures,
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
    ...view
  },
  args = {},
) {
  const routes = options.routes.map(compactRoute);
  // boardHash says the seat already holds this match's static parts: the map
  // key and rules, and the roster with each seat's model, effort and rating.
  // field.players still names every other seat on each reply. Omitting
  // boardHash once, or full=true, returns the roster again.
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

export function shouldWaitForChange(r, who, cursor, view, waitMs) {
  return Boolean(
    waitMs &&
    // A missing geometry cache key should cost bytes, not busy-poll
    // an unchanged off-turn seat. Return geometry on the wake-up read.
    (view.unchanged ||
      (cursor.boardHash == null &&
        cursor.revision === r.revision &&
        !cursor.full &&
        cursor.routeGoal == null &&
        r.state.phase === "playing")) &&
    cursor.inbox === view.inbox &&
    (cursor.since == null || cursor.since === view.seq) &&
    (!cursor.runId || cursor.runId === view.runId) &&
    r.state.phase !== "ended" &&
    r.state.activeSeat !== who,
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
    };
  }
  const compact = defaultMcpCompact(mcp, r.state.phase, cursor);
  const view = seatView(r, who, {
    ...cursor,
    compact,
    revision:
      name === "observe" || name === "say" ? cursor.revision : undefined,
  });
  if (shouldWaitForChange(r, who, cursor, view, waitMs)) {
    return { waitTeam: who[0] };
  }
  if (r.issues?.[who]?.rejections) view.myRejections = r.issues[who].rejections;
  if (
    waitMs &&
    r.state.activeSeat !== who &&
    r.state.phase === "playing" &&
    (cursor.full ||
      cursor.routeGoal != null ||
      cursor.revision == null ||
      cursor.inbox == null ||
      cursor.inbox > view.inbox)
  )
    view.waitHint =
      "To wait, omit full and routeGoal. Send the current revision and inbox. Include boardHash to reuse geometry.";
  if (result.moveResult) {
    view.moveResult = result.moveResult;
    if (view.moveResult.next === "play")
      view.moveResult.msLeft = Math.max(0, view.deadline - view.now);
  }
  if (result.mapPreview) view.mapPreview = result.mapPreview;
  const team = actorSeat(r, who)?.[0] ?? null;
  const since = cursor.since;
  const validRun = !cursor.runId || cursor.runId === r.runId;
  let loadedFrames;
  if (
    !cursor.full &&
    validRun &&
    Number.isInteger(since) &&
    since >= 0 &&
    since < r.seq &&
    r.seq - since <= 48
  ) {
    loadedFrames = await listFrames(since);
    view.changes = loadedFrames;
  } else if (result.deltas && !(mcp && compact)) {
    view.changes = result.deltas;
  }
  if (view.changes && team) {
    view.changes = view.changes.map((f) => ({
      ...f,
      event: visibleEvent(f.event, team),
    }));
  }
  if (
    mcp &&
    compact &&
    name === "observe" &&
    validRun &&
    r.seq > 0 &&
    Number.isInteger(cursor.revision) &&
    cursor.revision >= 0 &&
    cursor.revision < r.revision &&
    listFrames
  ) {
    const startSeq = Math.max(
      0,
      r.seq - Math.min(48, r.revision - cursor.revision),
    );
    const frames =
      loadedFrames && since <= startSeq
        ? loadedFrames
        : await listFrames(startSeq);
    const events = summarizeEvents(frames, cursor.revision, team);
    if (events.length) view.events = events;
  }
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
