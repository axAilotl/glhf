import {
  WIDTH,
  HEIGHT,
  MAX_SPAWNS,
  MAX_DRONES,
  ANCHORS,
  CONNECTORS,
  LAYERS,
  MAP_FIELDS,
  inBounds,
  stages,
} from "./board.js";
import { generateMission } from "./mission-generator.js";
import { setup } from "./game.js";

const themes = [...new Set(Object.values(stages).map(({ theme }) => theme))];
const point = {
  type: "array",
  description: `[x,y] on level 0 or [x,y,1] on level 1. x from 0 to ${WIDTH - 1}, y from 0 to ${HEIGHT - 1}.`,
  minItems: 2,
  maxItems: 3,
  items: { type: "integer", minimum: 0 },
};
const connector = {
  ...point,
  maxItems: 2,
  description:
    "[x,y] links both levels here. Keep both landing tiles clear of all other objects.",
};
const limits = {
  boxesAt: 2,
  workers: 4,
  spawns: MAX_SPAWNS,
  dronesAt: MAX_DRONES,
};
const properties = {
  revision: { type: "integer", description: "Current revision from observe." },
  generate: {
    type: "object",
    description:
      "Generate a reproducible delivery. Omit base and put theme and floors inside generate. You can still override layers or count.",
    properties: {
      seed: { type: "integer", minimum: 0, maximum: 4294967295 },
      theme: { type: "string", enum: themes, default: "warehouse" },
      floors: { type: "integer", enum: [1, 2], default: 1 },
      density: {
        type: "string",
        enum: ["light", "normal", "dense"],
        default: "normal",
      },
    },
    required: ["seed"],
    additionalProperties: false,
  },
  base: {
    type: "string",
    enum: ["current", "blank"],
    description:
      "Defaults to current. A blank board has only start [0,10], packageAt [0,0] and dock [14,0].",
  },
  theme: { type: "string", enum: themes },
  floors: {
    type: "integer",
    enum: [1, 2],
    description:
      "A blank map starts with one level. For two levels add a ramp or elevator. When reducing to one, clear upper-level tiles and links in the same edit.",
  },
  count: {
    type: "integer",
    minimum: 0,
    maximum: MAX_SPAWNS,
    description:
      "Activate the first N picketer spawns in order. This does not affect neutral service bots. Defaults to all on blank or the existing count capped by available spawns.",
  },
  preview: {
    type: "boolean",
    description:
      "True validates and returns mapPreview without changing the room or revision. Repeat the same arguments without preview to apply.",
  },
  ...Object.fromEntries(ANCHORS.map((key) => [key, point])),
  ...Object.fromEntries(
    LAYERS.map((key) => [
      key,
      {
        type: "array",
        items: CONNECTORS.includes(key) ? connector : point,
        maxItems:
          limits[key] ?? WIDTH * HEIGHT * (CONNECTORS.includes(key) ? 1 : 2),
      },
    ]),
  ),
};
properties.dronesAt.description = `Place up to ${MAX_DRONES} neutral service bots on either floor, at least 3 tiles from start. All wander independently of picketer count. Supply [] for none.`;
export const mapTool = {
  name: "edit_map",
  description:
    "During unlocked setup, build or revise a custom map. Use generate with a seed for a procedural layout. Each supplied layer replaces that entire list on both levels. Use [] to clear a layer. One object per tile. Use [x,y] on level 0, [x,y,1] on level 1. Link both with [x,y] in ramps, elevators, stairs or ladders. Every robot can use ramps and elevators. Leave a route for all chassis. Maximum 12 spawns with one level, 24 with two. Keep spawns at least 7 steps, boxes 6 and power-ups 3 from start by Manhattan distance. Leave a walkable route from start to parcel to dock without crossing crates or workers. Theme, anchors and layers default to the base map. Only the host can save and share.",
  inputSchema: {
    type: "object",
    properties,
    required: ["revision"],
    additionalProperties: false,
  },
};

// Build the entire candidate before accepting anything. The game setup validator
// enforces the same occupancy, spacing and path rules as the browser editor.
export function editMap(s, args) {
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(properties, key))
      throw Error("Unknown map field. See edit_map for allowed fields.");
  }
  let generated;
  if (Object.hasOwn(args, "generate")) {
    const { generate } = args;
    if (
      !generate ||
      typeof generate !== "object" ||
      Array.isArray(generate) ||
      !Object.hasOwn(generate, "seed") ||
      Object.keys(generate).some(
        (k) => !Object.hasOwn(properties.generate.properties, k),
      )
    )
      throw Error(
        "Generate needs a seed and optional theme, floors and density.",
      );
    if (["base", "theme", "floors"].some((k) => Object.hasOwn(args, k)))
      throw Error("Omit base and put theme and floors inside generate.");
    generated = generateMission(generate);
  }
  const {
    base = "current",
    theme = generated?.theme ?? s.theme,
    preview = false,
  } = args;
  if (!properties.base.enum.includes(base))
    throw Error("Use current or blank as the map base.");
  if (!themes.includes(theme))
    throw Error("Choose a map theme from " + themes.join(", ") + ".");
  if (typeof preview !== "boolean")
    throw Error("Use true or false for preview.");
  const source =
    base === "current"
      ? (generated ?? s)
      : {
          floors: 1,
          start: [0, HEIGHT - 1],
          packageAt: [0, 0],
          dock: [WIDTH - 1, 0],
          ...Object.fromEntries(LAYERS.map((key) => [key, []])),
        };
  const { floors = source.floors ?? 1 } = args;
  if (!properties.floors.enum.includes(floors))
    throw Error("Choose one or two floors.");
  const map = { layout: "Custom", theme, floors };
  for (const key of MAP_FIELDS) {
    map[key] = Object.hasOwn(args, key) ? args[key] : (source[key] ?? []);
    if (ANCHORS.includes(key) ? !inBounds(map[key]) : !Array.isArray(map[key]))
      throw Error(
        "Invalid " +
          key +
          ". Use " +
          (ANCHORS.includes(key)
            ? "one [x,y] or [x,y,1] tile."
            : "a list of tiles."),
      );
  }
  const available = map.spawns.length;
  const {
    count = base === "blank" ? available : Math.min(s.count, available),
  } = args;
  if (!Number.isInteger(count) || count < 0 || count > available)
    throw Error(
      "Picketer count must be between 0 and " + available + " for this map.",
    );
  return setup({ ...s, ...map, count });
}
