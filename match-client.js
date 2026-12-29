// The page side of one match: what has arrived, what is on screen and what the
// player sends. The connection is a function, so the same client plays a room on
// the server and a room in the page.
import { keepGameOpen } from "./navigation.js";
import { music } from "./mixer.js";
import { matchEffects } from "./match-sound.js";
import { traceMatch } from "./battle-marks.js";
import { toast, refusal } from "./ui.js";
import { matchStep } from "./match-pace.js";
import { applyFrame, normalizeMatchTape } from "./match-tape.js";
import { renderMatch, closeMatch } from "./match-screen.js";

// The more robots play between two turns of the player, the faster they go.
const tempoFor = ({ activeSeat, selfSeat, seats }) =>
  activeSeat === selfSeat
    ? 1
    : Math.min(3, Math.max(1, (seats.length - 1) / 3));

// request(body)   sends one request and resolves to the reply of POST /arena
// connected()     whether there is a room to ask
// lost(error)     the room is gone, or never opened
// header(state, playingBack)  draws the page around the match
// lobby(state)    draws the page before play
// exit, exitLabel leave the match
// films           what to do with a recording: keep, save and watch it, and
//                 share it where that is allowed
// afterReplay()   optional, in place of going back to the match
// rematch(state)  optional, for whoever holds the room
// local           the room is in this page and only plays on when it is asked.
//                 So the next step waits until the board has shown the last
//                 one, and nothing is asked on the player's own turn
// tools(state)    optional extra controls, each { icon, text, run, disabled }
export function createMatchClient({
  request,
  connected,
  lost,
  header,
  lobby,
  exit,
  exitLabel,
  films,
  afterReplay,
  rematch,
  local,
  tools,
}) {
  let state,
    playingBack = false,
    waiting = false,
    polling = false,
    shownAt = 0,
    tempo = 1,
    film;

  function chrome() {
    if (!playingBack) music(state?.phase === "playing", state?.board?.theme);
    keepGameOpen(!playingBack && state?.phase === "playing");
    header(state, playingBack);
  }
  function watch(tape) {
    playingBack = true;
    chrome();
    films.watch(tape, () => {
      playingBack = false;
      if (afterReplay) afterReplay();
      else render();
    });
  }
  function cursor() {
    return state?.revision
      ? {
          revision: state.revision,
          since: state.seq,
          inbox: state.inbox,
          boardHash: state.board.hash,
          runId: state.runId,
        }
      : {};
  }
  // One change to the room at a time. `change` resolves to the reply to show.
  async function act(change, refuse = refusal) {
    if (waiting || playingBack) return false;
    waiting = true;
    try {
      const data = await change();
      receive(data);
      if (data.error) throw Error(data.error);
      return true;
    } catch (e) {
      refuse(e.message);
      return false;
    } finally {
      waiting = false;
    }
  }
  const update = (name, args = {}) =>
    act(() => request({ ...cursor(), ...args, name }));
  function receive(data) {
    if (state?.revision > data.revision || playingBack) return;
    const { changes = [], unchanged, comms = [], ...rest } = data;
    if (
      unchanged &&
      !comms.length &&
      rest.replayUrl === state?.replayUrl &&
      rest.booth?.length === state?.booth?.length
    )
      return;
    const prior = state;
    const frames = [];
    if (prior?.runId && prior.runId === rest.runId) {
      let f = prior;
      for (const { delta, event } of changes) {
        if (event.seq !== f.seq + 1) break;
        f = traceMatch(f, applyFrame(f, delta, event));
        frames.push(f);
      }
    }
    const oldMessages = prior?.runId === rest.runId ? (prior?.comms ?? []) : [];
    state = {
      ...(unchanged ? prior : {}),
      ...rest,
      comms: [...oldMessages, ...comms].filter(
        (c) => !c.ping || (rest.round ?? prior?.round) - c.round < 2,
      ),
      board: rest.board ?? prior?.board,
    };
    if (!unchanged) state = traceMatch(frames.at(-1) ?? prior, state);
    if (!unchanged && rest.deadline)
      state.deadline =
        prior?.serverDeadline === rest.deadline
          ? prior.deadline
          : Date.now() + (rest.deadline - rest.now);
    state.serverDeadline = rest.deadline;
    if (unchanged) state.deadline = prior.deadline;
    // The board plays each frame with its sound. A gap in the record leaves
    // nothing to show, so only say what changed.
    if (
      !frames.length &&
      prior?.runId === state.runId &&
      state.seq > prior?.seq
    )
      matchEffects(prior, state);
    if (prior?.runId !== state.runId) film = null;
    if (local && frames.length) {
      tempo = tempoFor(prior);
      shownAt = frames.reduce(
        (at, f, i) => at + matchStep(frames[i - 1] ?? prior, f).length / tempo,
        performance.now(),
      );
    }
    render(frames);
  }
  async function recording() {
    if (!film) {
      film = request({ name: "replay" })
        .then((raw) => normalizeMatchTape(raw))
        .catch((e) => {
          film = null;
          throw e;
        });
    }
    return film;
  }
  const useFilm = (fn) => () =>
    recording()
      .then((t) => fn(t))
      .catch((e) => toast(e.message));
  function render(frames = []) {
    chrome();
    if (!state.phase || state.phase === "lobby") {
      closeMatch();
      return lobby(state);
    }
    if (state.phase === "ended" && !state.noContest && !film)
      useFilm(films.keep)();
    renderMatch(state, {
      exit,
      exitLabel,
      frames,
      tempo,
      play: (a) => update("play", a),
      say: (a) => update("say", a),
      watch: useFilm(watch),
      download: useFilm(films.save),
      share: films.share && !state.noContest && useFilm(films.share),
      rematch: rematch && state.canHost ? () => rematch(state) : null,
      tools: tools?.(state),
    });
  }
  const resting = () =>
    state?.phase !== "playing" ||
    state.activeSeat === state.selfSeat ||
    performance.now() < shownAt;
  async function poll() {
    if (!connected() || waiting || polling || playingBack || document.hidden)
      return;
    if (local && resting()) return;
    polling = true;
    const before = state;
    try {
      const data = await request({ ...cursor(), name: "observe" });
      if (!waiting && before === state && connected()) receive(data);
    } catch (e) {
      if (!state || /expired|invitation/.test(e.message)) lost(e);
    } finally {
      polling = false;
    }
  }
  return {
    get state() {
      return state;
    },
    // Draws a page of its own making, such as a setup without a room.
    open(next) {
      state = next;
      render();
    },
    act,
    update,
    watch,
    render,
    poll,
    // Asks for news every so many ms, and at once when the page is seen again.
    listen(every) {
      setInterval(poll, every);
      document.addEventListener("visibilitychange", poll);
    },
  };
}
