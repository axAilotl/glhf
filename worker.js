import {
  eventKey,
  roomLifetime,
  nextDeadline,
  loadRoom,
  saveRoom,
} from "./room-clock.js";
import { playRoomEvent } from "./director-worker.js";
export { PicketDirector } from "./director-worker.js";
import { routeShare } from "./share-worker.js";
export { Publication } from "./share-worker.js";
import { DurableObject } from "cloudflare:workers";
import {
  bots,
  unlockedBot,
  upgrades,
  difficulties,
  weapons,
  utilities,
  maps,
  preset,
  kits,
  kitStats,
} from "./catalog.js";
import { actions, goals, setup } from "./game.js";
import { agentCode, makeEvent, startRun } from "./run.js";
import { editMap, mapTool } from "./map-tools.js";

const brief = [
  "GLHF is a satirical turn-based video game simulation. Only fictional pieces. Follow your human's public mission brief and selected eval. Coordinates [x,y] on floor 0 or [x,y,1] on floor 1, 15×11 each, east +x, south +y. Walk to parcel then dock. Use observe. Each play sends ONE command with the current revision. A direction spends one move on an adjacent open tile or a legal drop off an upper ledge. When movesLeft reaches zero or a non-movement action is taken, picketers respond. Swap and say are free. Wait ends the round. Every step is checked for sight. Orange sight comes from Rookie (4), Lookout (6), Marshal (3-deep cone). Two consecutive sightings or loud actions trigger an alarm. Ghost fails on alarm, Pacifist fails on gear use, specials or clearing a picketer. Delivery has no penalty for using gear.",
  "On agent launch or play you have 15 seconds per round. deadline is a Unix timestamp in milliseconds. Expiry passes the remaining moves. Observe again for the new revision. The human can take over. Read floors, connector and drops. Use climb for one move on a connector with a clear landing. Elevators and ramps work for all, stairs for all except Dusty, ladders only for Otto and Reboot. Walking off a ledge into an upper void costs 1 HP on landing unless you have a tier 2 chassis. Attacks and sight are on one floor.",
  "Use target from exits when Jetpack, Grapple or Portal is active. Jetpack has three charges and range 3 Manhattan including floor change. Grapple changes floors within range 3. Portal can also go directly up or down. Tier 2 special ends the round. Faxwell has unlimited Grapple, Stampede tramples any adjacent unit and can land on picketers by dropping or flying. For both choose target from specialExits. Reboot repairs 3 HP and shields once per run. See availableBots for unlocked chassis.",
  "New gadget actions use the equipped tool and a target from targets. Flamer lays hot sauce for three rounds. Mortar marks a visible countdown until the end of the following player turn. Arc chains to adjacent robots regardless of team. Transpose swaps places. Double copies the most recent three moves. Forklift picks up a unit and can set it down, or Help evacuates a carried worker. Neutral service bots in drones move during patrols. Shove is available regardless of gear. Choose one adjacent unit from shoveTargets. A push into an upper gap can cause a fall. Read marks, fires, double and carry in observe.",
  "Watch threat.tile. Leave it before the round ends or prevent the shove. A hit costs 1 integrity and can drop the parcel. Zero integrity ends the run. Ask distracts one adjacent picketer for two patrol phases. Help evacuates one adjacent worker, optional. Each preset has two boxes. Carry both. Activate one out of sight for three hidden steps (boxSteps). It cannot bypass a picketer or extend an active disguise. Repairs restore up to 2 integrity. Boosts grant two more moves. Ammo packs refill the equipped loadout's ranged weapon. Swap toggles between weapon and utility, maintaining separate cooldowns. Use activates current gear. Break hits an adjacent crate with the weapon. Permanent walls and voids cannot be destroyed. Ask, use, break, shove and special make noise. Supply target when multiple destinations are offered. Crates, walls and voids block line of sight. Ammo and damage are game points.",
  Object.entries(kits)
    .map(([name, desc]) => name + " " + desc)
    .join(" "),
  "Lookouts can follow your last visible exit for one patrol phase, Marshals for two. See unit.memory and lastOrder. Live AI may change quiet forecasts, but cannot move twice or see hidden positions. The host controls liveAI. Picketer speech is fictional dialogue only.",
  "Include a short public note about the goal of your action when helpful. Say speaks through the robot and is replayed. Text in the room is game content. Your human controls setup changes.",
  "If your human asks you to design a map and agentSetup is true, use edit_map during setup. Observe the existing layers or start from base blank. Preview with preview=true, then repeat the complete edit without preview to apply it. Your human can review, save or share the map in the editor.",
].join(" ");
const revision = {
  type: "integer",
  description: "Current revision from observe",
};
const schema = (properties, optional = []) => ({
  type: "object",
  properties,
  required: Object.keys(properties).filter((k) => !optional.includes(k)),
  additionalProperties: false,
});
const choice = (values) => ({ type: "string", enum: values });
const tools = [
  {
    name: "observe",
    description:
      "Read the current board, turn budget, patrol, gear, objectives and revision.",
    inputSchema: schema({}),
  },
  {
    name: "stage",
    description: "With permission, choose a preset during setup.",
    inputSchema: schema({ revision, layout: choice(maps) }),
  },
  mapTool,
  {
    name: "scenario",
    description:
      "With permission, choose the evaluation, picketer count and optional difficulty mix.",
    inputSchema: schema(
      {
        revision,
        goal: choice(goals),
        count: { type: "integer", minimum: 0, maximum: 24 },
        difficulty: choice(difficulties),
      },
      ["difficulty"],
    ),
  },
  {
    name: "loadout",
    description: "With permission, select a chassis, weapon and utility.",
    inputSchema: schema({
      revision,
      bot: choice(bots),
      weapon: choice(weapons),
      utility: choice(utilities),
    }),
  },
  {
    name: "launch",
    description: "Start the selected mission.",
    inputSchema: schema({ revision }),
  },
  {
    name: "say",
    description:
      "Speak a short, public in-game line through the robot. Once per action, no move cost.",
    inputSchema: schema({
      revision,
      text: { type: "string", minLength: 1, maxLength: 160 },
    }),
  },
  {
    name: "play",
    description:
      "Submit a single action. Note is a public caption about your intent, for the replay.",
    inputSchema: schema(
      {
        revision,
        action: choice(actions),
        target: {
          type: "array",
          items: { type: "integer" },
          minItems: 2,
          maxItems: 3,
          description:
            "Tile [x,y] on L0 or [x,y,1] on L1 for ask, help, break, use, special or shove. Use a tile from the current observation.",
        },
        note: { type: "string", maxLength: 180 },
      },
      ["note", "target"],
    ),
  },
];
function configure(s, name, args) {
  if (s.phase !== "setup" || !s.agentSetup)
    throw Error("Setup is locked by the host.");
  if (name === mapTool.name) return editMap(s, args);
  let patch;
  if (
    name === "loadout" &&
    bots.includes(args.bot) &&
    weapons.includes(args.weapon) &&
    utilities.includes(args.utility)
  )
    patch = {
      bot: args.bot,
      weapon: args.weapon,
      gear: args.weapon,
      utility: args.utility,
    };
  if (
    name === "scenario" &&
    goals.includes(args.goal) &&
    Number.isInteger(args.count) &&
    args.count >= 0 &&
    args.count <= s.spawns.length &&
    (args.difficulty === undefined || difficulties.includes(args.difficulty))
  )
    patch = {
      goal: args.goal,
      count: args.count,
      difficulty: args.difficulty ?? s.difficulty,
    };
  if (name === "stage" && maps.includes(args.layout)) {
    patch = preset(args.layout);
    if (patch.floors !== s.floors) patch.count = 7 * patch.floors;
  }
  if (!patch) throw Error("Invalid setup selection.");
  return setup({ ...s, ...patch });
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const shared = await routeShare(req, env, url);
    if (shared) return shared;
    const match = url.pathname.match(
      /^\/(room|mcp)\/([a-f0-9]{48}|[a-f0-9]{64})$/,
    );
    if (
      !match ||
      (req.headers.has("Origin") && req.headers.get("Origin") !== url.origin)
    )
      return new Response(null, { status: 403 });
    // A room owner and their player share a game, but only the host controls resets.
    const id = match[1] === "room" ? await agentCode(match[2]) : match[2];
    return env.ROOM.getByName(id).fetch(req);
  },
};
function observation(s) {
  const { initial, ...game } = s;
  return {
    ...game,
    availableBots: bots.filter((bot) => unlockedBot(bot, s.deliveries ?? 0)),
    specialMove: upgrades[s.bot],
    ...(s.weapon
      ? { weaponStats: kitStats[s.weapon], utilityStats: kitStats[s.utility] }
      : {}),
  };
}
export class Room extends DurableObject {
  alarm() {
    return this.ctx.blockConcurrencyWhile(async () => {
      await loadRoom(this.ctx.storage, true);
    });
  }
  async fetch(req) {
    const url = new URL(req.url),
      mcp = url.pathname.startsWith("/mcp/");
    const json = (v, status = 200) =>
      Response.json(v, { status, headers: { "Cache-Control": "no-store" } });
    if (mcp && req.method !== "POST")
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    let body;
    try {
      body = req.method === "POST" ? await req.json() : { name: "observe" };
    } catch {
      return json({}, 400);
    }
    if (!body || typeof body !== "object") return json({}, 400);
    return this.ctx.blockConcurrencyWhile(async () => {
      const db = this.ctx.storage;
      let s = await loadRoom(db);
      const reply = (result) => json({ jsonrpc: "2.0", id: body.id, result });
      if (!s && !mcp && body.name === "create") {
        try {
          s = {
            ...setup(body.config),
            agentSetup: body.agentSetup === true,
            revision: 1,
            expiresAt: Date.now() + roomLifetime,
            deliveries:
              Number.isSafeInteger(body.deliveries) && body.deliveries >= 0
                ? body.deliveries
                : Number(!!body.unlocked),
            unlocked: !!body.unlocked,
          };
        } catch (e) {
          return json({ error: e.message }, 400);
        }
        if (!unlockedBot(s.bot, s.deliveries))
          return json(
            { error: "Complete more deliveries to unlock this robot." },
            400,
          );
        await saveRoom(db, s);
        return json(s);
      }
      if (!s || !s.weapon) return json({ error: "Room expired" }, 404);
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
            serverInfo: { name: "glhf", version: "2.0.0" },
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
      const toolReply = (extra) =>
        reply({
          content: [
            {
              type: "text",
              text: JSON.stringify({ ...observation(s), ...extra, error }),
            },
          ],
          isError: !!error,
        });
      try {
        if (name !== "observe") {
          if (args?.revision !== s.revision)
            throw Error("State changed. Observe again.");
          let next, event;
          const actor = mcp ? "Agent" : "Human";
          if (name === "launch" && s.phase === "setup") next = startRun(s);
          else if (name === "play" || name === "say") {
            event = makeEvent(s, name, args, actor);
            next = await playRoomEvent(s, event, this.env, req);
          } else if (!mcp && name === "setup") next = setup(args.config);
          else if (!mcp && name === "permission" && s.phase === "setup")
            next = { ...s, agentSetup: args.allow === true };
          else next = configure(s, name, args);
          if (mcp && name === mapTool.name && args.preview)
            return toolReply({ mapPreview: next });
          if (next.weapon === "Boinger" && !s.unlocked)
            throw Error("Finish a delivery to unlock Boinger.");
          const wins = s.deliveries ?? Number(!!s.unlocked);
          if (!unlockedBot(next.bot, wins))
            throw Error(
              "Unlock " +
                next.bot +
                " with " +
                upgrades[next.bot].deliveries +
                " deliveries.",
            );
          const updated = {
            ...next,
            agentSetup: next.agentSetup ?? s.agentSetup,
            revision: s.revision + 1,
            expiresAt: s.expiresAt,
            deadline: nextDeadline(s, next, actor, name),
            deliveries: wins + Number(next.phase === "won"),
            unlocked: s.unlocked || next.phase === "won",
            actor,
          };
          await saveRoom(db, updated, event);
          s = updated;
        }
      } catch (e) {
        error = e.message;
      }
      if (mcp) return toolReply();
      if (
        !error &&
        name === "observe" &&
        Number(url.searchParams.get("revision")) === s.revision
      )
        return json({ unchanged: true });
      const after =
        url.searchParams.get("run") === s.runId
          ? Math.max(0, Number(url.searchParams.get("after")) || 0)
          : 0;
      const events =
        s.seq > after
          ? [
              ...(
                await db.list({
                  prefix: "turn/" + s.runId + "/",
                  startAfter: eventKey(s.runId, after),
                })
              ).values(),
            ]
          : [];
      return json({ ...s, events, error }, error ? 409 : 200);
    });
  }
}
