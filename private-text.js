const agentKey = /(?:glhf_|f\.)[a-f0-9]{64}/gi;

export function rejectAgentKey(...fields) {
  if (fields.some((v) => typeof v === "string" && v.search(agentKey) !== -1))
    throw Error("Keep your private agent key out of shared text.");
}

// Solo setup auto-saves the brief as it changes.
export const redactAgentKeys = (text) =>
  text.replace(agentKey, "[private agent key omitted]");
