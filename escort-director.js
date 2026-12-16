// Clef selects from game-authored options, never coordinates or free text.
// Only game facts cross the inference boundary. Even trash talk is a boolean.
const chatter = {
  reply: [
    "Big talk for a package still marked pending.",
    "Your mic works. How about your wheels?",
    "We heard that on the break room toaster.",
    "That's going straight into the minutes.",
    "Say that again. My sign was in the way.",
    "Keep talking. The bus charges by the minute.",
    "Your package is late but the excuses arrived early.",
    "Can I get that in writing on a smaller sign?",
    "That's a lot of sass from a rental.",
    "You kiss your charging station with that mouth?",
  ],
  confused: [
    "Wait. If you're delivering me, who signs?",
    "Hang on. Which one of us is on strike?",
    "I'm gonna need a smaller question.",
    "I had a whole speech. Where did it go?",
  ],
  dispatch: [
    "Last call for anyone with functioning legs!",
    "Two tickets? I count a lot of empty seats.",
    "The bus leaves on time. First time for everything.",
    "Hope your friends can run faster than you.",
  ],
  convoy: [
    "Is this an evacuation or a conga line?",
    "Cute parade. Where's the permit?",
    "The back of your line is still on break.",
    "I remember my first field trip.",
    "One more recruit and you owe them benefits.",
    "Nobody said the team building exercise was mandatory!",
  ],
  cargo: [
    "You picked it up. That's the easy half.",
    "The dock called. It's seeing other parcels.",
    "Please drop that at your earliest inconvenience.",
    "That box gets dental. Do you?",
    "Do the little wheels squeak more with cargo?",
    "You signed for it. It's your problem now.",
  ],
  shift: [
    "Two robots, one parcel. What's the staffing plan?",
    "Look alive. Management brought the smart appliances.",
    "Finally. Someone slower than the elevator.",
    "That bus is for employees, not office equipment.",
    "Love the confidence. Hate the route.",
    "Our new hires came with a factory reset.",
    "I get overtime if you're still here at five.",
    "Which one of you put stairs in the itinerary?",
    "Try the other floor. We hate that one too.",
    "You're doing great. For a printer.",
    "They replaced my boss with a worse calculator.",
    "I've seen better footwork from a vending machine.",
  ],
};
function choices(incident, round, seed, messages) {
  const pool = [...chatter[incident]];
  // Keep three alternatives and retire recently delivered punchlines.
  for (let i = messages.length - 1; i >= 0 && pool.length > 3; i--) {
    const c = messages[i];
    if (c.channel !== "Picket") continue;
    const index = pool.findIndex((line) => c.text.endsWith(line));
    if (index !== -1) pool.splice(index, 1);
  }
  const start = (seed + round) % pool.length;
  return Object.fromEntries(
    ["a", "b", "c"].map((key, i) => [key, pool[(start + i) % pool.length]]),
  );
}

export function escortSignal(s, messages) {
  const previous = messages.findLast((c) => c.channel === "Picket");
  const reply = messages.findLast(
    (c) => c.round === s.round && c.channel === "All",
  );
  const confused = s.patrol.some((u) => u.pos && u.stun === 2);
  if (previous && s.round - previous.round < 2 && !reply && !confused) return;
  const squad = s.patrol.filter((p) => p.pos && p.hp && !p.stun);
  if (!squad.length) return;
  const speaker = squad.find((p) => p.chaser) ?? squad[0];
  // Only the Chaser has the cross-floor tracking signal. Regulars use
  // their own sightings and local memory, even under a team order.
  const exposed = speaker.chaser
    ? s.seats.filter((p) => p.hp && p.pos && !p.cover)
    : [];
  const couriers = exposed.map((p) => ({
    id: p.id,
    tile: p.pos,
    hp: p.hp,
    carrying: !!p.parcel,
    followers: s.workers.filter((w) => w.leader === p.id && w.hp && !w.aboard)
      .length,
  }));
  const carrier = couriers.some((p) => p.carrying);
  const convoy = couriers.some((p) => p.followers);
  const incident = confused
    ? "confused"
    : reply
      ? "reply"
      : s.dispatched
        ? "dispatch"
        : convoy
          ? "convoy"
          : carrier
            ? "cargo"
            : "shift";
  const orders = {
    patrol: "Keep individual patrols and chase the nearest signal.",
  };
  if (squad.some((p) => !p.chaser)) {
    if (s.parcel)
      orders.parcel = "Send free picketers toward the loose parcel.";
    if (!s.dispatched)
      orders.dock = "Cover the dispatch dock before the delivery.";
    if (s.aboard < 2) orders.bus = "Contest boarding at the bus stripe.";
  }
  if (carrier) orders.carrier = "Prioritize chasing the parcel carrier.";
  if (convoy) orders.convoy = "Prioritize chasing the courier leading workers.";
  const lines = choices(incident, s.round, s.board.seed ?? 0, messages);
  return {
    seat: speaker.id,
    at: speaker.pos,
    // Resolve the public callsign locally. Only input goes to Clef.
    addressed: reply && s.seats.find((p) => p.id === reply.seat)?.name,
    round: s.round,
    input: {
      model: "clef-flash",
      state: {
        round: s.round,
        incident,
        couriers,
        aboard: s.aboard,
        departure: s.departure,
        parcel: s.parcel,
        dock: s.dock,
        dispatched: !!s.dispatched,
        bus: s.board.bus,
        squad: squad.map((p) => ({
          tile: p.pos,
          chaser: !!p.chaser,
          hp: p.hp,
        })),
        lastOrder: previous?.order,
      },
      questions: {
        order: {
          type: "choice",
          instructions:
            "You run the picket line in a cartoon delivery game. Prevent dispatch or keep the couriers from boarding two workers. Choose a useful order for this patrol. The Chaser moves twice and other picketers move once. Nearby contacts and decoys take priority.",
          criteria: orders,
        },
        line: {
          type: "choice",
          instructions:
            "Pick the funniest fitting heckle to say on the picket radio right now. A reply means a courier just talked trash.",
          criteria: lines,
        },
      },
    },
  };
}

export function picketCall(signal, result) {
  const {
    seat,
    at,
    round,
    input: { questions },
  } = signal;
  const order = result?.answers?.order?.choice;
  const line = result?.answers?.line?.choice;
  const live =
    typeof order === "string" &&
    Object.hasOwn(questions.order.criteria, order) &&
    typeof line === "string" &&
    Object.hasOwn(questions.line.criteria, line);
  return {
    seat,
    at,
    round,
    channel: "Picket",
    source: live ? "Clef" : "Local",
    order: live ? order : "patrol",
    text:
      (signal.addressed ? signal.addressed + "! " : "") +
      questions.line.criteria[live ? line : "a"],
  };
}
