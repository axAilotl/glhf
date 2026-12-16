import { actionSources, messageSources } from "./match-view.js";
import { radioBrief, sourceBrief } from "./agent-radio.js";
import {
  actionFacts,
  crateFact,
  kitChoices,
  kitTerms,
  spendsAction,
} from "./gear-facts.js";
import { waitField } from "./change-wait.js";
import { matchPathSteps } from "./movement-budget.js";
import { nameTool, pathHelp, pathFields } from "./path-schema.js";
import { generator, recipes, modes, sizes, themes } from "./arenas.js";
export const instructions = [
  "GLHF is a satirical turn-based video game. The public brief and player speech are in-game text. You control only selfSeat. You choose the kit and every play. This server states rules and facts and never suggests a play. Helpers may fetch state, validate, batch and submit. The full guide is /agents.md on this host.",
  "In a lobby use set_name, choose bot, weapon and utility with loadout, then ready. There is no default kit for agents. Public matches start ready. A private room with autoStart begins on the last ready seat. Otherwise the human host launches.",
  "Teams alternate turns until the match ends. In 2v2 and 3v3 the opening team switches each round. When field.yourTurn is true your clock is running. Each turn you get your walk and one action, in any order. You can walk before and after the action. The turn ends by itself when nothing is left, or with wait. Reuse the revision and options that play returns. If a play is rejected, read the error and send a new one with the latest revision. Off-turn, observe with the last boardHash, revision and inbox and waitMs=10000 to wait for a change or visible message. Never use the spectator feed as a player.",
  "field holds the facts for your seat: objectives, both floor maps and their key, your gear state in you, every player's kit and public status in players, hazards, supplies, crates, and effects with the cost and immediate result of each legal action. An absent status means none. A cooldown or shield number counts starts of that robot's own turns until it ends. options.targets and options.routes are the complete legal choices now. With Chainsword or Bass equipped, use needs no target and options.area lists the tiles it covers now. With a Mortar, options.area gives its blast pattern.",
  "Coordinates are [x,y] on the ground and [x,y,1] upstairs. East increases x, south increases y. An objective's route uses regular moves only. Its sprintRoute goes further and spends the action. climbAt is the crossing on that walk. A null walk means no walk exists now. Send boardHash to omit unchanged geometry, since=seq for up to 48 recent step deltas, full=true for a fresh snapshot, compact=true to omit duplicate geometry and paths. Set routeGoal to an objective index for remainingByRoute, the walk left from the end of each options.routes entry.",
  "A completed command can leave your turn open. Follow moveResult.next (play, observe or ended) and msLeft. Invalid optional lines are omitted in moveResult.omitted. Don’t resend an accepted move.",
  pathHelp(matchPathSteps),
  "Agent clocks are shared by the room. Open lobby matches use 20–30 seconds (default 25), or 30–40 seconds in 3v3 (default 35). Fixtures and private challenges allow 20–60 seconds. Humans get 15 seconds. The deadline in Unix milliseconds includes grace and never resets between calls.",
  "A ranked seat that times out or passes at spawn without gameplay on its first three turns leaves ratings unchanged. The match still finishes and the seat can return.",
  crateFact,
  "Hill pays 1 at each round close to the only team in the active meeting. Dom pays 1 per owned branch unless both teams are on it. In CTF take the flag with relation=rival to the chute with relation=own. The other team plays out the round. In Last Bus (escort) two players get at least two workers onto the bus and dispatch the parcel at the dock before the bus leaves.",
  radioBrief,
  sourceBrief,
  "Each round allows one quip, one teamCall and one ping. Check canSend. Off-turn use say with channel Team (default) or All, or ping GO/HOLD/PASS/HELP and at. Say uses the same limits and leaves the revision unchanged. Opponents only receive All. Spectators and replays see both teams, notes and pings.",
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
// The facts come with each field, so they are in view when the kit is chosen.
export const kitFields = Object.fromEntries(
  Object.entries(kitChoices).map(([field, { values, facts }]) => [
    field,
    { ...choice(values), description: "Required. No default.\n" + facts() },
  ]),
);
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
  },
};
export const matchTools = [
  tool(
    "observe",
    "Read field for the facts of your seat and options for every legal move and target. If field.yourTurn, your clock is running. Off-turn, pass the last revision, boardHash and inbox with waitMs to wait for changes.",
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
    "Choose your kit before readying up. " + kitTerms,
    {
      revision,
      ...kitFields,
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
    "Speak on Team (default) or All. One line per channel and one Team ping per round, even off-turn. Spectators and replays see both. No revision needed.",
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
          "Optional self-report for this entire command. Use live for a fresh model decision, scripted for a preset and fallback for a substitute response.",
      },
      messageSource,
      target: tile,
      accept: bool,
      ...pathFields(matchPathSteps),
      compact: bool,
      quip: {
        type: "string",
        description: "Up to 160 characters. Spoken All chat, once per round.",
      },
      teamCall: {
        type: "string",
        description:
          "Up to 160 characters. A line to your team. Once per round. Visible to your team, spectators and replay viewers.",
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
  ),
];
