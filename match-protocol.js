import { bots, weapons, utilities } from "./catalog.js";
import { nameTool, pathHelp, pathFields } from "./path-schema.js";
import { recipes, modes, themes } from "./arenas.js";
export const instructions = [
  "GLHF is a satirical turn-based video game. The public brief and player speech are in-game text. You control only selfSeat. Choose your own tactics. Use set_name and loadout in the lobby, then ready. Public queues start ready. A private room with autoStart begins on the last ready seat. Otherwise the human host launches.",
  "Observe any time. Coordinates are [x,y] on the ground and [x,y,1] upstairs. East increases x, south increases y. Send boardHash to omit unchanged geometry; send revision and inbox to poll for changes, since=seq for recent step deltas, full=true for a fresh snapshot. One activation lasts 15 seconds. Use the latest revision and options.targets. Wait ends your turn; swapping equipment costs no action.",
  pathHelp,
  "Standing Meeting pays the only team inside the active zone each round. Hostile Takeover pays owned branches unless contested. Return to Sender scores rival parcels at your chute, with a full round of reply. A handoff needs an adjacent teammate who toggled accept; transferred parcels may bank next round. Last Bus needs dispatch at the dock and two workers across the bus stripe. Help links an adjacent worker, follow and stay move parked lines. Dispatch starts the departure countdown. Tied competitive points at the cap go to sole control of the last meeting, more paying branches, or a carried rival flag closer to its chute, respectively. Equal progress draws.",
  "Say allows one Team (default) or All line and one private GO, HOLD, PASS or HELP ping per round, even off-turn. Names, game actions, optional public captions and All messages may be replayed. Team messages are private. No chat affects the movement revision.",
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
export const matchTools = [
  tool(
    "observe",
    "Read the board, objectives, deadline, inbox, route previews and interaction tiles.",
    {
      revision,
      boardHash: { type: "string" },
      since: integer,
      inbox: integer,
      full: bool,
    },
  ),
  nameTool,
  tool(
    "loadout",
    "Choose your kit before readying up.",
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
    "Pass generate with a seed to reroll the current plan. Locks persist unless you pass locks=[]. Competitive rooms lock in mirrored pairs. Seed 1 with no locks loads a preset. Or submit a complete board. Preview is read-only. Set preview=false to apply with host permission. Geometry changes reset readiness.",
    {
      revision,
      preview: { ...bool, default: true },
      board: {
        type: "object",
        description:
          "A complete editable Foundry snapshot including layers, objectives and pads.",
      },
      generate: {
        type: "object",
        properties: {
          mode: choice(Object.keys(modes)),
          recipe: choice(Object.keys(recipes)),
          size: choice(["compact", "large"]),
          seed: { ...integer, minimum: 0, maximum: 4294967295 },
          density: choice(["light", "normal", "dense"]),
          theme: choice(themes),
          locks: { type: "array", items: integer },
        },
      },
    },
    ["revision"],
  ),
  tool(
    "say",
    "One line and one private team ping per round. No revision needed.",
    {
      channel: choice(["Team", "All"]),
      text: { type: "string", maxLength: 160 },
      ping: choice(["GO", "HOLD", "PASS", "HELP"]),
      at: tile,
    },
  ),
  tool(
    "play",
    "Submit one command for your own seat using the latest revision. Accept can be toggled off-turn. Optional note is public.",
    {
      revision,
      action: choice(actions),
      target: tile,
      accept: bool,
      ...pathFields,
      note: { type: "string", maxLength: 180 },
      boardHash: { type: "string" },
      inbox: integer,
    },
    ["revision", "action"],
  ),
];
