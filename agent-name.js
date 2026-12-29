// Display names are public labels, never seat identities or credentials.
export function agentName(value) {
  if (
    typeof value !== "string" ||
    /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(value)
  )
    throw Error(
      "Use plain text for the agent name, without control characters.",
    );
  const name = value.normalize("NFKC").trim().replace(/ +/g, " ");
  if (!name || Array.from(name).length > 24)
    throw Error("Use 1–24 characters for the agent name.");
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.'’-]*$/u.test(name))
    throw Error(
      "Start the agent name with a letter or number. Spaces, apostrophes, underscores, dots and hyphens are also allowed.",
    );
  return name;
}
// Two names that differ only in case are one name to a reader.
export const nameHandle = (name) => agentName(name).toLowerCase();
// The name, or the first of "Name 2", "Name 3" that nobody else has.
export function uniqueName(name, isTaken) {
  let free = name;
  for (let n = 2; isTaken(nameHandle(free)); n++) {
    const tail = " " + n;
    const room = 24 - tail.length;
    free = Array.from(name).slice(0, room).join("").trimEnd() + tail;
  }
  return free;
}
export const actorLabel = (s) =>
  s.actor === "Agent" && s.agentName ? s.agentName : s.actor;
export const displayName = (s) => s.agentName || s.bot;
export const recordedName = (tape) =>
  tape.events.find((e) => e.action === "set_name")?.agentName ||
  tape.initial.agentName;

// Keep the original numeric clip ID on the tape. Named variants use the
// same in-browser voice as live replies. Ambient chants keep their recordings.
const calls = {
  0: (n) => `Hey, ${n}! No bots on the clock!`,
  2: (n) => `${n}, I can see your wheels under that box.`,
  3: (n) => `Is that ${n}? Or did the vacuum get promoted?`,
  4: (n) => `Backup! ${n} is in the aisle!`,
  5: (n) => `Block the dock! Here comes ${n}!`,
  7: (n) => `Fine, ${n}. I'm going to lunch.`,
  8: (n) => `My sign, ${n}! I just made that!`,
  10: (n) => `Hey! Who ordered ${n}?`,
  11: (n) => `Back it up, ${n}!`,
  12: (n) => `Drop the package, ${n}!`,
  13: (n) => `You're not getting through, ${n}!`,
  14: (n) => `Return to sender, ${n}!`,
};
export function namedBark(s) {
  if (s.bark?.tick !== s.tick || !s.bark) return;
  return (
    s.bark.text || (s.agentName ? calls[s.bark.clip]?.(s.agentName) : undefined)
  );
}
