// Broadcast audio engine for Parcel Center: loops the "Sign Here" sports
// theme on mixer.js's music bus, synthesizes broadcast transition stingers on
// the effects bus, and pre-synthesizes Hal, Pip, and Mic'd Up courier voices
// with live lip-sync and audio-level meters.
import { loudness } from "./lip-sync.js";
import {
  audio,
  audible,
  bus,
  duck,
  onAudible,
  onSilence,
  prepareAudio,
  sound,
} from "./mixer.js";
import { prepareVoices, voiceData } from "./voice-data.js";
import { courierVoice, hostVoices } from "./voices.js";

const THEME_URL = "/parcel-center.mp3";
const PANS = { anchor: -0.26, color: 0.26 };

export function estimateSpeechMs(host, text) {
  const words = String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const perWord = host === "anchor" ? 390 : 320;
  return Math.max(1150, Math.min(6200, 520 + words * perWord));
}

export function estimateCourierSpeechMs(text) {
  const words = String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1100, Math.min(4400, 480 + words * 330));
}

export function createBroadcastAudio() {
  prepareAudio();
  prepareVoices();

  let themeBuffer = null;
  let themeLoading = null;
  let themeNode = null;
  let themeWanted = false;

  let activeVoice = null;
  const cache = new Map();

  function loadTheme() {
    if (themeBuffer || themeLoading || !audio) return;
    themeLoading = fetch(THEME_URL)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((buf) => (buf && audio ? audio.decodeAudioData(buf) : null))
      .then((decoded) => {
        themeLoading = null;
        if (decoded) {
          themeBuffer = decoded;
          syncTheme();
        }
      })
      .catch(() => {
        themeLoading = null;
      });
  }

  function stopTheme() {
    if (!themeNode) return;
    try {
      themeNode.stop();
    } catch {}
    themeNode = null;
  }

  function syncTheme() {
    if (!themeWanted || !audible("music")) {
      stopTheme();
      return;
    }
    if (!themeBuffer) {
      loadTheme();
      return;
    }
    if (themeNode) return;
    const node = audio.createBufferSource();
    node.buffer = themeBuffer;
    node.loop = true;
    node.connect(bus.music);
    node.start();
    themeNode = node;
  }

  function setMusic(on) {
    themeWanted = !!on;
    if (on) prepareAudio();
    syncTheme();
  }

  function stinger(kind) {
    if (!audible("effects")) return;
    if (kind === "opener") {
      sound("sawtooth", 196, 392, 0.36, 0.08, 0);
      sound("triangle", 293.66, 587.33, 0.42, 0.14, 0.08);
      sound("triangle", 440, 880, 0.35, 0.12, 0.18);
      sound("noise", 900, 3800, 0.28, 0.18, 0.05);
    } else if (kind === "wipe") {
      sound("noise", 650, 3400, 0.19, 0.24, 0);
      sound("noise", 3100, 480, 0.18, 0.2, 0.12);
    } else if (kind === "replay") {
      sound("noise", 420, 4200, 0.26, 0.26, 0);
      sound("triangle", 523.25, 783.99, 0.22, 0.15, 0.12);
      sound("triangle", 659.25, 1046.5, 0.26, 0.16, 0.24);
      sound("noise", 3600, 500, 0.24, 0.22, 0.48);
    } else if (kind === "impact") {
      sound("sine", 150, 42, 0.32, 0.4, 0);
      sound("noise", 2200, 260, 0.24, 0.32, 0);
      sound("triangle", 740, 1175, 0.18, 0.11, 0.06);
    } else if (kind === "telestrate") {
      sound("sine", 680, 1360, 0.14, 0.08, 0);
    } else if (kind === "stamp") {
      sound("sine", 140, 48, 0.2, 0.36, 0);
      sound("noise", 1600, 320, 0.14, 0.26, 0);
    } else if (kind === "radio") {
      sound("noise", 2400, 3600, 0.06, 0.14, 0);
      sound("sine", 1046, 1318, 0.055, 0.06, 0.02);
    }
  }

  function prefetchVoice(key, voice, text) {
    if (!text) return;
    if (cache.has(key)) return cache.get(key);
    const job = voiceData(text, voice)
      .then((wav) => ({ wav, buffer: null }))
      .catch(() => null);
    cache.set(key, job);
    if (cache.size > 60) cache.delete(cache.keys().next().value);
    return job;
  }

  function prefetch(host, text) {
    return prefetchVoice(host + ":" + text, hostVoices[host], text);
  }

  function prefetchCourier(bot, twin, text) {
    const voice = courierVoice(bot, twin);
    return prefetchVoice(`bot:${bot}:${twin}:${text}`, voice, text);
  }

  function stopVoice() {
    if (!activeVoice) return;
    const v = activeVoice;
    activeVoice = null;
    v.stopped = true;
    try {
      v.source?.stop();
    } catch {}
    duck(false);
  }

  async function playSynthesized(
    key,
    voice,
    text,
    panVal,
    fallbackMs,
    rateMultiplier = 1,
  ) {
    stopVoice();
    if (!text) {
      return {
        durationMs: 0,
        level: () => 0,
        stop: () => {},
        done: Promise.resolve(),
      };
    }

    const scaledFallback = fallbackMs / Math.max(0.7, rateMultiplier);
    const silentHandle = () => {
      const start = performance.now();
      let stopped = false;
      let finish;
      const done = new Promise((resolve) => {
        finish = resolve;
      });
      const timer = setTimeout(() => finish(), scaledFallback);
      return {
        durationMs: scaledFallback,
        level() {
          if (stopped) return 0;
          const s = (performance.now() - start) / 1000;
          if (s * 1000 >= scaledFallback) return 0;
          return Math.max(
            0,
            Math.min(
              1,
              0.42 + 0.35 * Math.sin(s * 18.5) + 0.22 * Math.sin(s * 7.3),
            ),
          );
        },
        stop() {
          stopped = true;
          clearTimeout(timer);
          finish();
        },
        done,
      };
    };

    if (!audible("voices") || !audio) return silentHandle();

    const token = { stopped: false, source: null };
    activeVoice = token;
    try {
      let entry = await prefetchVoice(key, voice, text);
      if (
        token.stopped ||
        activeVoice !== token ||
        !entry?.wav ||
        !audible("voices")
      )
        return silentHandle();
      if (!entry.buffer) {
        // decodeAudioData detaches the ArrayBuffer, so pass a slice.
        entry.buffer = await audio.decodeAudioData(entry.wav.slice(0));
      }
      if (token.stopped || activeVoice !== token || !audible("voices"))
        return silentHandle();

      const source = audio.createBufferSource();
      source.buffer = entry.buffer;
      const playRate =
        (voice.rate ?? 1) * Math.min(1.25, Math.max(0.8, rateMultiplier));
      source.playbackRate.value = playRate;

      const pan = audio.createStereoPanner();
      pan.pan.value = panVal;
      const gain = audio.createGain();
      gain.gain.value = voice.gain ?? 1;
      source.connect(pan).connect(gain).connect(bus.voices);

      const open = loudness(entry.buffer);
      const begin = audio.currentTime + (audio.outputLatency || 0);
      const durationMs = (entry.buffer.duration / playRate) * 1000;

      let finish;
      const done = new Promise((resolve) => {
        finish = resolve;
      });
      source.onended = () => {
        if (activeVoice === token) {
          activeVoice = null;
          duck(false);
        }
        finish();
      };
      token.source = source;
      duck(true);
      source.start();

      return {
        durationMs,
        level() {
          if (token.stopped) return 0;
          return open((audio.currentTime - begin) * playRate);
        },
        stop() {
          token.stopped = true;
          try {
            source.stop();
          } catch {}
          if (activeVoice === token) {
            activeVoice = null;
            duck(false);
          }
          finish();
        },
        done,
      };
    } catch {
      if (activeVoice === token) {
        activeVoice = null;
        duck(false);
      }
      return silentHandle();
    }
  }

  function speak(host, text, rateMultiplier = 1) {
    return playSynthesized(
      host + ":" + text,
      hostVoices[host],
      text,
      PANS[host] ?? 0,
      estimateSpeechMs(host, text),
      rateMultiplier,
    );
  }

  function speakCourier(bot, twin, team, text, rateMultiplier = 1) {
    const voice = courierVoice(bot, twin);
    return playSynthesized(
      `bot:${bot}:${twin}:${text}`,
      voice,
      text,
      team === "A" ? -0.32 : 0.32,
      estimateCourierSpeechMs(text),
      rateMultiplier,
    );
  }

  const offSilence = onSilence(() => {
    stopVoice();
    stopTheme();
  });
  const offAudible = onAudible(() => {
    syncTheme();
  });

  function destroy() {
    offSilence();
    offAudible();
    stopVoice();
    stopTheme();
    cache.clear();
  }

  return {
    setMusic,
    stinger,
    prefetch,
    prefetchCourier,
    speak,
    speakCourier,
    stopVoice,
    destroy,
  };
}
