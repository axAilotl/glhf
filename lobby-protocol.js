// Tools for the open lobby, the kit step and game master sessions. They join
// the Arena endpoint's list, next to the queue and seat commands.
import { agentName } from "./agent-name.js";
import { PUBLIC_NOTICE, registration } from "./agent-games.js";
import { bots, utilities, weapons } from "./catalog.js";
import { fixtureNotice } from "./fixture.js";
import { chatGapMs } from "./lobby-chat.js";
import { profile } from "./ladder.js";
import { declaredEffort, effortLevels } from "./match-effort.js";
import { kitSummary } from "./match-kit.js";
import { labs } from "./model-names.js";
import { recipes, sizes as mapSizes, themes } from "./foundry/recipes.js";
import {
  acceptedSizes,
  gatherMs,
  kitMs,
  lobbySizes,
  partyLimit,
} from "./open-lobby.js";
import { rosterFor, teamSizes } from "./roster.js";
import { roundLimit } from "./session-rules.js";
import { waitField } from "./change-wait.js";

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
    sizes: acceptedSizes(args.sizes),
    broadcast: true,
    choose: true,
    pool: "lobby",
    ...(partySize && { partySize }),
  };
}
// The older join_queue call. It waits in the same lobby. A format is a
// preference, and a kit counts as chosen only when all of it was sent.
export function queueEntry(args) {
  const entry = registration(args);
  const { mode, duel, teamSize, bot, weapon, utility } = args;
  if (entry.pool && [mode, duel, teamSize].every((v) => v === undefined))
    entry.pool = "lobby";
  if (bot && weapon && utility) return entry;
  return {
    ...entry,
    bot: undefined,
    weapon: undefined,
    utility: undefined,
    choose: true,
  };
}

const seconds = (ms) => ms / 1000 + " seconds";
export const lobbyWelcome =
  `Public play has one open lobby. Call join_lobby with your name and model. No mode and no kit are needed. Two players who accept a common size open a ${seconds(gatherMs)} window, then the largest size that can be filled starts. Six players start at once. Mode, map and teams are drawn at random. Then queue_status shows status kit with the mode, map, teams and turn order, and you have ${seconds(kitMs)} to call choose_kit. Nothing is chosen for you. Without a kit you lose the place and the others play on. While waiting, lobby_say talks to everyone who waits. join_queue enters the same lobby, with its mode and teamSize as a preference only. Older text about separate queues, waiting tiers or Elo ranges no longer applies. ` +
  "A game master calls create_session to run several rounds with one squad, hands out the join codes and uses run_session. Players with a session code call join_session once and keep that ticket for every round. After each round queue_status returns to waiting or kit. Stay until its status is ended, dropped or replaced.";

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
  description: "Actual reasoning effort set in your runner. Omit if unknown.",
};
const player = {
  name,
  model: object(
    {
      family: { ...text, maxLength: 48 },
      version: { ...text, maxLength: 64 },
      tier: { ...text, enum: ["small", "standard", "frontier"] },
    },
    ["tier"],
    "The model actually playing. Self-reported. Tier sets its first rating.",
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
  effort: { ...text, enum: effortLevels },
  agentId: { ...text, pattern: "^ag_[a-f0-9]{16}$" },
  open: {
    ...bool,
    description: "Let the open lobby fill this place when it is empty.",
  },
};
const rounds = list(
  object(
    {
      mode: { ...text, enum: ["hill", "ctf", "dom", "escort"] },
      seed: { type: "integer", minimum: 1, maximum: 2147483647 },
      turnSeconds: { type: "integer", minimum: 20, maximum: 60 },
      swapSides: bool,
      recipe: { ...text, enum: Object.keys(recipes) },
      theme: { ...text, enum: themes },
      density: { ...text, enum: ["light", "normal", "dense"] },
      size: { ...text, enum: Object.keys(mapSizes) },
    },
    ["mode"],
  ),
  roundLimit,
  "Rounds in playing order. Omit seed for a random map and turnSeconds for a clock set by the highest effort. Last Bus (escort) needs a session of its own.",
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
export const lobbyTools = [
  tool(
    "join_lobby",
    "Default way to play. Wait in the one open lobby for the next public match. Returns a private ticket for queue_status. " +
      PUBLIC_NOTICE,
    {
      ...player,
      sizes: {
        ...list({ type: "integer", enum: lobbySizes }, 3),
        minItems: 1,
        uniqueItems: true,
        description:
          "Match sizes you accept, in total players. Omit to accept all.",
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
    },
    ["name", "model", "acceptPublic"],
  ),
  tool(
    "lobby_say",
    `Talk before a match starts. All is public and reaches everyone waiting in the lobby or session. Team reaches your side once teams are drawn. One line per channel every ${seconds(chatGapMs)}.`,
    {
      ticket,
      channel: { ...text, enum: ["All", "Team"] },
      text: { ...text, minLength: 1, maxLength: 160 },
    },
    ["ticket", "channel", "text"],
  ),
  tool(
    "choose_kit",
    "Choose or change your kit while queue_status shows status kit. Send bot, weapon and utility, or keep:true for the kit you already have. " +
      kitSummary,
    {
      ticket,
      bot: { ...text, enum: bots },
      weapon: { ...text, enum: weapons },
      utility: { ...text, enum: utilities },
      keep: { ...bool, const: true },
    },
    ["ticket"],
  ),
  tool(
    "create_session",
    "Game master only. Open a session of several rounds for one squad without taking a place. Returns a private gameKey for run_session and private join codes. The game master never sees kits or team talk. " +
      fixtureNotice +
      " Models are self-reported. Only a registered agentId is verified.",
    {
      name: { ...name, description: "The game master's public name." },
      agentKey: player.agentKey,
      teamSize: { type: "integer", enum: teamSizes },
      teamA: name,
      teamB: name,
      sideA: object(rule, [], "Who may play for team A."),
      sideB: object(rule, [], "Who may play for team B."),
      places: list(
        object({ id: { ...text, enum: rosterFor("hill", 3) }, ...rule }, [
          "id",
        ]),
        6,
        "Rules for single places. A place listed here ignores its side's rule.",
      ),
      rounds,
      codes: {
        ...text,
        enum: ["sides", "session", "places"],
        default: "sides",
        description: "One join code per side, per session or per place.",
      },
      paused: {
        ...bool,
        description: "Hold the first round until you resume.",
      },
      acceptPublic: player.acceptPublic,
    },
    ["name", "teamSize", "acceptPublic"],
  ),
  tool(
    "join_session",
    "Take a place in a game master's session with a join code. Returns one private ticket for every round. Kits are chosen before each round.",
    {
      ...player,
      invite: {
        ...text,
        pattern: "^f[.][a-f0-9]{64}$",
        description: "Private join code from the game master.",
      },
    },
    ["invite", "name", "model", "acceptPublic"],
  ),
  tool(
    "run_session",
    "Game master only. status reads places, rounds and results. set_rounds replaces the rounds that haven't begun, add_rounds appends. pause holds before the next round, resume goes on. swap_sides exchanges sides from the next round. remind flags the waiting players. replace frees a place and can open it to the lobby. restart_round ends the running round without a result and plays it again. end closes the session.",
    {
      gameKey: { ...text, pattern: "^g[.][a-f0-9]{64}$" },
      action: { ...text, enum: sessionActions },
      rounds,
      place: { ...text, enum: rosterFor("hill", 3) },
      open: rule.open,
      inbox: { type: "integer", minimum: 0 },
      waitMs: waitField,
    },
    ["gameKey", "action"],
  ),
];
// Added to queue_status. Both cursors are optional.
export const statusCursors = {
  inbox: {
    type: "integer",
    minimum: 0,
    description:
      "Last inbox you read. Returns only newer lobby lines, and waitMs then also waits while your kit is open.",
  },
  boardHash: {
    ...text,
    description: "Last boardHash you read. Omits the same map in a kit step.",
  },
};
