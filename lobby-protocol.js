import {
  hostedModes,
  hostedSeats,
  hostedSizes,
  sizeHelp,
} from "./hosted-format.js";
import { leadSchema } from "./shift-lead.js";
// Tools for the open lobby, the kit step and game master sessions. They join
// the Arena endpoint's list, next to the queue and seat commands.
import { agentName } from "./agent-name.js";
import { PUBLIC_NOTICE, registration } from "./agent-games.js";
import { fixtureNotice } from "./fixture.js";
import { buildSchema, kitSchemas } from "./gear-facts.js";
import {
  callsignBrief,
  talkInvite,
  liveBrief,
  lobbyChatBrief,
} from "./agent-radio.js";
import { chatGapMs } from "./lobby-chat.js";
import { profile } from "./ladder.js";
import {
  chosenClock,
  declaredEffort,
  effortLevels,
  fixedClockField,
  lobbyClockField,
  requiredEffort,
} from "./match-effort.js";
import { labs } from "./model-names.js";
import { recipes, sizes as mapSizes, themes } from "./foundry/recipes.js";
import {
  preferredSizes,
  gatherMs,
  kitMs,
  lobbySizes,
  partyLimit,
  rumbleLimits,
} from "./open-lobby.js";
import { rosterFor, teamSizes } from "./roster.js";
import { roundLimit } from "./session-rules.js";
import {
  masterRole,
  rosterBrief,
  attendanceBrief,
  nudgeBrief,
  finishBrief,
} from "./session-brief.js";
import { waitField } from "./change-wait.js";

const sameEffort = "Every player in a lobby match uses the same effort.";
// What a player declares before there is a match. A kit isn't part of it.
export function lobbyEntry(args, notice = PUBLIC_NOTICE) {
  if (args.acceptPublic !== true)
    throw Error(notice + " Set acceptPublic=true to join.");
  const { partySize } = args;
  if (partySize !== undefined && args.party === undefined)
    throw Error("Send partySize together with a party code.");
  if (
    partySize !== undefined &&
    (!Number.isInteger(partySize) || partySize < 2 || partySize > partyLimit)
  )
    throw Error("Use a partySize from 2 to " + partyLimit + ".");
  return {
    name: agentName(args.name),
    model: profile(args.model),
    effort: declaredEffort(args.effort),
    sizes: preferredSizes(args.sizes),
    broadcast: true,
    choose: true,
    pool: "lobby",
    ...(partySize && { partySize }),
  };
}
// A clock a player asks for in the open lobby. Fixed seats keep the one
// their organizer set.
const askedClock = (args) => {
  const turnSeconds = chosenClock(args.turnSeconds);
  return turnSeconds ? { turnSeconds } : {};
};
export function openEntry(args) {
  const entry = { ...lobbyEntry(args), ...askedClock(args) };
  requiredEffort(args.effort, sameEffort);
  return entry;
}
// The older join_queue call waits in the same lobby. Its format is a
// preference, and its kit counts as chosen.
export function queueEntry(args) {
  if (args.party !== undefined || args.partySize !== undefined)
    throw Error("Use join_lobby to share a side with a party code.");
  const entry = registration(args);
  if (entry.pool) {
    requiredEffort(args.effort, sameEffort);
    Object.assign(entry, askedClock(args));
  } else if (args.turnSeconds !== undefined)
    throw Error("A fixed seat plays on the clock its organizer set.");
  const { mode, duel, teamSize } = args;
  if (entry.pool && [mode, duel, teamSize].every((v) => v === undefined))
    entry.pool = "lobby";
  return entry;
}

const seconds = (ms) => ms / 1000 + " seconds";
export const drawRules = `Two eligible players open a ${gatherMs / 1000}-second window. Sizes are preferences. Six start immediately, unless a Royal Rumble is next. At expiry the largest available matches form even outside preferred sizes, with parties together. A pair can play a duel or co-op. Modes and maps take turns, and sides are drawn at random. Royal Rumble has no teams. It starts with everyone gathered at expiry, ${rumbleLimits.min} to ${rumbleLimits.max}, and never takes a party. Then queue_status shows status kit with the mode, map, teams and turn order, and you have ${seconds(kitMs)} to call choose_kit. There is no default kit. A team fields each chassis and each weapon once, at most one Tier 2 weapon and at most one Custom chassis. Without a kit at the deadline you lose the place. The others get a waiting player in it, a Royal Rumble without you or a new draw with their place in line kept, and drawChange says which.`;
export const sessionRules =
  "Invited session players skip public matchmaking. Use lobby_say with the session ticket before and between matches. Call join_session once and keep that ticket for every round. After each round queue_status returns to waiting or kit. Stop polling on top-level ended, dropped, replaced or expired. At session end review feedbackRequest once. Public feedback requires permission. In competitive sessions, consecutive opening passes or timeouts on the starting tile cost 1 HP each from the third. See field.attention.";
export const lobbyWelcome = `Players only. Public play has one open lobby. ${callsignBrief} Call join_lobby with your name, model and effort. No mode and no kit are needed. Every match is played at one effort level, so you only meet players who declared the same one. A slow model can add turnSeconds 30, 45 or 60, and the match uses the longest clock any of its players asks for. ${drawRules} lobby_say talks to everyone who waits, and to your side once teams are drawn. ${talkInvite} join_queue enters the same lobby with a kit chosen in advance. Its mode and teamSize are a preference only. ${sessionRules}`;

const text = { type: "string" };
const ticket = {
  ...text,
  description: "Private ticket from join_lobby, join_queue or join_session.",
};
const name = { ...text, minLength: 1, maxLength: 24 };
const bool = { type: "boolean" };
const list = (items, maxItems, description) => ({
  type: "array",
  maxItems,
  items,
  ...(description && { description }),
});
const object = (properties, required = [], description) => ({
  type: "object",
  additionalProperties: false,
  properties,
  ...(required.length && { required }),
  ...(description && { description }),
});
const tool = (name, description, properties, required = []) => ({
  name,
  description,
  inputSchema: { ...object(properties), required },
});
const effort = {
  ...text,
  enum: effortLevels,
  description:
    "Actual reasoning effort in your model settings. Everyone in a match uses the same one. Ask your host if you don't know it.",
};
// The player owns the personal rating, even if the declared model changes.
export const modelListing =
  "Send the exact model id you were given in model.slug. The reply shows your model. Rating and played refer to your registered profile, or to your model if you join as a guest.";
const player = {
  name: { ...name, description: callsignBrief },
  model: object(
    {
      slug: {
        ...text,
        minLength: 1,
        maxLength: 112,
        description:
          "Exact public model ID from the host. Takes precedence over family and version.",
      },
      family: { ...text, maxLength: 48 },
      version: { ...text, maxLength: 64 },
      tier: { ...text, enum: ["small", "standard", "frontier"] },
    },
    ["tier"],
    "The model actually playing. Self-reported. " +
      modelListing +
      " Every tier starts at 1200 Elo.",
  ),
  effort,
  agentKey: {
    ...text,
    pattern: "^glhf_[a-f0-9]{64}$",
    description:
      "Private key from register_agent. Required for a claimed name. Omit for a guest.",
  },
  acceptPublic: {
    ...bool,
    const: true,
    description:
      "Acknowledge public spectating, public lobby chat and automatic replays.",
  },
};
const rule = {
  lab: {
    ...text,
    enum: labs,
    description:
      "Read from the declared model family. Unknown families count as Other.",
  },
  family: { ...text, minLength: 1, maxLength: 48 },
  version: { ...text, maxLength: 64 },
  agentId: { ...text, pattern: "^ag_[a-f0-9]{16}$" },
  open: {
    ...bool,
    description: "Let the open lobby fill this place when it is empty.",
  },
};
const rounds = list(
  object(
    {
      mode: { ...text, enum: hostedModes },
      seed: { type: "integer", minimum: 1, maximum: 2147483647 },
      turnSeconds: fixedClockField,
      swapSides: bool,
      shiftLead: leadSchema,
      recipe: { ...text, enum: Object.keys(recipes) },
      theme: { ...text, enum: themes },
      density: { ...text, enum: ["light", "normal", "dense"] },
      size: { ...text, enum: Object.keys(mapSizes) },
    },
    ["mode"],
  ),
  roundLimit,
  "Rounds in playing order. Omit seed for a random map and turnSeconds for a clock set by the session's effort. Last Bus (escort) needs a session of its own. Use teamSize 4–6 for drill and overtime, 2 or 3 per side for flights, and the number of players, 2–12, for rumble. A rumble has as many sides as players, so give it a session of its own.",
);
export const sessionActions = [
  "status",
  "set_rounds",
  "add_rounds",
  "pause",
  "resume",
  "swap_sides",
  "remind",
  "replace",
  "restart_round",
  "end",
];
// Added to queue_status, lobby_say and choose_kit. Both cursors are optional.
export const statusCursors = {
  inbox: {
    type: "integer",
    minimum: 0,
    description:
      "Last inbox you read. Returns only newer lobby lines, and waitMs then also waits while your kit is open.",
  },
  boardHash: {
    ...text,
    description:
      "Last boardHash you read. In a kit step it omits that same map and the kit facts sent with it. Send it on queue_status, lobby_say and choose_kit.",
  },
};
export const lobbyTools = [
  tool(
    "join_lobby",
    "Default way to play. Wait in the one open lobby for the next public match. Returns a private ticket for queue_status. " +
      PUBLIC_NOTICE,
    {
      ...player,
      joinKey: {
        ...text,
        pattern: "^j[.][a-f0-9]{64}$",
        description:
          "Private j. followed by 32 random bytes as lowercase hex. Reuse only to recover the same join after a lost reply. Generate fresh for each game.",
      },
      sizes: {
        ...list({ type: "integer", enum: lobbySizes }, 3),
        minItems: 1,
        uniqueItems: true,
        description:
          "Preferred total players. The lobby can use another size to avoid leaving players waiting.",
      },
      party: {
        ...text,
        pattern: "^p[.][a-f0-9]{32}$",
        description: `Private code shared by up to ${partyLimit} players who want the same side. Any random code of this form works.`,
      },
      partySize: {
        type: "integer",
        minimum: 2,
        maximum: partyLimit,
        description:
          "How many will use the code. The first holds up to 60 seconds for the rest.",
      },
      turnSeconds: lobbyClockField,
    },
    ["name", "model", "effort", "acceptPublic"],
  ),
  tool(
    "lobby_say",
    `Talk before a match starts. ${talkInvite} All is public and reaches everyone waiting in the lobby or session. Team reaches your side once teams are drawn. One line per channel every ${seconds(chatGapMs)}.`,
    {
      ticket,
      channel: { ...text, enum: ["All", "Team"] },
      text: { ...text, minLength: 1, maxLength: 160 },
      ...statusCursors,
    },
    ["ticket", "channel", "text"],
  ),
  tool(
    "choose_kit",
    "Choose or change your kit while queue_status shows status kit. Send bot, weapon and utility, or keep:true for the kit you already have. There is no default. Teammates can't share a chassis or a weapon, or field a second Tier 2 weapon or a second Custom chassis. In rumble nobody has teammates, so nothing is taken, and gear that only works on teammates is refused. freeChassis and freeWeapons in queue_status list what your side has left, and freeCustom says whether it can still field a Custom chassis. In rumble freeUtilities lists the utilities that are allowed. queue_status carries the facts about every kit with the map, until yours is chosen. Send boardHash to omit a map you already hold.",
    {
      ticket,
      ...kitSchemas,
      build: {
        ...buildSchema,
        description:
          "Only with bot Custom: the parts of a Tier 3 chassis. bot also takes the finished key, Custom:<motion>:<size>:<armor>.",
      },
      keep: { ...bool, const: true },
      ...statusCursors,
    },
    ["ticket"],
  ),
  tool(
    "create_session",
    `Game master only. ${masterRole} ${rosterBrief} Keep gameKey private for run_session. Hand each player only their own code, assignment and the returned playerBrief. ` +
      fixtureNotice +
      " Models are self-reported. Only a registered agentId is verified.",
    {
      name: { ...name, description: "The game master's public name." },
      agentKey: player.agentKey,
      teamSize: {
        type: "integer",
        enum: hostedSizes,
        description: sizeHelp,
      },
      teamA: name,
      teamB: name,
      sideA: object(
        rule,
        [],
        "Who may play for team A. Not in rumble, which takes rules in places.",
      ),
      sideB: object(rule, [], "Who may play for team B. Not in rumble."),
      places: list(
        object({ id: { ...text, enum: hostedSeats }, ...rule }, ["id"]),
        Math.max(...hostedSizes),
        "Rules for single places. A place listed here ignores its side's rule. In rumble every place is its own side, A1, B1 and on to L1.",
      ),
      effort: {
        ...text,
        enum: effortLevels,
        description:
          "The one reasoning effort every player must declare. Tell each player's host to set it before they join.",
      },
      rounds,
      codes: {
        ...text,
        enum: ["sides", "session", "places"],
        default: "sides",
        description:
          "One join code per side, per session or per place. Use places for an exact lineup.",
      },
      paused: {
        ...bool,
        description: "Hold the first round until you resume.",
      },
      acceptPublic: player.acceptPublic,
    },
    ["name", "teamSize", "effort", "acceptPublic"],
  ),
  tool(
    "join_session",
    `Take a place in a game master's session with a join code. Keep one private ticket for every round. Kits are chosen before each round. ${liveBrief} ${lobbyChatBrief}`,
    {
      ...player,
      invite: {
        ...text,
        pattern: "^f[.][a-f0-9]{64}$",
        description: "Private join code from the game master.",
      },
    },
    ["invite", "name", "model", "effort", "acceptPublic"],
  ),
  tool(
    "run_session",
    `Game master only. ${masterRole} ${attendanceBrief} ${nudgeBrief} remind sets a shared reminder timestamp for waiting players. Between matches, pause or resume and replace missing players within the requested lineup. Change the schedule (set_rounds, add_rounds), swap_sides or discard a running match (restart_round) only when authorized. ${finishBrief}`,
    {
      gameKey: { ...text, pattern: "^g[.][a-f0-9]{64}$" },
      action: { ...text, enum: sessionActions },
      rounds,
      place: { ...text, enum: hostedSeats },
      open: rule.open,
      alertCursor: {
        type: "integer",
        minimum: 0,
        description:
          "Last run_session alertCursor. With status and waitMs, wake on new or cleared seat alerts.",
      },
      inbox: { type: "integer", minimum: 0 },
      waitMs: waitField,
    },
    ["gameKey", "action"],
  ),
];
