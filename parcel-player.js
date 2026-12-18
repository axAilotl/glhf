// Live 16:9 in-engine SportsCenter broadcast sequencer for Parcel Center.
// Renders Hal & Pip's 3D studio desk, dynamic multi-turn 3D game cameras,
// Mic'd Up agent radio voices, selective slow-mo instant replays with
// telestration, varied Hal & Pip studio banter, ESPN overlays, game SFX,
// and the "Sign Here" sports theme live in the browser.
import {
  createBroadcastAudio,
  estimateCourierSpeechMs,
  estimateSpeechMs,
} from "./parcel-audio.js";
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
  mix,
  network,
  opener,
  playerCallout,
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
  formatBroadcastDay,
  planShowTreatments,
  showOpenerLines,
} from "./parcel-segment.js";
import { matchStep } from "./match-pace.js";
import { matchEffects } from "./match-sound.js";
import { matchFrames } from "./match-tape.js";
import { createViewport } from "./match-viewport.js";
import { coatFrames, coatMatch } from "./slime-coat.js";

const still = matchMedia("(prefers-reduced-motion: reduce)");

function lerpLens(a, b, u) {
  return a.map((v, i) => mix(v, b[i], u));
}

function buildStepSchedule(
  frames,
  fromSeq,
  toSeq,
  speedScale = 1,
  commsBySeq = null,
) {
  const start = Math.max(1, fromSeq);
  const end = Math.min(frames.length - 1, toSeq);
  const count = Math.max(1, end - start + 1);
  // Keep longer multi-turn sequences brisk and exciting while giving climax
  // beats and Mic'd Up agent radio lines room to land.
  const paceBoost = count > 8 && speedScale >= 1 ? 1.25 : 1;
  const steps = [];
  let cursor = 0;
  for (let seq = start; seq <= end; seq++) {
    const before = frames[seq - 1];
    const after = frames[seq];
    const baseMs = Math.max(240, matchStep(before, after).length);
    const isClimax =
      seq === end ||
      (after.lastEvent?.disabled?.length ?? 0) > 0 ||
      after.score.A !== before.score.A ||
      after.score.B !== before.score.B ||
      after.aboard > before.aboard;
    const comm = commsBySeq?.get(seq);
    let duration =
      (baseMs + (isClimax ? 380 : 45)) / (speedScale * paceBoost) / 1000;
    if (comm) {
      // Give the robot's radio line a comfortable beat without stalling the play.
      const voiceSec = estimateCourierSpeechMs(comm.text) / 1000;
      duration = Math.max(duration, Math.min(2.3, voiceSec * 0.72));
    }
    steps.push({
      seq,
      before,
      after,
      start: cursor,
      duration,
      comm: comm || null,
    });
    cursor += duration;
  }
  return { steps, total: Math.max(1.4, cursor) };
}

function waypointTarget(waypoints, seq, progress, fallback) {
  if (!waypoints?.length) return fallback;
  let idx = waypoints.findIndex((w) => w.seq >= seq);
  if (idx < 0) {
    const last = waypoints.at(-1);
    return [last.x, last.y, last.z];
  }
  const cur = waypoints[idx];
  const prev = waypoints[Math.max(0, idx - 1)];
  if (cur.seq === prev.seq) return [cur.x, cur.y, cur.z];
  const u = sm(progress);
  return [mix(prev.x, cur.x, u), mix(prev.y, cur.y, u), mix(prev.z, cur.z, u)];
}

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

  let day = null;
  let segments = [];
  let fullShow = true;
  let shots = [];
  let shotIndex = 0;
  let shotElapsed = 0;
  let showClock = 0;
  let playing = false;
  let speed = 1;
  let captions = true;

  let activeSpeech = null;
  let activeSpeaker = null;
  let activeCaption = "";
  let activeComm = null;
  let activeCommUntil = 0;
  let spokenCueIdx = -1;
  let wipeTriggered = false;
  let lastStepHeard = -1;
  let sparkPlayed = false;
  let telestratePlayed = false;
  let stampPlayed = false;
  let smoothCamPos = null;

  let raf = 0;
  let lastTick = 0;
  let loadSeq = 0;

  async function ensureTape(matchId) {
    if (tapeCache.has(matchId)) return tapeCache.get(matchId);
    const job = loadTape(matchId).then((tape) => {
      const frames = coatFrames(matchFrames(tape), coatMatch);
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
        { broadcast: true, width: 1280, height: 720 },
      );
      boardMatchId = matchId;
    } catch {
      boardViewport = null;
    }
    return boardViewport;
  }

  function buildShots(dayVal, rawList, isFull) {
    const list = isFull ? planShowTreatments(rawList) : rawList;
    const out = [];
    const dayLabel = formatBroadcastDay(dayVal);

    if (isFull) {
      out.push({
        kind: "opener",
        duration: 1.15,
        dayLabel,
        segmentIndex: -1,
        cues: [],
      });
      const open = showOpenerLines(dayVal, list.length);
      out.push({
        kind: "desk-welcome",
        shot: "both",
        duration: Math.max(
          2.9,
          estimateSpeechMs("anchor", open.anchor) / 1000 + 0.35,
        ),
        segmentIndex: -1,
        top: "PLAY-BY-PLAY",
        main: "HAL HERTZ",
        accent: COLORS.sky,
        reactions: { anchor: "tie", color: "perk" },
        cues: [{ at: 0.15, host: "anchor", text: open.anchor }],
      });
      out.push({
        kind: "desk-welcome-pip",
        shot: "color",
        duration: Math.max(
          2.8,
          estimateSpeechMs("color", open.color) / 1000 + 0.35,
        ),
        segmentIndex: -1,
        top: "COLOR COMMENTARY",
        main: "PIP SPARKS",
        accent: COLORS.yellow,
        reactions: { anchor: "nod", color: "cheer" },
        wipeAfter: "normal",
        cues: [{ at: 0.1, host: "color", text: open.color }],
      });
    }

    for (const [i, seg] of list.entries()) {
      const treatment = seg.treatment || "rapid-highlight";
      const hasReplay = treatment === "instant-replay";
      const isMicUp = treatment === "mic-up";
      const numLabel = isFull
        ? `PLAY #${i + 1} OF ${list.length}  ·  ${isMicUp ? "MIC'D UP" : seg.category.toUpperCase()}`
        : `${seg.format}  ·  ${isMicUp ? "MIC'D UP" : seg.category.toUpperCase()}`;

      // 1. Desk Intro (Mic'd Up gets a two-host tease; others alternate two-shot / Hal close-up).
      const introMs = estimateSpeechMs("anchor", seg.lines.intro.text) / 1000;
      const introCues = [
        { at: 0.12, host: "anchor", text: seg.lines.intro.text },
      ];
      let introDur = Math.max(2.6, introMs + 0.35);
      if (isMicUp && seg.lines.introReply?.text) {
        const replyMs =
          estimateSpeechMs("color", seg.lines.introReply.text) / 1000;
        introCues.push({
          at: introMs + 0.25,
          host: "color",
          text: seg.lines.introReply.text,
        });
        introDur = Math.max(introDur, introMs + replyMs + 0.65);
      }

      out.push({
        kind: "desk-intro",
        shot: isMicUp || i % 2 === 0 ? "both" : "anchor",
        segmentIndex: i,
        segment: seg,
        duration: introDur,
        top: numLabel,
        main: seg.headline.toUpperCase(),
        accent: isMicUp ? COLORS.yellow : COLORS.sky,
        reactions: seg.reactions.intro,
        wipeAfter: "normal",
        cues: introCues,
      });

      // 2. Multi-turn Live Play (with Mic'd Up agent radio cues built dynamically once tape loads).
      const callDur = estimateSpeechMs("anchor", seg.lines.call.text) / 1000;
      const cueDur = hasReplay
        ? estimateSpeechMs("color", seg.lines.replayCue.text) / 1000
        : 0;
      out.push({
        kind: "live-play",
        segmentIndex: i,
        segment: seg,
        hasReplay,
        isMicUp,
        minDuration: Math.max(4.0, callDur + cueDur + 0.7),
        duration: Math.max(4.8, callDur + cueDur + 0.7),
        wipeAfter: hasReplay ? "replay" : "normal",
        cues: [], // Populated in enterShot once step timing + agent comms align!
      });

      // 3. Selective Slow-Mo Instant Replay (ONLY for replay-worthy showcase plays!).
      if (hasReplay) {
        const replayDur =
          estimateSpeechMs("anchor", seg.lines.replay.text) / 1000;
        out.push({
          kind: "instant-replay",
          segmentIndex: i,
          segment: seg,
          minDuration: Math.max(3.4, replayDur + 0.65),
          duration: Math.max(3.8, replayDur + 0.65),
          wipeAfter: "normal",
          cues: [{ at: 0.25, host: "anchor", text: seg.lines.replay.text }],
        });
      }

      // 4. Post-Play Studio Reaction & Banter (Pip always gets a quip; banter
      // treatments add snappy multi-camera Hal <-> Pip back-and-forth!).
      const banter = seg.lines.banter?.length
        ? seg.lines.banter
        : [seg.lines.reaction];
      const hasBanterReply = !hasReplay && banter.length >= 2;
      const isLastSeg = i >= list.length - 1;

      const pip1Dur = estimateSpeechMs("color", banter[0].text) / 1000;
      out.push({
        kind: "desk-post",
        shot: "color",
        segmentIndex: i,
        segment: seg,
        duration: Math.max(3.0, pip1Dur + 0.55),
        reactions: seg.reactions.post,
        wipeAfter: !hasBanterReply && (!isLastSeg || isFull) ? "normal" : null,
        cues: [{ at: 0.14, host: "color", text: banter[0].text }],
      });

      if (hasBanterReply) {
        // Hard studio camera cut to Hal deadpan reply (just like "They're robots." in the video!).
        const halDur = estimateSpeechMs("anchor", banter[1].text) / 1000;
        const hasThird = banter.length >= 3;
        out.push({
          kind: "desk-banter-hal",
          shot: "anchor",
          segmentIndex: i,
          segment: seg,
          duration: Math.max(1.6, halDur + 0.35),
          reactions: { anchor: "appalled", color: "perk" },
          wipeAfter: !hasThird && (!isLastSeg || isFull) ? "normal" : null,
          cues: [{ at: 0.1, host: "anchor", text: banter[1].text }],
        });

        if (hasThird) {
          // Cut to wide two-shot for Pip's button closer!
          const pip2Dur = estimateSpeechMs("color", banter[2].text) / 1000;
          out.push({
            kind: "desk-banter-close",
            shot: "both",
            segmentIndex: i,
            segment: seg,
            duration: Math.max(1.8, pip2Dur + 0.45),
            reactions: { anchor: "tie", color: "laugh" },
            wipeAfter: !isLastSeg || isFull ? "normal" : null,
            cues: [{ at: 0.1, host: "color", text: banter[2].text }],
          });
        }
      }
    }

    if (isFull) {
      out.push({
        kind: "desk-outro",
        shot: "both",
        segmentIndex: list.length - 1,
        duration: 2.6,
        reactions: { anchor: "nod", color: "cheer" },
        wipeAfter: "normal",
        cues: [
          { at: 0.15, host: "anchor", text: "Good luck." },
          { at: 1.25, host: "color", text: "Have fun!" },
        ],
      });
      out.push({
        kind: "slate",
        segmentIndex: list.length - 1,
        duration: 2.8,
        dayLabel,
        count: list.length,
        cues: [],
      });
    }

    return out;
  }

  function buildLiveCues(shot) {
    const seg = shot.segment;
    const steps = shot.schedule?.steps ?? [];
    const cues = [];
    let audioCursor = 0.15;

    // Schedule each featured Mic'd Up agent radio line right as its step lands.
    for (const step of steps) {
      if (!step.comm) continue;
      const at = Math.max(step.start, audioCursor);
      const dur = estimateCourierSpeechMs(step.comm.text) / 1000;
      cues.push({
        at,
        kind: "courier",
        comm: step.comm,
        text: step.comm.text,
      });
      audioCursor = at + dur + 0.16;
    }

    // Schedule Hal's live play-by-play call timed to land on/after the climax
    // without trampling a robot's Mic'd Up line.
    const keyStep = steps.find((s) => s.seq === seg.clip.keySeq);
    const climaxAt = keyStep
      ? Math.max(0.2, keyStep.start - 0.35)
      : Math.max(0.2, (shot.schedule?.total ?? 3) * 0.55);
    const callAt = Math.max(climaxAt, audioCursor);
    const callDur = estimateSpeechMs("anchor", seg.lines.call.text) / 1000;
    cues.push({
      at: callAt,
      kind: "host",
      host: "anchor",
      text: seg.lines.call.text,
    });
    audioCursor = callAt + callDur + 0.18;

    // Only cue Pip's "Run that back!" if this play actually cuts to Instant Replay.
    if (shot.hasReplay && seg.lines.replayCue?.text) {
      const cueDur = estimateSpeechMs("color", seg.lines.replayCue.text) / 1000;
      cues.push({
        at: audioCursor,
        kind: "host",
        host: "color",
        text: seg.lines.replayCue.text,
      });
      audioCursor += cueDur + 0.28;
    }

    shot.cues = cues;
    shot.duration = Math.max(
      shot.minDuration,
      (shot.schedule?.total ?? 3.5) + 0.55,
      audioCursor + 0.25,
    );
  }

  function prefetchAround(idx) {
    const upcoming = shots.slice(idx, idx + 5);
    for (const s of upcoming) {
      if (s.segment) {
        ensureTape(s.segment.matchId).catch(() => {});
        for (const c of s.segment.comms ?? []) {
          audio.prefetchCourier(c.bot, c.twin ?? 0, c.text);
        }
        audio.prefetch("anchor", s.segment.lines.call.text);
        if (s.hasReplay && s.segment.lines.replayCue?.text) {
          audio.prefetch("color", s.segment.lines.replayCue.text);
        }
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
    spokenCueIdx = -1;
    wipeTriggered = false;
    lastStepHeard = -1;
    sparkPlayed = false;
    telestratePlayed = false;
    stampPlayed = false;
    smoothCamPos = null;
    shotElapsed = 0;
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
      shotIndex,
      shotCount: shots.length,
      shotKind: shot?.kind ?? "idle",
      segmentIndex: shot?.segmentIndex ?? -1,
      segment:
        shot?.segment ?? segments[Math.max(0, shot?.segmentIndex ?? 0)] ?? null,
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
          const commsBySeq = new Map(
            (shot.segment.comms ?? []).map((c) => [c.seq, c]),
          );
          shot.schedule = buildStepSchedule(
            loaded.frames,
            clip.start,
            clip.end,
            1,
            commsBySeq,
          );
          buildLiveCues(shot);
        } else {
          shot.schedule = buildStepSchedule(
            loaded.frames,
            clip.replayStart,
            clip.replayEnd,
            0.44,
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
    if (!cue || shotElapsed < cue.at) return;
    spokenCueIdx = nextIdx;

    if (cue.kind === "courier" && cue.comm) {
      activeSpeaker = null;
      activeCaption = "";
      activeComm = cue.comm;
      const estSec = estimateCourierSpeechMs(cue.text) / 1000;
      activeCommUntil = cue.at + estSec + 0.35;
      if (cue.comm.channel === "Team") audio.stinger("radio");
      audio
        .speakCourier(
          cue.comm.bot,
          cue.comm.twin ?? 0,
          cue.comm.team,
          cue.text,
          speed,
        )
        .then((handle) => {
          if (shots[shotIndex] !== shot || spokenCueIdx !== nextIdx) {
            handle.stop();
            return;
          }
          activeSpeech = handle;
          activeCommUntil = cue.at + handle.durationMs / 1000 + 0.3;
          const needed = activeCommUntil + 0.2;
          if (needed > shot.duration) shot.duration = Math.min(needed, 18);
        });
      return;
    }

    activeComm = null;
    activeSpeaker = cue.host;
    activeCaption = cue.text;
    audio.speak(cue.host, cue.text, speed).then((handle) => {
      if (shots[shotIndex] !== shot || spokenCueIdx !== nextIdx) {
        handle.stop();
        return;
      }
      activeSpeech = handle;
      // Extend the shot slightly if the actual voice clip runs past the estimate.
      const needed = cue.at + handle.durationMs / 1000 + 0.28;
      if (needed > shot.duration) shot.duration = Math.min(needed, 18);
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
    const lens = lerpLens(camSpec.from, camSpec.to, u);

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
        const k = still.matches ? 1 : 0.14;
        smoothCamPos[0] = mix(smoothCamPos[0], target[0], k);
        smoothCamPos[1] = mix(smoothCamPos[1], target[1], k);
        smoothCamPos[2] = mix(smoothCamPos[2], target[2], k);
      }
      lens[0] = smoothCamPos[0];
      lens[1] = smoothCamPos[1];
      lens[5] = smoothCamPos[2];
    }

    const keyStep = shot.schedule.steps.find((s) => s.seq === seg.clip.keySeq);
    const keyHitAt = keyStep
      ? keyStep.start + keyStep.duration * 0.45
      : totalPlay * 0.65;
    const sinceHit = shotElapsed - keyHitAt;

    if (!isReplay && seg.camera.shake && sinceHit > 0 && sinceHit < 0.28) {
      const shake = Math.sin(sinceHit * 52) * 0.14 * (1 - sm(sinceHit / 0.28));
      lens[0] += shake;
    }

    const vp = ensureBoard(seg.matchId, frames[0].board);
    if (vp && cur) {
      const stepMs = matchStep(cur.before, cur.after).length * cur.progress;
      const can = vp.shoot(
        cur.before,
        cur.after,
        stepMs,
        seg.clip.floor,
        showClock * 1000,
        lens,
      );
      ctx.drawImage(can, 0, 0, W, H);
    }

    // Play genuine game SFX once per step during live play.
    if (!isReplay && playing && cur && cur.seq !== lastStepHeard) {
      lastStepHeard = cur.seq;
      matchEffects(cur.before, cur.after);
    }

    vignette(ctx);

    const scoreChanged =
      cur &&
      (cur.after.score.A !== cur.before.score.A ||
        cur.after.score.B !== cur.before.score.B ||
        cur.after.aboard !== cur.before.aboard);
    const scorePulse = scoreChanged ? cl(cur.progress / 0.5) : 0;
    const badgeLabel = !isReplay && shot.isMicUp ? "MIC'D UP" : null;
    scoreBug(
      ctx,
      seg,
      cur?.after ?? frames[seg.clip.keySeq],
      isReplay,
      scorePulse,
      badgeLabel,
    );

    if (!isReplay) {
      // Spotlight callout follows either the currently speaking Mic'd Up robot
      // or the star playmaker heading into the climax!
      if (vp && cur) {
        if (activeComm && shotElapsed < activeCommUntil) {
          const pt = vp.seatPoint(activeComm.seat, 1.3);
          playerCallout(
            ctx,
            pt,
            activeComm.seat,
            activeComm.name,
            activeComm.team,
            1,
          );
        } else {
          const callout = seg.graphics.callout;
          if (
            callout &&
            cur.seq >= callout.seqStart &&
            cur.seq <= callout.seqEnd
          ) {
            const pt = vp.seatPoint(callout.seat, 1.3);
            const fadeOut = cl((keyHitAt - shotElapsed) / 0.22);
            playerCallout(
              ctx,
              pt,
              callout.seat,
              callout.name,
              callout.team,
              Math.min(1, fadeOut),
            );
          }
        }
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
        const pt = keyTile && vp ? vp.tilePoint(keyTile, 0.8) : [1180, 620];
        spark(
          ctx,
          sinceHit - 0.08,
          (pt?.[0] ?? 1160) + 120,
          (pt?.[1] ?? 620) - 40,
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
          `TEAM ${seg.star.team}  /  ${seg.star.bot.toUpperCase()}`,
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
      desk.render(ctx, {
        t: showClock,
        shot: "both",
        zoom: 0.92,
        pan: -0.1,
        calm: still.matches,
      });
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
      // Studio desk shots (welcome, intro, post-play reaction, multi-beat banter, outro).
      const u = cl(shotElapsed / Math.max(0.5, shot.duration));
      const isPost = shot.kind === "desk-post";
      const deskShot = shot.shot || "both";
      const zoom =
        deskShot === "both"
          ? 0.91 + 0.06 * ease(u)
          : isPost
            ? 0.87 + 0.05 * u
            : shot.kind === "desk-banter-hal"
              ? 1.04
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
        showLogo: !isPost,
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
          718,
        );
      }

      if (isPost && shot.segment?.graphics?.card) {
        const stampAt = 0.65;
        if (shotElapsed >= stampAt && !stampPlayed && playing) {
          stampPlayed = true;
          audio.stinger("stamp");
        }
        statCard(
          ctx,
          (shotElapsed - 0.1) * 4.2,
          (shotElapsed - stampAt) * 6.5,
          shot.segment.graphics.card,
        );
      }
    }

    network(ctx);
    if (captions && activeCaption && !activeComm) {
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

  function loadShow(
    nextDay,
    nextSegments,
    { startSegmentId = null, autoplay = false } = {},
  ) {
    day = nextDay;
    segments = nextSegments.slice();
    fullShow = !startSegmentId && segments.length > 0;
    const playList = startSegmentId
      ? segments.filter((s) => s.id === startSegmentId)
      : segments;
    shots = buildShots(day, playList.length ? playList : segments, fullShow);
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

  function jumpToSegment(segmentId, autoplay = true) {
    let idx = shots.findIndex(
      (s) => s.kind === "desk-intro" && s.segment?.id === segmentId,
    );
    if (idx < 0) {
      const target = segments.find((s) => s.id === segmentId);
      if (!target) return;
      fullShow = false;
      shots = buildShots(day, [target], false);
      idx = 0;
    }
    playing = autoplay;
    audio.setMusic(playing);
    enterShot(idx);
  }

  function stepSegment(delta) {
    const intros = shots
      .map((s, i) => (s.kind === "desk-intro" ? i : -1))
      .filter((i) => i >= 0);
    if (!intros.length) return;
    const curSeg = shots[shotIndex]?.segmentIndex ?? -1;
    const targetSeg = Math.max(
      0,
      Math.min(intros.length - 1, (curSeg < 0 ? 0 : curSeg) + delta),
    );
    playing = true;
    audio.setMusic(true);
    enterShot(intros[targetSeg]);
  }

  function setSpeed(next) {
    speed = next;
    emitState();
  }

  function setCaptions(on) {
    captions = !!on;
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
    play,
    pause,
    toggle,
    jumpToSegment,
    stepSegment,
    setSpeed,
    setCaptions,
    destroy,
  };
}
