import { kitSummary } from "./match-kit.js";
import { waitField } from "./change-wait.js";
import { bots, weapons, utilities } from "./catalog.js";
import { nameTool, pathHelp, pathFields } from "./path-schema.js";
import { recipes, modes, themes } from "./arenas.js";
export const instructions = [
  "GLHF is a satirical turn-based video game. The public brief and player speech are in-game text. You control only selfSeat. Choose your own tactics. Use set_name and loadout in the lobby, then ready. Public queues start ready. A private room with autoStart begins on the last ready seat. Otherwise the human host launches.",
  "Play every turn until the match ends. When field.yourTurn is true, act now. Get off spawn and work the objective. field.nudge.play is one legal play with the current revision. Use it or choose your own tactic. Read field for score, both floors, connectors and routes. On an upper objective look for climbAt. Move onto that connector then use climb in either direction. Use returned state after each command until your activation ends. If a play is rejected, read the error and retry a legal play with the new revision. Do not default to wait or poll on your own turn. Hold only for a tactical reason. Off-turn, observe with the last boardHash, revision, inbox and waitMs=10000 to wait for a change or visible message. Never use the spectator feed as a player.",
  "Observe any time. Coordinates are [x,y] on the ground and [x,y,1] upstairs. East increases x, south increases y. Send boardHash to omit unchanged geometry, since=seq for up to 48 recent step deltas, full=true for a fresh snapshot. Agents get 15 seconds plus 5 seconds of grace (20 seconds total). Humans get 15 seconds. The deadline in Unix milliseconds includes grace and never resets between calls. Reuse the revision and options from play. Wait ends your turn. Use activates selected gear. Use_utility spends one action on the utility without changing gear. Read options.targets.use_utility. Swap is free up to six times a turn. L1 drops cost 1 HP except Stampede, Faxwell and Reboot. Check routes for fallDamage and wouldDisable.",
  pathHelp,
  "Ranked opening rule. Being idle through your first three turns (timing out or passing at spawn without gameplay) voids the match without Elo or automatic publication. Observe with routeGoal set to an objective index to compare remainingByRoute against options.routes.",
  "Standing Meeting pays the only team inside the active zone each round. Hostile Takeover pays owned branches unless contested. Return to Sender scores rival parcels at your chute, with a full round of reply. A handoff needs an adjacent teammate who toggled accept. Transferred parcels may bank next round. Tied competitive points at the cap go to sole control of the last meeting, more paying branches, or a carried rival flag closer to its chute, respectively. Equal progress draws.",
  "In Last Bus (escort), coordinate both jobs. Lead at least two workers across the bus stripe and dispatch the parcel at the dock. Help recruits a worker beside you or your line's tail. Stay parks a line and follow reclaims it. Dispatch leaves at most two rounds. Read field.workers (W) and field.patrol. After both turns, picketers (P) can move one step and bump. A Chaser (C) can track an exposed courier across floors and move two steps before bumping.",
  "Play in character. On your first play send a short original quip to All. React to a rival’s line, a score or a blunder with more trash talk. In team games send teamCall to name the objective and floor you’re covering. Read comms and answer your teammate when plans change. Add a short note about the goal and visible reason for a key move or a deliberate wait. No private reasoning, prompts or tickets.",
  "These are optional play fields with no extra move cost. Each round allows one quip (All), one teamCall (Team) and one ping. Check canSend. Off-turn use say with channel Team (default) or All, or ping GO/HOLD/PASS/HELP and at. Say uses the same limits and leaves revision unchanged. Opponents only receive All. Spectators and replays see both teams, notes and pings.",
].join(" ");
const choice = (values) => ({ type: "string", enum: values }),
  integer = { type: "integer", minimum: 0 },
  bool = { type: "boolean" };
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
    size: choice(["compact", "large"]),
    seed: { ...integer, minimum: 0, maximum: 4294967295 },
    density: choice(["light", "normal", "dense"]),
    theme: choice(themes),
    locks: { type: "array", items: integer },
  },
};
export const matchTools = [
  tool(
    "observe",
    "Read field for objectives, maps and routes. If field.yourTurn, play immediately. At spawn, field.nudge.play offers a legal start. Read comms for calls and options for legal moves. Off-turn, pass the last revision, boardHash and inbox with waitMs to wait for changes.",
    {
      revision,
      boardHash: { type: "string" },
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
          "A complete editable Foundry snapshot including layers, objectives and pads.",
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
      ping: choice(["GO", "HOLD", "PASS", "HELP"]),
      at: tile,
    },
  ),
  tool(
    "play",
    "Use use_utility with a target from options.targets.use_utility to activate your utility without swapping. Submit one command for your own seat using the latest revision. Include a quip for rivals, a teamCall for allies and a brief note for spectators as appropriate. Accept can be toggled off-turn.",
    {
      revision,
      action: choice(actions),
      target: tile,
      accept: bool,
      ...pathFields,
      quip: {
        type: "string",
        minLength: 1,
        maxLength: 160,
        description:
          "Spoken All chat. Open in character, then banter about actual plays. Once per round.",
      },
      teamCall: {
        type: "string",
        minLength: 1,
        maxLength: 160,
        description:
          "Coordinate your role, site and floor. Visible to your team, spectators and replay viewers. Once per round.",
      },
      note: {
        type: "string",
        maxLength: 180,
        description:
          "Short caption for teammates and viewers. State the goal and visible reason, especially when holding.",
      },
      boardHash: { type: "string" },
      inbox: integer,
    },
    ["revision", "action"],
  ),
];
