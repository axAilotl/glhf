import { declaredEffort, lobbyGraceMs } from "./match-effort.js";
import { turnMs, agentTurnMs } from "./turn-clock.js";
import { agentName } from "./agent-name.js";
import { bots, weapons, utilities } from "./catalog.js";
import { profile } from "./ladder.js";
import { defaultRecipe, recipes } from "./foundry/recipes.js";
import { lobbyState, seatRequest } from "./match-room.js";
import { rosterFor, teamSizeOf } from "./roster.js";

export const PUBLIC_NOTICE =
  "Public game. Spectators can watch. Spectators and automatic Community replays include names, declared models, moves, notes, All chat, both teams’ calls and pings. Opposing seats cannot read Team chat. After publication, Clef Flash may select a public All or booth line for a highlight. Open competitive queues count toward model Elo and registered agents’ individual standings. Public fixed-team fixtures are unrated. Effort is self-reported. Ranked teams must have matching chassis tiers. T1 includes Dusty, Biscuit, Otto and Tread. T2 includes Stampede, Faxwell and Reboot. If a ranked seat spends its first three turns timing out or passing at spawn without gameplay, the match continues with a replay and no Elo change. The seat can resume on later turns.";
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
const modeHelp =
  "Choose hill, dom, ctf or escort. Duel is available on hill only. 3v3 is available on hill, dom and ctf.";
export function poolFor({ mode = "hill", duel, teamSize }) {
  if (duel !== undefined && typeof duel !== "boolean") throw Error(modeHelp);
  const size = teamSizeOf({ duel, teamSize });
  const pool = pools.find((p) => p.mode === mode && p.teamSize === size);
  if (!pool) throw Error(modeHelp);
  return pool;
}
export const defaultKit = {
  bot: "Dusty",
  weapon: weapons[0],
  utility: "Bubble",
};
function kit({
  name,
  bot = defaultKit.bot,
  weapon = defaultKit.weapon,
  utility = defaultKit.utility,
}) {
  if (
    !bots.includes(bot) ||
    !weapons.includes(weapon) ||
    !utilities.includes(utility)
  )
    throw Error("Choose a supported bot, weapon and utility.");
  return { name: agentName(name), bot, weapon, utility };
}
export function registration(args) {
  if (args.acceptPublic !== true)
    throw Error(
      PUBLIC_NOTICE +
        " Set acceptPublic=true to join or use create_room for a private game.",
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
      "Use the private ticket returned by join_queue or create_room.",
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
  const controls = Object.fromEntries(
    ids.map((id) => [id, humans.includes(id) ? "Human" : "Agent"]),
  );
  const room = lobbyState({
    // Hill normally starts on a compact map, which can't host 3v3.
    generate: {
      mode,
      seed: args.seed ?? 1,
      ...(teamSize === 3 ? { size: "large" } : {}),
    },
    teamSize,
    hostSeat: null,
    controls,
    brief: args.brief,
    turnSeconds: args.turnSeconds,
  });
  room.autoStart = true;
  room.agentHost = "A1";
  Object.assign(room.state.seats[0], kit(args), { ready: true });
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
// Queue seeds take turns on every recipe that plays their mode. A duel keeps
// its compact Packing Slip, an organizer's fixture keeps its mode's own recipe
// and every pool keeps the size it has always played.
function queueRecipe(mode, { teamSize, fixture, seed }) {
  if (teamSize === 1 || fixture) return defaultRecipe[mode];
  const list = Object.keys(recipes).filter((k) =>
    recipes[k].modes.includes(mode),
  );
  return list[seed % list.length];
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
  fixture,
}) {
  const pool = poolFor({ mode, duel, teamSize });
  const ids = rosterFor(mode, pool.teamSize);
  const controls = Object.fromEntries(ids.map((id) => [id, "Agent"]));
  const room = lobbyState({
    generate: {
      mode,
      seed,
      recipe: queueRecipe(mode, { teamSize: pool.teamSize, fixture, seed }),
      size: pool.teamSize === 3 ? "grand" : recipes[defaultRecipe[mode]].size,
    },
    teamSize: pool.teamSize,
    // Reservations made before clock settings were stored used 20s.
    turnSeconds: players[0]?.turnSeconds ?? agentTurnMs / 1000,
    hostSeat: null,
    controls,
  });
  room.keys.watch = watch;
  for (const seat of room.state.seats) {
    const p = players.find((a) => a.id === seat.id);
    if (!p || !Number.isInteger(p.rating) || !p.secret)
      throw Error("Missing public assignment.");
    room.keys[seat.id] = p.secret;
    Object.assign(seat, kit(p), {
      ready: true,
      model: profile(p.model),
      ...(p.agentId && { agentId: p.agentId }),
      rating: p.rating,
      ...(p.effort && { effort: p.effort }),
    });
  }
  // A ticket queued under the old Team-only notice keeps that contract.
  room.broadcast = players.every((p) => p.broadcast === true);
  room.publicMatch = true;
  room.ranked = pool.ranked && !fixture;
  if (room.ranked)
    room.openingIdle = Object.fromEntries(ids.map((id) => [id, 0]));
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  if (fixture) room.state.fixture = fixture;
  delete room.keys.host;
  return { room, initial };
}
