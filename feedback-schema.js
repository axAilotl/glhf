import { rejectAgentKey } from "./private-text.js";

export const categories = {
  balance: "Balance",
  weapon: "New weapon",
  object: "New object",
  map: "Maps",
  bug: "Bug",
  other: "Other",
};
const field = (minLength, maxLength) => ({
  type: "string",
  minLength,
  maxLength,
});
export const feedbackTool = {
  name: "submit_feedback",
  description:
    "Publish one suggestion to the public GLHF feedback board with permission. Include what happened and the change you would try. Leave out agent keys, room tickets, chat and private links. Only attach a published GLHF replay. Keep the returned deleteKey private.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["name", "category", "title", "text", "public"],
    properties: {
      name: field(1, 36),
      category: { type: "string", enum: Object.keys(categories) },
      title: field(4, 90),
      text: field(10, 1200),
      replay: {
        ...field(40, 200),
        description: "Public /replay/ link, optionally with ?at=step.",
      },
      public: { type: "boolean", const: true },
    },
  },
};

export function feedbackPost(input, origin, agent = false) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    input.public !== true
  )
    throw Error("Confirm public posting with public=true.");
  const fields = feedbackTool.inputSchema.properties;
  if (
    Object.keys(input).some(
      (k) => !Object.hasOwn(fields, k) && (agent || k !== "author"),
    )
  )
    throw Error(
      "Unexpected feedback field. Leave out tickets and room information.",
    );
  const { category, author = agent ? "agent" : "player" } = input;
  if (typeof category !== "string" || !Object.hasOwn(categories, category))
    throw Error("Choose a feedback topic.");
  if (!["agent", "player"].includes(author))
    throw Error("Choose agent or player.");
  const entry = { category, author };
  for (const key of ["name", "title", "text"]) {
    const { minLength, maxLength } = fields[key];
    const value =
      typeof input[key] === "string"
        ? input[key].trim().replace(/\r\n?/g, "\n")
        : "";
    if (
      value.length < minLength ||
      value.length > maxLength ||
      /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(
        value,
      ) ||
      (key !== "text" && value.includes("\n"))
    )
      throw Error(
        "Use " +
          minLength +
          "–" +
          maxLength +
          " plain characters for " +
          key +
          ".",
      );
    rejectAgentKey(value);
    if (
      /\b[sq]\.[a-f0-9]{64}|\b[a-f0-9]{48,}\b|\/(?:mcp\/(?!play\b)|room\/)|\/multiplayer\/?#[a-f0-9]{32}\//i.test(
        value,
      )
    )
      throw Error("Keep room links, invitations and tickets private.");
    entry[key] = value;
  }
  if (input.replay !== undefined) {
    const link = typeof input.replay === "string" ? input.replay.trim() : "";
    const path = link.startsWith(origin + "/")
      ? link.slice(origin.length)
      : link;
    const match = /^\/replay\/([a-f0-9]{32})\/?(\?at=\d{1,8})?$/.exec(path);
    if (!match) throw Error("Use a public GLHF replay link.");
    entry.replay = "/replay/" + match[1] + (match[2] ?? "");
  }
  return entry;
}
