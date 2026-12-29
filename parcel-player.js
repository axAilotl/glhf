// Live 16:9 in-engine SportsCenter broadcast sequencer for Parcel Center.
// Renders Hal & Pip's 3D studio desk, dynamic multi-turn 3D game cameras,
// Mic'd Up agent radio voices, selective slow-mo instant replays with
// telestration, varied Hal & Pip studio banter, ESPN overlays, game SFX,
// and the "Sign Here" sports theme live in the browser.
import { jolt, mixLens, waypointTarget } from "./camera-lens.js";
import { chassisLabel } from "./drives.js";
import { scored } from "./frame-facts.js";
import { createBroadcastAudio } from "./parcel-audio.js";
import { createStudioDesk } from "./parcel-desk.js";
import {
  COLORS,
  H,
  W,
  banner,
  box,
  captionBar,
  cl,
  commsBubble,
  ease,
  network,
  opener,
  playerCallout,
  scoreBox,
  roundShown,
  scoreBug,
  slate,
  sm,
  spark,
  statCard,
  telestrate,
  vignette,
  wipe,
} from "./parcel-graphics.js";
import {
  liveCues,
  segmentShots,
  showShots,
  stepSchedule,
} from "./parcel-shots.js";
import { rankBadge, storyGraphic } from "./parcel-story-graphics.js";
import { createStrain } from "./frame-strain.js";
import { matchEffects } from "./match-sound.js";
import { matchFrames } from "./match-tape.js";
import { createViewport } from "./match-viewport.js";
import { lineMs } from "./speech-time.js";
import { traceFrames } from "./battle-marks.js";

const still = matchMedia("(prefers-reduced-motion: reduce)");

export function createParcelPlayer(canvas, { loadTape, onState }) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const desk = createStudioDesk();
  const audio = createBroadcastAudio();

  const markImg = new Image();
  markImg.src = "/mark.svg";

  // Cache decoded frames for loaded match tapes.
  const tapeCache = new Map();
  let boardViewport = null;
  let boardMatchId = null;

  let shots = [];
  let shotIndex = 0;
  let shotElapsed = 0;
  let showClock = 0;
  let playing = false;
  let speed = 1;
  let captions = true;
  let small = false;

  let activeSpeech = null;
  let activeSpeaker = null;
  let activeCaption = "";
  // The recorded frame that is on the screen, while a play is.
  let onScreen = null;
  let activeComm = null;
  let activeCommUntil = 0;
  let voiceUntil = 0;
  let spokenCueIdx = -1;
  let wipeTriggered = false;
  let lastStepHeard = -1;
  let sparkPlayed = false;
  let telestratePlayed = false;
  let stampPlayed = false;
  let smoothCamPos = null;

  let raf = 0;
  let lastTick = 0;
  // Once this machine has proved slow, the show goes on without the stadium.
  const strain = createStrain();
  let slow = false;
  let loadSeq = 0;

  async function ensureTape(matchId) {
    if (tapeCache.has(matchId)) return tapeCache.get(matchId);
    const job = loadTape(matchId).then((tape) => {
      const frames = traceFrames(matchFrames(tape));
      return { tape, frames };
    });
    tapeCache.set(matchId, job);
    if (tapeCache.size > 8) tapeCache.delete(tapeCache.keys().next().value);
    return job;
  }

  function ensureBoard(matchId, board) {
    if (boardMatchId === matchId && boardViewport) return boardViewport;
    boardViewport?.destroy();
    boardViewport = null;
    boardMatchId = null;
    try {
      const noop = () => {};
      boardViewport = createViewport(
        null,
        board,
        {
          inspect: noop,
          hover: noop,
          focusChanged: noop,
          stepped: noop,
          settled: noop,
        },
        { broadcast: true, watching: !slow, free: { taken: [scoreBox] } },
      );
      boardMatchId = matchId;
    } catch {
      boardViewport = null;
    }
    return boardViewport;
  }

  function prefetchAround(idx) {
    const upcoming = shots.slice(idx, idx + 5);
    for (const s of upcoming) {
      if (s.segment) {
        ensureTape(s.segment.matchId).catch(() => {});
        for (const c of s.comms ?? [])
          audio.prefetchCourier(c.bot, c.twin ?? 0, c.text);
        for (const line of Object.values(s.lines ?? {}))
          audio.prefetch(line.host, line.text);
      }
      for (const c of s.cues ?? []) {
        if (c.kind === "courier") {
          audio.prefetchCourier(c.comm.bot, c.comm.twin ?? 0, c.text);
        } else {
          audio.prefetch(c.host, c.text);
        }
      }
    }
  }

  function resetShotState() {
    activeSpeech?.stop();
    activeSpeech = null;
    activeSpeaker = null;
    activeCaption = "";
    activeComm = null;
    activeCommUntil = 0;
    voiceUntil = 0;
    spokenCueIdx = -1;
    wipeTriggered = false;
    lastStepHeard = -1;
    sparkPlayed = false;
    telestratePlayed = false;
    stampPlayed = false;
    smoothCamPos = null;
    shotElapsed = 0;
    onScreen = null;
  }

  function emitState() {
    const shot = shots[shotIndex];
    const totalDur = shots.reduce((n, s) => n + s.duration, 0) || 1;
    const beforeDur = shots
      .slice(0, shotIndex)
      .reduce((n, s) => n + s.duration, 0);
    onState?.({
      playing,
      speed,
      captions,
      said: activeComm ?? { host: activeSpeaker, text: activeCaption },
      match: onScreen && {
        mode: shot.segment.modeLabel,
        round: roundShown(shot.segment, onScreen),
      },
      shotIndex,
      shotCount: shots.length,
      shotKind: shot?.kind ?? "idle",
      beat: shot?.beat ?? null,
      segment: shot?.segment ?? null,
      progress: cl((beforeDur + shotElapsed) / totalDur),
      ended:
        !playing &&
        shotIndex >= shots.length - 1 &&
        shotElapsed >= (shot?.duration ?? 0),
    });
  }

  async function enterShot(idx) {
    const mySeq = ++loadSeq;
    shotIndex = Math.max(0, Math.min(shots.length - 1, idx));
    resetShotState();
    const shot = shots[shotIndex];
    if (!shot) return;

    prefetchAround(shotIndex);
    if (shot.kind === "opener") {
      audio.stinger("opener");
    }

    if (
      shot.segment &&
      (shot.kind === "live-play" || shot.kind === "instant-replay")
    ) {
      try {
        const loaded = await ensureTape(shot.segment.matchId);
        if (mySeq !== loadSeq) return;
        shot.loaded = loaded;
        const { clip } = shot.segment;
        if (shot.kind === "live-play") {
          shot.schedule = stepSchedule(loaded.frames, clip.start, clip.end, {
            comms: shot.comms,
          });
          Object.assign(shot, liveCues(shot));
        } else {
          shot.schedule = stepSchedule(
            loaded.frames,
            clip.replayStart,
            clip.replayEnd,
            { speed: 0.44 },
          );
          shot.duration = Math.max(shot.minDuration, shot.schedule.total + 0.5);
        }
      } catch {
        shot.failed = true;
      }
    }

    emitState();
    renderFrame();
  }

  function triggerCues(shot) {
    if (!playing || !shot?.cues?.length) return;
    const nextIdx = spokenCueIdx + 1;
    const cue = shot.cues[nextIdx];
    // A voice that runs past its estimate is heard out before the next one.
    if (!cue || shotElapsed < Math.max(cue.at, voiceUntil)) return;
    spokenCueIdx = nextIdx;

    activeComm = cue.comm ?? null;
    activeSpeaker = activeComm ? null : cue.host;
    activeCaption = activeComm ? "" : cue.text;
    const talkFor = (ms) => {
      voiceUntil = shotElapsed + ms / 1000;
      if (activeComm) activeCommUntil = voiceUntil + 0.3;
      shot.duration = Math.max(shot.duration, voiceUntil + 0.28);
    };
    talkFor(lineMs(cue, cue.bot));
    if (activeComm?.channel === "Team") audio.stinger("radio");
    const { bot, twin = 0, team } = activeComm ?? {};
    const voice = activeComm
      ? audio.speakCourier(bot, twin, team, cue.text, speed)
      : audio.speak(cue.host, cue.text, speed);
    voice.then((handle) => {
      if (shots[shotIndex] !== shot || spokenCueIdx !== nextIdx) {
        handle.stop();
        return;
      }
      activeSpeech = handle;
      // The show's clock runs at the viewer's speed, and so does the voice.
      talkFor(handle.durationMs * speed);
    });
  }

  function stepAt(schedule, t) {
    if (!schedule?.steps?.length) return null;
    for (const s of schedule.steps) {
      if (t <= s.start + s.duration) {
        return {
          ...s,
          progress: cl((t - s.start) / Math.max(0.001, s.duration)),
        };
      }
    }
    const last = schedule.steps.at(-1);
    return { ...last, progress: 1 };
  }

  function renderMatchShot(shot, isReplay) {
    const seg = shot.segment;
    const loaded = shot.loaded;
    box(ctx, 0, 0, W, H, COLORS.night);

    if (!loaded || !shot.schedule) {
      desk.render(ctx, {
        t: showClock,
        shot: "both",
        zoom: 0.94,
        pan: 0,
        calm: still.matches,
      });
      return;
    }

    const { frames } = loaded;
    const cur = stepAt(shot.schedule, shotElapsed);
    const totalPlay = Math.max(0.1, shot.schedule.total);
    const u = sm(shotElapsed / totalPlay);

    const camSpec = isReplay ? seg.camera.replay : seg.camera.live;
    const lens = mixLens(camSpec.from, camSpec.to, u);

    // Smoothly track multi-turn waypoints across longer clips so the broadcast
    // camera stays locked on the developing action from setup to payoff!
    if (!isReplay && cur && seg.camera.waypoints?.length) {
      const target = waypointTarget(
        seg.camera.waypoints,
        cur.seq,
        cur.progress,
        [lens[0], lens[1], lens[5]],
      );
      if (!smoothCamPos) {
        smoothCamPos = [...target];
      } else {
        smoothCamPos = mixLens(smoothCamPos, target, still.matches ? 1 : 0.14);
      }
      lens[0] = smoothCamPos[0];
      lens[1] = smoothCamPos[1];
      lens[5] = smoothCamPos[2];
    }

    const keyStep = shot.schedule.steps.find((s) => s.seq === seg.clip.keySeq);
    const keyHitAt = keyStep ? keyStep.start + keyStep.hit : totalPlay * 0.65;
    const sinceHit = shotElapsed - keyHitAt;

    if (!isReplay && seg.camera.shake) lens[0] += jolt(sinceHit);

    const vp = ensureBoard(seg.matchId, frames[0].board);
    if (vp && cur) {
      const can = vp.shoot(
        cur.before,
        cur.after,
        cur.stepMs * cur.progress,
        seg.clip.floor,
        showClock * 1000,
        lens,
      );
      ctx.drawImage(can, 0, 0, W, H);
    }

    // Play genuine game SFX once per step during live play. A step that waits
    // for a voice has made no sound and no points yet.
    const begun = cur?.progress > 0;
    if (!isReplay && playing && begun && cur.seq !== lastStepHeard) {
      lastStepHeard = cur.seq;
      matchEffects(cur.before, cur.after);
    }

    vignette(ctx);

    const scoreChanged =
      cur &&
      (scored(cur.before, cur.after) || cur.after.aboard !== cur.before.aboard);
    const scorePulse = scoreChanged ? cl(cur.progress / 0.5) : 0;
    const micUp = activeComm && shotElapsed < activeCommUntil;
    const badgeLabel = !isReplay ? (micUp ? "MIC'D UP" : shot.label) : null;
    onScreen = begun ? cur.after : (cur?.before ?? frames[seg.clip.keySeq]);
    scoreBug(ctx, seg, onScreen, isReplay, scorePulse, badgeLabel);

    if (!isReplay && shot.rank) {
      // The reason is up while Hal says it, never under a robot's own line.
      const cue = shot.cues[spokenCueIdx];
      const said =
        cue?.text === shot.lines.call.text ? shotElapsed - cue.at : 0;
      rankBadge(ctx, shot.rank, shot.reason, shotElapsed, said * 3);
    }
    if (!isReplay) {
      // Spotlight callout follows either the currently speaking Mic'd Up robot
      // or the star playmaker heading into the climax!
      const star = seg.graphics.callout;
      const inRun = cur && star?.seqStart <= cur.seq && cur.seq <= star?.seqEnd;
      const who = micUp ? activeComm : inRun ? star : null;
      // The letters of a play need the room over the robot more than its name.
      if (vp && cur && who && !vp.words.length) {
        const pt = vp.seatPoint(who.seat, 1.3);
        const fade = micUp ? 1 : (keyHitAt - shotElapsed) / 0.22;
        playerCallout(ctx, pt, who.seat, who.name, who.team, fade);
      }

      // ESPN Mic'd Up / Team Radio graphic when an agent is speaking.
      if (activeComm && shotElapsed < activeCommUntil) {
        const level = playing ? (activeSpeech?.level?.() ?? 0.5) : 0.4;
        const fadeOut = cl((activeCommUntil - shotElapsed) / 0.25);
        commsBubble(ctx, activeComm, ease(fadeOut * 3), showClock, level);
      }

      if (seg.camera.flash && sinceHit >= 0 && sinceHit < 0.16) {
        box(
          ctx,
          0,
          0,
          W,
          H,
          `rgba(255, 251, 198, ${(0.45 * cl((0.16 - sinceHit) / 0.16)).toFixed(3)})`,
        );
      }

      if (sinceHit >= 0.08 && seg.graphics.spark) {
        if (!sparkPlayed && playing) {
          sparkPlayed = true;
          audio.stinger("impact");
        }
        const keyTile = seg.graphics.telestrate[0]?.pos;
        const pt = keyTile && vp ? vp.tilePoint(keyTile, 0.8) : [W / 2, H / 2];
        spark(
          ctx,
          sinceHit - 0.08,
          pt,
          seg.graphics.spark.text,
          seg.graphics.spark.color,
        );
      }
    } else {
      // Slow-mo Instant Replay overlays: yellow telestrator circles + star banner.
      if (vp && seg.graphics.telestrate?.length) {
        const teleStart = 0.25;
        const teleEnd = totalPlay * 0.78;
        if (shotElapsed >= teleStart && shotElapsed <= teleEnd + 0.3) {
          if (!telestratePlayed && playing) {
            telestratePlayed = true;
            audio.stinger("telestrate");
          }
          const pts = seg.graphics.telestrate
            .map((t) => vp.tilePoint(t.pos, 0.42))
            .filter(Boolean);
          const alpha =
            shotElapsed > teleEnd ? cl((teleEnd + 0.3 - shotElapsed) / 0.3) : 1;
          telestrate(ctx, pts, (shotElapsed - teleStart) / 0.9, alpha);
        }
      }
      if (seg.star) {
        const bStart = 0.55;
        const bStop = shot.duration - 0.3;
        const prog =
          ease((shotElapsed - bStart) * 4.2) *
          ease((bStop - shotElapsed) * 5.5);
        banner(
          ctx,
          prog,
          `TEAM ${seg.star.team}  /  ${chassisLabel(seg.star.bot).toUpperCase()}`,
          seg.star.name.toUpperCase(),
          COLORS.yellow,
          84,
          738,
        );
      }
    }
  }

  function renderFrame() {
    ctx.resetTransform();
    ctx.globalAlpha = 1;
    const shot = shots[shotIndex];
    if (!shot) {
      desk.render(ctx, {
        t: showClock,
        shot: "both",
        zoom: 0.94,
        pan: 0,
        calm: still.matches,
      });
      network(ctx);
      return;
    }

    const level = playing ? (activeSpeech?.level?.() ?? 0) : 0;
    const talking =
      !activeComm &&
      (level > 0.02 ||
        (playing && activeSpeaker && shotElapsed < shot.duration - 0.35))
        ? activeSpeaker
        : null;

    if (shot.kind === "opener") {
      opener(ctx, shotElapsed, shot.dayLabel);
      return;
    }

    if (shot.kind === "slate") {
      slate(ctx, shotElapsed, markImg, shot.dayLabel, shot.count);
      return;
    }

    if (shot.kind === "live-play" || shot.kind === "instant-replay") {
      renderMatchShot(shot, shot.kind === "instant-replay");
    } else {
      // Studio desk shots. A card takes the left, so the desk moves right.
      const u = cl(shotElapsed / Math.max(0.5, shot.duration));
      const isPost = !!shot.card;
      const deskShot = shot.shot || "both";
      const zoom =
        deskShot === "both"
          ? 0.91 + 0.06 * ease(u)
          : isPost
            ? 0.87 + 0.05 * u
            : 0.93 + 0.06 * u;
      const pan =
        deskShot === "both"
          ? -0.12 + 0.22 * u
          : deskShot === "anchor"
            ? 0.2
            : -0.19;
      const shift =
        deskShot === "anchor" ? 1.04 : deskShot === "color" ? -1.06 : 0;

      desk.render(ctx, {
        t: showClock,
        shot: deskShot,
        zoom,
        pan,
        shift,
        talking,
        level,
        reactions: shot.reactions ?? {},
        reactionProgress: cl(shotElapsed / 2.2),
        showLogo: !isPost && !shot.graphic,
        calm: still.matches,
      });

      if (shot.top && shot.main) {
        const a =
          ease((shotElapsed - 0.12) * 4.2) *
          ease((shot.duration - 0.2 - shotElapsed) * 5.5);
        banner(
          ctx,
          a,
          shot.top,
          shot.main,
          shot.accent || COLORS.yellow,
          deskShot === "color" ? 140 : 120,
          770,
        );
      }

      storyGraphic(ctx, shot.graphic, shotElapsed, deskShot, small);

      if (isPost) {
        const stampAt = 0.65;
        if (shotElapsed >= stampAt && !stampPlayed && playing) {
          stampPlayed = true;
          audio.stinger("stamp");
        }
        statCard(
          ctx,
          (shotElapsed - 0.1) * 4.2,
          (shotElapsed - stampAt) * 6.5,
          shot.card,
        );
      }
    }

    network(ctx);
    if (captions && !small && activeCaption && !activeComm) {
      captionBar(ctx, activeSpeaker, activeCaption);
    }

    // Outgoing transition wipe (diagonal bar or full INSTANT REPLAY stinger).
    if (shot.wipeAfter) {
      const isReplayWipe = shot.wipeAfter === "replay";
      const dur = isReplayWipe ? 0.9 : 0.36;
      const startWipe = shot.duration - dur * 0.5;
      if (shotElapsed >= startWipe) {
        if (!wipeTriggered && playing) {
          wipeTriggered = true;
          audio.stinger(isReplayWipe ? "replay" : "wipe");
        }
        const k = (shotElapsed - startWipe) / dur;
        wipe(ctx, k, isReplayWipe);
      }
    }

    // Incoming second half of the previous shot's wipe.
    const prev = shots[shotIndex - 1];
    // The title sweeps off the first play itself.
    if (prev?.kind === "opener" && shotElapsed < 0.4)
      opener(ctx, prev.duration + shotElapsed, prev.dayLabel);
    if (prev?.wipeAfter) {
      const isReplayWipe = prev.wipeAfter === "replay";
      const dur = isReplayWipe ? 0.9 : 0.36;
      if (shotElapsed < dur * 0.5) {
        const k = 0.5 + shotElapsed / dur;
        wipe(ctx, k, isReplayWipe);
      }
    }
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    if (!slow && (slow = strain(now - lastTick))) boardViewport?.hideVenue();
    const dt = Math.min(0.08, Math.max(0, (now - lastTick) / 1000));
    lastTick = now;
    showClock += dt;

    const shot = shots[shotIndex];
    if (playing && shot) {
      shotElapsed += dt * speed;
      if (activeComm && shotElapsed >= activeCommUntil) {
        activeComm = null;
      }
      triggerCues(shot);
      if (shotElapsed >= shot.duration) {
        if (shotIndex + 1 < shots.length) {
          enterShot(shotIndex + 1);
          return;
        }
        playing = false;
        audio.setMusic(false);
        audio.stopVoice();
        emitState();
      }
    }
    renderFrame();
    if (playing) emitState();
  }

  function startLoop() {
    if (raf) return;
    lastTick = performance.now();
    raf = requestAnimationFrame(tick);
  }

  function start(next, autoplay) {
    shots = next;
    playing = autoplay && shots.length > 0;
    audio.setMusic(playing);
    startLoop();
    if (shots.length) {
      enterShot(0);
    } else {
      emitState();
      renderFrame();
    }
  }

  // `segmentOf` and `factsOf` find what a beat points at.
  function loadShow(day, beats, { autoplay = false, ...find }) {
    start(showShots(day, beats, find), autoplay);
  }

  function loadSegment(segment, { autoplay = false } = {}) {
    start(segmentShots(segment), autoplay);
  }

  function play() {
    if (!shots.length) return;
    const shot = shots[shotIndex];
    if (shotIndex >= shots.length - 1 && shotElapsed >= (shot?.duration ?? 0)) {
      enterShot(0);
    }
    playing = true;
    audio.setMusic(true);
    emitState();
  }

  function pause() {
    playing = false;
    audio.setMusic(false);
    audio.stopVoice();
    emitState();
  }

  function toggle() {
    if (playing) pause();
    else play();
  }

  function jumpTo(beatId, autoplay = true) {
    const idx = shots.findIndex((s) => s.beat?.id === beatId);
    if (idx < 0) return false;
    playing = autoplay;
    audio.setMusic(playing);
    enterShot(idx);
    return true;
  }

  function stepBeat(delta) {
    const ids = [...new Set(shots.map((s) => s.beat?.id).filter(Boolean))];
    const now = ids.indexOf(shots[shotIndex]?.beat?.id);
    jumpTo(ids[Math.max(0, Math.min(ids.length - 1, now + delta))]);
  }

  function setSpeed(next) {
    speed = next;
    emitState();
  }

  // On a small screen the page prints what is said, in a size one can read.
  function setCaptions(on, isSmall) {
    captions = !!on;
    small = isSmall;
    renderFrame();
    emitState();
  }

  function destroy() {
    cancelAnimationFrame(raf);
    raf = 0;
    audio.destroy();
    desk.destroy();
    boardViewport?.destroy();
    boardViewport = null;
  }

  return {
    loadShow,
    loadSegment,
    play,
    pause,
    toggle,
    jumpTo,
    stepBeat,
    setSpeed,
    setCaptions,
    destroy,
  };
}
