import { isCoop, isRumble } from "./modes/scenarios.js";
// Rank the captured frames. No turn simulation, inference, re-scoring or
// audience-submitted text is used to decide who won.
import { has } from "./board.js";
import { adjacent } from "./escort.js";
import { hostNames } from "./broadcast.js";
import { banker } from "./frame-facts.js";
import { decidingCarry, stepsAway } from "./modes/ctf.js";
import { openZones } from "./modes/rumble.js";
import { presence } from "./modes/zones.js";
import { matchFrames } from "./match-tape.js";
import { lastStanding, newLeader, rumblePlay } from "./rumble-plays.js";
import { gained, idleTurn, sideCalled } from "./side-facts.js";

const team = (s, id) => s.seats.filter((a) => a.team === id);
const tiers = { small: 1, standard: 2, frontier: 3 };

// A replay can offer a quiet game's best moments on request. The shared
// feed only takes standouts, using the same metadata as the day index.
export const isFeature = (clip) =>
  !!clip && (clip.score >= 86 || clip.category === "Boarding");

const gameplay = (event) =>
  !event.timeout && !["wait", "swap", "accept", "ride"].includes(event.action);
const lineKey = (c) =>
  c.text
    .toLowerCase()
    .replace(/\d+/g, "#")
    .replace(/[^\p{L}#]+/gu, " ")
    .trim();

// The original captures predate source labels. Even there, boilerplate
// with updated coordinates shouldn't win a bonus every turn.
export function freshLines(lines) {
  const unique = new Map();
  for (const c of lines) {
    if (!c.text) continue;
    const key = lineKey(c);
    if (key) unique.set(key, unique.has(key) ? null : c);
  }
  const once = new Set(unique.values());
  return (c) => c.messageSource !== "templated" && once.has(c);
}

// Only accept an index into an existing public track. The selector cannot
// supply words, identify a private team line or extend a clip arbitrarily.
export function quoteClips(tape, channel) {
  if (channel !== "All" && channel !== "Booth") return [];
  const track = channel === "Booth" ? (tape.booth ?? []) : tape.public;
  const fresh = freshLines(track.filter((c) => c.channel === channel));
  const clips = [];
  for (const [index, c] of track.entries()) {
    if (c.channel !== channel || !fresh(c)) continue;
    const clip = cutQuote(tape, c);
    if (clip) clips.push({ index, clip });
  }
  return clips;
}

export function quoteClip(tape, channel, index) {
  return quoteClips(tape, channel).find((item) => item.index === index)?.clip;
}

function cutQuote(tape, c) {
  const booth = c.channel === "Booth";
  const speaker = booth
    ? hostNames[c.host]?.split(" ")[0]
    : Object.values(tape.deltas[0].seats).find((a) => a.id === c.seat)?.name;
  if (!speaker) return;
  const start = Math.max(c.seq ? 1 : 0, c.seq - 4);
  const end = Math.min(c.seq + 2, tape.events.length);
  if (!tape.events.slice(Math.max(0, start - 1), end).some(gameplay)) return;
  return {
    category: booth ? "Booth pick" : "Hot mic",
    title: booth ? "Hal & Pip call the play" : speaker + " on the mic",
    score: 94,
    start,
    end,
    round: c.round || tape.events[end - 1].round,
    speaker,
    quote: c.text,
  };
}

function upset(s) {
  if (s.unratedSeats?.length || isRumble(s.mode)) return false;
  if (!["A", "B"].includes(s.winner)) return false;
  const a = team(s, "A"),
    b = team(s, "B");
  if (!a.length || a.length !== b.length) return false;
  // Unknown tiers produce NaN, so private games never claim an upset.
  const total = (side) => side.reduce((n, p) => n + tiers[p.model?.tier], 0);
  return s.winner === "A" ? total(a) < total(b) : total(a) > total(b);
}

// Link a loss only to the play that immediately follows on the same
// objective. Both actions must fit in the cut. No claim about intent.
function trade(s, before, player, old, losses) {
  if (!losses.length || !player.hp || !gameplay(s.lastEvent)) return;
  const bank =
    s.mode === "ctf" &&
    old.flag &&
    s.score[player.team] > before.score[player.team];
  const zone = activeZones(s, before).find(
    (z) =>
      has(z.tiles, player.pos) &&
      !has(z.tiles, old.pos) &&
      presence(before, z) !== player.team &&
      presence(s, z) === player.team,
  );
  if (!bank && !zone) return;
  const loss = losses.findLast(
    ({ victim, escorted }) =>
      victim.team === player.team &&
      victim.id !== player.id &&
      (zone ? has(zone.tiles, victim.pos) : escorted.includes(player.id)),
  );
  if (!loss) return;
  const finish = zone ? "takes " + zone.name : "banks the parcel";
  return [
    115,
    "Last stand",
    loss.victim.name + " goes down · " + player.name + " " + finish,
    loss.seq,
  ];
}

export function activeZones(s, before) {
  if (!["hill", "dom", "rumble"].includes(s.mode)) return [];
  const { zoneIndex, round } = before;
  const open = openZones({ ...s, zoneIndex, round });
  return s.board.zones.filter((z, i) => z.tiles && open.includes(i));
}

// Code and saved clips know a category by its key. People read its label. An
// upset on air means that the lower rating won, and this clip goes by tiers.
const labels = { "Flag run": "Parcel run", Upset: "Lower tier wins" };
export const clipLabel = ({ category }) => labels[category] ?? category;
// These are about how a match ended, and their titles name the winner.
const endings = ["Upset", "Photo finish", lastStanding];
// What a link and its page say before the play is seen: the kind of ending, or
// the play without its score.
export const openClipTitle = (clip) =>
  endings.includes(clip.category)
    ? clipLabel(clip)
    : clip.title.replace(/ · \d+–\d+$/, "");
// Clip titles are stored as they were made, and older CTF ones say flag. A
// search for either word looks for both.
export const clipSpellings = (words) => [
  words,
  words.replaceAll("parcel", "flag"),
  words.replaceAll("flag", "parcel"),
];

const ahead = ({ score: { A, B } }) => (A > B ? "A" : "B");

// Also how the booth weighs a play: [score, category, title].
export function moment(s, before, call, booth, losses = []) {
  const e = s.lastEvent;
  const player = s.seats.find((a) => a.id === e.seat);
  const old = before.seats.find((a) => a.id === player.id);
  const side = player.team;
  const lead = ahead(s);
  const rival = lead === "A" ? "B" : "A";
  const { A, B } = s.score;
  if (s.phase === "ended" && upset(s))
    return [125, "Upset", "Team " + s.winner + " wins with a lower model tier"];
  if (s.mode === "drill") {
    if (s.winner === "A")
      return [117, "Extraction", "Records delivered to the loading dock"];
    if (s.mission.charge === 3 && before.mission.charge < 3)
      return [107, "Unlock", "Three closes on both HVAC plates"];
  }
  if (s.mode === "overtime" && s.mission.cleared > before.mission.cleared)
    return [
      84 + s.mission.cleared * 5,
      "Wave clear",
      "Wave " +
        s.mission.cleared +
        " held · " +
        s.seats.filter((a) => a.hp).length +
        " still up",
    ];
  if (s.mode === "flights" && (A !== before.score.A || B !== before.score.B))
    return [109, "Departure", "Gate delivery · " + A + "–" + B];
  const rumble = isRumble(s.mode);
  const own = rumble && rumblePlay(s, before);
  if (own) return own;
  const exchange = trade(s, before, player, old, losses);
  if (exchange) return exchange;
  if (s.aboard > before.aboard)
    return [
      s.aboard === 4 ? 106 : 78,
      "Boarding",
      s.aboard === 4 ? "Everyone made the bus" : s.aboard + " aboard",
    ];
  if (e.action === "restart") {
    const other = s.seats.find(
      (a) => a.id !== player.id && a.team === side && a.hp,
    );
    if (other) return [99, "Rescue", player.name + " restarts " + other.name];
  }
  if (e.action === "handoff")
    return [98, "Relay", player.name + " hands it off"];
  if (e.action === "dispatch")
    return [80, "Dispatch", player.name + " sends the bus"];
  if (s.mode === "ctf" && (A !== before.score.A || B !== before.score.B)) {
    const by = banker(before, s)?.name;
    const what = by ? by + " banks the parcel" : "Parcel banked";
    return [113, "Capture", what + " · " + A + "–" + B];
  }
  // Resolve this before the scoreboard checks. A different player can
  // end the round and trigger a payout without making the decisive move.
  if (["shove", "trample", "use", "use_utility", "throw"].includes(e.action)) {
    const zone = activeZones(s, before).find(
      (z) => presence(before, z) === "contested" && presence(s, z) === side,
    );
    if (zone) {
      const holder = s.seats.find(
        (a) =>
          a.team === side &&
          a.id !== player.id &&
          a.hp &&
          has(zone.tiles, a.pos),
      );
      if (holder && Array.isArray(e.disabled) && e.disabled.includes(player.id))
        return [
          115,
          "Last stand",
          player.name + " goes down · " + holder.name + " holds " + zone.name,
        ];
      return holder
        ? [
            105,
            "Assist",
            player.name +
              " clears " +
              zone.name +
              " · " +
              holder.name +
              " holds",
          ]
        : [
            93,
            "Point clear",
            player.name +
              " clears " +
              zone.name +
              (rumble ? "" : " for Team " + side),
          ];
    }
  }
  const finish = photoFinish(s);
  if (finish) return [95, "Photo finish", finish];
  const front = rumble && newLeader(s, before);
  // With so many sides the lead changes hands all the time.
  if (front)
    return [
      Math.max(...Object.values(before.score)) ? 82 : 56,
      "Lead change",
      `${front.name} goes ahead · ${front.score}–${front.next}`,
    ];
  if (
    !rumble &&
    !isCoop(s.mode) &&
    s.score[lead] > s.score[rival] &&
    before.score[lead] <= before.score[rival]
  )
    return [
      before.score[rival] ? 86 : 56,
      "Lead change",
      "Team " + lead + " goes ahead · " + A + "–" + B,
    ];
  if (Array.isArray(e.disabled) && e.disabled.length) {
    const carrier = before.seats.find(
      (a) => a.flag && a.team !== side && e.disabled.includes(a.id),
    );
    if (carrier)
      return [97, "Carrier down", carrier.name + " drops the parcel"];
    const downed = rumble ? [...s.seats, ...before.doubles] : s.seats;
    return [
      e.disabled.length > 1 ? 90 : 68,
      "Tag out",
      (rumble && e.disabled.length > 3
        ? e.disabled.length + " robots"
        : e.disabled
            .map((id) => downed.find((p) => p.id === id)?.name ?? id)
            .join(" + ")) + " out",
    ];
  }
  if (s.mode === "dom") {
    const zone = s.owners.findIndex((id, i) => id && id !== before.owners[i]);
    if (zone >= 0)
      return [
        before.owners[zone] ? 86 : 65,
        "Takeover",
        "Team " + s.owners[zone] + " takes " + s.board.zones[zone].name,
      ];
  }
  if (player.flag && !old.flag)
    return [63, "Flag run", player.name + " grabs the parcel"];
  if (["throw", "shove", "trample"].includes(e.action))
    return [55, "Contact", player.name + " · " + e.action];
  if (call) return [50, "On comms", sideCalled(s, side) + " on the radio"];
  if (booth) return [48, "Booth pick", "Hal & Pip call the play"];
  if (e.action === "help" || e.stop === "pickup")
    return [
      38,
      "Pickup",
      player.name + " · " + (e.action === "help" ? "recruit" : "pickup"),
    ];
}

// Won by a point or less. A tie that went to the closer carry was only close if
// the carries were, because the best one may be many rounds old.
function photoFinish({ phase, mode, winner, score, bestCarry }) {
  const { A, B } = score;
  if (
    phase !== "ended" ||
    isRumble(mode) ||
    isCoop(mode) ||
    !["A", "B"].includes(winner) ||
    Math.abs(A - B) > 1
  )
    return;
  if (A !== B || !bestCarry) return `Team ${winner} takes it · ${A}–${B}`;
  const carries = Object.values(bestCarry);
  const near = Math.min(...carries),
    far = Math.max(...carries);
  if (!carries.includes(null) && far - near <= 2)
    return `Team ${winner} carried it closer · ${stepsAway(near)} to ${far}`;
}

// Whose play it is. A step can pay out to a team that isn't on the move.
function sideOf(category, s, before) {
  if (endings.includes(category)) return s.winner;
  // Both teams can be paid at one bell. Only one of them goes in front.
  if (category === "Lead change")
    return isRumble(s.mode) ? newLeader(s, before).side : ahead(s);
  if (category === "Capture" || category === "Departure")
    return gained(before, s)[0];
  if (category === "Takeover")
    return s.owners.find((id, i) => id && id !== before.owners[i]);
  return s.lastEvent.seat[0];
}

// The best play first. Of two that rank the same, the one of the team that won
// the match, and then the later one.
export const byRank = (a, b) =>
  b.score - a.score || Number(!!b.won) - Number(!!a.won) || b.end - a.end;

// Include the lead-in to a play and the call attached to its first step.
// Bound both the number of frames and the number of recorded lines so a
// round full of commentary doesn't turn a short into a second full replay.
export function rankedPlays(tape) {
  const picks = [];
  const fresh = freshLines(tape.public);
  const freshBooth = freshLines(tape.booth ?? []);
  let losses = [];
  let before;
  for (const s of matchFrames(tape)) {
    const e = s.lastEvent;
    if (e && !idleTurn(s) && !e.idleAtSpawn && e.action !== "ride") {
      losses = losses.filter((loss) => e.seq - loss.seq <= 8);
      const recent = s.comms.filter(
        (c) =>
          c.seq > e.seq - 9 &&
          c.channel === "Team" &&
          fresh(c) &&
          c.seat[0] === e.seat[0],
      );
      const call = recent.findLast((c) => c.seat !== e.seat);
      const own = recent.findLast((c) => c.seat === e.seat);
      const pair = call && own;
      const booth = s.booth?.findLast(
        (c) => c.host === "color" && c.seq === e.seq && freshBooth(c),
      );
      // The hosts sign off on the last step, whatever was played on it.
      const cheered = booth && s.phase !== "ended";
      const pick = moment(s, before, pair, cheered, losses);
      if (pick) {
        let start = Math.max(1, e.seq - 4);
        if (pair) start = Math.min(start, call.seq, own.seq);
        const lines = s.comms.filter((c) => c.seq >= start && c.text);
        const radio = lines.at(-4)?.seq;
        if (radio) start = Math.max(start, radio);
        const [base, category, title, setup] = pick;
        if (setup) start = Math.min(start, setup);
        const teamwork = !!pair && call.seq >= start && own.seq >= start;
        const quote =
          (category === "On comms" ? own : null) ??
          booth ??
          (teamwork ? own : null) ??
          lines.findLast((c) => c.channel === "All" && fresh(c));
        if (
          (category !== "On comms" || teamwork) &&
          tape.events.slice(Math.max(0, start - 1), e.seq).some(gameplay)
        )
          picks.push({
            category,
            title,
            start,
            end: e.seq,
            round: e.round,
            side: sideOf(category, s, before),
            score: base + (teamwork ? 14 : 0) + (cheered ? 12 : 0),
            quote: quote?.text,
            speaker:
              quote &&
              (quote === booth
                ? "Pip"
                : s.seats.find((p) => p.id === quote.seat)?.name),
          });
      }
    }
    if (Array.isArray(e?.disabled) && e.disabled.length && gameplay(e)) {
      for (const victim of before.seats) {
        if (
          !victim.pos ||
          !victim.hp ||
          victim.team === e.seat[0] ||
          !e.disabled.includes(victim.id)
        )
          continue;
        if (
          s.mode !== "ctf" &&
          !activeZones(s, before).some((z) => has(z.tiles, victim.pos))
        )
          continue;
        const escorted = before.seats
          .filter(
            (a) =>
              a.flag && a.team === victim.team && adjacent(a.pos, victim.pos),
          )
          .map((a) => a.id);
        losses.push({ victim, seq: e.seq, escorted });
      }
    }
    before = s;
  }
  return picks
    .map((pick) => ({ ...pick, won: pick.side === before.winner }))
    .sort(byRank);
}

// What the result card shows under the reason. A match that was won on the
// closest carry has to show that carry, since any other play reads as the reason.
export function playOfMatch(frames, plays) {
  const { round, steps, carrier } = decidingCarry(frames) ?? {};
  if (!carrier) return plays[0];
  const title = `${carrier.name} gets the parcel to ${stepsAway(steps)} from the chute`;
  return { round, title };
}

export function highlights(tape, limit = 4) {
  const best = [];
  if (limit <= 0) return best;
  for (const p of rankedPlays(tape)) {
    if (
      best.some(
        (q) =>
          q.category === p.category || !(p.end < q.start || p.start > q.end),
      )
    )
      continue;
    best.push(p);
    if (best.length >= limit) break;
  }
  return best;
}

// Take a different match for each slot when possible, with varied subjects.
export function reelFor(records, limit = 5) {
  const pool = records.flatMap(({ tape, url }) =>
    highlights(tape)
      .filter(isFeature)
      .map((clip) => ({ tape, url, clip })),
  );
  return selectReel(pool, limit);
}

export function highlightRanks(tape) {
  return highlights(tape).map(({ category, score, start, end }) => ({
    category,
    score,
    start,
    end,
  }));
}

export function selectReel(candidates, limit = 5) {
  const pool = candidates.slice();
  const selected = [];
  const weight = ({ url, clip }) =>
    clip.score -
    (selected.some((x) => x.url === url) ? 120 : 0) -
    (selected.some((x) => x.clip.category === clip.category) ? 40 : 0);
  while (pool.length && selected.length < limit) {
    pool.sort((a, b) => weight(b) - weight(a));
    selected.push(pool.shift());
  }
  return selected;
}
