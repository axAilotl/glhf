import voiceURL from "@echogarden/flite-wasi/flite.wasm?url";
let flite;
// Share the compiled local voice bank, without sending player dialogue off device.
export async function voiceData(text, voice) {
  flite ??= WebAssembly.compileStreaming(fetch(voiceURL));
  const { synth } = await import("./speech.js");
  return synth(await flite, text, voice);
}
