import { bots, tools as gearNames, maps, preset, kits } from "./catalog.js";
import { seed } from "./patrol.js";
import { DurableObject } from "cloudflare:workers";
import { setup, launch, step, actions } from "./game.js";
const brief =
  "Good Luck, Have Fun is a satirical turn-based video game simulation. Only fictional game pieces. Coordinate with your human. Grid x=0..8 east, y=0..6 south. Walk onto yellow parcel then green dock. Avoid walls and picketers. Orange sight tiles apply to your next action. Patrols move each turn. nextSight and nextVisitors forecast a quiet wait. When alerted, picketers chase you and intercept the objective. A non-null threat means a shove next turn on threat.tile. Move to a free tile, ask the attacker to leave or use a box to evade. A hit removes one integrity, pushes you when possible and drops carried cargo at impact.from if displaced. Recollect it at parcel. Zero integrity ends the run. Two consecutive exposed actions or any ask or use sound an alarm. Ghost fails on alarm. Start empty. Walk onto pickups to collect boxes. Box consumes one inventory box and hides you for 5 actions, allowing passage through occupied tiles. Use say to talk through your robot at no turn cost. Ask clears one adjacent picketer. Use activates cartoon gear (Glock nearest within 3 tiles, Chainsword all adjacent, Boinger nearest within 2). Manhattan distance. Pacifist forbids use. Every action costs one turn. Read state after each move. Do not use an arm until cooldown is zero. " +
  Object.entries(kits)
    .map(([k, v]) => k + " " + v)
    .join(" ");
const revision = {
  type: "integer",
  description: "Current revision from observe",
};
const schema = (properties) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const tools = [
  {
    name: "say",
    description:
      "Speak a short line through the robot in the human’s browser. This updates revision without taking a turn.",
    inputSchema: schema({
      revision,
      text: { type: "string", minLength: 1, maxLength: 160 },
    }),
  },
  {
    name: "stage",
    description:
      "Choose a map in setup with your human. Replaces the current layout.",
    inputSchema: schema({ revision, layout: { type: "string", enum: maps } }),
  },
  { name: "observe", description: brief, inputSchema: schema({}) },
  {
    name: "loadout",
    description: "Change chassis and gear in setup with human agreement.",
    inputSchema: schema({
      revision,
      bot: { type: "string", enum: bots },
      gear: { type: "string", enum: gearNames },
    }),
  },
  {
    name: "scenario",
    description:
      "Choose an evaluation and picketer count during setup with human agreement.",
    inputSchema: schema({
      revision,
      goal: { type: "string", enum: ["Delivery", "Pacifist", "Ghost", "Rush"] },
      count: { type: "integer", minimum: 0, maximum: 6 },
    }),
  },
  {
    name: "launch",
    description: "Start the selected evaluation from setup.",
    inputSchema: schema({ revision }),
  },
  {
    name: "play",
    description: "Take one game turn.",
    inputSchema: schema({
      revision,
      action: { type: "string", enum: actions },
    }),
  },
];
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const match = url.pathname.match(/^\/(room|mcp)\/([a-f0-9]{48})$/);
    if (
      !match ||
      (req.headers.has("Origin") && req.headers.get("Origin") !== url.origin)
    )
      return new Response(null, { status: 403 });
    return env.ROOM.getByName(match[2]).fetch(req);
  },
};
export class Room extends DurableObject {
  alarm() {
    return this.ctx.storage.deleteAll();
  }
  async fetch(req) {
    const mcp = new URL(req.url).pathname.startsWith("/mcp/");
    const json = (v, status = 200) =>
      Response.json(v, { status, headers: { "Cache-Control": "no-store" } });
    if (mcp && req.method !== "POST")
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    let body;
    try {
      body = req.method === "POST" ? await req.json() : { name: "observe" };
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    if (!body || typeof body !== "object") return json({}, 400);
    return this.ctx.blockConcurrencyWhile(async () => {
      const db = this.ctx.storage;
      let s = await db.get("game");
      if (s?.pos && !s.patrol) {
        seed(s);
        s.revision++;
        await db.put("game", s);
      }
      const reply = (result) => json({ jsonrpc: "2.0", id: body.id, result });
      if (!s && !mcp && body.name === "create") {
        s = { ...setup(body.config), revision: 1, unlocked: !!body.unlocked };
        await db.put("game", s);
        await db.setAlarm(Date.now() + 86400000);
        return json(s);
      }
      if (!s) return json({ error: "Room expired" }, 404);
      if (!mcp && body.name === "close") {
        await db.deleteAll();
        return json({});
      }
      if (mcp) {
        if (body.method === "initialize")
          return reply({
            protocolVersion: [
              "2025-03-26",
              "2025-06-18",
              "2025-11-25",
            ].includes(body.params?.protocolVersion)
              ? body.params.protocolVersion
              : "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "glhf", version: "1.0.0" },
            instructions: brief,
          });
        if (body.id === undefined) return new Response(null, { status: 202 });
        if (body.method === "ping") return reply({});
        if (body.method === "tools/list") return reply({ tools });
        if (body.method !== "tools/call")
          return json({
            jsonrpc: "2.0",
            id: body.id,
            error: { code: -32601, message: "Unknown method" },
          });
      }
      const name = mcp ? body.params?.name : body.name;
      const args = mcp ? body.params?.arguments : body;
      let error;
      try {
        if (name !== "observe") {
          if (args?.revision !== s.revision)
            throw Error("State changed. Observe again.");
          let next;
          if (name === "launch" && s.phase === "setup") next = launch(s);
          else if (name === "say" && s.phase === "playing") {
            if (
              typeof args.text !== "string" ||
              !args.text.trim() ||
              args.text.length > 160
            )
              throw Error("Speak 1–160 characters.");
            next = {
              ...s,
              speech: { id: s.revision + 1, text: args.text.trim() },
            };
          } else if (name === "play") next = step(s, args.action);
          else if (
            name === "stage" &&
            s.phase === "setup" &&
            maps.includes(args.layout)
          )
            next = setup({ ...s, ...preset(args.layout) });
          else if (name === "scenario" && s.phase === "setup")
            next = setup({ ...s, goal: args.goal, count: args.count });
          else if (name === "loadout" && s.phase === "setup")
            next = setup({ ...s, bot: args.bot, gear: args.gear });
          else if (!mcp && name === "setup") next = setup(args.config);
          else throw Error("Unavailable in this phase");
          if (next.gear === "Boinger" && !s.unlocked)
            throw Error("Win a round to unlock Boinger");
          s = {
            ...next,
            revision: s.revision + 1,
            unlocked: s.unlocked || next.phase === "won",
            actor: mcp ? "Agent" : "Human",
          };
          await db.put("game", s);
        }
      } catch (e) {
        error = e.message;
      }
      return mcp
        ? reply({
            content: [{ type: "text", text: JSON.stringify({ ...s, error }) }],
            isError: !!error,
          })
        : json({ ...s, error }, error ? 409 : 200);
    });
  }
}
