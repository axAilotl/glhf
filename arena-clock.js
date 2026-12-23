// The clock rules a board was made for. A board keeps its clock for good, so a
// room, a saved map or a recording has the rounds it began with. Version 2 is a
// shorter Capture. Every other board has the first clock and leaves the field
// out, so boards from before the field keep their hash.
export const clockVersion = 2;
export function clockOf({ mode, clockVersion: version = 1 }) {
  if (!Number.isInteger(version) || version < 1 || version > clockVersion)
    throw Error("Choose a clock version from 1 to " + clockVersion + ".");
  return mode === "ctf" && version > 1 ? { clockVersion: version } : {};
}
// The route check refuses a capture of more than 17 rounds, so the slowest
// courier that sets the clock has at least three to spare.
export const shortCapture = 20;
