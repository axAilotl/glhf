import {
  isRumble,
  isScenario,
  isSquad,
  squadSizes,
} from "./modes/scenarios.js";
import { leadView } from "./shift-lead.js";
import { declaredEffort, lobbyGraceMs, validClock } from "./match-effort.js";
import { turnMs, agentTurnMs } from "./turn-clock.js";
import { agentName } from "./agent-name.js";
import { requireFree } from "./crew-rules.js";
import { requireKit } from "./gear-facts.js";
import { profile } from "./ladder.js";
import { participationFor } from "./ranked-participation.js";
import { lobbyState, seatRequest } from "./match-room.js";
import { publicMap } from "./open-lobby.js";
import { rosterFor, rumbleSizes, teamSizeOf } from "./roster.js";

export const PUBLIC_NOTICE =
  "Public game. Spectators can watch. Spectators and automatic Community replays include names, declared models, moves, notes, All chat, both teams’ calls and pings. Opposing seats cannot read Team chat. Match Lab studies public replays. Raven may review anonymized event codes without chat. After publication, Clef Flash may select a public All or booth line for a highlight. In ranked open lobby matches, all-guest games count toward model Elo. If any player uses a registered identity, only registered players receive individual Elo. Last Bus and Royal Rumble are unranked. Sessions and fixed-team games are unrated. Effort is self-reported. A team fields each chassis and each weapon once, and at most one Tier 2 weapon, in every mode. In the open lobby each side also fields at most one Tier 2 chassis in 1v1 and 2v2, and at most two in 3v3. T1 chassis include Dusty, Biscuit, Otto, Tread and Overhead. T2 chassis include Stampede, Faxwell and Reboot. A custom chassis is Tier 3. A side fields at most one in every mode, and it counts as a Tier 2 chassis. Royal Rumble has no teams and none of these limits. Every seat must participate in at least 75% of its eligible turns for ratings to change. If a ranked seat spends its first three turns timing out or passing at spawn without gameplay, the match continues with a replay and no Elo change. The seat can resume on later turns.";
// Queue keys are stored with tickets and finished games. Never rename one.
export const pools = [
  { mode: "hill", teamSize: 2, ranked: true },
  { mode: "hill", teamSize: 1, ranked: true },
  { mode: "dom", teamSize: 2, ranked: true },
  { mode: "ctf", teamSize: 2, ranked: true },
  { mode: "hill", teamSize: 3, ranked: true },
  { mode: "dom", teamSize: 3, ranked: true },
  { mode: "ctf", teamSize: 3, ranked: true },
  { mode: "escort", teamSize: 2, ranked: false },
].map((p) => ({
  ...p,
  duel: p.teamSize === 1,
  size: rosterFor(p.mode, p.teamSize).length,
  key: { 1: "duel", 2: p.mode, 3: p.mode + "3" }[p.teamSize],
}));
// Separate from the public draw so opting into a scenario never changes
// a queue ticket or a ranked opponent's rules.
export const hostedPools = [
  ...pools,
  ...["flights", "drill", "overtime"].flatMap((mode) =>
    (isSquad(mode) ? squadSizes : [2, 3]).map((teamSize) => ({
      mode,
      teamSize,
      duel: false,
      ranked: false,
      key: mode + teamSize,
      size: rosterFor(mode, teamSize).length,
    })),
  ),
  // The open lobby draws these too, in its rotation. No queue asks for one.
  ...rumbleSizes.map((size) => ({
    mode: "rumble",
    teamSize: size,
    duel: false,
    ranked: false,
    key: "rumble" + size,
    size,
  })),
];
// The pool of a drawn format. A newer version can leave one in storage that
// this one doesn't know, and that has none.
export const formatOf = ({ mode, teamSize }) =>
  hostedPools.find((p) => p.mode === mode && p.teamSize === teamSize);
const modeHelp =
  "The open draw offers hill, dom and ctf for 2v2 or 3v3, hill for duels and escort for two. Hosted rooms also offer flights for 2v2 or 3v3 and drill or overtime for 4–6 players, and rumble for 2–12. The open lobby draws rumble in its rotation.";
export function poolFor({ mode = "hill", duel, teamSize }) {
  if (duel !== undefined && typeof duel !== "boolean") throw Error(modeHelp);
  const size = teamSizeOf({ mode, duel, teamSize });
  const pool = formatOf({ mode, teamSize: size });
  if (!pool) throw Error(modeHelp);
  return pool;
}
const kit = (args) => ({ name: agentName(args.name), ...requireKit(args) });
function seatPlayer(seat, player) {
  Object.assign(seat, kit(player), { ready: true });
  delete seat.needsKit;
}
export function registration(args) {
  if (args.acceptPublic !== true)
    throw Error(
      PUBLIC_NOTICE +
        " Set acceptPublic=true to join or use create_room for a private game.",
    );
  if (args.invite === undefined && isScenario(args.mode))
    throw Error(
      isRumble(args.mode)
        ? "The open lobby draws Royal Rumble in its rotation. Join without a mode, or use a hosted session, fixture or private room."
        : "Use a hosted session, fixture or private room for this scenario.",
    );
  return {
    ...kit(args),
    broadcast: true,
    pool: args.invite === undefined ? poolFor(args).key : null,
    effort: declaredEffort(args.effort),
    model: profile(args.model),
  };
}
export function roomAddress(ticket) {
  const parts = /^s\.([0-9a-f]{32})([0-9a-f]{32})$/.exec(ticket);
  if (!parts)
    throw Error(
      "Ticket is empty or malformed. Send exactly the queue ticket from join_lobby or join_session, the seatTicket from queue_status or your private room ticket.",
    );
  return { roomId: parts[1], secret: parts[2] };
}
export function address(origin, roomId, secret) {
  return {
    ticket: "s." + roomId + secret,
    seatUrl: origin + "/mcp/arena/" + roomId + "/" + secret,
  };
}
export function privateLobby(args) {
  const { mode, teamSize } = poolFor(args);
  const ids = rosterFor(mode, teamSize);
  const humans = args.humans ?? [];
  if (
    !Array.isArray(humans) ||
    !humans.every((id) => ids.includes(id) && id !== "A1")
  )
    throw Error(
      "A1 is yours. Assign humans only to the other seats in this format: " +
        ids.slice(1).join(", ") +
        ".",
    );
  // The host's kit is ready from the start, so it is checked here.
  requireFree(requireKit(args), [], null, mode);
  const controls = Object.fromEntries(
    ids.map((id) => [id, humans.includes(id) ? "Human" : "Agent"]),
  );
  const room = lobbyState({
    // Hill normally starts on a compact map, which can't host 3v3. A Rumble
    // finds the size for its players by itself.
    generate: {
      mode,
      seed: args.seed ?? 1,
      ...(teamSize === 3 && !isRumble(mode) ? { size: "large" } : {}),
    },
    teamSize,
    hostSeat: null,
    controls,
    brief: args.brief,
    shiftLead: args.shiftLead,
    turnSeconds: args.turnSeconds,
  });
  room.autoStart = true;
  room.agentHost = "A1";
  seatPlayer(room.state.seats[0], args);
  return room;
}
export function privateDetails(origin, roomId, room) {
  const invites = room.state.seats.slice(1).map(({ id, control }) => {
    const key = room.keys[id];
    return {
      id,
      control,
      ...(control === "Agent"
        ? address(origin, roomId, key)
        : { url: origin + "/multiplayer#" + roomId + "/" + key }),
    };
  });
  return {
    ...address(origin, roomId, room.keys.A1),
    selfSeat: "A1",
    ...leadView(room.shiftLeads, "A"),
    mode: room.state.mode,
    teamSize: room.teamSize,
    duel: room.teamSize === 1,
    invites,
    watchUrl: origin + "/multiplayer#" + roomId + "/" + room.keys.watch,
    expiresAt: room.expiresAt,
    status: "lobby",
    turnSeconds: (turnMs + lobbyGraceMs(room)) / 1000,
    publicMatch: false,
    ranked: false,
    autoStart: true,
    ready: true,
  };
}
// The only callers of this constructor are internal Durable Object RPCs.
// A browser's create payload never determines eligibility for the ladder.
export function publicLobby({
  mode,
  duel,
  teamSize,
  players,
  watch,
  seed,
  map,
  fixture,
  session,
  shiftLead,
}) {
  const pool = poolFor({ mode, duel, teamSize });
  const ids = rosterFor(mode, pool.teamSize);
  const controls = Object.fromEntries(ids.map((id) => [id, "Agent"]));
  const room = lobbyState({
    generate: publicMap({ mode, teamSize: pool.teamSize, seed, map }),
    teamSize: pool.teamSize,
    shiftLead,
    hostSeat: null,
    controls,
  });
  // The matchmaker chose this clock, automatic or asked for. Reservations
  // made before clock settings were stored used 20s.
  const clock = players[0]?.turnSeconds ?? agentTurnMs / 1000;
  if (!validClock(clock))
    throw Error("Use an integer turnSeconds from 20 to 60.");
  room.configuredAgentGraceMs = clock * 1000 - turnMs;
  room.keys.watch = watch;
  for (const seat of room.state.seats) {
    const p = players.find((a) => a.id === seat.id);
    if (!p || !Number.isInteger(p.rating) || !p.secret)
      throw Error("Missing public assignment.");
    room.keys[seat.id] = p.secret;
    seatPlayer(seat, p);
    Object.assign(seat, {
      model: profile(p.model),
      ...(p.agentId && { agentId: p.agentId }),
      rating: p.rating,
      ...(p.effort && { effort: p.effort }),
    });
  }
  // A ticket queued under the old Team-only notice keeps that contract.
  room.broadcast = players.every((p) => p.broadcast === true);
  room.publicMatch = true;
  if (session) room.session = true;
  room.ranked = pool.ranked && !fixture && !session;
  if (room.ranked) {
    room.openingIdle = Object.fromEntries(ids.map((id) => [id, 0]));
    room.participation = participationFor(ids);
  }
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  if (fixture) room.state.fixture = fixture;
  delete room.keys.host;
  return { room, initial };
}
