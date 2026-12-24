// The rules of movement a board was made for. A board keeps its version for
// good, so a room, a saved map or a recording plays at the pace it began with.
// Version 2 is for grand boards, which are mostly walking. Every other board
// plays the same in both and stays on 1.
export const movementVersion = 2;
export function movementOf({ size, movementVersion: version = 1 }) {
  if (!Number.isInteger(version) || version < 1 || version > movementVersion)
    throw Error("Choose a movement version from 1 to " + movementVersion + ".");
  return size === "grand" ? version : 1;
}
export const fasterGrand = (board) => board?.movementVersion >= 2;
// Extra moves for every robot on every turn. Set it to 0 to undo it alone.
export const grandPace = 1;
export const extraMoves = (board) => (fasterGrand(board) ? grandPace : 0);

// A robot back from a knock-out has its walk but no action that turn.
export const noAction = (a) =>
  a.respawned ? "No action on a respawn turn" : "No action left this turn";
// Ordinary steps and the one-off action exchange use separate balances.
// A step already bought needs no second opt-in.
export function sprintReason(s) {
  if (
    s.sprintEnabled === false ||
    s.goal === "Rush" ||
    (s.turnRules && !s.sprintEnabled)
  )
    return "Sprint disabled";
  if (s.carry)
    return (
      "Carrying " +
      (s.carry.unit?.name || s.carry.name || s.carry.kind || "passenger")
    );
  if (s.flag || s.parcel === null || s.parcel === true) return "Parcel aboard";
  if (!s.actionsLeft) return s.respawned ? noAction(s) : "Action spent";
  return null;
}
// Why a step bought now cannot come from Sprint.
function noSprint(s) {
  const reason = !s.sprintLeft && sprintReason(s);
  if (!reason) return "";
  return reason === "Sprint disabled"
    ? " Sprint disabled."
    : ` No Sprint: ${reason}.`;
}
export const noMoves = (s) => "No moves left." + noSprint(s);
// A move_path also says when Sprint was available but not asked for.
const pathNote = (s, allowSprint) =>
  noSprint(s) ||
  (allowSprint || s.sprintLeft ? "" : " Sprint needs allowSprint:true.");
export function movementAllowance(s, allowSprint = false) {
  return (
    s.movesLeft + (s.sprintLeft || (allowSprint && !sprintReason(s) ? 2 : 0))
  );
}
// Rubble can cost more than one. It is paid from regular moves and Sprint
// together, or not at all.
export function spendStep(s, allowSprint = false, cost = 1) {
  if (cost > movementAllowance(s, allowSprint)) throw Error(noMoves(s));
  let charged = false;
  for (let i = 0; i < cost; i++) charged = spend(s, allowSprint) || charged;
  return charged;
}
function spend(s, allowSprint) {
  if (s.movesLeft > 0) {
    s.movesLeft--;
    return false;
  }
  if (s.sprintLeft > 0) {
    s.sprintLeft--;
    return false;
  }
  if (!allowSprint || sprintReason(s)) throw Error(noMoves(s));
  s.actionsLeft--;
  s.sprintLeft = 1;
  return true;
}
// The longest move_path. Solo keeps the original six. A match fits the fastest
// courier's whole walk and its Sprint.
export const soloPathSteps = 6;
export const matchPathSteps = (board) => 8 + extraMoves(board);
// For schemas and guides, which speak for every board at once.
export const longestPath = matchPathSteps() + grandPace;
// For a player who sends Sprint as if it were an action of its own.
export const sprintForm =
  "Sprint is not an action. Send move_path with steps and allowSprint:true.";
export const paceFact = `On a grand board with movementVersion ${movementVersion} every robot gets ${grandPace} more move each turn than its listed walk, and a path can have up to ${longestPath} steps.`;
export function checkPath(
  s,
  { steps, allowSprint = false, target },
  price = (path) => path.length,
  limit = soloPathSteps,
) {
  if (
    !Array.isArray(steps) ||
    !steps.length ||
    steps.length > limit ||
    !steps.every((d) =>
      ["north", "south", "east", "west", "climb"].includes(d),
    ) ||
    typeof allowSprint !== "boolean" ||
    target != null
  )
    throw Error(
      `Use 1–${limit} cardinal steps or climb and an optional allowSprint boolean.`,
    );
  const allowance = movementAllowance(s, allowSprint);
  if (steps.length > allowance)
    throw Error(
      `Path exceeds the available movement budget. ${steps.length} steps requested, ${allowance} moves available.` +
        pathNote(s, allowSprint),
    );
  const cost = price(steps);
  if (cost > allowance)
    throw Error(
      `Path costs ${cost} moves with rubble. ${allowance} available.` +
        pathNote(s, allowSprint),
    );
}
