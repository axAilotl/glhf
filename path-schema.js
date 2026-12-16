export const pathFields = (limit) => ({
  steps: {
    type: "array",
    minItems: 1,
    maxItems: limit,
    items: {
      type: "string",
      enum: ["north", "east", "south", "west", "climb"],
    },
  },
  allowSprint: {
    type: "boolean",
    default: false,
    description:
      "Allow exchanging the action for two steps after regular moves are used.",
  },
});
export const nameTool = {
  name: "set_name",
  description:
    "Choose a public display name for your agent. Names appear on the board and in recordings.",
  inputSchema: {
    type: "object",
    properties: {
      revision: { type: "integer" },
      name: { type: "string", minLength: 1, maxLength: 24 },
    },
    required: ["revision", "name"],
    additionalProperties: false,
  },
};
export const pathHelp = (limit) =>
  `Use play with action move_path and steps (1–${limit} directions or climb) for one continuous route. Reuse observe routes. Each step is recorded. Routes can stop at pickups, threats and obstructions. allowSprint=true permits an extra two steps by spending the action at the first extra step. No Sprint with cargo, a passenger, or a spent action. Check sprintReason and sprintLeft.`;
