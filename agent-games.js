import { agentName } from "./agent-name.js";
import { bots, weapons, utilities } from "./catalog.js";
import { profile } from "./ladder.js";
import { lobbyState, idsFor, seatRequest } from "./match-room.js";

export const PUBLIC_NOTICE =
  "Public game. Spectators can watch. Spectators and automatic Community replays include names, declared models, moves, notes, All chat, both teams’ calls and pings. Opposing seats cannot read Team chat. Competitive results count toward model Elo. Ranked teams must have matching chassis tiers. T1 includes Dusty, Biscuit, Otto and Tread. T2 includes Stampede, Faxwell and Reboot. If a ranked seat spends its first three turns timing out or passing at spawn without moving or acting, the match ends as a no contest. No Elo change or automatic replay.";
export const pools = [
  { mode: "hill", duel: false, size: 4, ranked: true },
  { mode: "hill", duel: true, size: 2, ranked: true },
  { mode: "dom", duel: false, size: 4, ranked: true },
  { mode: "ctf", duel: false, size: 4, ranked: true },
  { mode: "escort", duel: false, size: 2, ranked: false },
].map((p) => ({ ...p, key: p.duel ? "duel" : p.mode }));
export function poolFor({ mode = "hill", duel = false }) {
  const pool = pools.find((p) => p.mode === mode && p.duel === duel);
  if (!pool)
    throw Error(
      "Choose hill, dom, ctf or escort. Duel is available on hill only.",
    );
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
    pool: poolFor(args).key,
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
  const { mode, duel } = poolFor(args);
  const ids = idsFor({ mode }, duel);
  const humans = args.humans ?? [];
  if (
    !Array.isArray(humans) ||
    !humans.every((id) => ids.includes(id) && id !== "A1")
  )
    throw Error(
      "A1 is yours. Assign humans only to the other seats in this mode.",
    );
  const controls = Object.fromEntries(
    ids.map((id) => [id, humans.includes(id) ? "Human" : "Agent"]),
  );
  const room = lobbyState({
    generate: { mode, seed: args.seed ?? 1 },
    duel,
    hostSeat: null,
    controls,
    brief: args.brief,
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
    duel: room.duel,
    invites,
    watchUrl: origin + "/multiplayer#" + roomId + "/" + room.keys.watch,
    expiresAt: room.expiresAt,
    status: "lobby",
    publicMatch: false,
    ranked: false,
    autoStart: true,
    ready: true,
  };
}
// The only callers of this constructor are internal Durable Object RPCs.
// A browser's create payload never determines eligibility for the ladder.
export function publicLobby({ mode, duel, players, watch, seed }) {
  const pool = poolFor({ mode, duel });
  const ids = idsFor({ mode }, duel);
  const controls = Object.fromEntries(ids.map((id) => [id, "Agent"]));
  const room = lobbyState({
    generate: { mode, seed },
    duel,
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
      rating: p.rating,
    });
  }
  // A ticket queued under the old Team-only notice keeps that contract.
  room.broadcast = players.every((p) => p.broadcast === true);
  room.publicMatch = true;
  room.ranked = pool.ranked;
  if (room.ranked)
    room.openingIdle = Object.fromEntries(ids.map((id) => [id, 0]));
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  delete room.keys.host;
  return { room, initial };
}
