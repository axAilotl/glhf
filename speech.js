import {
  WASI,
  File,
  OpenFile,
  PreopenDirectory,
  ConsoleStdout,
} from "@bjorn3/browser_wasi_shim";
export async function synth(module, text, voice = "kal") {
  const out = new File([]);
  const wasi = new WASI(
    ["flite", "-voice", voice, "-f", "line.txt", "-o", "voice.wav"],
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
