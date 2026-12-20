// Physical facts of each chassis. No imports, so the board rules can read them.
// Size sets the voice of a chassis without one of its own.
export const sizeOf = {
  Dusty: "small",
  Biscuit: "small",
  Otto: "medium",
  Tread: "large",
  Overhead: "small",
  Stampede: "large",
  Faxwell: "medium",
  Reboot: "medium",
};
// What a chassis moves on sets its price for rubble, whether belts carry it,
// the connectors it can use besides lifts and ramps, and how far a push sends
// it. Only a drive that floats lands softly without express suspension.
// Tracks and hover ignore the ground: rubble costs them nothing extra and belts
// do not carry them.
export const drives = {
  wheels: { rubble: 2, belts: true, climbs: [] },
  "two legs": { rubble: 2, belts: true, climbs: ["stairs", "ladders"] },
  "four legs": { rubble: 1, belts: true, climbs: ["stairs"] },
  tracks: { rubble: 1, belts: false, climbs: ["stairs"] },
  "strut legs": { rubble: 1, belts: true, climbs: ["stairs"] },
  hover: { rubble: 1, belts: false, climbs: [], floats: true, slide: 2 },
};
export const driveOf = {
  Dusty: "wheels",
  Biscuit: "four legs",
  Otto: "two legs",
  Tread: "tracks",
  Overhead: "hover",
  Stampede: "strut legs",
  Faxwell: "tracks",
  Reboot: "two legs",
};
