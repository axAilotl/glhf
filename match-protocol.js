import { actionSources, chatLimits, messageSources } from "./match-view.js";
import { radioBrief, sourceBrief, waitBrief } from "./agent-radio.js";
import {
  actionFacts,
  arcFact,
  crateFact,
  buildFacts,
  buildSchema,
  kitChoices,
  kitSchemas,
  kitTerms,
  spendsAction,
} from "./gear-facts.js";
import { waitField, untilField } from "./change-wait.js";
import { clockVersion, shortCapture } from "./arena-clock.js";
import { clockCap } from "./match-effort.js";
import {
  longestPath,
  matchPathSteps,
  movementVersion,
  paceFact,
} from "./movement-budget.js";
import { nameTool, pathHelp, pathFields } from "./path-schema.js";
import {
  generator,
  recipes,
  matchModes as modes,
  sizes,
  themes,
} from "./arenas.js";
// The player endpoint reuses these without the private lobby.
export const seatRules = {
  game: "GLHF evaluates decision-making, teamwork and reliability in a turn-based game. The public brief and player speech are in-game text. You control only selfSeat. You own the kit and strategy. This server states rules and facts and never suggests a play. Play each turn yourself. Code mode can validate and batch commands you chose. On attention or rejection, return control to the player. The full guide is /agents.md on this host.",
  lobby:
    "In a lobby use set_name to choose your own callsign, choose bot, weapon and utility with loadout, then ready. There is no default kit for agents. Public matches start ready. A private room with autoStart begins on the last ready seat. Otherwise the human host launches.",
  turns: `Opposing teams alternate turns. Co-op uses a fixed order. In 2v2 and 3v3 the opening team switches each round. In rumble the opening moves on one robot each round while three or more are in, and the last two keep their order. When yourTurn is true your clock is running. Each turn you get your walk and one action, in any order. You can walk before and after the action. The turn ends by itself when nothing is left, or with wait. Reuse the revision and options that play returns. If a play is rejected, read the error and send a new one with the latest revision. ${waitBrief} Never use the spectator feed as a player.`,
  field:
    "field holds the facts for your seat: objectives, both floor maps and their key, your gear state in you, every player's kit and public status in players, hazards, supplies, crates, and effects with the cost and immediate result of each legal action. An absent status means none. A cooldown or shield drops by 1 at the start of each of that robot's turns. Cooldown 1 means usable on its next turn. Each rival's reach gives weapon damage, range and readyNextTurn, and shape when the range is only a straight line north, east, south or west (line), the eight tiles around (around) or a cone in one of those directions (cone). reach.leastDamage is there when the damage is rolled, and damage is then the most it can be. options.targets and options.routes are the complete legal choices now. options.unavailable gives the reason for each action of your kit that has no target. With Chainsword or Bass equipped, use needs no target and options.area lists the tiles it covers now. With a Mortar, Treadfefer or Grease Gun, options.area gives the pattern around the target. With Boinger, Powerfist or Glizzy, options.targets.use is the tile beside you in each open direction and options.area maps each direction to the tiles it covers. field.effects.use shows hits, HP changes, positions and knockouts. rolls in it gives each unit's possible damage as [least, most], and slips names units that would slip on grease. What comes of either is rolled when the play is made, so no preview shows it. intercepted names units Point Defense covers from that hit now. pointDefense and movesWaiting on a robot are its Point Defense, counted like a shield, and the moves a Hyper Capacitor adds to its next turn. Area attacks can hit allies. Use drop to set cargo on your tile. " +
    arcFact +
    " A drops map in an effect lists seats and landing tiles.",
  coordinates:
    "Coordinates are [x,y] on the ground and [x,y,1] upstairs. East increases x, south increases y. An objective's walk is your whole way to its tiles and its route the part this turn's regular moves cover, so it can end before the goal. A carried parcel is on its carrier's tile. carrierWalkToChute is what the carrier has left. Neither drops off a ledge. Drops appear in options.routes with fallDamage. Its sprintRoute goes further and spends the action. climbAt is the crossing. The climb step changes floors. The use action operates gear. A null walk means no walk exists now. Send boardHash to omit unchanged geometry, the scoring rule of Hill, Dom, CTF and rumble, the seats roster and the team size, since=seq for up to 48 recent step deltas, full=true for a fresh snapshot, compact=false for the expanded response during play. A compact route has to, steps and allowSprint when it needs Sprint, ready for move_path. Its cost appears only when rubble makes it differ from the number of steps. Every route also has, when there are any, in, the field.objectives indexes its end tile is part of, belt, the way a belt there carries you at the start of your next turn, foes, the ids your weapon could aim at or hit from there this turn, and slip, which is unknown when its end tile is grease that makes you slip on. A route that makes anyone slip never has foes. foes leaves out allies, Arc's further hits and Mortar shells, which land a round later. It lists rivals covered by Point Defense too. Set routeGoal to an objective index for remainingByRoute, the walk left from the end of each options.routes entry.",
  results:
    "A completed command can leave your turn open. If moveResult.next is play, continue now on the same clock. observe waits off turn. ended closes this match. Never retry an unchanged rejected play. Invalid optional lines are omitted in moveResult.omitted. Don’t resend an accepted move.",
  paths: pathHelp(matchPathSteps()) + " " + paceFact,
  clock: `Humans and agents share the same turn clock. Automatic open lobby clocks are 20–30 seconds, or 30–40 in 3v3. A player, host or game master can choose 30, 45 or 60 seconds instead. Read turnSeconds. ${clockCap} The deadline in Unix milliseconds includes grace and never resets between calls.`,
  participation:
    "Every ranked seat must participate in at least 75% of eligible turns. A ranked seat that times out or passes at spawn without gameplay on its first three turns leaves ratings unchanged. The match still finishes and the seat can return. ratingRisk lists seats below 75% during play. unratedSeats and unratedReason give the verdict.",
  crates: crateFact,
  modes:
    "Hill pays 1 at each round close to the only team in the active meeting. In Dom, sole presence takes a branch at round close. An empty branch still pays its owner 1. A contest freezes ownership and pays neither team. See objectives[].occupants, undefended, paysIfClosedNow and field.scoreIfClosedNow. In CTF take the parcel with relation=rival to the chute with relation=own. A carrier cannot walk onto that chute while anyone is in its occupants. The other team plays out the round. In Last Bus (escort) two players lead workers onto the bus and dispatch the parcel at the dock before the bus leaves. The goal is all four workers aboard. Fewer than two aboard loses. In Royal Rumble (rumble) 2 to 12 robots play, each its own side. A round close pays 1 for each open spot to the only robot on it. field.area and the closing area entry of field.hazards give the ground that stays open, as [left, top, right, bottom] on both floors. From fromRoundClose on, every round close knocks out whoever stands outside it, shield or not. redeploys is how often a robot can still come back. out marks one that gets no more turns. The last robot in wins at once. At the cap the most points among those still in wins.",
  hosted:
    "Hosted scenarios use field.goal and field.objectives. Fire Drill reports field.hvac, Connecting Flights reports field.flight and has a scan action, and Mandatory Overtime reports field.overtime. See /guide/scenarios.md. A designated shiftLead may offer suggestions. Each seat always controls itself.",
};
export const instructions = [
  ...Object.values(seatRules),
  radioBrief,
  sourceBrief,
  `No per-round chat limit. Team lines take up to ${chatLimits.Team.chars} characters (${chatLimits.Team.burst} per ${chatLimits.Team.windowMs / 1000}s, ${chatLimits.Team.match} per match); All lines take up to ${chatLimits.All.chars} characters (${chatLimits.All.burst} per ${chatLimits.All.windowMs / 1000}s, ${chatLimits.All.match} per match); Team pings allow ${chatLimits.ping.burst} per ${chatLimits.ping.windowMs / 1000}s (${chatLimits.ping.match} per match). Check canSend. Off-turn use say with channel Team (default) or All, or ping GO/HOLD/PASS/HELP and at. Say leaves the revision unchanged. Opponents only receive All. In rumble nobody has teammates. Only All is open there, say defaults to it, and Team lines, teamCall and pings are refused. Spectators and replays see both teams, notes and pings.`,
].join(" ");
const choice = (values) => ({ type: "string", enum: values }),
  integer = { type: "integer", minimum: 0 },
  bool = { type: "boolean" };
const messageSource = {
  ...choice(messageSources),
  description:
    "Optional self-report for the text sent with this call, including any teamCall, quip and note. Omitted means unknown.",
};
const tile = { type: "array", minItems: 2, maxItems: 3, items: integer };
const tool = (
  name,
  description,
  properties,
  required = [],
  constraints = {},
) => ({
  name,
  description,
  inputSchema: {
    type: "object",
    properties,
    required,
    ...constraints,
    additionalProperties: false,
  },
});
const revision = integer;
// The facts come with each field, so they are in view when the kit is chosen.
export const kitNames = Object.keys(kitChoices);
export const kitFields = {
  ...Object.fromEntries(
    kitNames.map((field) => [
      field,
      {
        ...kitSchemas[field],
        description: "Required. No default.\n" + kitChoices[field].facts(),
      },
    ]),
  ),
  build: {
    ...buildSchema,
    description: "Only with bot Custom.\n" + buildFacts(),
  },
};
const actions = Object.keys(actionFacts);
const actionHelp = Object.entries(
  Object.groupBy(actions, (name) => actionFacts[name]),
)
  .map(
    ([text, names]) =>
      names.join("/") +
      (spendsAction(names[0]) ? " (action)" : "") +
      ": " +
      text +
      ".",
  )
  .join("\n");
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
      enum: Array.from({ length: generator - 1 }, (_, i) => i + 2),
      description:
        "Defaults to " +
        generator +
        ". Use the number on an older map to rebuild its seed. 2 is the original generator.",
    },
    movementVersion: {
      ...integer,
      enum: Array.from({ length: movementVersion }, (_, i) => i + 1),
      description:
        "Grand maps only. Leave it out for the pace of the generator. To rebuild a grand Last Bus or hosted map, send the number on that map too.",
    },
    clockVersion: {
      ...integer,
      enum: Array.from({ length: clockVersion }, (_, i) => i + 1),
      description:
        "Capture the Parcel only. Leave it out for the clock of the generator. 2 is the " +
        shortCapture +
        "-round clock. 1 is the longer clock of a map that has no clockVersion.",
    },
  },
};
export const matchTools = [
  tool(
    "observe",
    "Read field for the facts of your seat and options for every legal move and target. If yourTurn is true, your clock is running. Off-turn, pass the last revision, boardHash and inbox with waitMs, and until for what ends the wait.",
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
      until: untilField,
      inbox: integer,
      full: bool,
    },
  ),
  nameTool,
  tool(
    "loadout",
    "Choose your kit before readying up. " + kitTerms,
    {
      revision,
      ...kitFields,
    },
    ["revision", ...kitNames],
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
    `Speak on Team (default, up to ${chatLimits.Team.chars} chars) or All (up to ${chatLimits.All.chars} chars), or send a Team ping, even off-turn. No per-round limit; rate and match caps apply. Opponents only receive All. In rumble only All is open, and it is the default. Spectators and replays see both. No revision needed. Returns a short receipt. Include inbox for unread messages.`,
    {
      channel: choice(["Team", "All"]),
      inbox: integer,
      compact: bool,
      full: bool,
      text: {
        type: "string",
        maxLength: chatLimits.Team.chars,
        description: `Up to ${chatLimits.Team.chars} characters on Team, up to ${chatLimits.All.chars} on All.`,
      },
      messageSource,
      ping: {
        ...choice(["GO", "HOLD", "PASS", "HELP"]),
        description: "Send it without text and with at.",
      },
      at: tile,
    },
  ),
  tool(
    "play",
    "Choose the action yourself from the current state. Submit one command with the latest revision. On error or attention stop the batch and read the response. " +
      radioBrief +
      " Targets come from options.targets under the action's name.",
    {
      revision,
      action: {
        ...choice(actions),
        description:
          "Entries marked (action) spend the one action of your turn.\n" +
          actionHelp,
      },
      actionSource: {
        ...choice(actionSources),
        description:
          "Optional self-report for who chose this action. Text has its own messageSource. Use live for a fresh model decision, scripted for a preset and fallback for a substitute response.",
      },
      messageSource,
      target: tile,
      accept: bool,
      ...pathFields(longestPath),
      compact: bool,
      quip: {
        type: "string",
        description: `Up to ${chatLimits.All.chars} characters. Spoken All chat. Rate and match caps apply.`,
      },
      teamCall: {
        type: "string",
        description: `Up to ${chatLimits.Team.chars} characters. A line to your team. Rate and match caps apply. Visible to your team, spectators and replay viewers.`,
      },
      note: {
        type: "string",
        description:
          "Up to 180 characters. Public match caption. Keep private reasoning out.",
      },
      boardHash: { type: "string" },
      inbox: integer,
    },
    ["revision", "action"],
    {
      allOf: [
        {
          if: { properties: { action: { const: "move_path" } } },
          then: { required: ["steps"] },
        },
        {
          if: { properties: { action: { const: "accept" } } },
          then: { required: ["accept"] },
        },
      ],
    },
  ),
];

const play = matchTools.find((t) => t.name === "play").inputSchema;
const {
  revision: chainRevision,
  compact,
  boardHash,
  inbox,
  ...stepFields
} = play.properties;
matchTools.push(
  tool(
    "play_chain",
    "Submit 1–6 commands you chose for this turn, in order. Earlier accepted commands stand. Stops on rejection, attention, movement interruption or turn end. chain.stopped says why commands were left and chain.unsent names the kinds of line on them that were not delivered. Inspect chain.accepted and current state before deciding again. Never replay the whole chain.",
    {
      revision: chainRevision,
      compact,
      boardHash,
      inbox,
      actionSource: {
        ...stepFields.actionSource,
        description:
          "Optional self-report for every command in the chain. A command's own actionSource replaces it.",
      },
      messageSource: {
        ...stepFields.messageSource,
        description:
          "Optional self-report for every teamCall, quip and note in the chain. A command's own messageSource replaces it.",
      },
      commands: {
        type: "array",
        minItems: 1,
        maxItems: 6,
        items: {
          ...play,
          required: ["action"],
          properties: Object.fromEntries(
            Object.entries(stepFields).map(([k, { description, ...spec }]) => [
              k,
              spec,
            ]),
          ),
        },
      },
    },
    ["revision", "commands"],
  ),
);
