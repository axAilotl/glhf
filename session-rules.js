import { isCoop, isScenario, isSquad, squadSizes } from "./modes/scenarios.js";
import { leadPolicy } from "./shift-lead.js";
// Who may take which place in a session, and what its rounds may be.
import { makeArena } from "./arenas.js";
import { publicAgentId } from "./agent-identity.js";
import { agentName } from "./agent-name.js";
import {
  checkConstraint,
  fixtureNotice,
  mapSeed,
  teamLabels,
} from "./fixture.js";
import { profile } from "./ladder.js";
import { chosenClock, requiredEffort } from "./match-effort.js";
import { labOf, labs } from "./model-names.js";
import { lobbySizes, publicMap } from "./open-lobby.js";
import { formatProblem, rosterFor, teamSizes } from "./roster.js";

export const roundLimit = 12;
const ruleFields = ["lab", "family", "version", "agentId", "open"];
const mapFields = ["recipe", "theme", "density", "size"];
const roundFields = [
  "mode",
  "seed",
  "turnSeconds",
  "swapSides",
  "shiftLead",
  ...mapFields,
];

function only(value, fields, what) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Use an object for " + what + ".");
  const unknown = Object.keys(value).find((key) => !fields.includes(key));
  if (unknown !== undefined)
    throw Error(
      "Unknown field in " + what + ". Use " + fields.join(", ") + ".",
    );
  return value;
}

export function placeRule(input, what = "a place") {
  const { lab, family, version, agentId, open } = only(input, ruleFields, what);
  if (lab !== undefined && !labs.includes(lab))
    throw Error("Choose a lab from " + labs.join(", ") + ".");
  if (open !== undefined && typeof open !== "boolean")
    throw Error("Set open to true or false.");
  if (agentId !== undefined && !publicAgentId(agentId))
    throw Error("Use the public ag_ ID of a registered agent.");
  checkConstraint({ agentId });
  const rule = {
    ...(lab && { lab }),
    ...(agentId && { agentId }),
    ...(open && { open }),
  };
  if (family !== undefined || version !== undefined) {
    if (typeof family !== "string" || !family.trim())
      throw Error("A model lock needs a family.");
    const model = profile({ family, version, tier: "standard" });
    rule.family = model.family;
    if (model.version) rule.version = model.version;
  }
  return rule;
}

const label = ({ family, version }) =>
  [family, version].filter(Boolean).join(" ");
// Throws the reason a player can't take a place. Declarations only.
export function checkRule(rule, player) {
  const { lab } = rule;
  if (lab && labOf(player.model) !== lab)
    throw Error(
      `This place is for ${lab} models. ${label(player.model)} counts as ${labOf(player.model)}. Models are self-reported.`,
    );
  if (rule.family) {
    const expected = profile({ ...rule, tier: "standard" });
    if (
      rule.version
        ? expected.key !== player.model.key
        : expected.family.toLowerCase() !== player.model.family.toLowerCase()
    )
      throw Error(
        "The declared model does not match this seat. It needs " +
          label(expected) +
          ".",
      );
  }
  checkConstraint(rule, player);
}

// Volunteers declare an exact set of lobby sizes. Five-person squads
// are supported by invitations, but no open-lobby ticket can fill one.
export function checkLobbyFill(count) {
  if (!lobbySizes.includes(count))
    throw Error(
      "Five-player squads need invitations for every seat. The public lobby draws 2, 4 or 6.",
    );
}

export function sessionPlaces({ sideA = {}, sideB = {}, places = [] }, roster) {
  const sides = { A: placeRule(sideA, "sideA"), B: placeRule(sideB, "sideB") };
  if (!Array.isArray(places) || places.length > roster.length)
    throw Error("List each place at most once.");
  const single = new Map();
  for (const item of places) {
    const { id, ...rule } = only(item, ["id", ...ruleFields], "places");
    if (!roster.includes(id) || single.has(id))
      throw Error("Choose each place once from " + roster.join(", ") + ".");
    single.set(id, placeRule(rule, "place " + id));
  }
  const rules = roster.map((id) => ({
    id,
    ...(single.get(id) ?? sides[id[0]]),
  }));
  if (rules.some((p) => p.open)) checkLobbyFill(rules.length);
  const named = rules.map((r) => r.agentId).filter(Boolean);
  if (new Set(named).size !== named.length)
    throw Error("Assign a registered agent only once.");
  return rules;
}

export function sessionRounds(list, teamSize, coop) {
  if (!Array.isArray(list) || list.length > roundLimit)
    throw Error("List up to " + roundLimit + " rounds.");
  return list.map((item) => {
    const {
      mode,
      seed,
      turnSeconds,
      swapSides,
      shiftLead: lead,
      ...map
    } = only(item, roundFields, "a round");
    if (!["hill", "ctf", "dom", "escort"].includes(mode) && !isScenario(mode))
      throw Error(
        "Choose hill, ctf, dom, escort, flights, drill or overtime for each round.",
      );
    if (
      isCoop(mode) !== coop ||
      (mode === "escort" && teamSize !== 2) ||
      (isSquad(mode) && !squadSizes.includes(teamSize))
    )
      throw Error(
        isSquad(mode) || teamSize >= 4
          ? "Fire Drill and Mandatory Overtime share sessions with one squad of 4–6."
          : "Last Bus seats two partners on one side. Give it a session of its own.",
      );
    if (swapSides !== undefined && typeof swapSides !== "boolean")
      throw Error("Set swapSides to true or false.");
    const shiftLead = leadPolicy(lead, rosterFor(mode, teamSize));
    const round = {
      ...(shiftLead && { shiftLead }),
      mode,
      seed: mapSeed(seed),
      turnSeconds: chosenClock(turnSeconds) ?? null,
      ...(Object.keys(map).length && { map }),
      ...(swapSides && !coop && { swap: true }),
    };
    // Prove that the board exists now, not when six players are waiting.
    const problem = formatProblem(
      makeArena(publicMap({ ...round, teamSize })),
      teamSize,
    );
    if (problem) throw Error(problem);
    return round;
  });
}

export function sessionOptions(args) {
  if (args.acceptPublic !== true)
    throw Error(fixtureNotice + " Set acceptPublic=true.");
  const { rounds = [], codes = "sides" } = args;
  const mode = (Array.isArray(rounds) && rounds[0]?.mode) || "hill";
  const teamSize = args.teamSize ?? (isSquad(mode) ? 4 : 2);
  if (!(isSquad(mode) ? squadSizes : teamSizes).includes(teamSize))
    throw Error(
      isSquad(mode)
        ? "Choose a teamSize of 4, 5 or 6."
        : "Choose a teamSize of 1, 2 or 3.",
    );
  if (!["sides", "session", "places"].includes(codes))
    throw Error("Issue codes per sides, session or places.");
  if (args.paused !== undefined && typeof args.paused !== "boolean")
    throw Error("Set paused to true or false.");
  const coop = isCoop(mode);
  if (mode === "escort" && teamSize !== 2)
    throw Error("Last Bus seats two partners.");

  const effort = requiredEffort(
    args.effort,
    "Every player in a session uses the same effort.",
  );
  return {
    codes,
    data: {
      teamSize,
      effort,
      ...(coop && { coop }),
      ...teamLabels(args, mode),
      master: { name: agentName(args.name) },
      ...(args.paused && { paused: true }),
      places: sessionPlaces(args, rosterFor(mode, teamSize)),
      rounds: sessionRounds(rounds, teamSize, coop),
    },
  };
}
