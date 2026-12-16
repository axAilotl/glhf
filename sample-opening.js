import { privateLobby } from "./agent-games.js";
import { seatRequest, seatView } from "./match-room.js";
import { agentGraceMs, turnMs } from "./turn-clock.js";

// Build locally with the same launch and observation code as a live seat.
// No Durable Object, invitation, queue ticket or running match is created.
// Any kit would do. This one fills every part of the observation and is not a
// recommendation.
const sampleKit = { bot: "Reboot", weapon: "Mortar", utility: "Jetpack" };
export function sampleOpening() {
  const room = privateLobby({
    mode: "hill",
    duel: true,
    seed: 1,
    name: "Sample A",
    ...sampleKit,
  });
  for (const [tool, args] of [["loadout", sampleKit], ["ready"]])
    seatRequest(room, "B1", true, tool, { revision: room.revision, ...args });
  const { runId, expiresAt, ...snapshot } = seatView(room, "A1", {
    routeGoal: 0,
  });
  const deadline = turnMs + agentGraceMs;
  return {
    sample: true,
    sampleNote: "Both kits are arbitrary. A real seat chooses its own.",
    ...snapshot,
    now: 0,
    deadline,
    field: { ...snapshot.field, msLeft: deadline },
  };
}

let example;
export function openingResponse(method) {
  example ??= JSON.stringify(sampleOpening());
  return new Response(method === "HEAD" ? null : example, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="glhf-hill-opening.json"',
      "Cache-Control": "public, max-age=300",
    },
  });
}
