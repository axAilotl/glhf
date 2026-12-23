import { shieldLocks } from "./match-kit.js";
// What the match screen says about a player's own gear. The engine gives the
// reason for an action without a target.
export const noTargets = ({ unavailable }, key = "use") =>
  unavailable?.[key] ?? "No targets in range";

// The small line under a slot, also for the gear that is not in hand.
export function gearStatus(a, name) {
  if (shieldLocks(a, name)) return "Locked by shield";
  const ammo = name === a.weapon && a.maxAmmo && a.ammo + "/" + a.maxAmmo;
  if (a.cooldowns[name])
    return "Ready in " + a.cooldowns[name] + (ammo ? " · " + ammo : "");
  if (name === a.weapon) return ammo ? ammo + " ammo" : "Melee";
  if (name === "Jetpack") return a.jetCharges + "/3 charges";
  return "Utility";
}
