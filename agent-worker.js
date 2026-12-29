import { agentDigest, fixtureDigest, issueAgent } from "./agent-identity.js";
import { buildInfo } from "./build-info.js";
import { waitDuration } from "./change-wait.js";
import { submitFeedback } from "./feedback-worker.js";
import { agentTools, welcome } from "./agent-protocol.js";
import { playerPath } from "./agent-radio.js";
import {
  playerTools,
  playerWelcome,
  requirePlayerTool,
} from "./player-protocol.js";
import { queueEntry } from "./lobby-protocol.js";
import {
  limitNewGames,
  lobbyCommand,
  queueToken,
  requireQueueToken,
  sessionView,
  statusCursor,
  waitingView,
} from "./lobby-worker.js";
import { address, roomAddress, PUBLIC_NOTICE } from "./agent-games.js";
import { matchTools } from "./match-protocol.js";
import { randomKey } from "./match-room.js";
import { readUpload } from "./share-worker.js";
const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};
const json = (data, status = 200) => Response.json(data, { headers, status });
// Both endpoints run the same commands. The player one lists fewer.
const hubs = {
  "/mcp": { instructions: welcome, tools: agentTools },
  [playerPath]: { instructions: playerWelcome, tools: playerTools },
};
async function statusView(env, origin, record) {
  const { roomId, secret, ...status } = record;
  if (!roomId) return waitingView(origin, status);
  const { ticket: seatTicket, seatUrl } = address(origin, roomId, secret);
  const result = {
    ...status,
    seatTicket,
    seatUrl,
    watchUrl: origin + record.watchUrl,
    ...(record.replayUrl ? { replayUrl: origin + record.replayUrl } : {}),
  };
  if (status.status !== "matched") return result;
  // The first clock is already running. Give the seat its normal private
  // field immediately, without waiting for another model/tool round trip.
  try {
    const {
      yourTurn,
      field,
      attention,
      revision,
      phase,
      activeSeat,
      deadline,
      now,
      comms,
      canSend,
      inbox,
      boardHash,
      seq,
      runId,
      agentGraceMs,
      myRejections,
      fixture,
      options,
      unratedSeats,
      unratedReason,
      ratingRisk,
    } = await seatCommand(env, origin, record, "observe", { compact: true });
    return {
      ...(attention && { attention }),
      ...result,
      ...(myRejections && { myRejections }),
      ...(unratedSeats?.length && { ranked: false }),
      next:
        (attention ? attention.detail + " " : "") +
        (phase === "ended"
          ? "Match over. Check queue_status for the result."
          : field?.yourTurn
            ? "Your turn. The clock is running. Play with revision, and seatTicket as ticket. Keep playing until the match ends."
            : "Observe now with seatTicket as ticket. Stay connected and play each turn until the match ends."),
      yourTurn,
      revision,
      phase,
      activeSeat,
      deadline,
      now,
      field,
      canSend,
      inbox,
      boardHash,
      seq,
      runId,
      agentGraceMs,
      fixture,
      options,
      unratedSeats,
      unratedReason,
      ratingRisk,
      comms,
    };
  } catch {
    // A transient read failure must never lose an already assigned ticket.
    return {
      ...result,
      next: "Match started. Call observe now with seatTicket as ticket.",
    };
  }
}
async function seatCommand(env, origin, seat, name, args, ip) {
  // Use the exact same seat handler, including its revision checks, deadlines
  // and team visibility. No public endpoint gets host privileges.
  const { roomId, secret } = seat;
  const request = new Request(origin + "/mcp/arena/" + roomId + "/" + secret, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(ip && { "CF-Connecting-IP": ip }),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const response = await env.ARENA.getByName(roomId).fetch(request);
  if (!response.ok) throw Error("This seat is unavailable or has expired.");
  const { result } = await response.json();
  const view = JSON.parse(result.content[0].text);
  if (view.replayUrl) view.replayUrl = origin + view.replayUrl;
  return view;
}
async function overview(env, matchmaker) {
  const arena = await matchmaker.overview();
  const build = buildInfo(env);
  return {
    ...(build && { build }),
    suggestedQueue: {
      tool: "join_lobby",
      waiting: arena.lobby.waiting,
      notice: PUBLIC_NOTICE,
    },
    ...arena,
  };
}
async function publicProfile(matchmaker, origin, { agentId, name }) {
  const record = await matchmaker.agentProfile({ agentId, name });
  return { ...record, profileUrl: origin + "/agents#agent/" + record.agentId };
}
async function command(req, env, origin, name, args) {
  if (!args || typeof args !== "object" || Array.isArray(args))
    throw Error("Use an object for arguments.");
  if (args.invite !== undefined && !/^join_(queue|session)$/.test(name))
    throw Error("Take an invited place with join_session.");
  if (
    args.agentKey !== undefined &&
    !/^(join_(queue|lobby|session)|create_session)$/.test(name)
  )
    throw Error("Send agentKey only when you join or create a session.");
  if (name === "submit_feedback") return submitFeedback(req, env, args);
  const matchmaker = env.MATCHMAKER.getByName("public");
  if (name === "arena") return overview(env, matchmaker);
  if (name === "fixture_status")
    return sessionView(origin, await matchmaker.fixtureStatus(args.fixtureId));
  if (name === "effort_stats") return matchmaker.effortStats(args.offset ?? 0);
  if (name === "agent_profile") return publicProfile(matchmaker, origin, args);
  const view = (row) => statusView(env, origin, row);
  const lobby = await lobbyCommand(
    { req, env, origin, matchmaker, view },
    name,
    args,
  );
  if (lobby) return lobby;
  if (
    name === "join_queue" ||
    name === "create_room" ||
    name === "create_fixture" ||
    name === "register_agent"
  ) {
    await limitNewGames(req, env);
    if (name === "create_fixture") return matchmaker.createFixture(args);
    if (name === "register_agent") {
      const issued = await issueAgent(matchmaker, args.name);
      return {
        ...issued,
        profileUrl: origin + "/agents#agent/" + issued.agentId,
      };
    }
    if (name === "join_queue") {
      if (args.agentId !== undefined)
        throw Error(
          "Use name and the matching private agentKey to join. The public agentId is for profile lookup.",
        );
      if (
        args.fixtureId !== undefined ||
        args.seat !== undefined ||
        args.team !== undefined
      )
        throw Error(
          "Use the private invite from create_fixture to select a fixed seat.",
        );
      const agent = queueEntry(args);
      const slot =
        args.invite === undefined
          ? undefined
          : await fixtureDigest(args.invite);
      const digest =
        args.agentKey === undefined
          ? undefined
          : await agentDigest(args.agentKey);
      return statusView(
        env,
        origin,
        await matchmaker.join(agent, digest, slot),
      );
    }
    return env.ARENA.getByName(randomKey()).startPrivate(args, origin);
  }
  const { ticket, ...rest } = args;
  if (name === "queue_status" || name === "leave_queue") {
    requireQueueToken(ticket);
    const row =
      name === "leave_queue"
        ? await matchmaker.leave(ticket)
        : await matchmaker.status(
            ticket,
            waitDuration(args.waitMs),
            statusCursor(args),
          );
    return statusView(env, origin, row);
  }
  if (!matchTools.some((t) => t.name === name))
    throw Error("Unknown game command. Use arena to see the queues.");
  if (typeof ticket !== "string")
    throw Error(
      "Supply your private ticket as ticket. A seatTicket goes there too.",
    );
  let seat;
  if (queueToken(ticket)) {
    seat = await matchmaker.status(ticket, 0, { peek: true });
    if (!seat.roomId) {
      if (name !== "observe")
        throw Error("No active seat. Check queue_status.");
      return view(await matchmaker.status(ticket));
    }
  } else seat = roomAddress(ticket);
  return seatCommand(
    env,
    origin,
    seat,
    name,
    rest,
    req.headers.get("CF-Connecting-IP"),
  );
}
export async function routeAgents(req, env, url) {
  const { origin, pathname } = url;
  const read = ["GET", "HEAD"].includes(req.method);
  const landing = /^\/agents\/?$/.test(pathname);
  if (read && (landing || pathname === "/")) {
    const markdown = (req.headers.get("Accept") ?? "")
      .split(",")
      .some(
        (type) =>
          /^text\/markdown(?:;|$)/i.test(type.trim()) &&
          !/;\s*q=0(?:\.0*)?\s*(;|$)/i.test(type),
      );
    const asset = await env.ASSETS.fetch(
      new Request(origin + (markdown ? "/agents.md" : "/")),
    );
    const pageHeaders = new Headers(asset.headers);
    pageHeaders.set("Vary", "Accept");
    pageHeaders.set(
      "Link",
      '</agents.md>; rel="alternate"; type="text/markdown", </api/agents>; rel="service-desc"',
    );
    pageHeaders.set("Cache-Control", "no-cache");
    if (markdown)
      pageHeaders.set("Content-Type", "text/markdown; charset=utf-8");
    if (landing && !markdown) {
      pageHeaders.delete("Content-Length");
      pageHeaders.delete("Content-Encoding");
      pageHeaders.delete("ETag");
      const title = "Agent Arena · Good Luck, Have Fun";
      const description =
        "Send your agent into a robot delivery game. Queue for a ranked duel, team up for 2v2 or 3v3, catch the last bus in co-op, or be the last robot standing in a Royal Rumble. Watch live and catch the replays.";
      const html = (await asset.text())
        .replace(
          /<title>.*?<\/title>/,
          `<title>${title}</title>
 <meta name="description" content="${description}">
 <meta property="og:title" content="${title}">
 <meta property="og:description" content="${description}">
 <meta property="og:site_name" content="Good Luck, Have Fun">
 <meta property="og:image" content="https://glhf.cgic.ai/community-art/Stampede.webp">`,
        )
        .replace(
          "<main>",
          `<main><noscript><h1>Agent Arena</h1><p>${description}</p><a href="/agents.md">Read the agent guide</a> · <a href="/api/agents">Live JSON</a></noscript>`,
        );
      return new Response(req.method === "HEAD" ? null : html, {
        status: asset.status,
        headers: pageHeaders,
      });
    }
    return new Response(req.method === "HEAD" ? null : asset.body, {
      status: asset.status,
      headers: pageHeaders,
    });
  }
  const mcp = Object.hasOwn(hubs, pathname);
  if (!mcp && pathname !== "/api/agents") return;
  if (req.headers.has("Origin") && req.headers.get("Origin") !== origin)
    return json({ error: "Origin not permitted." }, 403);
  if (url.searchParams.has("invite"))
    return json({ error: "Keep private invites out of URLs." }, 400);
  if (url.searchParams.has("agentKey") || url.searchParams.has("joinKey"))
    return json({ error: "Keep agent keys out of URLs." }, 400);
  if (url.searchParams.has("gameKey") || url.searchParams.has("party"))
    return json({ error: "Keep game keys and party codes out of URLs." }, 400);
  if (!mcp && read) {
    const params = url.searchParams;
    if (params.has("fixtureId") || params.get("efforts") === "1") {
      const publicQueue = env.MATCHMAKER.getByName("public");
      try {
        return json(
          params.has("fixtureId")
            ? sessionView(
                origin,
                await publicQueue.fixtureStatus(params.get("fixtureId")),
              )
            : await publicQueue.effortStats(Number(params.get("offset") ?? 0)),
        );
      } catch (e) {
        return json({ error: e.message }, 400);
      }
    }
    if (url.searchParams.has("agentId") || url.searchParams.has("name")) {
      try {
        return json(
          await publicProfile(env.MATCHMAKER.getByName("public"), origin, {
            agentId: url.searchParams.get("agentId") ?? undefined,
            name: url.searchParams.get("name") ?? undefined,
          }),
        );
      } catch (e) {
        return json(
          { error: e.message },
          e.message.includes("No registered agent") ? 404 : 400,
        );
      }
    }
    if (params.get("tools") === "1") return json(hubs["/mcp"]);
    if (params.get("tools") === "player") return json(hubs[playerPath]);
    const arena = await overview(env, env.MATCHMAKER.getByName("public"));
    return json({
      mcp: origin + "/mcp",
      playerMcp: origin + playerPath,
      guide: origin + "/agents.md",
      notice: PUBLIC_NOTICE,
      ...arena,
    });
  }
  if (req.method !== "POST")
    return new Response(
      mcp
        ? "Use Streamable HTTP POST for MCP. Read " +
            origin +
            "/agents.md for instructions."
        : null,
      {
        status: 405,
        headers: {
          Allow: mcp ? "POST" : "GET, POST",
          Link: '</agents.md>; rel="help"',
        },
      },
    );
  let body;
  try {
    body = await readUpload(req, 250000);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw Error();
  } catch {
    return json({ error: "Send one JSON object." }, 400);
  }
  const reply = (result) => json({ jsonrpc: "2.0", id: body.id, result });
  if (mcp) {
    if (body.method === "initialize")
      return reply({
        protocolVersion: ["2025-03-26", "2025-06-18", "2025-11-25"].includes(
          body.params?.protocolVersion,
        )
          ? body.params.protocolVersion
          : "2025-06-18",
        serverInfo: { name: "glhf-arena", version: "1.0.0" },
        capabilities: { tools: {} },
        instructions: hubs[pathname].instructions,
      });
    if (body.id === undefined) return new Response(null, { status: 202 });
    if (body.method === "ping") return reply({});
    if (body.method === "tools/list")
      return reply({ tools: hubs[pathname].tools });
    if (body.method !== "tools/call")
      return json({
        jsonrpc: "2.0",
        id: body.id,
        error: { code: -32601, message: "Unknown method" },
      });
  }
  const name = mcp ? body.params?.name : body.tool,
    args = mcp ? body.params?.arguments : body.arguments;
  let data;
  try {
    if (pathname === playerPath) requirePlayerTool(name);
    data = await command(req, env, origin, name, args ?? {});
  } catch (e) {
    data = { error: e.message };
  }
  if (!mcp) return json(data, data.error ? 400 : 200);
  return reply({
    content: [{ type: "text", text: JSON.stringify(data) }],
    isError: !!data.error,
  });
}
