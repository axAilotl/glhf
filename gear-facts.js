// The one description of every chassis, item and action in multiplayer. The
// guide, the tool schemas, the kit errors and the in-game help are all built
// from here. Numbers come from the modules the engine reads. gear-facts.test.js
// plays each claim on the real engine and names any chassis, item or action
// that has no entry.
import { CONNECTORS, canRide } from "./board.js";
import {
  bots,
  chassisTier,
  driveOf,
  landsSafely,
  resistsPush,
  sizeOf,
  utilities,
  weapons,
} from "./catalog.js";
import { drive } from "./ground.js";
import {
  courierStats,
  kitStats,
  stompDamage,
  trampleCooldown,
} from "./match-kit.js";
import { matchPathSteps } from "./movement-budget.js";
import { targetArea } from "./blast.js";

const { offsets } = targetArea(1);
const blast = { center: offsets[0].damage, around: offsets[1].damage };

// target: what a legal target can be. A decoy belongs to nobody, so it is a
//   target for everyone.
// hurts: who else can lose HP, beyond the target.
// sight: whether cover between you and the target rules it out.
// floor: "same", "other" or "either", counted from where you stand.
// modes: the only modes in which a target can exist. Omitted means all.
const foes = ["rival", "decoy", "picketer"];
const shot = { target: foes, hurts: [], sight: true, floor: "same" };
// Used on your own tile. It hits `foes` around you.
const sweep = { ...shot, target: ["self"] };
export const gearFacts = {
  Glock: { ...shot, effect: "One target." },
  Chainsword: {
    ...sweep,
    effect:
      "Needs no target. Hits every rival, decoy and picketer in sight on the eight tiles around you, diagonals included. Can be used when nobody is there.",
  },
  Boomer: {
    ...shot,
    effect: "One target. The disc does not come back or pass cover.",
  },
  Slime: {
    ...shot,
    effect:
      "One target. If it survives, it is rooted for its next activation. A rooted robot cannot walk, climb or Sprint. It keeps its action and can still fly, swap places or use its special. A second hit does not add time.",
  },
  Bass: {
    ...sweep,
    effect:
      "Needs no target. Hits every rival, decoy and picketer in sight within range. Can be used when nobody is there. Does not push.",
  },
  Boinger: { ...shot, effect: "One target. Does not push." },
  Flamer: {
    target: ["tile"],
    hurts: ["ally", "self"],
    sight: true,
    floor: "same",
    effect:
      "Name a tile in a straight line north, east, south or west. Lights every tile from beside you to that one. The line ends before a wall or gap and on the first crate. Units do not stop it. Any unit on a lit tile loses 1 HP when it is lit, when the unit arrives or at round close. Each unit burns at most once a round, however many fires it touches. Fire burns through the close of the second round after this one, then goes out. Lighting a tile again restarts its time. A crate loses 1 HP when lit and 1 at the close of each of the next two rounds, none at the close of this one.",
  },
  Mortar: {
    target: ["tile"],
    hurts: ["ally", "self"],
    sight: false,
    floor: "same",
    effect: `Name any tile in range except a wall or gap. Nothing happens until the close of the next round, before scoring. Then ${blast.center} damage on that tile and ${blast.around} on each of the eight around it, to whoever is there at that moment. Crates take the same damage. Walls and gaps take none and do not shelter the tiles beyond them. The shell lands even if you move or are disabled. Shells add up. One fired in the last round never lands.`,
  },
  Arc: {
    ...shot,
    hurts: ["ally", "self"],
    effect:
      "One target, then every robot or decoy adjacent to one already hit, without limit. Each takes the damage once. A picketer can only be the first target.",
  },
  Transpose: {
    target: ["rival", "ally", "decoy", "worker", "picketer"],
    hurts: [],
    sight: true,
    floor: "same",
    effect:
      "Swap tiles with the target. Stampede cannot be a target. Shields do not stop it. Both keep their cargo, and both make contact with their new tile. Worker lines split.",
  },
  Double: {
    target: ["tile"],
    hurts: [],
    sight: true,
    floor: "same",
    effect:
      "Place a decoy on an open tile. You must have walked or climbed at least one step this match, and you can have one decoy at a time. It has 1 HP, blocks its tile, never scores or contests, and is a legal weapon target for both teams, you included. From the close of the next round it repeats your last one to three steps, one per round close, then disappears. A blocked step is lost.",
  },
  Forklift: {
    target: ["worker", "picketer"],
    hurts: [],
    sight: false,
    floor: "same",
    modes: ["escort"],
    effect:
      "Lift an adjacent worker or picketer, or set your passenger down on an adjacent open tile. While loaded, the throw action sends it 1–3 tiles in a straight line. No Sprint while loaded. Never has a target outside Last Bus.",
  },
  Magnet: {
    target: ["cargo"],
    hurts: [],
    sight: true,
    floor: "same",
    modes: ["ctf", "escort"],
    effect:
      "Take the rival flag, also from its stand, or the parcel when nobody carries it. You hold it at once. Taking the flag while you stand on your own chute scores. Never has a target in Hill or Dom.",
  },
  Portal: {
    target: ["tile"],
    hurts: [],
    sight: false,
    floor: "either",
    effect:
      "Move exactly two tiles north, east, south or west, or to the same tile on the other floor. Nothing in between matters, walls included. The landing must be open. No fall damage.",
  },
  Jetpack: {
    target: ["tile"],
    hurts: [],
    sight: false,
    floor: "either",
    effect:
      "Three flights per match. Ammo packs and respawns do not refill them. Fly 1–3 steps, with turns, over crates, gaps and units but not through walls. Changing floor takes one step, at a tile where the upper floor has a gap. Only Stampede can land on a unit. Its stomp works during Trample cooldown. No fall damage.",
  },
  Grapple: {
    target: ["tile"],
    hurts: [],
    sight: false,
    floor: "other",
    effect:
      "Change floor through a gap, in at most three steps counting the change itself. Going up, the gap is overhead or one tile away and you land on a floor tile beside it. Going down, start beside the gap and land below it or one tile from there. Passes crates and units but not walls. The landing must be open. No fall damage.",
  },
  Hotfix: {
    target: ["ally"],
    hurts: [],
    sight: true,
    floor: "same",
    modes: ["hill", "dom", "ctf", "escort"],
    effect: `Restore ${kitStats.Hotfix.heal} HP to a damaged teammate, up to its maximum. Never yourself or a knocked-out teammate. Never has a target in a duel.`,
  },
  Bubble: {
    target: ["self"],
    hurts: [],
    sight: false,
    floor: "same",
    effect:
      "Shield yourself until the start of your turn after next. A shield stops ordinary shoves and picketer bumps. Damage, slime, Transpose and stomp knockback still apply.",
  },
};

// What a chassis does beyond its numbers. Every chassis has an entry, null if
// there is nothing more to say.
export const specials = {
  Overhead:
    "hover: when a push moves nobody else, it slides on to a second tile. A wall, crate or unit stops the slide. It can slide over a ledge, and a fall ends the slide. Each tile it reaches counts as an arrival. In a pushed line it moves one tile. jump: fly along the same paths as a Jetpack, up to the other floor or down from it, without using the utility or a charge. Spends the action. Ready again on the 3rd turn after.",
  Dusty: null,
  Biscuit: null,
  Otto: null,
  Tread: null,
  Stampede: `Trample an adjacent unit, drop onto it from a ledge or land on it with Jetpack. Only adjacent Trample has a ${trampleCooldown - 1}-turn cooldown. Ledge and Jetpack stomps still work during it. Jetpack costs a charge. A ledge stomp costs Stampede 1 HP after impact. Stomps disable small robots, picketers, workers and decoys. Medium chassis lose 75% of maximum HP and large ones lose 50%, rounded down. Survivors drop their flag or parcel and move one tile forward or sideways on the same floor, even through shields or anchoring. A survivor needs an open tile. Allies can be hit except a Last Bus partner. Immune to Transpose.`,
  Faxwell:
    "grapple: the same move as the Grapple utility, ready every turn. It does not use the utility.",
  Reboot:
    "special: once per match, restore up to 3 HP and gain the same shield as Bubble. Allowed at full HP. A respawn does not renew it.",
};

// Every action the play tool accepts. The schema takes its list from here.
const step = "Walk one tile";
export const actionFacts = {
  north: step,
  south: step,
  east: step,
  west: step,
  climb: "Change floor on a connector your chassis can use. Costs 1 move",
  move_path: `Walk 1–${matchPathSteps} steps from options.routes. A step can be climb. A pickup, fall, burn or obstacle stops it and you keep what is left`,
  wait: "End your turn now",
  swap: "Switch the equipped slot between weapon and utility. Free, six per turn",
  use: "Use the equipped gear on a tile from options.targets.use",
  use_utility:
    "Use your utility on a tile from options.targets.use_utility without switching slots",
  throw:
    "Send a Forklift passenger 1–3 tiles in a straight line. It stops before walls and crates. A unit on the landing tile is pushed on, if there is room",
  shove:
    "Push an adjacent unit, ally or rival, one tile directly away. Overhead, pushed on its own, can slide a second tile. Units in line behind it move too. Not into a wall, crate, ground-floor gap or map edge, and not if any of them is shielded or is Stampede. A pushed robot drops its flag or parcel on the tile it left. Over a gap it lands on the floor below and takes fall damage, and the shove is not allowed if that tile is occupied",
  special: "Reboot only. Repair and shield, once per match",
  grapple: "Faxwell only. Change floor like the Grapple utility",
  trample:
    "Stampede only. Stomp an adjacent unit for size-based damage, push a survivor one tile and take its tile",
  jump: "Overhead only. Fly 1–3 steps along a Jetpack path, also to the other floor",
  break:
    "Hit an adjacent crate for your equipped weapon's break damage. Spends its ammo and cooldown like a shot",
  box: "Spend a carried box to hide from picketers for your next three walked steps. No effect on players",
  handoff:
    "CTF. Pass the flag to an adjacent teammate who accepts. It cannot score or be passed again this round",
  accept:
    "CTF. Set accept to true or false to allow handoffs to you. Free, once a round, also off-turn",
  help: "Last Bus. Add a worker beside the end of your line, or beside you if you lead nobody",
  stay: "Last Bus. Park a worker of your line and everyone behind it",
  follow: "Last Bus. Take over a parked line by its first worker",
  dispatch:
    "Last Bus. Send the parcel from the dock. The bus leaves at the close of the second round after this one, or sooner at the last round or once all four workers are aboard",
  ask: "Last Bus. Confuse an adjacent picketer for two patrol phases",
  restart:
    "Last Bus. Bring an adjacent knocked-out partner back at 1 HP, once per partner",
};
export const crateHP = 3;
export const crateFact = `A crate (%) is the one part of the map that can be destroyed. It has ${crateHP} HP, blocks walking and sight, and cannot be pushed. At 0 HP it is gone for the rest of the match, and its tile can be walked and seen through. The break action deals an adjacent crate your equipped weapon's break damage. Flamer fire deals 1 when it is lit and 1 at the close of each of the next two rounds. Mortar deals its blast damage. No other weapon effect, flight or push harms a crate.`;

const free = ["wait", "swap", "accept"];
const walks = ["north", "south", "east", "west", "climb", "move_path"];
export const spendsAction = (name) =>
  !free.includes(name) && !walks.includes(name);

const ordinal = { 2: "2nd", 3: "3rd" };
export const readyText = ({ cooldown }) =>
  cooldown ? (ordinal[cooldown] ?? cooldown + "th") + " turn" : "next turn";
export const fallLoss = (bot) => (landsSafely(bot) ? 0 : 1);
export const connectorsFor = (bot) =>
  CONNECTORS.filter((kind) => canRide(bot, kind));
export function pushedBy(bot) {
  if (resistsPush(bot, 3)) return "nobody";
  return resistsPush(bot, 1) ? "players and Marshals" : "anyone";
}

const table = (head, rows) =>
  [head, head.map(() => "---"), ...rows]
    .map((cells) => "| " + cells.join(" | ") + " |")
    .join("\n");
const stepNames = ["north", "south", "east", "west"];
const yes = (value) => (value ? "yes" : "no");
function botRow(bot) {
  const { maxHP, maxMoves } = courierStats(bot);
  const { rubble, belts } = drive(bot);
  return [
    bot,
    chassisTier(bot),
    sizeOf[bot],
    maxHP,
    stompDamage(bot),
    maxMoves,
    driveOf[bot],
    rubble,
    yes(belts),
    connectorsFor(bot).join(", "),
    fallLoss(bot),
    pushedBy(bot),
  ];
}
function hurtText(name) {
  const { hurts } = gearFacts[name];
  return (
    [hurts.includes("ally") && "allies", hurts.includes("self") && "you"]
      .filter(Boolean)
      .join(" and ") || "no"
  );
}

// Named blocks in the Markdown guide. See guide.mjs.
export const guideTables = {
  chassis: () =>
    table(
      [
        "Chassis",
        "Tier",
        "Size",
        "HP",
        "Stomp damage taken",
        "Walk",
        "Drive",
        "Rubble cost",
        "Belts carry it",
        "Connectors",
        "Fall damage",
        "Ordinary shove by",
      ],
      bots.map(botRow),
    ),
  specials: () =>
    bots
      .filter((bot) => specials[bot])
      .map((bot) => `- **${bot}** ${specials[bot]}`)
      .join("\n"),
  weapons: () =>
    table(
      [
        "Weapon",
        "Damage",
        "Range",
        "Ammo",
        "Ready again",
        "Break",
        "Needs sight",
        "Can hurt allies or you",
        "Effect",
      ],
      weapons.map((name) => {
        const item = kitStats[name];
        return [
          name,
          item.damage,
          item.range,
          item.ammo ?? "unlimited",
          readyText(item),
          item.breakage,
          yes(gearFacts[name].sight),
          hurtText(name),
          gearFacts[name].effect,
        ];
      }),
    ),
  utilities: () =>
    table(
      ["Utility", "Range", "Ready again", "Needs sight", "Effect"],
      utilities.map((name) => [
        name,
        kitStats[name].range || "self",
        readyText(kitStats[name]),
        yes(gearFacts[name].sight),
        gearFacts[name].effect,
      ]),
    ),
  crates: () => "**Crates.** " + crateFact,
  actions: () =>
    table(
      ["Action", "Spends the action", "What it does"],
      Object.entries(actionFacts)
        .filter(([name]) => !stepNames.includes(name))
        .map(([name, text]) => [name, yes(spendsAction(name)), text + "."]),
    ),
};

// One line per choice, for schemas, errors and in-game help.
export function botDetails(bot) {
  if (specials[bot] === undefined)
    throw Error(bot + " has no facts. Add it to specials.");
  const { maxHP, maxMoves } = courierStats(bot);
  const { rubble, belts } = drive(bot);
  return (
    `Tier ${chassisTier(bot)}, ${maxHP} HP, walk ${maxMoves}, ${driveOf[bot]}, ${sizeOf[bot]} chassis. ` +
    `Uses ${connectorsFor(bot).join(", ")}. Rubble costs ${rubble}.` +
    (belts ? "" : " Belts do not carry it.") +
    ` Takes ${stompDamage(bot)} stomp damage. Empty drops cost ${fallLoss(bot)} HP. Ordinary shove by ${pushedBy(bot)}.` +
    (specials[bot] ? " " + specials[bot] : "")
  );
}
export function kitDetails(name) {
  const item = kitStats[name],
    facts = gearFacts[name];
  if (!facts) throw Error(name + " has no facts. Add it to gearFacts.");
  return [
    item.damage && item.damage + " damage",
    item.range && "range " + item.range,
    item.ammo && item.ammo + " ammo",
    "ready " + readyText(item),
    item.damage && "break " + item.breakage,
    facts.hurts.length && "can hurt " + hurtText(name),
  ]
    .filter(Boolean)
    .join(", ")
    .replace(/^./, (c) => c.toUpperCase())
    .concat(". ", facts.effect);
}
const lines = (names, details) => () =>
  names.map((name) => `${name}: ${details(name)}`).join("\n");
export const kitChoices = {
  bot: { values: bots, facts: lines(bots, botDetails) },
  weapon: { values: weapons, facts: lines(weapons, kitDetails) },
  utility: { values: utilities, facts: lines(utilities, kitDetails) },
};
export const kitTerms = `Range counts tiles north, south, east and west on one floor. Sight is blocked by walls, crates and gaps on either floor, not by units. Weapons target rivals, picketers and decoys. Shields do not reduce damage. Break is the damage the break action does to an adjacent crate, which has ${crateHP} HP. Ready 2nd turn means one of your turns is skipped in between.`;

// Nothing is filled in for an agent. Say what is missing and what there is.
export function requireKit(args, how) {
  const missing = Object.keys(kitChoices).filter(
    (field) => !kitChoices[field].values.includes(args[field]),
  );
  if (missing.length)
    throw Error(
      [
        `Choose bot, weapon and utility yourself. There is no default kit. Missing or unknown: ${missing.join(", ")}.${how ? " " + how : ""}`,
        kitTerms,
        ...missing.map(
          (field) => `Values for ${field}:\n${kitChoices[field].facts()}`,
        ),
      ].join("\n"),
    );
  const { bot, weapon, utility } = args;
  return { bot, weapon, utility };
}
