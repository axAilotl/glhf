import voiceURL from "@echogarden/flite-wasi/flite.wasm?url";
let flite;
const bank = () => (flite ??= WebAssembly.compileStreaming(fetch(voiceURL)));
// Load the voices before anyone has something to say.
export function prepareVoices() {
  Promise.all([bank(), import("./speech.js")]).catch(() => {
    flite = null;
  });
}
// Share the compiled local voice bank, without sending player dialogue off device.
export async function voiceData(text, voice) {
  const { synth } = await import("./speech.js");
  return synth(await bank(), text, voice);
}
