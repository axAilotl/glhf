import {
  WASI,
  File,
  OpenFile,
  PreopenDirectory,
  ConsoleStdout,
} from "@bjorn3/browser_wasi_shim";
// `pitch` is the average in Hz, `swing` how far it moves around that, and
// `stretch` multiplies the length. Every voice in the bank follows them, except
// rms, which keeps its own pitch.
export async function synth(
  module,
  text,
  { voice = "kal", pitch, swing, stretch },
) {
  const out = new File([]);
  const set = (name, value) =>
    value ? ["--setf", name + "=" + value.toFixed(3)] : [];
  const wasi = new WASI(
    [
      "flite",
      "-voice",
      voice,
      ...set("int_f0_target_mean", pitch),
      ...set("int_f0_target_stddev", swing),
      ...set("duration_stretch", stretch),
      "-f",
      "line.txt",
      "-o",
      "voice.wav",
    ],
    [],
    [
      new OpenFile(new File([])),
      ConsoleStdout.lineBuffered(console.log),
      ConsoleStdout.lineBuffered(console.warn),
      new PreopenDirectory(".", [
        ["line.txt", new File(new TextEncoder().encode(text + "\n"))],
        ["voice.wav", out],
      ]),
    ],
  );
  const inst = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: wasi.wasiImport,
  });
  if (wasi.start(inst) || !out.data.length) throw Error("Voice unavailable");
  return out.data.slice().buffer;
}
