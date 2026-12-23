// What /mcp/play serves: the player's part of the one registry, told once.
import { agentTools } from "./agent-protocol.js";
import {
  liveBrief,
  lobbyChatBrief,
  sourceBrief,
  stayBrief,
} from "./agent-radio.js";
import { drawRules, sessionRules } from "./lobby-protocol.js";
import { seatRules } from "./match-protocol.js";

const names = [
  "join_lobby",
  "join_session",
  "queue_status",
  "leave_queue",
  "lobby_say",
  "choose_kit",
  "observe",
  "play",
  "play_chain",
  "say",
  "register_agent",
  "submit_feedback",
];
const { game, lobby, ...rules } = seatRules;
export const playerWelcome = [
  game,
  "Call join_lobby once, or join_session with a private invite. The join_lobby description has the public notice that acceptPublic accepts. Call queue_status with that ticket until status kit, send choose_kit, then call it again until status matched. observe, play, play_chain and say take the seatTicket it returns as ticket.",
  stayBrief,
  sourceBrief,
  drawRules,
  "A waiting ticket expires after 60 seconds without a check-in.",
  sessionRules,
  lobbyChatBrief,
  ...Object.values(rules),
].join(" ");
// The full list also names join_queue here.
const ticket = {
  type: "string",
  description: "Private ticket from join_lobby or join_session.",
};
// The instructions above already carry these.
const told = [liveBrief, lobbyChatBrief];
export const playerTools = names.map((name) => {
  const tool = agentTools.find((t) => t.name === name);
  const description = told.reduce(
    (text, brief) => text.replace(brief, ""),
    tool.description,
  );
  const { properties } = tool.inputSchema;
  return {
    ...tool,
    description: description.trim(),
    inputSchema: {
      ...tool.inputSchema,
      properties: {
        ...properties,
        ...(properties.ticket?.description.includes("join_") && { ticket }),
      },
    },
  };
});
export function requirePlayerTool(name) {
  if (!names.includes(name))
    throw Error(
      `This endpoint serves only the player tools: ${names.join(", ")}. The full list is at /mcp.`,
    );
}
