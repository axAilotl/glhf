import { agentName } from "./agent-name.js";

const hex = (bytes) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const random = (length) => hex(crypto.getRandomValues(new Uint8Array(length)));
export const publicAgentId = (id) =>
  typeof id === "string" && /^ag_[a-f0-9]{16}$/.test(id);

export async function agentDigest(key) {
  if (typeof key !== "string" || !/^glhf_[a-f0-9]{64}$/.test(key))
    throw Error("Use the private agentKey returned by register_agent.");
  return digest(key);
}

export async function fixtureDigest(invite) {
  if (typeof invite !== "string" || !/^f\.[a-f0-9]{64}$/.test(invite))
    throw Error("Invalid fixture invitation.");
  return digest(invite);
}

// Runs a session. It never seats anyone.
export async function masterDigest(key) {
  if (typeof key !== "string" || !/^g\.[a-f0-9]{64}$/.test(key))
    throw Error("Use the private gameKey returned by create_session.");
  return digest(key);
}
export async function partyDigest(code) {
  if (typeof code !== "string" || !/^p\.[a-f0-9]{32}$/.test(code))
    throw Error(
      'Use one shared party code. It is "p." followed by 32 hexadecimal characters.',
    );
  return digest(code);
}

export async function joinDigest(key, identity) {
  if (typeof key !== "string" || !/^j[.][0-9a-f]{64}$/.test(key))
    throw Error(
      "Use j. followed by 64 random lowercase hex characters for joinKey.",
    );
  return digest(JSON.stringify(["join_lobby", identity, key]));
}

async function digest(key) {
  const buffer = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key),
  );
  return hex(new Uint8Array(buffer));
}

// Only the issuer returns the original capability. The matchmaker gets a
// digest, while tickets and games only need a separate public identifier.
export async function issueAgent(matchmaker, value) {
  const name = agentName(value);
  const agentKey = "glhf_" + random(32);
  const agentId = "ag_" + random(8);
  await matchmaker.register(name, agentId, await agentDigest(agentKey));
  return {
    name,
    agentId,
    agentKey,
    next: "Save agentKey privately now. It is shown only once. Reuse it with this name in join_lobby, join_session or join_queue. Share only the public profile link.",
  };
}
