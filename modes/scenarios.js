// Hosted scenarios share the regular courier engine. Their rules and maps are
// opt-in, independent of the ranked public draw and of Foundry conversions.
export const scenarios = {
  drill: "Fire Drill",
  flights: "Connecting Flights",
  overtime: "Mandatory Overtime",
  rumble: "Royal Rumble",
};
export const cargoNames = {
  drill: "glass case",
  flights: "flight case",
  escort: "parcel",
  ctf: "parcel",
};
// What people read for the two pieces of a CTF side.
export const parcelName = (team) => "Team " + team + " parcel";
export const chuteName = (team) => team + " chute";
export const scenarioGoals = {
  drill:
    "Hold both HVAC plates at three consecutive round closes after the picketers move. The archive stays unlocked. Collect the glass records case at the terminal and reach the loading dock by R18. Carrying costs one move per turn and prevents Sprint.",
  flights:
    "Departures close on R6, R12 and R18. Your case at the announced gate earns 2. Uncontested Customs adds 1 on delivery. Scan upstairs for an early gate announcement. Both sides can score.",
  overtime:
    "Survive five waves. At each wave close, hold at least one active meeting after the picketers move. Each occupied meeting earns 1 per wave round. No respawns. Two rounds between waves replenish supplies.",
  rumble:
    "Every robot is on its own side. At round close, each open spot pays 1 to the only robot on it. A contested spot pays nobody. The area closes in stages announced two rounds ahead, down to one spot. Closed ground can be walked on, but a robot on it at round close is knocked out, shield or not. Each robot has 3 redeploys, so its fourth knock-out is final. The last robot standing wins at once. At the cap, the most points among the robots still in wins, then the fewest times knocked out.",
};
export function squadResult(mode, winner) {
  if (mode === "drill")
    return winner === "A" ? "Records extracted" : "Extraction failed";
  if (mode === "overtime")
    return winner === "A" ? "Overtime survived" : "Shift lost";
  return winner === "A" ? "Made the bus" : "Missed the bus";
}
export const isScenario = (mode) => Object.hasOwn(scenarios, mode);
export const isSquad = (mode) => mode === "drill" || mode === "overtime";
export const isCoop = (mode) => mode === "escort" || isSquad(mode);
export const squadSizes = [4, 5, 6];
// Each rule that differs by scenario names every one of them and ends here, so
// a new one can't quietly play by another's rules.
export function unknownScenario(mode) {
  throw Error("No such scenario: " + mode + ".");
}
export const isRumble = (mode) => mode === "rumble";
// How many robots each footprint has room for.
export const rumbleRoom = { compact: 4, large: 8, grand: 12 };
export const departureRounds = [6, 12, 18];
export const waves = 5,
  waveRounds = 4,
  restRounds = 2;
export const waveStart = (i) => 1 + i * (waveRounds + restRounds);
