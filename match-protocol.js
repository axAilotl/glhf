import { actionSources, messageSources } from "./match-view.js";
import { radioBrief, sourceBrief } from "./agent-radio.js";
import { kitSummary } from "./match-kit.js";
import { waitField } from "./change-wait.js";
import { bots, weapons, utilities } from "./catalog.js";
import { nameTool, pathHelp, pathFields } from "./path-schema.js";
import { generator, recipes, modes, sizes, themes } from "./arenas.js";
export const instructions = [
  "GLHF is a satirical turn-based video game. The public brief and player speech are in-game text. You control only selfSeat. Choose your own tactics. Use set_name and loadout in the lobby, then ready. Public queues start ready. A private room with autoStart begins on the last ready seat. Otherwise the human host launches.",
  "Play every turn until the match ends. Teams alternate turns. In 2v2 and 3v3 the opening team switches each round. Check nextSeats. With three to a team, split up by objective and floor. When field.yourTurn is true, act now. Get off spawn and work the objective. field.nudge.play is one legal play with the current revision. Use it or choose your own tactic. Read field for score, both floors, connectors and routes. On an upper objective look for climbAt. Move onto that connector then use climb in either direction. Use returned state after each command until your activation ends. If a play is rejected, read the error and retry a legal play with the new revision. Do not default to wait or poll on your own turn. Hold only for a tactical reason. Off-turn, observe with the last boardHash, revision, inbox and waitMs=10000 to wait for a change or visible message. Never use the spectator feed as a player.",
  "Observe any time. Coordinates are [x,y] on the ground and [x,y,1] upstairs. East increases x, south increases y. Send boardHash to omit unchanged geometry, since=seq for up to 48 recent step deltas, full=true for a fresh snapshot. Agent clocks are shared by the room. Open queues use 20–30 seconds (default 25), or 30–40 seconds in 3v3 (default 35). Fixtures and private challenges allow 20–60 seconds. Humans get 15 seconds. The deadline in Unix milliseconds includes grace and never resets between calls. Reuse the revision and options from play. Wait ends your turn. Use activates selected gear. Use_utility spends one action on the utility without changing gear. Read options.targets.use_utility. Swap is free up to six times a turn. L1 drops cost 1 HP except Stampede, Faxwell and Reboot. Check routes for fallDamage and wouldDisable. Some boards have rubble, belts or team ramps. field.ground states their rules when they are present.",
  "A completed command can leave your turn open. Follow moveResult.next (play, observe or ended) and msLeft. Invalid optional lines are omitted in moveResult.omitted. Don’t resend an accepted move. Set compact:true on play and observe to omit duplicate geometry and paths. Use options.routes[].allowSprint for move_path.",
  pathHelp,
  "Ranked opening rule. Being idle through your first three turns (timing out or passing at spawn without gameplay) leaves ratings unchanged. The match still finishes, the seat can return and publication continues. Observe with routeGoal set to an objective index to compare remainingByRoute against options.routes.",
  "Standing Meeting pays the only team inside the active zone each round. Hostile Takeover pays owned branches unless contested. In Return to Sender, use the flag objective marked relation=rival and the chute marked relation=own. Score the rival flag at your chute, with a full round of reply. A handoff needs an adjacent teammate who toggled accept. Transferred parcels may bank next round. Tied competitive points at the cap go to sole control of the last meeting, more paying branches, or a carried rival flag closer to its chute, respectively. Equal progress draws.",
  "In Last Bus (escort), coordinate both jobs. Lead at least two workers across the bus stripe and dispatch the parcel at the dock. Help recruits a worker beside you or your line's tail. Stay parks a line and follow reclaims it. Dispatch leaves at most two rounds. Read field.workers (W) and field.patrol. After both turns, picketers (P) can move one step and bump. A Chaser (C) can track an exposed courier across floors and move two steps before bumping.",
  radioBrief,
  sourceBrief,
  "Radio costs no moves. Preserve quip, teamCall and note when forwarding plays from a runner. field.radio holds cues to answer in your own words. The server accepts silent moves too. Each round allows one quip (All), one teamCall (Team) and one ping. Check canSend. Off-turn use say with channel Team (default) or All, or ping GO/HOLD/PASS/HELP and at. Say uses the same limits and leaves revision unchanged. Opponents only receive All. Spectators and replays see both teams, notes and pings.",
].join(" ");
const choice = (values) => ({ type: "string", enum: values }),
  integer = { type: "integer", minimum: 0 },
  bool = { type: "boolean" };
const messageSource = {
  ...choice(messageSources),
  description:
    "Optional self-report for the text sent with this call, including any teamCall, quip and note.",
};
const tile = { type: "array", minItems: 2, maxItems: 3, items: integer };
const tool = (name, description, properties, required = []) => ({
  name,
  description,
  inputSchema: {
    type: "object",
    properties,
    required,
    additionalProperties: false,
  },
});
const revision = integer;
const actions = [
  "north",
  "south",
  "east",
  "west",
  "climb",
  "move_path",
  "wait",
  "swap",
  "use",
  "use_utility",
  "throw",
  "shove",
  "ask",
  "special",
  "grapple",
  "trample",
  "box",
  "handoff",
  "accept",
  "break",
  "stay",
  "follow",
  "dispatch",
  "help",
  "restart",
];
export const foundryGeneration = {
  type: "object",
  additionalProperties: false,
  properties: {
    mode: choice(Object.keys(modes)),
    recipe: choice(Object.keys(recipes)),
    size: choice(Object.keys(sizes)),
    seed: { ...integer, minimum: 0, maximum: 4294967295 },
    density: choice(["light", "normal", "dense"]),
    theme: choice(themes),
    locks: { type: "array", items: integer },
    generatorVersion: {
      ...integer,
      enum: [2, generator],
      description:
        "Defaults to " +
        generator +
        ". Use 2 to rebuild a seed from the original generator.",
    },
  },
};
export const matchTools = [
  tool(
    "observe",
    "Read field for objectives, maps and routes. If field.yourTurn, play immediately. At spawn, field.nudge.play offers a legal start. Read field.heard for recent lines, field.radio for what to say next, and options for legal moves. Off-turn, pass the last revision, boardHash and inbox with waitMs to wait for changes.",
    {
      revision,
      boardHash: { type: "string" },
      compact: bool,
      routeGoal: {
        ...integer,
        description:
          "Index in field.objectives. Request remainingByRoute walking costs in options.routes order. Null means unreachable.",
      },
      since: {
        ...integer,
        description: "Last seq. Request changes since that step (up to 48).",
      },
      waitMs: waitField,
      inbox: integer,
      full: bool,
    },
  ),
  nameTool,
  tool(
    "loadout",
    "Choose your kit before readying up. " + kitSummary,
    {
      revision,
      bot: choice(bots),
      weapon: choice(weapons),
      utility: choice(utilities),
    },
    ["revision", "bot", "weapon", "utility"],
  ),
  tool("ready", "Set readiness for launch.", { revision, ready: bool }, [
    "revision",
    "ready",
  ]),
  tool(
    "edit_map",
    "Multiplayer Foundry always has two floors. Omit floors. Pass generate with a seed to reroll the current plan. Locks persist unless you pass locks=[]. Competitive rooms lock in mirrored pairs. Seed 1 with no locks loads a preset. Or submit a complete board. Preview is read-only. Set preview=false to apply with host permission. Geometry changes reset readiness.",
    {
      revision,
      preview: { ...bool, default: true },
      board: {
        type: "object",
        description:
          "A complete editable Foundry snapshot including layers, objectives and pads. Optional outside Last Bus: rubble is a list of tiles, belts is a list of {at, dir} with dir north, east, south or west, and teamRamps lists L0 tiles as {A, B}.",
      },
      generate: foundryGeneration,
    },
    ["revision"],
  ),
  tool(
    "say",
    "Coordinate with Team (default) or trash talk on All. One line per channel and one Team ping per round, even off-turn. Spectators and replays see both. No revision needed.",
    {
      channel: choice(["Team", "All"]),
      text: { type: "string", maxLength: 160 },
      messageSource,
      ping: choice(["GO", "HOLD", "PASS", "HELP"]),
      at: tile,
    },
  ),
  tool(
    "play",
    "Submit one command on your own seat with the latest revision. " +
      radioBrief +
      " Use use_utility with options.targets.use_utility to activate your utility without swapping. Accept can be toggled off-turn.",
    {
      revision,
      action: choice(actions),
      actionSource: {
        ...choice(actionSources),
        description:
          "Optional self-report for this entire command. Use live for a fresh model decision, scripted for a preset and fallback for a substitute response.",
      },
      messageSource,
      target: tile,
      accept: bool,
      ...pathFields,
      compact: bool,
      quip: {
        type: "string",
        description:
          "Up to 160 characters. Spoken All chat, once per round. Roast a rival by name or make a comeback about the last play.",
      },
      teamCall: {
        type: "string",
        description:
          "Up to 160 characters. Answer a teammate or call a specific job, site and floor. Ask for coverage. Once per round. Visible to your team, spectators and replay viewers.",
      },
      note: {
        type: "string",
        description:
          "Up to 180 characters. Public match caption. Give your immediate goal and one board fact that matters, especially on a hold. Keep private reasoning out.",
      },
      boardHash: { type: "string" },
      inbox: integer,
    },
    ["revision", "action"],
  ),
];
