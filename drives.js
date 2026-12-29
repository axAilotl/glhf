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
// The rest of a stock chassis. `moves` is its walk in solo. match-kit.js sets
// the pace of a match. `special` is what its F key does. An anchored chassis
// cannot be shoved, a `marshalOnly` one only by Marshals and players, and a
// `swapProof` one is no target for Transpose.
const stock = {
  Dusty: { tier: 1, hp: 2, moves: 4 },
  Biscuit: { tier: 1, hp: 3, moves: 4 },
  Otto: { tier: 1, hp: 4, moves: 3 },
  Tread: { tier: 1, hp: 5, moves: 2 },
  Overhead: { tier: 1, hp: 3, moves: 3, special: "jump" },
  Stampede: {
    tier: 2,
    hp: 9,
    moves: 2,
    special: "trample",
    anchored: true,
    swapProof: true,
  },
  Faxwell: { tier: 2, hp: 6, moves: 3, special: "grapple", marshalOnly: true },
  Reboot: { tier: 2, hp: 7, moves: 3, special: "special", marshalOnly: true },
};

// Tier 3 is a custom chassis, built from a motion, a size and armor. Recordings
// keep a build as its key, Custom:<motion>:<size>:<armor>, so these ids and
// their order never change.
// `returnWalk` is the pace foundry/returns.js placed return tiles for, by what
// the motion can cross. `bars` lists the options a motion cannot take.
export const motions = {
  wheels: { walk: 5, hp: 0, returnWalk: 6, travel: drives.wheels },
  rover: {
    walk: 5,
    hp: -1,
    returnWalk: 4,
    travel: { rubble: 1, belts: false, climbs: [] },
  },
  quad: { walk: 4, hp: 1, returnWalk: 4, travel: drives["four legs"] },
  spider: {
    walk: 5,
    hp: -3,
    returnWalk: 4,
    travel: { rubble: 1, belts: false, climbs: ["stairs"] },
    special: "leap",
    bars: ["heavy"],
  },
  biped: { walk: 4, hp: 1, returnWalk: 3, travel: drives["two legs"] },
  treads: { walk: 3, hp: 2, returnWalk: 4, travel: drives.tracks },
  hover: { walk: 4, hp: -1, returnWalk: 4, travel: drives.hover },
  "heavy-biped": {
    walk: 3,
    hp: 2,
    returnWalk: 4,
    travel: drives["strut legs"],
    anchored: true,
    bars: ["small"],
  },
};
export const chassisSizes = {
  small: { hp: 3, walk: 1 },
  medium: { hp: 5, walk: 0 },
  large: { hp: 7, walk: -1 },
};
export const armors = {
  none: { hp: 0, walk: 0 },
  light: { hp: 2, walk: -1 },
  heavy: { hp: 4, walk: -2, bars: ["small"] },
};
const mostHP = 10,
  leastHP = 2,
  leastWalk = 2;
const options = { motion: motions, size: chassisSizes, armor: armors };
const buildStats = ({ motion, size, armor }) => {
  const parts = [motions[motion], chassisSizes[size], armors[armor]];
  const sum = (key) => parts.reduce((n, part) => n + part[key], 0);
  return { hp: sum("hp"), moves: sum("walk") };
};
const driveName = (motion) => motion.replace("-", " ");

// Every reason a build is refused, or null if it is legal.
export function buildProblem(build = {}) {
  const unknown = Object.entries(options)
    .filter(([part, ids]) => !Object.hasOwn(ids, build[part]))
    .map(
      ([part, ids]) => `Choose ${part} from ${Object.keys(ids).join(", ")}.`,
    );
  if (unknown.length) return unknown.join(" ");
  const { motion, size, armor } = build;
  const { hp, moves } = buildStats(build);
  const drive = driveName(motion).replace(/^./, (c) => c.toUpperCase());
  const name = `A ${size} chassis with ${driveName(motion)} motion and ${armor === "none" ? "no" : armor} armor`;
  return (
    [
      armors[armor].bars?.includes(size) &&
        `A ${size} chassis cannot take ${armor} armor.`,
      motions[motion].bars?.includes(armor) &&
        `${drive} motion cannot take ${armor} armor.`,
      motions[motion].bars?.includes(size) &&
        `${drive} motion does not fit a ${size} chassis.`,
      hp > mostHP && `${name} has ${hp} HP. The most is ${mostHP}.`,
      hp < leastHP && `${name} has ${hp} HP. The least is ${leastHP}.`,
      moves < leastWalk &&
        `${name} has a walk of ${moves}. The least is ${leastWalk}.`,
    ]
      .filter(Boolean)
      .join(" ") || null
  );
}
const keyOf = ({ motion, size, armor }) => `Custom:${motion}:${size}:${armor}`;
export function customKey(build) {
  const problem = buildProblem(build);
  if (problem) throw Error(problem);
  return keyOf(build);
}

const facts = new Map(
  Object.entries(stock).map(([bot, rest]) => {
    const travel = drives[driveOf[bot]];
    return [
      bot,
      {
        ...rest,
        size: sizeOf[bot],
        drive: driveOf[bot],
        travel,
        // Tier 2 has express suspension.
        softLanding: rest.tier === 2 || !!travel.floats,
      },
    ];
  }),
);
for (const motion of Object.keys(motions))
  for (const size of Object.keys(chassisSizes))
    for (const armor of Object.keys(armors)) {
      const build = { motion, size, armor };
      if (buildProblem(build)) continue;
      const { travel, special, anchored, returnWalk } = motions[motion];
      facts.set(keyOf(build), {
        ...build,
        ...buildStats(build),
        tier: 3,
        drive: driveName(motion),
        travel,
        softLanding: !!travel.floats,
        returnWalk,
        ...(special && { special }),
        ...(anchored && { anchored }),
      });
    }
// Every rule about a chassis reads it here, by its stock name or the exact key
// of a legal build. Anything else, such as a worker's missing bot, has none.
export const chassisOf = (bot) => facts.get(bot);
export const isCustom = (bot) => chassisOf(bot)?.tier === 3;
export const customBots = [...facts.keys()].filter(isCustom);
export const chassisLabel = (bot) => (isCustom(bot) ? "Custom" : bot);
// Why text that is meant as a custom chassis is not one. Null for other text.
export function customProblem(bot) {
  if (typeof bot !== "string" || !/^custom/i.test(bot) || isCustom(bot))
    return null;
  const [word, motion, size, armor, ...more] = bot.split(":");
  const problem = buildProblem({ motion, size, armor });
  return word === "Custom" && armor !== undefined && !more.length
    ? problem
    : `Write a custom chassis as Custom:<motion>:<size>:<armor>, such as ${customBots[0]}.` +
        (problem ? " " + problem : "");
}
