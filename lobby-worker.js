// Commands for the open lobby, the kit step and game master sessions.
import {
  agentDigest,
  joinDigest,
  fixtureDigest,
  masterDigest,
  partyDigest,
} from "./agent-identity.js";
import { waitDuration } from "./change-wait.js";
import { fixtureNotice } from "./fixture.js";
import { buildFacts, kitChoices, kitTerms } from "./gear-facts.js";
import { lobbyEntry, openEntry } from "./lobby-protocol.js";
import {
  masterRole,
  attendanceBrief,
  nudgeBrief,
  finishBrief,
  everyoneAlone,
  playerBrief,
} from "./session-brief.js";
import { randomKey } from "./match-room.js";

export const queueToken = (t) =>
  typeof t === "string" && /^q\.[a-f0-9]{64}$/.test(t);

export function requireQueueToken(ticket) {
  if (!queueToken(ticket))
    throw Error("Use your own ticket from join_lobby or join_session.");
}

export async function limitNewGames(req, env) {
  const limit = await env.AGENT_LIMIT.limit({
    key: req.headers.get("CF-Connecting-IP") || "local",
  });
  if (!limit.success)
    throw Error("Too many new game requests. Try again in a minute.");
}
// Stored results keep same-site paths. Agents get links they can open.
function absolute(origin, value) {
  if (Array.isArray(value)) return value.map((v) => absolute(origin, v));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [
      key,
      ["watchUrl", "replayUrl"].includes(key) && v?.startsWith("/")
        ? origin + v
        : absolute(origin, v),
    ]),
  );
}
export const sessionView = (origin, view) =>
  view.session === true
    ? {
        ...absolute(origin, view),
        sessionUrl: origin + "/agents#session/" + view.fixtureId,
      }
    : view;
const kitFacts = (board) => ({
  terms: kitTerms,
  build: buildFacts(),
  ...Object.fromEntries(
    Object.entries(kitChoices).map(([field, { facts }]) => [
      field,
      facts(board),
    ]),
  ),
});
// A ticket that isn't in a room yet, or was closed with a reason.
export function waitingView(origin, row) {
  return {
    ...row,
    ...(row.session && {
      session: {
        ...absolute(origin, row.session),
        sessionUrl: origin + "/agents#session/" + row.session.fixtureId,
      },
    }),
    // The facts travel with the map, once per match.
    ...(row.board && !row.ready && { kits: kitFacts(row.board) }),
  };
}
export function statusCursor({ inbox, boardHash }) {
  if (inbox !== undefined && (!Number.isSafeInteger(inbox) || inbox < 0))
    throw Error("Send the inbox number from your last queue_status.");
  if (boardHash !== undefined && typeof boardHash !== "string")
    throw Error("Send the boardHash from your last queue_status.");
  return { inbox, boardHash };
}

// Returns undefined for a tool that belongs to someone else.
export async function lobbyCommand(
  { req, env, origin, matchmaker, view },
  name,
  args,
) {
  if (name === "lobby_say" || name === "choose_kit") {
    const { ticket } = args;
    requireQueueToken(ticket);
    const cursor = statusCursor(args);
    return view(
      name === "lobby_say"
        ? await matchmaker.say(ticket, {
            channel: args.channel,
            text: args.text,
            ...cursor,
          })
        : await matchmaker.chooseKit(ticket, {
            bot: args.bot,
            build: args.build,
            weapon: args.weapon,
            utility: args.utility,
            keep: args.keep,
            ...cursor,
          }),
    );
  }
  if (name === "run_session") {
    const digest = await masterDigest(args.gameKey);
    const { action, rounds, place, open, alertCursor } = args;
    if (
      alertCursor !== undefined &&
      (!Number.isSafeInteger(alertCursor) || alertCursor < 0)
    )
      throw Error("Use the alertCursor from the last run_session response.");
    const status = await matchmaker.runSession(
      digest,
      { action, rounds, place, open, alertCursor, ...statusCursor(args) },
      waitDuration(args.waitMs),
    );
    // Only the authenticated GM receives these instructions. Public status
    // and player observations have separate audiences.
    const result = sessionView(origin, status);
    if (status.alerts?.length) result.next = nudgeBrief;
    else if (status.status === "between") result.next = finishBrief;
    return result;
  }
  if (!["join_lobby", "join_session", "create_session"].includes(name)) return;
  await limitNewGames(req, env);
  const digest =
    args.agentKey === undefined ? undefined : await agentDigest(args.agentKey);
  if (name === "create_session") {
    const { agentKey, ...options } = args;
    const gameKey = "g." + randomKey() + randomKey();
    const session = await matchmaker.createSession(
      options,
      await masterDigest(gameKey),
      digest,
    );
    return {
      ...sessionView(origin, session),
      gameKey,
      playerBrief: playerBrief(origin, session.effort, everyoneAlone(session)),
      next: `Save gameKey privately now. It is shown only once. ${masterRole} Send each player only their own join code, assignment and playerBrief. ${attendanceBrief} ${nudgeBrief}`,
    };
  }
  if (name === "join_session") {
    const { party, partySize, sizes, ...entry } = args;
    if ([party, partySize, sizes].some((v) => v !== undefined))
      throw Error("A session sets its own size and sides. Send only the code.");
    return view(
      await matchmaker.join(
        lobbyEntry(entry, fixtureNotice),
        digest,
        await fixtureDigest(args.invite),
      ),
    );
  }
  const party =
    args.party === undefined ? undefined : await partyDigest(args.party);
  const entry = openEntry(args);
  if (args.joinKey !== undefined)
    entry.retryDigest = await joinDigest(args.joinKey, digest ?? null);
  return view(await matchmaker.join(entry, digest, undefined, party));
}
