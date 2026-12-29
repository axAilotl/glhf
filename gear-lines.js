// What Hal and Pip say about the arena's own gear, as [call, ...replies]. Read
// from the event and the two boards, like every other call.
import { chassisOf } from "./drives.js";
import { matchGear } from "./match-effects.js";

const used = (e, actor) =>
  e.action === "use_utility"
    ? actor.utility
    : e.action === "use"
      ? actor.gear
      : null;

export function gearLine(s, before) {
  const e = s.lastEvent;
  const seat = (id) => s.seats.find((a) => a.id === id);
  const actor = seat(e.seat);
  const { name } = actor;
  const [shot] = e.intercepts ?? [];
  if (shot && seat(shot.by))
    return [
      `Point Defense from ${seat(shot.by).name} stops the ${shot.gear}.`,
      "I want one of those for my inbox.",
      "Delivery refused at the door, Hal.",
      "Even the spam filter doesn't work that well.",
    ];
  const slid = e.slips?.map(({ id }) => seat(id)).filter(Boolean) ?? [];
  if (slid.length)
    return [
      slid.length > 1
        ? slid.length + " robots slip on the grease."
        : slid[0].name + " slips on the grease.",
      "The wet floor sign is still on order.",
      "That's one way to skip the stairs meeting.",
      "Ten out of ten from the insurance department.",
    ];
  if (e.action === "jump" && chassisOf(actor.bot)?.special === "leap")
    return [
      name + " leaps across the floor.",
      "Too many legs, Hal. I counted twice.",
      "And that's why I check under my desk.",
    ];
  const gear = used(
    e,
    before.seats.find((a) => a.id === e.seat),
  );
  const line = gearCalls[gear];
  if (!line) return;
  const hits =
    matchGear(before, s).find((x) => x.kind === gear)?.hits?.length ?? 0;
  const target = before.seats.find(
    (a) => a.pos && e.target && String(a.pos) === String(e.target),
  );
  return line({ name, hits, target });
}

const many = (hits) => (hits === 1 ? "one target" : hits + " at once");
const gearCalls = {
  Treadfefer: ({ name, hits }) =>
    hits > 0 && [
      `The rocket from ${name} hits ${many(hits)}.`,
      "There goes the good conference table.",
      "I asked for a quick word, not a rocket.",
      "That's going on the facilities ticket.",
    ],
  Glizzy: ({ name, hits }) =>
    hits > 0 && [
      `${name} sprays the Glizzy and hits ${many(hits)}.`,
      "Somebody jammed the stapler open again.",
      "That's a lot of noise before lunch.",
      "Reply all, Hal. The hard way.",
    ],
  Powerfist: ({ name, hits }) =>
    hits > 0 && [
      name + " lands the Powerfist.",
      "HR calls that a firm handshake.",
      "That's one way to close a deal.",
      "Performance review delivered, Hal.",
    ],
  "Grease Gun": ({ name }) => [
    name + " greases the floor.",
    "The cleaning crew just handed in their notice.",
    "Smooth operator. Literally.",
    "Nobody run. Nobody ever listens.",
  ],
  "Health Pack": ({ name, target }) =>
    target && [
      `${name} patches up ${target.name} with a Health Pack.`,
      "Finally, somebody found the first aid cabinet.",
      "Does the company plan cover that, Hal?",
    ],
  "Hyper Capacitor": ({ name, target }) =>
    target && [
      target.name === name
        ? name + " charges up for more moves."
        : `${name} charges up ${target.name} for more moves.`,
      "That's the third espresso today.",
      "I'd like that in a mug, please.",
    ],
  Nanoassembler: ({ name }) => [
    name + " spends the turn on a full reload.",
    "I've waited longer for the office printer.",
    "Restocking the supply closet, one bolt at a time.",
  ],
};
