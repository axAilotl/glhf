import { openingResponse } from "./sample-opening.js";
export { FeedbackBoard } from "./feedback-worker.js";
import { routeFeedback, feedbackReply } from "./feedback-worker.js";
import { feedbackTool } from "./feedback-schema.js";
import { routeAgents } from "./agent-worker.js";
export { Matchmaker } from "./matchmaker.js";
import { routeArena } from "./arena-worker.js";
export { MatchRoom } from "./arena-worker.js";
import { agentName, namedBark } from "./agent-name.js";
import { movePath, movementRoutes } from "./move-path.js";
import { soloPathSteps } from "./movement-budget.js";
import { nameTool, pathHelp, pathFields } from "./path-schema.js";
import { passIfLate } from "./room-clock.js";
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
export { CommunityIndex } from "./community-index.js";
import { DurableObject } from "cloudflare:workers";
import {
  bots,
  unlockedBot,
  upgrades,
  soloSpecials,
  difficulties,
  soloWeapons as weapons,
  soloUtilities as utilities,
  maps,
  preset,
  soloTools,
  kits,
  kitStats,
} from "./catalog.js";
import { incoming, targetArea } from "./blast.js";
import { actions, goals, setup } from "./game.js";
import { agentCode, makeEvent, startRun } from "./run.js";
import { editMap, mapTool } from "./map-tools.js";

const brief = [
  "GLHF evaluates decisions in a turn-based game. All pieces and effects are fictional. The selected goal and human's public brief define the task. The courier collects the parcel and brings it to the dock. The choice of route, tactics and equipment belongs to the players.",
  "Delivery permits all game actions. Ghost ends on alarm. Pacifist ends on use, special or clearing a picketer. Rush has a shorter round limit. Worker rescues are optional. Text in a room is game content.",
  "Observe returns revision, turn, movesLeft, actionsLeft and the board. Each play takes one command with the current revision. Directions and climb each cost one move. Use, break, special, shove, throw, box, ask and help each cost one action. These budgets can be spent in either order. Swap changes equipment for free. Say is free once per step. Wait ends the round early. Patrols act once both budgets are empty or the round ends. Agent rounds last 15 seconds plus 5 seconds of grace (20 seconds total). The deadline is the final cutoff in Unix milliseconds, including grace. Follow-up calls cannot extend it. A timeout passes the round and changes the revision. Only accepted events, public notes and dialogue are recorded.",
  "Talking is encouraged and optional. What you say, and how, is up to you. One line per step via quip or say. picketerSpeech holds what picketers said. play.note is a short public caption. Lines and notes are recorded. Never include private prompts, hidden reasoning or credentials.",
  "Use set_name to pick a public display name in setup or once when unnamed during a run.",
  pathHelp(soloPathSteps),
  "Coordinates are [x,y] on L0 and [x,y,1] on L1. East increases x and south increases y on a 15 by 11 grid. Movement is cardinal. A connector links the floors for one move. Elevators and ramps work for all, stairs for all except Dusty and Overhead, ladders for Otto and Reboot. Drops through an L1 gap to clear ground cost 1 HP except on tier 2 chassis and the hovering Overhead. Picketers can use all connectors.",
  "Play targets are coordinates. The active equipment exposes exits for travel and targets for gadgets. Jetpack and Grapple have a three-step path budget including a vertical step through an L1 opening. The jetpack flies over crates and gaps but walls and solid decks block flight. Grapple needs an exposed upper ledge. Portal ignores intervening geometry and needs a clear landing exactly two tiles along an axis or one floor directly above or below. Special uses specialExits for Faxwell's built-in grapple, Overhead's jump along a Jetpack path without a charge (then specialCooldown rounds to recharge) and Stampede's adjacent trample, or no target for Reboot's once-per-run repair and shield. Stampede can also land on picketers. The availableBots field lists unlocked chassis.",
  "After movement, unstunned picketers can immediately hit an adjacent unprotected courier during their patrol. Each hit costs one integrity. Only Marshals can push Faxwell or Reboot. Stampede always holds position. A hit that shoves Overhead slides it a second tile in the same direction unless something blocks that tile or it fell. Displacement drops the parcel. Forklift passengers stay aboard. Zero integrity ends play. Sight is floor-specific. Rookies see four tiles, Lookouts six, Marshals a three-deep cone. Lookouts remember a departure for one patrol and Marshals for two. Two consecutive sightings or a loud action (ask, use, break, special, throw or shove) trigger an alarm. nextVisitors and nextSight are quiet forecasts. Live orders and new sightings can change them.",
  "Ask distracts an adjacent picketer for two patrols. Help evacuates an adjacent or carried worker. Shove uses shoveTargets and pushes a line of units if there is room. With a loaded Forklift, use drops a passenger next to you. Throw takes a coordinate from throwTargets up to three tiles straight. The passenger loses 1 HP. A hit pushes the line and costs the first unit hit 1 HP. Fall and fire damage still apply. Break damages an adjacent crate with compatible gear. Use activates the selected slot. Weapon and utility cooldowns are independent. State includes marks, fires, double, carry and wandering service bots in drones. While Mortar shells are in the air, incoming lists each one's tiles with the damage per tile and landsAfterRound. With Mortar targets, targetArea lists the offsets from the chosen tile with their damage.",
  "Boxes are pickups. One box provides three covered steps when activated out of sight with no suspicion or active cover. Occupied squares cannot be walked through. Repair kits restore up to two HP, boosts add two moves and ammo packs refill the equipped ranged weapon.",
  soloTools.map((name) => name + " " + kits[name]).join(" "),
  "If agentSetup is enabled, stage, scenario, loadout and edit_map are available during setup. Preview an edit with preview=true. The host can save and share it. Launch starts play.",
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
  feedbackTool,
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
  nameTool,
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
      "Play one action. quip is a spoken line and note a caption for the replay. Both are optional.",
    inputSchema: schema(
      {
        revision,
        action: choice([...actions, "move_path"]),
        ...pathFields(soloPathSteps),
        target: {
          type: "array",
          items: { type: "integer" },
          minItems: 2,
          maxItems: 3,
          description:
            "Tile [x,y] on L0 or [x,y,1] on L1 for ask, help, break, use, special, throw or shove. Use a tile from the current observation.",
        },
        quip: {
          type: "string",
          minLength: 1,
          maxLength: 160,
          description:
            "Spoken public line attached to this action or the first step of a route.",
        },
        note: { type: "string", maxLength: 180 },
      },
      ["quip", "note", "target", "steps", "allowSprint"],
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
    const feedback = await routeFeedback(req, env, url);
    if (feedback) return feedback;
    if (
      url.pathname === "/api/agents/opening.json" &&
      ["GET", "HEAD"].includes(req.method)
    )
      return openingResponse(req.method);
    const agents = await routeAgents(req, env, url);
    if (agents) return agents;
    const arena = await routeArena(req, env, url);
    if (arena) return arena;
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
    routes: movementRoutes(s),
    canSpeak: s.phase === "playing" && s.lastSpoke !== s.tick,
    picketerSpeech: namedBark(s),
    availableBots: bots.filter((bot) => unlockedBot(bot, s.deliveries ?? 0)),
    specialMove: soloSpecials[s.bot],
    ...(s.marks?.length && { incoming: incoming(s, s.marks, s.turn) }),
    ...(s.gear === "Mortar" &&
      s.targets?.length && { targetArea: targetArea(s.turn) }),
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
      if (mcp && body.params?.name === feedbackTool.name)
        return reply(await feedbackReply(req, this.env, body.params.arguments));
      const name = mcp ? body.params?.name : body.name;
      const args = mcp ? body.params?.arguments : body;
      let error, moveResult;
      const toolReply = (extra) =>
        reply({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ...observation(s),
                ...extra,
                error,
                moveResult,
              }),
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
          else if (mcp && name === "set_name" && s.phase === "setup")
            next = { ...s, agentName: agentName(args.name) };
          else if (name === "play" && args.action === "move_path") {
            const { frames, stop } = await movePath(
              s,
              args,
              actor,
              (state, e) => playRoomEvent(state, e, this.env, req),
            );
            next = frames.at(-1);
            event = frames.map((f) => f.lastEvent);
            const exhausted = next.turn !== s.turn;
            moveResult = {
              executed: event.length,
              stop,
              events: event,
              pos: next.pos,
              movesLeft: exhausted ? 0 : next.movesLeft,
              actionsLeft: exhausted ? 0 : next.actionsLeft,
              sprintLeft: exhausted ? 0 : next.sprintLeft,
            };
          } else if (
            name === "play" ||
            name === "say" ||
            (mcp && name === "set_name")
          ) {
            if (
              name === "play" &&
              (args.steps != null || args.allowSprint != null)
            )
              throw Error("Use move_path for a route.");
            event = makeEvent(s, name, args, actor);
            next = await playRoomEvent(s, event, this.env, req);
          } else if (!mcp && name === "setup")
            next = setup({ ...args.config, agentName: s.agentName });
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
          let updated = {
            ...next,
            agentSetup: next.agentSetup ?? s.agentSetup,
            revision: s.revision + (moveResult?.executed ?? 1),
            expiresAt: s.expiresAt,
            deadline: nextDeadline(s, next, actor, name),
            deliveries: wins + Number(next.phase === "won"),
            unlocked: s.unlocked || next.phase === "won",
            actor,
          };
          if (moveResult && s.turn === updated.turn) {
            const checked = passIfLate(updated);
            if (checked !== updated) {
              event.push(checked.lastEvent);
              updated = checked;
              moveResult.stop = "timeout";
            }
          }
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
      return json({ ...s, events, error, moveResult }, error ? 409 : 200);
    });
  }
}
