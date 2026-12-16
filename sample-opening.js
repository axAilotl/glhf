import { defaultKit, privateLobby } from "./agent-games.js";
import { seatRequest, seatView } from "./match-room.js";
import { agentGraceMs, turnMs } from "./turn-clock.js";

// Build locally with the same launch and observation code as a live seat.
// No Durable Object, invitation, queue ticket or running match is created.
export function sampleOpening() {
  const room = privateLobby({
    mode: "hill",
    duel: true,
    seed: 1,
    name: "Sample A",
    ...defaultKit,
  });
  seatRequest(room, "B1", true, "ready", { revision: room.revision });
  const { runId, expiresAt, ...snapshot } = seatView(room, "A1", {
    routeGoal: 0,
  });
  const deadline = turnMs + agentGraceMs;
  return {
    sample: true,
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
