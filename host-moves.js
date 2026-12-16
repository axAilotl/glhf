// How Hal and Pip move. Everything here is a plain function of time, so the
// live booth, the studio and an exported clip all show the same performance.
//
// A pose is a flat list of channels. Wrists (lx to rz) are points in the
// chair's space. `turn`, `yaw`, `cock`, `tilt`, `spin` and `gazeX` count
// towards the other host, whichever side that is.
import { applyPose } from "./host-models.js";

export const roles = ["anchor", "color"];
// Hal sits on the left and Pip on the right.
export const sideOf = { anchor: 1, color: -1 };
export const facing = 0.34;
const aside = ["turn", "yaw", "cock", "tilt", "spin", "gazeX"];
const tau = Math.PI * 2;

const neutral = {
  spin: 0,
  rise: 0,
  recline: 0,
  lean: 0.04,
  turn: 0,
  tilt: 0,
  nod: 0,
  yaw: 0,
  cock: 0,
  lx: -0.5,
  ly: 1.66,
  lz: 0.8,
  rx: 0.5,
  ry: 1.66,
  rz: 0.8,
  lbend: -0.25,
  rbend: -0.25,
  kickL: 0,
  kickR: 0,
  tie: 0,
  flop: 0,
  shut: 0,
  happy: 0,
  wide: 0,
  gazeX: 0,
  gazeY: 0,
  brow: 0,
  quirk: 0,
  worry: 0,
  smile: 0.4,
  open: 0,
  width: 1,
};
const rest = {
  anchor: neutral,
  color: { ...neutral, lean: 0.08, smile: 0.9, lx: -0.46, rx: 0.56, brow: 0.2 },
};

// Faces that outlast a reaction. A paused frame, or a viewer who asked for
// less motion, sees these instead of the movement.
const moods = {
  pleased: { happy: 1, smile: 1.1, brow: 0.6 },
  thrilled: { happy: 1, smile: 1.5, open: 0.3, width: 1.2, brow: 1 },
  amused: { happy: 1, smile: 1.4, brow: 0.5, cock: 0.12 },
  appalled: {
    wide: 0.8,
    brow: 1.3,
    worry: 0.5,
    smile: -0.7,
    open: 0.28,
    width: 0.6,
  },
  pained: { shut: 1, worry: 0.7, smile: -0.9, nod: 0.16, brow: -0.2 },
  keen: { wide: 0.35, brow: 0.7, lean: 0.18, smile: 0.5 },
  bored: { shut: 0.55, smile: -0.3, cock: 0.16, brow: -0.3 },
};

const up = {
  lx: -1.1,
  ly: 3.26,
  lz: 0.1,
  rx: 1.1,
  ry: 3.26,
  rz: 0.1,
  lbend: 0,
  rbend: 0,
};
const half = {
  lx: -1.18,
  ly: 2.62,
  lz: 0.35,
  rx: 1.18,
  ry: 2.62,
  rz: 0.35,
  lbend: 0,
  rbend: 0,
};
const glee = { happy: 1, smile: 1.5, open: 1, width: 1.25, brow: 1 };
const face = { happy: 1, smile: 1.1, brow: 0.7 };
const apart = {
  lx: -0.62,
  ly: 2,
  lz: 0.72,
  rx: 0.62,
  ry: 2,
  rz: 0.72,
  lbend: 0,
  rbend: 0,
};
const joined = {
  lx: -0.15,
  ly: 2.02,
  lz: 0.78,
  rx: 0.15,
  ry: 2.02,
  rz: 0.78,
  lbend: 0,
  rbend: 0,
};
const belly = { lx: -0.34, ly: 1.5, lz: 0.52, rx: 0.34, ry: 1.46, rz: 0.52 };
// Only a bowed head brings the face within reach of the arm. Any other way the
// sleeve goes through the screen.
const palm = { rx: 0.18, ry: 2.5, rz: 0.92, rbend: -0.1 };
const chin = { rx: 0.56, ry: 2.02, rz: 0.86, rbend: 0.1 };
const taps = (from, n, low, high) =>
  Array.from({ length: n * 2 }, (_, i) => [
    from + i * 0.075,
    i % 2 ? low : high,
  ]);

// [share of the reaction, channels]. A channel eases between the moments that
// name it, starting at rest.
const scripts = {
  anchor: {
    nod: {
      ms: 1100,
      size: 1,
      mood: "pleased",
      keys: [
        [0.18, { nod: -0.1, brow: 0.5 }],
        [0.4, { nod: 0.32, smile: 0.9 }],
        [0.58, { nod: -0.1 }],
        [0.76, { nod: 0.26, brow: 0.5, smile: 0.9 }],
      ],
    },
    lean: {
      ms: 2300,
      size: 1,
      mood: "keen",
      keys: [
        [
          0.22,
          {
            lean: 0.4,
            nod: -0.2,
            yaw: 0.3,
            wide: 0.6,
            brow: 1,
            lz: 1,
            rz: 1,
            quirk: 0,
          },
        ],
        [0.5, { yaw: 0.36, quirk: 0.8 }],
        [
          0.74,
          {
            lean: 0.38,
            nod: -0.16,
            yaw: 0.3,
            wide: 0.4,
            brow: 0.9,
            lz: 1,
            rz: 1,
            quirk: 0.7,
          },
        ],
      ],
    },
    tap: {
      ms: 1700,
      size: 2,
      mood: "pleased",
      keys: [
        [0.16, { lean: 0.16, brow: 0.8, yaw: 0.2 }],
        ...taps(
          0.16,
          4,
          { ry: 1.64, rz: 0.92, rise: 0 },
          { ry: 2.02, rz: 0.86, rise: 0.035 },
        ),
        [
          0.82,
          { ry: 1.66, rz: 0.9, lean: 0.14, brow: 0.8, smile: 1.1, yaw: 0.1 },
        ],
      ],
    },
    tie: {
      ms: 2300,
      size: 1,
      mood: "bored",
      keys: [
        [
          0.22,
          {
            rx: 0.14,
            ry: 1.78,
            rz: 0.64,
            rbend: 0.1,
            nod: 0.06,
            gazeX: 0.05,
            smile: 0.1,
          },
        ],
        [0.36, { tie: 0.2, cock: 0.1, rx: 0.19 }],
        [0.5, { tie: -0.2, cock: -0.1, rx: 0.09 }],
        [0.64, { tie: 0.1, cock: 0.04, rx: 0.16, nod: -0.1, shut: 0.7 }],
        [0.78, { tie: 0, rx: 0.14, ry: 1.78, rz: 0.64, rbend: 0.1, shut: 0.2 }],
      ],
    },
    appalled: {
      ms: 2300,
      size: 2,
      mood: "appalled",
      keys: [
        [0.07, { nod: 0.08, shut: 0.8 }],
        [
          0.2,
          {
            recline: 0.34,
            rise: 0.07,
            nod: -0.12,
            shut: 0,
            wide: 1.2,
            brow: 1.9,
            worry: 0.7,
            smile: -0.8,
            open: 0.75,
            width: 0.62,
            yaw: 0.22,
            lx: -0.86,
            ly: 2.22,
            lz: 0.52,
            rx: 0.86,
            ry: 2.22,
            rz: 0.52,
            lbend: 0.5,
            rbend: 0.5,
          },
        ],
        [0.34, { yaw: 0.02, cock: 0.05 }],
        [0.46, { yaw: 0.3, cock: -0.05 }],
        [0.58, { yaw: 0.06, recline: 0.3, open: 0.55, ly: 2.1, ry: 2.1 }],
        [
          0.74,
          {
            wide: 0.9,
            brow: 1.5,
            worry: 0.7,
            smile: -0.8,
            open: 0.3,
            width: 0.62,
            lx: -0.8,
            rx: 0.8,
            lz: 0.6,
            rz: 0.6,
            lbend: 0.4,
            rbend: 0.4,
          },
        ],
      ],
    },
    clap: {
      ms: 2500,
      size: 3,
      mood: "pleased",
      keys: [
        [
          0.14,
          { ...apart, ...face, lean: -0.02, rise: 0.06, yaw: 0.2, nod: -0.06 },
        ],
        ...[0.2, 0.32, 0.44, 0.56, 0.68].map((t) => [t, joined]),
        ...[0.26, 0.38, 0.5, 0.62, 0.74].map((t) => [t, apart]),
        [0.8, { ...apart, ...face, rise: 0.04, yaw: 0.14, lean: 0, nod: 0.08 }],
      ],
    },
  },
  color: {
    perk: {
      ms: 1100,
      size: 1,
      mood: "keen",
      keys: [
        [
          0.2,
          {
            rise: 0.13,
            wide: 0.8,
            brow: 1.3,
            yaw: 0.3,
            nod: -0.1,
            flop: 0.6,
            smile: 1,
            open: 0.2,
          },
        ],
        [0.42, { rise: 0.05, flop: -0.4 }],
        [
          0.7,
          {
            rise: 0.06,
            wide: 0.6,
            brow: 1,
            yaw: 0.26,
            nod: -0.06,
            flop: 0.1,
            smile: 1.1,
          },
        ],
      ],
    },
    cheer: {
      ms: 2000,
      size: 2,
      mood: "thrilled",
      keys: [
        [0.08, { rise: -0.07, ly: 1.5, ry: 1.5, flop: -0.3 }],
        [
          0.24,
          {
            ...up,
            ...glee,
            rise: 0.24,
            nod: -0.16,
            lean: -0.06,
            tilt: 0.06,
            flop: 0.8,
            kickL: 0.5,
            kickR: 0.2,
          },
        ],
        [0.36, { ...half, rise: 0.04, tilt: -0.07, flop: -0.5 }],
        [
          0.48,
          { ...up, rise: 0.22, tilt: 0.07, flop: 0.8, kickL: 0.2, kickR: 0.5 },
        ],
        [0.6, { ...half, rise: 0.04, tilt: -0.07, flop: -0.5 }],
        [
          0.74,
          {
            ...up,
            ...glee,
            rise: 0.2,
            nod: -0.16,
            lean: -0.04,
            tilt: 0.05,
            flop: 0.6,
            kickL: 0.4,
            kickR: 0.2,
          },
        ],
      ],
    },
    spin: {
      ms: 3100,
      size: 3,
      mood: "thrilled",
      keys: [
        [
          0.1,
          {
            spin: -0.55,
            turn: -0.25,
            rise: -0.07,
            lx: -0.8,
            ly: 1.8,
            lz: 0.5,
            rx: 0.3,
            ry: 1.8,
            rz: 0.7,
            happy: 0,
            wide: 0.7,
            brow: 1.2,
            open: 0.4,
          },
        ],
        [
          0.26,
          {
            ...up,
            ...glee,
            wide: 0,
            turn: 0.1,
            rise: 0.12,
            recline: 0.12,
            kickL: 0.95,
            kickR: 0.8,
            flop: -0.8,
          },
        ],
        [
          0.64,
          {
            ...up,
            ...glee,
            turn: 0.05,
            rise: 0.14,
            recline: 0.12,
            kickL: 0.95,
            kickR: 0.95,
            flop: -0.8,
          },
        ],
        [
          0.74,
          {
            spin: tau * 2,
            flop: 0.9,
            tilt: 0.1,
            happy: 0,
            wide: 0.3,
            rise: 0,
            kickL: 0.2,
            kickR: 0.2,
            recline: 0,
          },
        ],
        [
          0.84,
          {
            ...half,
            tilt: -0.1,
            cock: -0.16,
            flop: -0.5,
            open: 0.5,
            smile: 1.4,
            width: 1.2,
            shut: 0.6,
            brow: 0.6,
          },
        ],
        [0.92, { cock: 0.12, flop: 0.2, tilt: 0.04 }],
      ],
    },
    laugh: {
      ms: 2700,
      size: 2,
      mood: "amused",
      keys: [
        [0.1, { nod: 0.16, shut: 0.3, ...belly }],
        [
          0.24,
          {
            ...belly,
            ...glee,
            recline: 0.62,
            nod: -0.34,
            kickL: 0.9,
            kickR: 0.1,
            flop: -0.8,
            shut: 0,
          },
        ],
        ...[0.32, 0.4, 0.48, 0.56, 0.64].map((t, i) => [
          t,
          i % 2
            ? {
                open: 1,
                rise: 0.05,
                nod: -0.36,
                kickL: 0.9,
                kickR: 0.1,
                flop: -0.9,
              }
            : {
                open: 0.42,
                rise: 0,
                nod: -0.24,
                kickL: 0.1,
                kickR: 0.9,
                flop: -0.5,
              },
        ]),
        [0.72, { ...belly, ...glee, recline: 0.5, nod: -0.2, open: 0.6 }],
        [
          0.88,
          {
            recline: 0,
            lean: 0.16,
            happy: 1,
            smile: 1.4,
            open: 0.2,
            brow: 0.6,
            nod: 0.06,
          },
        ],
      ],
    },
    facepalm: {
      ms: 2500,
      size: 1,
      mood: "pained",
      keys: [
        [0.1, { nod: -0.14, wide: 0.5, brow: 1, open: 0.3, smile: -0.4 }],
        [
          0.26,
          {
            ...palm,
            nod: 0.66,
            lean: 0,
            recline: 0.5,
            shut: 1,
            wide: 0,
            brow: -0.6,
            worry: 0.8,
            smile: -1,
            open: 0,
            flop: 0.9,
          },
        ],
        [0.4, { yaw: -0.1, flop: 0.3 }],
        [0.52, { yaw: 0.08 }],
        [0.64, { yaw: -0.08 }],
        [
          0.76,
          {
            ...palm,
            yaw: 0,
            nod: 0.64,
            lean: 0,
            recline: 0.5,
            shut: 1,
            brow: -0.6,
            worry: 0.8,
            smile: -1,
            flop: 0.4,
          },
        ],
      ],
    },
    slump: {
      ms: 3800,
      size: 1,
      mood: "bored",
      keys: [
        [
          0.18,
          {
            ...chin,
            lean: 0.24,
            cock: -0.2,
            nod: 0.1,
            shut: 0.55,
            smile: -0.5,
            flop: 0.5,
            brow: -0.4,
          },
        ],
        ...taps(0.3, 5, { ly: 1.64, lz: 0.94 }, { ly: 1.75, lz: 0.94 }),
        [0.7, { open: 0, shut: 0.6 }],
        [
          0.8,
          {
            ...chin,
            lean: 0.22,
            cock: -0.16,
            nod: 0,
            shut: 1,
            open: 0.8,
            smile: -0.4,
            width: 0.7,
            brow: 0.8,
            flop: 0.4,
            lz: 0.9,
          },
        ],
        [0.9, { open: 0.1, width: 1, shut: 0.5 }],
      ],
    },
  },
};

const ease = (t) => t * t * (3 - 2 * t);
function compile(role, { keys, ...about }) {
  const tracks = {};
  for (const [t, channels] of keys)
    for (const [name, value] of Object.entries(channels))
      (tracks[name] ??= [[0, rest[role][name]]]).push([t, value]);
  // End on the expression that stays behind, or at rest.
  const after = { ...rest[role], ...moods[about.mood] };
  for (const name in moods[about.mood])
    tracks[name] ??= [0, 0.8].map((t) => [t, rest[role][name]]);
  for (const [name, track] of Object.entries(tracks)) {
    track.sort((a, b) => a[0] - b[0]);
    // A spin ends on a whole turn, so it has nowhere to go back to.
    track.push([1, name === "spin" ? track.at(-1)[1] : after[name]]);
  }
  return { ...about, tracks };
}
export const reactions = Object.fromEntries(
  roles.map((role) => [
    role,
    Object.fromEntries(
      Object.entries(scripts[role]).map(([name, script]) => [
        name,
        compile(role, script),
      ]),
    ),
  ]),
);
function along(track, t) {
  const i = track.findIndex(([at]) => at >= t);
  if (i <= 0) return track[i ? track.length - 1 : 0][1];
  const [from, a] = track[i - 1],
    [to, b] = track[i];
  return a + (b - a) * ease((t - from) / (to - from || 1));
}

// A repeatable number from 0 to 1 for each beat of each host's own clock.
const chance = (n, salt) => {
  const x = Math.sin(n * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const gaze = {
  viewer: { yaw: -facing * 0.8, gazeX: -0.02 },
  play: { yaw: 0.24, nod: -0.13, gazeX: 0.07, gazeY: 0.05 },
  partner: { yaw: 0.5, gazeX: 0.09 },
};
function glance(role, s, { talking, listening }) {
  const beat = chance(Math.floor(s / 2.3), role === "anchor" ? 1 : 2);
  if (talking) return beat < 0.55 ? "viewer" : beat < 0.8 ? "play" : "partner";
  if (listening) return beat < 0.75 ? "partner" : "play";
  return beat < 0.7 ? "play" : beat < 0.88 ? "viewer" : "partner";
}

// `s` is a running clock in seconds and `level` the loudness of the voice.
export function poseOf(
  role,
  { s = 0, reaction, t = 0, mood, talking, listening, level = 0, calm } = {},
) {
  const p = { ...rest[role], ...moods[mood] };
  const add = (channels, k = 1) => {
    for (const name in channels) p[name] += channels[name] * k;
  };
  const wild = role === "color";
  if (calm) {
    add(gaze[talking ? "viewer" : listening ? "partner" : "play"]);
    if (talking) p.open = 0.45;
  } else {
    const tracks = reaction && reactions[role][reaction].tracks;
    const breath = Math.sin(s * (wild ? 2.3 : 1.6));
    const acting = tracks ? 0.25 : 1;
    add(gaze[glance(role, s, { talking, listening })], acting);
    add({ rise: 0.012 * breath, lean: 0.012 * breath });
    if (wild)
      add({ flop: 0.12 * Math.sin(s * 1.9), cock: 0.035 * Math.sin(s * 0.9) });
    if (talking) {
      const sway = Math.sin(s * (wild ? 5.2 : 2.6)),
        beat = Math.max(0, Math.sin(s * (wild ? 3.4 : 1.9)));
      add(
        { nod: 0.07 - level * 0.16, rise: level * 0.035, brow: level * 0.7 },
        acting,
      );
      if (wild)
        add(
          {
            cock: sway * 0.09,
            turn: sway * 0.07,
            flop: sway * 0.5,
            ly: beat * 0.62,
            lz: -beat * 0.16,
            lx: -beat * 0.26,
            ry: (1 - beat) * 0.34,
            rx: (1 - beat) * 0.16,
          },
          tracks ? 0 : 1,
        );
      else
        add(
          { turn: sway * 0.03, ry: beat * 0.34, rx: beat * 0.12, lean: 0.05 },
          tracks ? 0 : 1,
        );
    } else if (listening && !tracks) {
      const agree = Math.max(0, Math.sin(s * 1.3) - 0.7) / 0.3;
      add({ nod: agree * 0.13 * Math.sin(s * 8), cock: wild ? 0.12 : 0.04 });
    }
    // Breathing and glances carry on underneath.
    for (const name in tracks ?? {})
      p[name] += along(tracks[name], t) - rest[role][name];
    // Both eyes shut for a tenth of a second now and then, sometimes twice.
    const every = wild ? 3.1 : 4.3,
      blink = (s % every) - chance(Math.floor(s / every), 3) * (every - 0.6);
    if ((blink > 0 && blink < 0.11) || (wild && blink > 0.24 && blink < 0.34))
      p.shut = Math.max(p.shut, 1);
    // Speech takes the mouth over from whatever the face was doing.
    if (talking) {
      p.open = level;
      p.width = 0.8 + 0.35 * level;
      p.smile = Math.max(p.smile, 0.2) * (1 - level * 0.4);
    }
  }
  for (const name of aside) p[name] *= sideOf[role];
  return p;
}

// One performer: takes cues, remembers them and settles between poses.
const quick = new Set(["open", "width", "shut"]);
export function performer(model) {
  const { role } = model;
  let shown, last, act, mood, since, voice, listening;
  const over = (now) => !act || now - act.at >= act.ms;
  return {
    // Bigger plays interrupt smaller reactions, never the other way round.
    react(name, now, rate = 1) {
      const next = reactions[role][name];
      if (!over(now) && next.size <= act.size && (now - act.at) / act.ms < 0.7)
        return;
      act = { name, size: next.size, at: now, ms: next.ms / rate };
      mood = next.mood;
      since = now + act.ms;
    },
    // Drop what was going on and wear the face that suits this moment.
    settle(name, now) {
      act = undefined;
      mood = reactions[role][name]?.mood;
      since = now;
      shown = undefined;
    },
    // `level()` is the loudness right now. Nothing to say closes the mouth.
    speak(level) {
      voice = level;
    },
    listen(on) {
      listening = on;
    },
    busy: (now) => !over(now) || !!voice,
    // `hold` keeps a mood for as long as the frame stays up.
    pose(now, { calm = false, hold = false } = {}) {
      if (over(now)) act = undefined;
      if (!act && !hold && now - since > 4200) mood = undefined;
      const p = poseOf(role, {
        s: now / 1000,
        reaction: act?.name,
        t: act && (now - act.at) / act.ms,
        mood: act && !calm ? undefined : mood,
        talking: !!voice,
        listening,
        level: voice?.() ?? 0,
        calm,
      });
      const ms = now - last;
      last = now;
      if (shown && !calm && ms >= 0 && ms < 400) {
        // Unwind a finished spin by whole turns only.
        shown.spin += tau * Math.round((p.spin - shown.spin) / tau);
        for (const name in p) {
          const k = 1 - Math.exp(-ms / (quick.has(name) ? 22 : 50));
          p[name] = shown[name] + (p[name] - shown[name]) * k;
        }
      }
      shown = p;
      applyPose(model, p);
    },
  };
}
