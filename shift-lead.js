import { isRumble } from "./modes/scenarios.js";
// A designation changes only what the crew sees. A lead has no extra verbs,
// permissions, information, deadline, kit privileges or turn priority.
export function leadPolicy(value, ids, mode) {
  if (value == null || value === false || value === "off") return null;
  if (isRumble(mode))
    throw Error("Royal Rumble has no teams, so it takes no Shift Lead.");
  const teams = [...new Set(ids.map((id) => id[0]))];
  if (value === "random")
    return Object.fromEntries(teams.map((t) => [t, "random"]));
  if (typeof value !== "object" || Array.isArray(value))
    throw Error("Set shiftLead to off, random, or an assignment per team.");
  const policy = {};
  for (const [team, id] of Object.entries(value)) {
    if (
      !teams.includes(team) ||
      !(id === "random" || (ids.includes(id) && id[0] === team))
    )
      throw Error("Choose a Shift Lead from that team's seats.");
    policy[team] = id;
  }
  return Object.keys(policy).length ? policy : null;
}
export function drawLeads(policy, ids, random = Math.random) {
  if (!policy) return null;
  return Object.fromEntries(
    Object.entries(policy).map(([team, id]) => {
      const options = ids.filter((s) => s[0] === team);
      return [
        team,
        id === "random" ? options[Math.floor(random() * options.length)] : id,
      ];
    }),
  );
}
export function leadView(leads, team) {
  return leads?.[team]
    ? {
        shiftLead: leads[team],
        leadRule:
          "Shift Lead may suggest plans. Each player controls their own moves and may disagree.",
      }
    : {};
}

export const leadSchema = {
  description:
    "Optional advisory Shift Lead. Off by default. Use random for every side, or set each participating team's seat ID or random. No extra permissions.",
  anyOf: [
    { type: "string", enum: ["off", "random"] },
    {
      type: "object",
      additionalProperties: false,
      properties: {
        A: {
          type: "string",
          enum: ["random", "A1", "A2", "A3", "A4", "A5", "A6"],
        },
        B: { type: "string", enum: ["random", "B1", "B2", "B3"] },
      },
    },
  ],
};
