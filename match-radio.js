import voiceURL from "@echogarden/flite-wasi/flite.wasm?url";

// Never speak private lines. Use an on-device voice or the bundled Flite
// runtime, and supersede an old announcement without delaying a turn.
let flite;
export function matchRadio() {
  let audio,
    source,
    serial = 0,
    seen,
    wasPlaying = false;
  const browser = window.speechSynthesis;
  const silent = () => localStorage.mute === "yes" || document.hidden;
  function stop() {
    serial++;
    browser?.cancel();
    source?.stop();
    source = null;
  }
  function checkMute() {
    if (silent()) stop();
  }
  document.addEventListener("visibilitychange", checkMute);
  document.addEventListener("click", checkMute);
  async function announce(c) {
    stop();
    if (silent() || c.channel !== "All" || !c.text) return;
    const run = serial;
    try {
      const voices = browser?.getVoices().filter((v) => v.localService) ?? [];
      if (voices.length) {
        const line = new SpeechSynthesisUtterance(c.text);
        line.voice = voices.find((v) => v.lang.startsWith("en")) ?? voices[0];
        line.rate = 1.08;
        line.pitch = c.seat[0] === "A" ? 1.09 : 0.89;
        browser.speak(line);
        return;
      }
      if (!window.AudioContext) return;
      audio ??= new AudioContext();
      if (audio.state !== "running") await audio.resume();
      flite ??= WebAssembly.compileStreaming(fetch(voiceURL));
      const { synth } = await import("./speech.js");
      const module = await flite;
      if (run !== serial || silent()) return;
      const buffer = await audio.decodeAudioData(await synth(module, c.text));
      if (run !== serial || silent()) return;
      source = audio.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = c.seat[0] === "A" ? 1.14 : 0.93;
      source.connect(audio.destination);
      source.start();
    } catch {
      // The same line remains available in the caption log.
    }
  }
  function update(messages, replay, muted) {
    const all = messages.filter((c) => c.channel === "All");
    if (muted || (replay && !replay.playing)) stop();
    else if (
      ((seen != null && all.length > seen) ||
        (replay?.playing && !wasPlaying && replay.index === 0 && all.length)) &&
      (!replay || replay.playing)
    )
      announce(all.at(-1));
    seen = all.length;
    wasPlaying = replay?.playing;
  }
  function destroy() {
    stop();
    document.removeEventListener("visibilitychange", checkMute);
    document.removeEventListener("click", checkMute);
    audio?.close();
  }
  return { update, destroy };
}
