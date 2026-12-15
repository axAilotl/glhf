import { MAP_FIELDS, stages, validateMap } from "./board.js";

export function normalizeMap(board) {
  const error = validateMap(board);
  if (error) throw Error(error);
  const { theme, count } = board;
  if (!Object.values(stages).some((stage) => stage.theme === theme))
    throw Error("Unknown map theme.");
  if (!Number.isInteger(count) || count < 0 || count > board.spawns.length)
    throw Error("Picketer count exceeds the available spawns.");
  // A map can be taken from a whole room. Keep the board, never the room state.
  return {
    layout: "Custom",
    theme,
    count,
    ...Object.fromEntries(
      MAP_FIELDS.map((k) => [k, structuredClone(board[k])]),
    ),
  };
}
