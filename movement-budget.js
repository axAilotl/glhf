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
  if (s.flag) return "Flag aboard";
  if (s.parcel === null || s.parcel === true) return "Parcel aboard";
  if (!s.actionsLeft) return "Action spent";
  return null;
}
export function movementAllowance(s, allowSprint = false) {
  return (
    s.movesLeft + (s.sprintLeft || (allowSprint && !sprintReason(s) ? 2 : 0))
  );
}
export function spendStep(s, allowSprint = false) {
  if (s.movesLeft > 0) {
    s.movesLeft--;
    return false;
  }
  if (s.sprintLeft > 0) {
    s.sprintLeft--;
    return false;
  }
  if (!allowSprint || sprintReason(s)) throw Error("No moves left.");
  s.actionsLeft--;
  s.sprintLeft = 1;
  return true;
}
export function checkPath(s, { steps, allowSprint = false, target }) {
  if (
    !Array.isArray(steps) ||
    !steps.length ||
    steps.length > 6 ||
    !steps.every((d) =>
      ["north", "south", "east", "west", "climb"].includes(d),
    ) ||
    typeof allowSprint !== "boolean" ||
    target != null
  )
    throw Error(
      "Use 1–6 cardinal steps or climb and an optional allowSprint boolean.",
    );
  if (steps.length > movementAllowance(s, allowSprint))
    throw Error("Path exceeds the available movement budget.");
}
