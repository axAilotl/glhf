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
  throwDamage,
  utilities,
  weapons,
  weaponTier,
} from "./catalog.js";
import { drive } from "./ground.js";
import {
  courierStats,
  jump,
  kitStats,
  shieldUp,
  stompDamage,
  stopsAtShield,
  trampleCooldown,
} from "./match-kit.js";
import {
  longestPath,
  matchPathSteps,
  movementVersion,
  paceFact,
} from "./movement-budget.js";
import { targetArea } from "./blast.js";

const { offsets } = targetArea(1);
const blast = { center: offsets[0].damage, around: offsets[1].damage };

// target: what a legal target can be. A decoy belongs to nobody, so it is a
//   target for everyone.
// hurts: who else can lose HP, beyond the target.
// sight: whether cover between you and the target rules it out.
// floor: "same", "other" or "either", counted from where you stand.
// modes: the only modes in which a target can exist. Omitted means all.
// shape: where the range reaches, when it is not every tile in sight within
//   range. "line" is one straight line north, east, south or west. "around" is
//   the eight tiles around you.
// none: what is missing when it is ready and has no target. Omitted for gear
//   used on your own tile, which always has one.
const ordinal = (n) => n + ({ 1: "st", 2: "nd", 3: "rd" }[n] ?? "th");
const unstopped = weapons.filter((name) => !stopsAtShield(name)).join(" and ");
const foes = ["rival", "decoy", "picketer"];
const within = (name) => " within " + kitStats[name].range;
const noFoe = (name) => "No foe in sight" + within(name);
const shot = { target: foes, hurts: [], sight: true, floor: "same" };
// Used on your own tile. It hits `foes` around you.
const sweep = { ...shot, target: ["self"] };
export const gearFacts = {
  Glock: { ...shot, none: noFoe("Glock"), effect: "One target." },
  Chainsword: {
    ...sweep,
    hurts: ["ally"],
    shape: "around",
    effect:
      "Needs no target. Hits every unit in sight on the eight tiles around you, diagonals included: rivals, allies, decoys, picketers and workers alike. Never you. Can be used when nobody is there. Does not push.",
  },
  Boomer: {
    ...shot,
    none: noFoe("Boomer"),
    effect: "One target. The disc does not come back or pass cover.",
  },
  Slime: {
    ...shot,
    none: noFoe("Slime"),
    effect:
      "One target. If it loses HP and survives, it is rooted for its next activation. A rooted robot cannot walk, climb or Sprint. It keeps its action and can still fly, swap places or use its special. A second hit does not add time.",
  },
  Bass: {
    ...sweep,
    hurts: ["ally"],
    effect:
      "Needs no target. Hits every unit in sight within range, including allies and workers. Never you. Can be used when nobody is there. Does not push.",
  },
  Boinger: {
    target: ["tile"],
    hurts: ["ally"],
    sight: true,
    floor: "same",
    shape: "line",
    none: "Blocked on all four sides",
    effect: `Name the tile beside you to the north, east, south or west. The punch covers that tile and the next one in line, ending before a wall, gap or crate. Every unit on those tiles loses ${kitStats.Boinger.damage} HP: rivals, allies, decoys, picketers and workers alike. Then each one still standing is pushed one tile on, away from you, the far one first. Each push is a shove of that unit alone: a wall, crate, map edge, ground-floor gap or unit behind it holds it in place, and so do a shield and Stampede, but the damage still lands, through a shield too. Over a ledge it drops to the floor below and takes its fall damage, which can knock it out. A pushed robot drops its parcel or case on the tile it left. Overhead can slide a second tile. Can be used when nobody is there.`,
  },
  Flamer: {
    target: ["tile"],
    hurts: ["ally", "self"],
    sight: true,
    floor: "same",
    shape: "line",
    none: "Blocked on all four sides",
    effect:
      "Name a tile in a straight line north, east, south or west. Lights every tile from beside you to that one. The line ends before a wall or gap and on the first crate. Units do not stop it. Any unit on a lit tile loses 1 HP when it is lit, when the unit arrives or at round close. Each unit burns at most once a round, however many fires it touches. Fire burns through the close of the second round after this one, then goes out. Lighting a tile again restarts its time. A crate loses 1 HP when lit and 1 at the close of each of the next two rounds, none at the close of this one.",
  },
  Mortar: {
    target: ["tile"],
    hurts: ["ally", "self"],
    sight: false,
    floor: "same",
    none: "Only walls and gaps" + within("Mortar"),
    effect: `Name any tile in range except a wall or gap. Nothing happens until the close of the next round, before scoring. Then ${blast.center} damage on that tile and ${blast.around} on each of the eight around it, to whoever is there at that moment. Crates take the same damage. Walls and gaps take none and do not shelter the tiles beyond them. The shell lands even if you move or are disabled. Shells add up. One fired in the last round never lands.`,
  },
  Arc: {
    ...shot,
    hurts: ["ally", "self"],
    none: noFoe("Arc"),
    effect:
      "One target, then every robot or decoy adjacent to one already hit, without limit. Each takes damage once. Anyone who loses HP, including you or a teammate, drops their parcel or case on their tile. A picketer can only be the first target.",
  },
  Gauss: {
    ...shot,
    none: noFoe("Gauss"),
    effect: `One target. It is recharging when the match starts, and is ready on your ${ordinal(kitStats.Gauss.warmup)} turn.`,
  },
  Transpose: {
    target: ["rival", "ally", "decoy", "worker", "picketer"],
    hurts: [],
    sight: true,
    floor: "same",
    none: "No unit it can swap with in sight" + within("Transpose"),
    effect:
      "Swap tiles with the target. Stampede cannot be a target. Shields do not stop it. Both keep their cargo, and both make contact with their new tile. Worker lines split.",
  },
  Double: {
    target: ["tile"],
    hurts: [],
    sight: true,
    floor: "same",
    none: "No open tile in sight" + within("Double"),
    effect:
      "Place a decoy on an open tile. You must have walked or climbed at least one step this match, and you can have one decoy at a time. It has 1 HP, blocks its tile, never scores or contests, and is a legal weapon target for both teams, you included. From the close of the next round it repeats your last one to three steps, one per round close, then disappears. A blocked step is lost.",
  },
  Forklift: {
    target: ["worker", "picketer"],
    hurts: ["ally"],
    sight: false,
    floor: "same",
    modes: ["escort", "drill", "overtime"],
    none: "No worker or picketer beside you",
    effect: `Lift an adjacent worker or picketer, or set your passenger down on an adjacent open tile. A throw sends it 1–3 tiles straight. The passenger and the first unit hit each lose ${throwDamage} HP. No Sprint while loaded. Available in Last Bus, Fire Drill and Mandatory Overtime.`,
  },
  Magnet: {
    target: ["cargo"],
    hurts: [],
    sight: true,
    floor: "same",
    modes: ["ctf", "escort", "flights", "drill"],
    none: "No cargo it can pull on a clear line" + within("Magnet"),
    effect:
      "Pull the rival parcel in CTF, also from its stand, or unattended cargo (the Last Bus parcel, your flight case or the unlocked glass records), along a clear straight line of sight within range. You hold it at once. Walls, crates, gaps and any unit on the line between you, or standing on the cargo, block the pull. In CTF it never takes your own parcel or one from a carrier. Taking the rival parcel while you stand on your own chute scores unless it was handed off or voluntarily dropped this round. Never has a target in Hill, Dom or Mandatory Overtime.",
  },
  Portal: {
    target: ["tile"],
    hurts: [],
    sight: false,
    floor: "either",
    none: "No open tile two steps straight away or on the other floor",
    effect:
      "Move exactly two tiles north, east, south or west, or to the same tile on the other floor. Nothing in between matters, walls included. The landing must be open. No fall damage.",
  },
  Jetpack: {
    target: ["tile"],
    hurts: [],
    sight: false,
    floor: "either",
    none: `No open landing${within("Jetpack")} steps`,
    effect:
      "Three flights per match. Ammo packs and respawns do not refill them. Fly 1–3 steps, with turns, over crates, gaps and units but not through walls. Changing floor takes one step, at a tile where the upper floor has a gap. Only Stampede can land on a unit. Its stomp works during Trample cooldown. No fall damage.",
  },
  Grapple: {
    target: ["tile"],
    hurts: [],
    sight: false,
    floor: "other",
    none: `No open landing through a gap${within("Grapple")} steps`,
    effect:
      "Change floor through a gap, in at most three steps counting the change itself. Going up, the gap is overhead or one tile away and you land on a floor tile beside it. Going down, start beside the gap and land below it or one tile from there. Passes crates and units but not walls. The landing must be open. No fall damage.",
  },
  Hotfix: {
    target: ["ally"],
    hurts: [],
    sight: true,
    floor: "same",
    none: "No damaged teammate in sight" + within("Hotfix"),
    effect: `Restore ${kitStats.Hotfix.heal} HP to a damaged teammate, up to its maximum. Never yourself or a knocked-out teammate. Never has a target in a duel.`,
  },
  Bubble: {
    target: ["self"],
    hurts: [],
    sight: false,
    floor: "same",
    effect: `Shield yourself with ${shieldUp.shieldHP} shield HP until the start of your turn after next, or until it breaks. It takes the damage of shots, blasts and fire. A hit larger than what is left breaks it and costs you 1 HP, never more. A hit it takes in full does not root you or drop your cargo. ${unstopped} pass through it at full damage and leave it as it is. While it is up you cannot fire or break crates with any other weapon. It also stops ordinary shoves, Boinger pushes, picketer bumps and every Stampede stomp, at no cost to the shield. Falls, the attention penalty and Transpose still apply. A new shield replaces the old one.`,
  },
};

// Why an action has no target now. options.unavailable and a refused play both
// use these words. A cooldown, ammo and charges are named by the engine.
export const noTarget = {
  break: "No crate beside you",
  throw: "No clear tile to throw to",
  empty: "You carry no passenger",
  trample: "No unit beside you that it can stomp",
  special: "Used this match",
};
export const noBreak = (name) => name + " does no break damage";
// `reason` replaces the gear's own, for its second action.
export function noGearTarget(name, { mode, loaded, alone } = {}, reason) {
  const { modes, target, none } = gearFacts[name];
  if (mode && modes && !modes.includes(mode))
    return "Never has a target in this mode";
  if (alone && target[0] === "ally") return "Never has a target in a duel";
  if (reason) return reason;
  return loaded && name === "Forklift" ? "No open tile beside you" : none;
}

export const readyText = ({ cooldown }) =>
  cooldown ? ordinal(cooldown) + " turn" : "next turn";

// What a chassis does beyond its numbers. Every chassis has an entry, null if
// there is nothing more to say.
export const specials = {
  Overhead: `hover: when a push moves nobody else, it slides on to a second tile. A wall, crate or unit stops the slide. It can slide over a ledge, and a fall ends the slide. Each tile it reaches counts as an arrival. In a pushed line it moves one tile. jump: fly along the same paths as a Jetpack, up to the other floor or down from it, without using the utility or a charge. Spends the action. Ready again on the ${readyText(jump)} after.`,
  Dusty: null,
  Biscuit: null,
  Otto: null,
  Tread: null,
  Stampede: `Trample an adjacent unit, drop onto it from a ledge or land on it with Jetpack. Only adjacent Trample recharges: ready again on the ${readyText({ cooldown: trampleCooldown })} after. Ledge and Jetpack stomps still work while it recharges. Jetpack costs a charge. A ledge stomp costs Stampede 1 HP after impact. Stomps disable small robots, picketers, workers and decoys. Medium chassis lose 75% of maximum HP and large ones lose 50%, rounded down. Survivors drop their parcel or case and move one tile forward or sideways on the same floor, even through anchoring. A shielded unit cannot be stomped in any of the three ways, so none of them is offered onto it. A survivor needs an open tile. Allies can be hit except a Last Bus partner. Immune to Transpose.`,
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
  move_path: `Walk 1–${matchPathSteps()} steps from options.routes, or up to ${longestPath} on a grand board with movementVersion ${movementVersion}. A step can be climb. A pickup, fall, burn or obstacle stops it and you keep what is left`,
  wait: "End your turn now",
  swap: "Switch the equipped slot between weapon and utility. Free, six per turn",
  use: "Use the equipped gear on a tile from options.targets.use",
  use_utility:
    "Use your utility on a tile from options.targets.use_utility without switching slots",
  throw: `Send a Forklift passenger 1–3 tiles straight. Walls and crates block throws. A hit pushes the line if there is room. The passenger and the first unit hit each lose ${throwDamage} HP, in addition to any fall or fire damage`,
  shove:
    "Push an adjacent unit, ally or rival, one tile directly away. Overhead, pushed on its own, can slide a second tile. Units in line behind it move too. Not into a wall, crate, ground-floor gap or map edge, and not if any of them is shielded or is Stampede. A pushed robot drops its parcel or case on the tile it left. Over a gap it lands on the floor below and takes the fall damage of its chassis, and the shove is not allowed if that tile is occupied",
  special: "Reboot only. Repair and shield, once per match",
  grapple: "Faxwell only. Change floor like the Grapple utility",
  trample:
    "Stampede only. Stomp an adjacent unit without a shield for size-based damage, push a survivor one tile and take its tile",
  jump: "Overhead only. Fly 1–3 steps along a Jetpack path, also to the other floor",
  break:
    "Hit an adjacent crate for your equipped weapon's break damage. Spends its ammo and cooldown like a shot",
  box: "Spend a carried box to hide from picketers for your next three walked steps. No effect on players",
  scan: "Connecting Flights. Read an upstairs departures display for your team before the public announcement",
  drop: "Set your parcel or case on your tile. Move clear for someone else to collect it. In CTF a voluntarily dropped parcel cannot score or be handed off until next round",
  handoff:
    "CTF. Pass the rival parcel to an adjacent teammate who accepts. It cannot score or be passed again this round",
  accept:
    "CTF. Set accept to true or false to allow handoffs to you. Free, once a round, also off-turn",
  help: "Last Bus. Add a worker beside the end of your line, or beside you if you lead nobody",
  stay: "Last Bus. Park a worker of your line and everyone behind it",
  follow: "Last Bus. Take over a parked line by its first worker",
  dispatch:
    "Last Bus. Send the parcel from the dock. The bus leaves at the close of the second round after this one, or sooner at the last round or once all four workers are aboard",
  ask: "Co-op. Confuse an adjacent picketer for two patrol phases",
  restart:
    "Last Bus. Bring an adjacent knocked-out partner back at 1 HP, once per partner. A second knockout removes them from the board",
};
export const crateHP = 3;
export const crateFact = `A crate (%) is the one part of the map that can be destroyed. It has ${crateHP} HP, blocks walking and sight, and cannot be pushed. At 0 HP it is gone for the rest of the match, and its tile can be walked and seen through. The break action deals an adjacent crate your equipped weapon's break damage. Flamer fire deals 1 when it is lit and 1 at the close of each of the next two rounds. Mortar deals its blast damage. No other weapon effect, flight or push harms a crate.`;

const free = ["wait", "swap", "accept"];
const walks = ["north", "south", "east", "west", "climb", "move_path"];
export const spendsAction = (name) =>
  !free.includes(name) && !walks.includes(name);

export const fallLoss = (bot) => (landsSafely(bot) ? 0 : 1);
export const connectorsFor = (bot) =>
  CONNECTORS.filter((kind) => canRide(bot, kind));
export function pushedBy(bot) {
  if (resistsPush(bot, 3)) return "nobody";
  return resistsPush(bot, 1) ? "players and Marshals" : "anyone";
}

// Two rules the guide, the instructions and the in-game help all state.
export const shieldFact = `A shield takes damage first, except from ${unstopped}, and its wearer can use no other weapon.`;
export const arcFact =
  "Arc makes every carrier that loses HP to it drop its cargo.";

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
        "Tier",
        "Damage",
        "Range",
        "Ammo",
        "Ready again",
        "Break",
        "Needs sight",
        "Shield stops it",
        "Can hurt allies or you",
        "Effect",
      ],
      weapons.map((name) => {
        const item = kitStats[name];
        return [
          name,
          weaponTier(name),
          item.damage,
          item.range,
          item.ammo ?? "unlimited",
          readyText(item),
          item.breakage,
          yes(gearFacts[name].sight),
          yes(stopsAtShield(name)),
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
  pace: () => paceFact,
  shields: () => "**Shields.** " + shieldFact,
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
export function botDetails(bot, board) {
  if (specials[bot] === undefined)
    throw Error(bot + " has no facts. Add it to specials.");
  const { maxHP, maxMoves } = courierStats(bot, board);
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
    item.damage && "tier " + weaponTier(name),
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
// With a board the numbers are the ones that hold there.
const lines = (names, details) => (board) =>
  names.map((name) => `${name}: ${details(name, board)}`).join("\n");
const chassisLines = lines(bots, botDetails);
export const kitChoices = {
  bot: {
    values: bots,
    facts: (board) => chassisLines(board) + (board ? "" : "\n" + paceFact),
  },
  weapon: { values: weapons, facts: lines(weapons, kitDetails) },
  utility: { values: utilities, facts: lines(utilities, kitDetails) },
};
const listed = (names) =>
  names.slice(0, -1).join(", ") + " and " + names.at(-1);
export const kitTerms = `Range counts tiles north, south, east and west on one floor. Sight is blocked by walls, crates and gaps on either floor, not by units, though units also block Magnet's pull. One-target weapons take a rival, picketer or decoy. ${listed(weapons.filter((name) => gearFacts[name].hurts.includes("ally")))} hit whoever their effect reaches, allies included. ${shieldFact} Break is the damage the break action does to an adjacent crate, which has ${crateHP} HP. Ready 2nd turn means one of your turns is skipped in between.`;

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
