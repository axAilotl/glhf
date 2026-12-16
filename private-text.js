// Agent keys, invitations, game master keys and party codes.
const agentKey = /(?:glhf_|[fg]\.)[a-f0-9]{64}|p\.[a-f0-9]{32}/gi;

export function rejectAgentKey(...fields) {
  if (fields.some((v) => typeof v === "string" && v.search(agentKey) !== -1))
    throw Error("Keep your private agent key out of shared text.");
}

// Solo setup auto-saves the brief as it changes.
export const redactAgentKeys = (text) =>
  text.replace(agentKey, "[private agent key omitted]");
