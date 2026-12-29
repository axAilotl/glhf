import { interfaceVersion } from "./build-info.js";
import { normalizeArena } from "./arenas.js";
import { kitProblem, readyMates } from "./crew-rules.js";
import { rollDie } from "./dice.js";
import { requireKit } from "./gear-facts.js";
import { houseKit, housePlay, standStill } from "./house-player.js";
import { lobbyState, randomKey, seatRequest } from "./match-room.js";
import { frameDelta, matchTape } from "./match-tape.js";
import { isCoop, isRumble } from "./modes/scenarios.js";
import { answerSeat } from "./room-request.js";
import { formatProblem, rosterFor, teamSizeOf, turnOrder } from "./roster.js";

// A match against the computer, played in the page. It is a real room without a
// server: the same rules, requests, replies and recording, and no turn clock.
// Nothing here is rated or published.

export const practiceSeat = "A1";
// What another seat can do, with the name it plays under.
export const seatPlays = {
  computer: "Computer",
  still: "Stands still",
  none: "Nobody",
};

// Why another seat can't do something here, or null if it can. `others` is the
// whole setup, since a rumble needs one more robot, whichever it is.
export function playsProblem(mode, others, id, plays) {
  if (plays === "computer") return null;
  if (mode === "drill")
    return "Fire Drill needs its whole squad. Two plates must be held at once.";
  if (isCoop(mode) && plays === "still")
    return "A teammate that stands still can't help. Choose Computer or None.";
  if (
    isRumble(mode) &&
    plays === "none" &&
    others.every((o) => o.id === id || o.plays === "none")
  )
    return "Royal Rumble needs at least one other robot.";
  return null;
}

// Reads a setup with the validators of a real room. A seat that isn't named is
// played by the computer.
export function readSetup({ mode, teamSize, map, kit, others = [] }) {
  const board = normalizeArena(map);
  if (board.mode !== mode) throw Error("This map is for another mode.");
  const size = teamSizeOf({ mode, teamSize });
  const problem = formatProblem(board, size);
  if (problem) throw Error(problem);
  const ids = rosterFor(mode, size).filter((id) => id !== practiceSeat);
  if (
    others.some((o) => !ids.includes(o.id)) ||
    new Set(others.map((o) => o.id)).size !== others.length
  )
    throw Error("Name each other seat of this match once.");
  const crew = ids.map((id) => {
    const o = others.find((other) => other.id === id) ?? {};
    const plays = o.plays ?? "computer";
    if (!Object.hasOwn(seatPlays, plays))
      throw Error("Choose Computer, Stands still or None for each robot.");
    return { id, plays, ...(o.kit && { kit: requireKit(o.kit) }) };
  });
  for (const { id, plays } of crew) {
    const reason = playsProblem(mode, crew, id, plays);
    if (reason) throw Error(reason);
  }
  return {
    mode,
    teamSize: size,
    map: board,
    kit: requireKit(kit),
    others: crew,
  };
}

// Launches a room for this setup. `kits` are the kits drawn earlier for the
// seats without a chosen one. They stay unless they clash with a new choice.
function launch({ mode, teamSize, map, kit, others }, kits, roll) {
  const away = others.filter((o) => o.plays === "none").map((o) => o.id);
  const ids = rosterFor(mode, teamSize);
  const config = {
    board: map,
    teamSize,
    hostSeat: null,
    controls: Object.fromEntries(others.map((o) => [o.id, "Agent"])),
  };
  let r = lobbyState(config);
  // An empty seat can't open the match, so then the player does.
  if (away.includes(turnOrder(mode, ids.length, r.opener, 1)[0]))
    r = lobbyState({ ...config, opener: practiceSeat[0] });
  r.untimed = true;
  const ask = (id, name, args) =>
    seatRequest(r, id, id !== practiceSeat, name, {
      revision: r.revision,
      ...args,
    });
  // Chosen kits first, so the drawn ones fit around them. Empty seats take
  // what is left.
  const rank = (o) => (o.plays === "none" ? 2 : o.kit ? 0 : 1);
  const drawn = {};
  for (const seat of [
    { id: practiceSeat, kit },
    ...others.toSorted((a, b) => rank(a) - rank(b)),
  ]) {
    const { id, plays } = seat;
    const mates = readyMates(
      r.state.seats,
      r.state.seats.find((a) => a.id === id),
    );
    const alone = !ids.some(
      (other) => other !== id && other[0] === id[0] && !away.includes(other),
    );
    const own = plays === "none" ? undefined : seat.kit;
    const chosen =
      own ??
      (kits[id] && !kitProblem(kits[id], mates, null, mode)
        ? kits[id]
        : houseKit(mode, mates, { rng: () => (roll(4096) - 1) / 4096, alone }));
    if (!own) drawn[id] = chosen;
    if (plays) ask(id, "set_name", { name: seatPlays[plays] });
    ask(id, "loadout", chosen);
    ask(id, "ready");
  }
  let { initial } = seatRequest(r, "host", false, "launch", {
    revision: r.revision,
  });
  if (away.length) {
    const s = r.state;
    for (const a of s.seats)
      if (away.includes(a.id)) {
        Object.assign(a, { hp: 0, pos: null, out: true, empty: true });
        if (a.redeploys) a.redeploys = 0;
      }
    s.nextSeats = s.nextSeats.filter((id) => !away.includes(id));
    for (const u of s.patrol)
      if (away.includes(u.pursuit)) u.pursuit = practiceSeat;
    initial = frameDelta(null, s);
  }
  // No service writes commentary here.
  delete r.booth;
  return { room: r, entries: [{ delta: initial }], kits: drawn };
}

// What went over the wire would look like this. The page can keep and change it.
const wire = (value) => JSON.parse(JSON.stringify(value));
const breathMs = 100;
const saveVersion = 1;
// The map is saved once, beside the rooms.
const packed = (room) => ({ ...room, state: { ...room.state, board: null } });

// setup: { mode, teamSize, map, kit, others: [{ id, plays, kit? }] }. The player
// has A1, map is a board and plays is a key of seatPlays.
// roll:  the dice (dice.js)
// store: called after every accepted change with what save() returns, and whether
//        the player made the change. The others' steps can be played again
//
// request(body) answers like POST /arena for the player's seat. While another
// robot has the turn, an observe that carries the current revision plays one
// command of it, so the page sees every step. A match without a clock has
// deadline null.
// restart, undo, changeKit and skip resolve to a full view of the room, with
// error if nothing was done. The first three start a new runId.
export function createPractice(setup, options = {}) {
  const game = readSetup(setup);
  const { roll = rollDie } = options;
  return practice(
    { game, salt: roll(2 ** 20), marks: [], ...launch(game, {}, roll) },
    options,
  );
}

// Carries on from what save() returned, in this page or after a reload.
export function resumePractice(saved, options) {
  const {
    version,
    game: setup,
    salt,
    kits,
    room,
    entries,
    marks,
  } = wire(saved);
  if (version !== saveVersion || room.interface !== interfaceVersion)
    throw Error("This saved match is from an older version of the game.");
  const game = readSetup(setup);
  const unpacked = (r) => ({ ...r, state: { ...r.state, board: game.map } });
  return practice(
    {
      game,
      salt,
      kits,
      room: unpacked(room),
      entries,
      marks: marks.map((m) => ({ ...m, room: unpacked(m.room) })),
    },
    options,
  );
}

function practice(start, { roll = rollDie, store } = {}) {
  // Rooms are never changed in place, so a mark or a save can hold on to one.
  let { game, salt, kits, room, entries, marks } = start;

  const save = () => ({
    version: saveVersion,
    game,
    salt,
    kits,
    room: packed(room),
    entries,
    marks: marks.map((m) => ({ ...m, room: packed(m.room) })),
  });
  const open = () => room.state.phase === "playing";
  const othersTurn = () => open() && room.state.activeSeat !== practiceSeat;
  // Remembers the start of each of the player's turns.
  function mark() {
    if (
      open() &&
      !othersTurn() &&
      marks.at(-1)?.room.state.turnIndex !== room.state.turnIndex
    )
      marks = [...marks, { room, entries: entries.length }];
  }
  function keep(next, deltas, own) {
    room = next;
    entries = [...entries, ...deltas];
    mark();
    try {
      store?.(save(), own);
    } catch (e) {
      // The play stands. Only a reload would miss it.
      console.error("Could not save the match", e);
    }
  }
  // Nobody directs the picketers here, so they keep to their own patrol.
  const choosePatrol = async () => null;

  async function answer(body) {
    const { name } = body;
    const next = structuredClone(room);
    const { recording, payload } = await answerSeat({
      r: next,
      who: practiceSeat,
      name,
      args: body,
      choosePatrol,
      roll,
      recording: () => matchTape(room, entries),
      commit: ({ deltas }) => keep(next, deltas, true),
      restore: () => room,
      listFrames: async (after) => entries.slice(after + 1),
    });
    return wire(recording ?? payload);
  }
  const view = (error) =>
    answer({ name: "observe" }).then((reply) =>
      error ? { error, ...reply } : reply,
    );

  async function playSeat(id, command) {
    const next = structuredClone(room);
    const args = { revision: next.revision, ...command };
    const { deltas } = await seatRequest(
      next,
      id,
      true,
      "play",
      args,
      choosePatrol,
      roll,
    );
    keep(next, deltas, false);
  }
  // One command of whichever robot has the turn.
  async function step() {
    const { state } = room;
    const id = state.activeSeat;
    const { plays } = game.others.find((o) => o.id === id);
    if (plays === "still") return playSeat(id, standStill());
    try {
      await playSeat(id, housePlay(state, { salt }));
    } catch (e) {
      // A refused play must not stop the match. The robot loses its turn.
      console.error("The computer's play was refused", e);
      await playSeat(id, standStill());
    }
  }

  // The page counts on revisions going up. A new run drops the chat and the
  // recording of the old one.
  const replace = (next) => ({
    ...next,
    revision: room.revision + 1,
    runId: randomKey(),
  });
  function relaunch(setup) {
    const fresh = launch(setup, kits, roll);
    game = setup;
    kits = { ...kits, ...fresh.kits };
    entries = fresh.entries;
    marks = [];
    keep(replace(fresh.room), [], true);
    return view();
  }
  // An untouched turn goes back to the one before it.
  const undoTo = () =>
    marks.at(-1)?.room.seq === room.seq ? marks.at(-2) : marks.at(-1);

  // One at a time, like the requests of a room on the server.
  let last = Promise.resolve(),
    stopped = false;
  const inTurn = (run) => {
    const done = last.then(run);
    last = done.catch(() => {});
    return done;
  };
  mark();
  return {
    request: (body) =>
      inTurn(async () => {
        if (
          body.name === "observe" &&
          body.revision === room.revision &&
          othersTurn() &&
          !stopped
        )
          await step();
        return answer(wire(body));
      }),
    restart: () => inTurn(() => relaunch(game)),
    changeKit: (kit) =>
      inTurn(async () => {
        try {
          return await relaunch({ ...game, kit: requireKit(kit) });
        } catch (e) {
          return view(e.message);
        }
      }),
    get canUndo() {
      return !!undoTo();
    },
    undo: () =>
      inTurn(() => {
        const to = undoTo();
        if (!to) return view("This is the start of your first turn.");
        marks = marks.slice(0, marks.indexOf(to) + 1);
        entries = entries.slice(0, to.entries);
        keep(replace(to.room), [], true);
        return view();
      }),
    // Plays on until the player's turn or the end. It lets the page breathe now
    // and then, since a big rumble can take seconds on a phone. Not after every
    // command, because the page draws the whole board each time.
    skip: () =>
      inTurn(async () => {
        let rested = performance.now();
        while (othersTurn() && !stopped) {
          await step();
          if (performance.now() - rested < breathMs) continue;
          await new Promise((done) => setTimeout(done));
          rested = performance.now();
        }
        return view();
      }),
    // For whoever leaves the match, even in the middle of a skip. The other
    // robots stop, and it resolves when nothing more can change or be stored.
    stop() {
      stopped = true;
      return last;
    },
    save,
  };
}
