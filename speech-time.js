// How long a line takes to say, before anyone has said it. The replay plan and
// the radio both count on these. Fitted to the bundled voice bank over the
// 4,000 lines of 92 recorded matches: a pause, then so much per character.
import { speechText } from "./match-view.js";

const hosts = { anchor: [1320, 55], color: [330, 49] };
const perCharacter = {
  Dusty: 48,
  Biscuit: 62,
  Overhead: 59,
  Faxwell: 37,
  Reboot: 64,
  Otto: 82,
  Tread: 81,
  Stampede: 100,
  Picket: 42,
};

// `bot` is the chassis of the courier who said it.
export function lineMs(line, bot) {
  const [pause, each] = hosts[line.host] ?? [
    0,
    perCharacter[line.channel === "Picket" ? "Picket" : bot] ??
      perCharacter.Otto,
  ];
  return pause + speechText(line).length * each;
}

// How much faster a voice may talk when the replay does.
export const voiceRate = (speed) => Math.min(1.2, Math.max(1, speed));

// How long a caption needs to be read.
export const readMs = (line) =>
  Math.min(5500, 1200 + speechText(line).length * 34);
