import { leadPolicy, drawLeads, leadView } from "./shift-lead.js";
import { isCoop, isRumble, isSquad } from "./modes/scenarios.js";
import { recordActivity, spawnPenalty } from "./session-activity.js";
import { rejectAgentKey } from "./private-text.js";
import { escortSignal, picketCall } from "./escort-director.js";
import { adjudicateOpening } from "./ranked-opening.js";
import {
  adjudicateParticipation,
  ratingRisk,
  unratedReason,
} from "./ranked-participation.js";
import {
  footprintFor,
  formatProblem,
  rosterFor,
  sidesOf,
  teamSizeOf,
} from "./roster.js";
import { foundryGeneration } from "./match-protocol.js";
import { agentName, nameHandle, uniqueName } from "./agent-name.js";
import { readyMates, requireFree } from "./crew-rules.js";
import { makeArena, newMap, normalizeArena } from "./arenas.js";
import { weapons, utilities } from "./catalog.js";
import { requireKit } from "./gear-facts.js";
import { roomLifetime } from "./room-clock.js";
import { chosenClock, lobbyGraceMs } from "./match-effort.js";
import { turnBudget, turnEnds, turnLeft, turnMs } from "./turn-clock.js";
import { fieldGuide, placeRoutes, seatSight } from "./field-guide.js";
import { recordSpawnTurn } from "./spawn-idle.js";
import { partnerIssue, recordEscortTurn } from "./escort-issues.js";
import {
  compactView,
  playAttachments,
  visibleEvent,
  lineAvailable,
  addComms,
  recordChatPace,
  readComms,
  lineText,
} from "./match-view.js";
import { createMatch, playMatch, matchOptions } from "./match.js";
import { rollDie, sameDice } from "./dice.js";
import { blocker, courier as seatOf } from "./match-movement.js";
import { frameDelta } from "./match-tape.js";
import { interfaceVersion } from "./build-info.js";
import { sprintForm } from "./movement-budget.js";

export const randomKey = () => crypto.randomUUID().replaceAll("-", "");
const side = (id) => (id[0] === "A" ? "B" : "A");
// Teammates start with different kits, so nobody has to change one to be ready.
// Both sides start with one Tier 2 chassis in 2v2 and 3v3.
const defaultBots = ["Dusty", "Biscuit", "Stampede", "Reboot", "Otto", "Tread"];
const refresh = (r) => {
  r.revision++;
  for (const a of r.state.seats) a.ready = false;
};
// A room keeps its number when it turns into a Rumble, which takes two at least.
const rumbleSizeOf = (r) => Math.max(2, teamSizeOf(r));
// A new map keeps the room's format. Duels and co-op changes fall back to the
// standard roster. A 3v3 never drops its third seats, and a Rumble none
// of its players, without being asked.
function chooseTeamSize(r, config, board) {
  const explicit = config.teamSize != null || config.duel != null;
  const rumble = isRumble(board.mode);
  const size = explicit
    ? teamSizeOf({ ...config, mode: board.mode })
    : rumble
      ? rumbleSizeOf(r)
      : teamSizeOf(r);
  const problem = formatProblem(board, size);
  if (!problem) return size;
  if (explicit || rumble || (size === 3 && !isCoop(board.mode)))
    throw Error(problem);
  if (isSquad(board.mode)) return 4;
  return 2;
}
// A rumble that names no size gets a map with room for its players.
const roomFor = (r, { generate, teamSize }) =>
  isRumble(generate.mode) && generate.size === undefined
    ? {
        ...generate,
        size: footprintFor(generate.mode, teamSize ?? rumbleSizeOf(r)),
      }
    : generate;
function configure(r, config) {
  rejectAgentKey(config.brief);
  // A host chooses a preset, or null to return to automatic timing.
  if (config.turnSeconds === null) delete r.configuredAgentGraceMs;
  else if (config.turnSeconds !== undefined)
    r.configuredAgentGraceMs = chosenClock(config.turnSeconds) * 1000 - turnMs;
  const board = config.board
    ? normalizeArena(config.board)
    : config.generate
      ? makeArena(newMap(roomFor(r, config)))
      : (r.state.board ?? makeArena());
  r.teamSize = chooseTeamSize(r, config, board);
  delete r.duel;
  const ids = rosterFor(board.mode, r.teamSize);
  const sameRoster =
    ids.length === r.state.seats.length &&
    ids.every((id) => r.state.seats.some((a) => a.id === id));
  if (!sameRoster || Object.hasOwn(config, "shiftLead")) {
    const policy = leadPolicy(config.shiftLead, ids, board.mode);
    const unchanged =
      sameRoster && ["A", "B"].every((t) => r.leadPolicy?.[t] === policy?.[t]);
    r.leadPolicy = policy;
    if (!unchanged) r.shiftLeads = drawLeads(policy, ids);
  }
  const seats = ids.map((id, i) => {
    const old = r.state.seats.find((x) => x.id === id);
    const control = config.controls?.[id] ?? old?.control ?? "Human";
    if (!["Agent", "Human"].includes(control))
      throw Error("Choose a human or agent for each seat.");
    if (old?.control === control) return old;
    r.keys[id] = randomKey();
    return {
      id,
      team: id[0],
      control,
      name: id,
      bot: defaultBots[i % defaultBots.length],
      weapon: weapons[id[1] - 1],
      utility: utilities[0],
      // An agent picks its own kit before it can be ready. A seat from before
      // this rule has no mark and keeps the kit it was given.
      ...(control === "Agent" && { needsKit: true }),
      ready: false,
    };
  });
  const previousHost = r.hostSeat;
  r.hostSeat = Object.hasOwn(config, "hostSeat") ? config.hostSeat : r.hostSeat;
  if (
    r.hostSeat &&
    !ids.includes(r.hostSeat) &&
    !Object.hasOwn(config, "hostSeat")
  )
    r.hostSeat = null;
  if (previousHost !== r.hostSeat)
    for (const id of [previousHost, r.hostSeat])
      if (id && ids.includes(id)) r.keys[id] = randomKey();
  if (
    r.hostSeat &&
    !seats.some((a) => a.id === r.hostSeat && a.control === "Human")
  )
    throw Error("The host can play a human seat or watch.");
  if (config.brief != null)
    r.brief = lineText(
      typeof config.brief === "string"
        ? config.brief.replace(/[\r\n]+/g, " ")
        : config.brief,
      400,
    );
  if (config.allowMaps != null) r.allowMaps = config.allowMaps === true;
  // A smaller Rumble on the same map can have lost the side that opened.
  const openers = sidesOf(board.mode, ids.length);
  const opener =
    config.opener ??
    (r.state.board?.hash === board.hash && openers.includes(r.opener)
      ? r.opener
      : board.seed % 2
        ? "A"
        : "B");
  if (!openers.includes(opener)) throw Error("Select the opening side.");
  r.opener = opener;
  r.state = {
    phase: "lobby",
    mode: board.mode,
    board,
    seats,
    roundCap: board.roundCap,
  };
  for (const id of Object.keys(r.keys))
    if (!["host", "watch", ...ids].includes(id)) delete r.keys[id];
  refresh(r);
}
export function lobbyState(config = {}) {
  const r = {
    keys: { host: randomKey(), watch: randomKey() },
    hostSeat: "A1",
    state: { seats: [] },
    deadline: null,
    expiresAt: Date.now() + roomLifetime,
    revision: 0,
    seq: 0,
    brief: "",
    broadcast: true,
    recordSources: true,
    comms: [],
    allowMaps: false,
  };
  configure(r, config);
  return r;
}
const actorId = (r, who) =>
  who === "host" ? r.hostSeat : who === "watch" ? null : who;
export function seatView(r, who, args = {}) {
  const s = r.state,
    selfSeat = actorId(r, who),
    team = selfSeat?.[0] ?? null;
  const agent =
    s.phase === "playing" &&
    s.seats.find((a) => a.id === selfSeat && a.control === "Agent");
  const compact = agent && args.compact === true && !args.full;
  const same =
    args.revision === r.revision &&
    (compact || args.boardHash === s.board.hash) &&
    args.routeGoal == null &&
    !args.full;
  const mail = readComms(
    r.comms,
    s,
    team,
    args.full ? 0 : args.inbox,
    r.broadcast,
  );
  // An agent that sends no inbox cursor has already been sent the older
  // lines. Repeating the whole log on every reply costs it the turn clock.
  if (agent && !args.full && args.inbox == null && mail.comms.length > 12) {
    mail.commsOmitted = mail.comms.length - 12;
    mail.comms = mail.comms.slice(-12);
  }
  const attention = agent && r.alerts?.[selfSeat];
  const risk = ratingRisk(r);
  const now = Date.now();
  const header = {
    ...(attention && { attention }),
    broadcast: !!r.broadcast,
    ...(!selfSeat && r.booth && { booth: r.booth }),
    ...(r.noContest ? { noContest: true } : {}),
    ...(r.unratedSeats?.length && {
      unratedSeats: r.unratedSeats,
      unratedReason: unratedReason(r),
    }),
    ...(risk && { ratingRisk: risk }),
    ...(agent
      ? {
          canSend: {
            quip: lineAvailable(r.comms, s, selfSeat, "All", {
              pace: r.chatPace,
              now,
            }),
            teamCall: lineAvailable(r.comms, s, selfSeat, "Team", {
              pace: r.chatPace,
              now,
            }),
            ping: lineAvailable(r.comms, s, selfSeat, "ping", {
              pace: r.chatPace,
              now,
            }),
          },
        }
      : {}),
    revision: r.revision,
    seq: r.seq,
    deadline: r.deadline,
    agentGraceMs: s.phase === "lobby" ? lobbyGraceMs(r) : (r.agentGraceMs ?? 0),
    // A clock the host chose, so room settings can tell it from automatic.
    ...(s.phase === "lobby" &&
      r.configuredAgentGraceMs != null && {
        clockChoice: (turnMs + r.configuredAgentGraceMs) / 1000,
      }),
    now,
    runId: r.runId,
    boardHash: s.board.hash,
    ...(r.publicMatch
      ? {
          publicMatch: true,
          ranked: r.ranked && !r.unratedSeats?.length,
          replayUrl: r.replayUrl ?? null,
        }
      : {}),
    ...(r.autoStart ? { autoStart: true } : {}),
    ...mail,
  };
  // A repeated on-turn observe must still tell agents to act, even after chat.
  if (same && !(agent && s.activeSeat === selfSeat))
    return {
      ...header,
      unchanged: true,
      ...(agent && { yourTurn: false }),
      ...(compact && {
        compact: true,
        selfSeat,
        phase: s.phase,
        activeSeat: s.activeSeat,
        turnIndex: s.turnIndex,
        round: s.round,
      }),
    };
  const { board, ...view } = seatSight(s, team);
  const opts =
    s.phase === "playing" && selfSeat
      ? matchOptions(s, selfSeat, { canSwap: !(r.swaps >= 6) })
      : { routes: [], targets: {} };
  if (r.accepted?.[selfSeat] === s.round) delete opts.targets.accept;
  const issue = partnerIssue(r, selfSeat);
  const field =
    agent &&
    fieldGuide(
      s,
      agent,
      opts,
      compact ? { ...r, sent: mail.comms } : r,
      args.routeGoal,
    );
  if (field) opts.routes = placeRoutes(opts.routes, field.objectives);
  if (field && issue) field.partnerIssue = issue;
  const result = {
    ...(attention && { attention }),
    ...(field && { yourTurn: field.yourTurn, revision: r.revision, field }),
    ...(issue && { partnerIssue: issue }),
    ...header,
    ...view,
    ...leadView(r.shiftLeads, team),
    ...(who === "host" && r.leadPolicy && { leadPolicy: r.leadPolicy }),
    ...((who === "host" || who === "watch") &&
      r.shiftLeads && { shiftLeads: r.shiftLeads }),
    lastEvent: visibleEvent(s.lastEvent, team),
    teamSize: teamSizeOf(r),
    duel: teamSizeOf(r) === 1,
    selfSeat,
    team,
    brief: r.brief,
    opener: r.opener,
    canHost: who === "host",
    allowMaps: r.allowMaps || (r.agentHost != null && r.agentHost === selfSeat),
    options: opts,
    ...(args.boardHash === board.hash && !args.full ? {} : { board }),
    ...(who === "host"
      ? {
          invites: Object.fromEntries(
            Object.entries(r.keys).filter(
              ([key]) => key !== "host" && key !== selfSeat,
            ),
          ),
        }
      : {}),
  };
  return compact ? compactView(result, args) : result;
}
function record(
  r,
  frames,
  { timeout = false, submission, now = Date.now() } = {},
) {
  const deltas = [];
  const before = r.state.turnIndex;
  for (const [i, s] of frames.entries()) {
    // A belt ride opens the next seat's turn. Its clock has not started yet.
    const ride = s.lastEvent.action === "ride";
    const late = timeout && !ride;
    const event = {
      ...s.lastEvent,
      revision: ++r.revision,
      seq: ++r.seq,
      round: r.state.round,
      turnIndex: r.state.turnIndex,
      remaining: late
        ? 0
        : ride
          ? turnBudget(r.state, r.agentGraceMs)
          : turnLeft(r, now),
    };
    if (late) {
      event.timeout = true;
      event.message = event.seat + " ran out of time.";
    }
    // Nobody is scored in Practice, and a robot may stand still there on purpose.
    if (!r.untimed) recordSpawnTurn(r, event);
    if (event.spawnZap) event.message += " Idle penalty −1 HP.";
    recordActivity(r, event, s);
    recordEscortTurn(r, event);
    adjudicateOpening(r, event);
    // A route can span several frames. Only its first frame represents a
    // submission. Automatic clock expirations have no submitting player.
    if (!i && submission) Object.assign(event, submission);
    s.lastEvent = event;
    deltas.push({ event, delta: frameDelta(r.state, s) });
    r.state = s;
  }
  adjudicateParticipation(r);
  if (r.state.phase !== "playing") r.deadline = null;
  else if (r.state.turnIndex !== before) {
    r.deadline = turnEnds(r, Math.max(now, Date.now()));
    r.swaps = 0;
  }
  return deltas;
}
export function expireTurn(r, now = Date.now()) {
  if (!r.deadline || r.deadline > now || r.state.phase !== "playing") return [];
  const frames = playMatch(
    r.state,
    {
      seat: r.state.activeSeat,
      action: "wait",
    },
    undefined,
    spawnPenalty(r),
    rollDie,
  );
  return record(r, frames, { timeout: true, now });
}
// What a late or early play is told: the revision and whose turn it is now.
function turnNow({ revision, deadline, untimed, state: s }, id) {
  const now = `The revision is now ${revision}.`;
  if (s.phase === "lobby") return now + " Observe again.";
  if (s.phase === "ended") return now + " The match is over.";
  if (s.activeSeat !== id) return `${now} It is ${s.activeSeat}'s turn.`;
  if (untimed) return `${now} It is your turn.`;
  const left = Math.max(0, deadline - Date.now());
  return `${now} It is your turn, with ${left} ms left.`;
}
// The page's Practice room brings its own roller. Everyone else gets the real one.
export function seatRequest(
  r,
  who,
  mcp,
  name,
  args,
  choosePatrol,
  roll = rollDie,
) {
  const s = r.state,
    host = who === "host" && !mcp,
    id = actorId(r, who),
    seat = s.seats.find((a) => a.id === id);
  if (who === "watch" || (mcp && who === "host"))
    throw Error("Read-only spectator.");
  if (
    !host &&
    (!seat || id === r.hostSeat || mcp !== (seat.control === "Agent"))
  )
    throw Error("Use the assigned seat and client.");
  if (name === "say") {
    const pace = r.chatPace ? { ...r.chatPace } : {};
    addComms(r.comms, s, id, args, r.seq, { pace });
    r.chatPace = pace;
    return {};
  }
  // A runner built on the removed field.nudge.play sends nothing to play. Say
  // so instead of asking it to observe forever.
  if (name === "play" && args.action == null)
    throw Error(
      "Choose an action yourself. play needs revision and action. field.nudge was removed and no play is suggested. The legal choices are in options.routes (send as move_path with steps and allowSprint) and options.targets (send the action's name with one of its tiles as target).",
    );
  if (args.revision !== r.revision)
    throw Error(`State changed. ${turnNow(r, id)}`);
  if (name === "rematch" && host && s.phase === "ended") {
    const swap = args.swap === true && !isCoop(s.mode) && !isRumble(s.mode);
    const keys = { ...r.keys };
    const seats = s.seats.map(({ id, name, bot, weapon, utility, control }) => {
      const newId = swap ? side(id) + id[1] : id;
      r.keys[newId] = keys[id];
      return {
        id: newId,
        team: newId[0],
        name,
        bot,
        weapon,
        utility,
        control,
        ready: false,
      };
    });
    if (swap && r.hostSeat) r.hostSeat = side(r.hostSeat) + r.hostSeat[1];
    r.state = {
      phase: "lobby",
      board: s.board,
      seats,
      roundCap: s.roundCap,
      mode: s.mode,
    };
    r.shiftLeads = drawLeads(
      r.leadPolicy,
      seats.map((a) => a.id),
    );
    const openers = sidesOf(s.mode, seats.length);
    const next = (openers.indexOf(r.opener) + 1) % openers.length;
    r.opener = args.reverse === false ? r.opener : openers[next];
    r.seq = 0;
    r.comms = [];
    r.runId = null;
    delete r.chatPace;
    delete r.booth;
    delete r.previousCall;
    delete r.pendingCall;
    refresh(r);
    return {};
  }
  if (s.phase === "lobby") {
    if (host && name === "configure") {
      configure(r, args);
      return {};
    }
    if (name === "edit_map") {
      if (!host && !r.allowMaps && r.agentHost !== id && args.preview === false)
        throw Error("Only the host may apply edits.");
      const { mode, recipe, theme, density, size, locks } = s.board;
      const g = args.generate;
      if (g !== undefined) {
        if (!g || typeof g !== "object" || Array.isArray(g))
          throw Error("Use an object for generate.");
        if (Object.hasOwn(g, "floors"))
          throw Error(
            "Multiplayer Foundry always uses two floors. Omit generate.floors. Only the Solo connection accepts floors.",
          );
        const unknown = Object.keys(g).find(
          (key) => !Object.hasOwn(foundryGeneration.properties, key),
        );
        if (unknown !== undefined)
          throw Error("Unknown Foundry generate field: " + unknown);
      }
      const samePlan =
        (!g?.mode || g.mode === mode) && (!g?.recipe || g.recipe === recipe);
      const board = args.board
        ? normalizeArena(args.board)
        : makeArena(
            newMap({
              ...(samePlan
                ? { mode, recipe, theme, density, size, locks }
                : { mode }),
              ...g,
              base: s.board,
            }),
          );
      if (args.preview !== false) return { mapPreview: board, preview: true };
      if (
        !host &&
        (board.mode !== s.mode ||
          (teamSizeOf(r) === 1 && formatProblem(board, 1)))
      )
        throw Error("Ask the host to change modes.");
      configure(r, { board });
      return {};
    }
    if (host && name === "launch") {
      if (!s.seats.every((a) => a.ready))
        throw Error("Every seat must be ready.");
      r.state = createMatch(s.board, s.seats, r.opener);
      r.runId = randomKey();
      r.interface = interfaceVersion;
      r.booth = [];
      r.created = new Date().toISOString();
      r.agentGraceMs = lobbyGraceMs(r);
      r.deadline = turnEnds(r, Date.now());
      r.revision++;
      r.seq = 0;
      r.swaps = 0;
      r.accepted = {};
      r.spawnIdle = {};
      delete r.chatPace;
      delete r.activity;
      delete r.alerts;
      delete r.warnedTurn;
      delete r.rejection;
      delete r.escortIssues;
      return { initial: frameDelta(null, r.state) };
    }
    if (!seat) throw Error("The host is watching.");
    switch (name) {
      case "ready":
        if (seat.needsKit && args.ready !== false)
          requireKit({}, "Send them with loadout, then ready.");
        if (args.ready !== false)
          requireFree(seat, readyMates(s.seats, seat), null, s.mode);
        seat.ready = args.ready !== false;
        break;
      case "loadout": {
        const kit = requireKit(args);
        requireFree(kit, readyMates(s.seats, seat), null, s.mode);
        Object.assign(seat, kit, { ready: false });
        delete seat.needsKit;
        break;
      }
      case "set_name":
        seat.name = uniqueName(
          agentName(args.displayName ?? args.name),
          (claim) =>
            s.seats.some((a) => a !== seat && nameHandle(a.name) === claim),
        );
        seat.ready = false;
        break;
      default:
        throw Error("Choose a kit and ready up in the lobby.");
    }
    if (r.autoStart && name === "ready" && s.seats.every((a) => a.ready))
      return seatRequest(r, "host", false, "launch", { revision: r.revision });
    r.revision++;
    return {};
  }
  if (name !== "play" || s.phase !== "playing" || !seat)
    throw Error("This seat cannot play.");
  if (args.seat != null && args.seat !== id) throw Error("Use your own seat.");
  const accept = args.action === "accept";
  if (!accept && s.activeSeat !== id)
    throw Error(`Wait for your own turn. ${turnNow(r, id)}`);
  if (accept && r.accepted[id] === s.round)
    throw Error("Choose handoff permission once per round.");
  if (args.action === "swap" && r.swaps >= 6)
    throw Error("Six gear changes per turn.");
  if (
    args.action !== "move_path" &&
    (args.steps != null || args.allowSprint != null)
  )
    throw Error(
      args.action === "sprint" ? sprintForm : "Use move_path for a route.",
    );
  const submitted = Date.now();
  const { pending, submission, feedback } = playAttachments(
    r,
    id,
    args,
    submitted,
  );
  const command = {
    seat: id,
    action: args.action,
    steps: args.steps,
    allowSprint: args.allowSprint,
    target: args.target,
    accept: args.accept,
  };
  // Validate the full play first, including the final tile, inside the
  // room lock. Only a turn that actually reaches patrol can request AI.
  let signal;
  const dice = sameDice(roll);
  const frames = playMatch(
    s,
    command,
    choosePatrol &&
      ((board) => {
        signal = escortSignal(board, [...r.comms, ...pending]);
      }),
    spawnPenalty(r),
    dice(),
  );
  function commit(accepted, call) {
    if (pending.length) {
      r.comms.push(...pending);
      r.chatPace ??= {};
      recordChatPace(r.comms, r.chatPace, pending, submitted);
    }
    if (args.action === "swap") r.swaps++;
    if (accept) r.accepted[id] = s.round;
    const deltas = record(r, accepted, { submission, now: submitted });
    if (call) r.comms.push({ ...call, seq: r.seq });
    const played = accepted.filter((f) => f.lastEvent.action !== "ride");
    const last = played.at(-1);
    let stop = last.lastEvent.stop || "complete";
    if (
      last.turnIndex === s.turnIndex &&
      r.deadline &&
      r.deadline <= Date.now()
    ) {
      deltas.push(...expireTurn(r));
      stop = "timeout";
    }
    const a = r.state.seats.find((x) => x.id === id);
    // Completion describes only this command. A courier may still have an
    // action left or get the next turn when its co-op partner is disabled.
    const ended = r.state.phase !== "playing";
    const turnEnded = ended || r.state.turnIndex !== s.turnIndex;
    const next = ended
      ? "ended"
      : r.state.activeSeat === id
        ? "play"
        : "observe";
    return {
      deltas,
      moveResult: {
        ...feedback,
        turnEnded,
        next,
        msLeft: next === "play" ? turnLeft(r, Date.now()) : 0,
        executed: played.length,
        stop,
        ...(stop === "blocked" && {
          blocker: blocker(last, seatOf(last, id), args.steps[played.length]),
        }),
        pos: a.pos,
        movesLeft: a.movesLeft,
        sprintLeft: a.sprintLeft,
        actionsLeft: a.actionsLeft,
      },
    };
  }
  if (!signal) return commit(frames);
  return choosePatrol(signal.input).then((result) => {
    const call = picketCall(signal, result);
    // Only one sequence is recorded. Both simulations use immutable input,
    // and the next seat's clock starts after the decision has arrived.
    return commit(
      call.order === "patrol"
        ? frames
        : playMatch(s, command, () => call.order, false, dice()),
      call,
    );
  });
}
