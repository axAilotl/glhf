import { isCoop } from "./modes/scenarios.js";
// 1920x1080 ESPN-style 2D broadcast graphics package for Parcel Center,
// adapted directly from the GLHF Parcel Center video (art.js & overlays.js).
export const W = 1920;
export const H = 1080;

export const COLORS = {
  black: "#060e20",
  night: "#101934",
  white: "#fffef5",
  red: "#ff5326",
  yellow: "#e2ff4d",
  blue: "#1436ff",
  sky: "#52dfff",
  purple: "#9751ff",
  teamBlue: "#095cec",
  teamRed: "#e7401c",
};

export const cl = (x) => Math.max(0, Math.min(1, x));
export const ease = (x) => 1 - (1 - cl(x)) ** 3;
export const sm = (x) => {
  const v = cl(x);
  return v * v * (3 - 2 * v);
};

function fontSpec(size, kind = "race") {
  if (kind === "bold") return `700 ${size}px "Barlow Condensed", sans-serif`;
  if (kind === "plain") return `700 ${size}px Barlow, sans-serif`;
  if (kind === "mono") return `500 ${size}px "IBM Plex Mono", monospace`;
  return `italic 900 ${size}px "Barlow Condensed", sans-serif`;
}

export function box(c, x, y, w, h, k) {
  c.fillStyle = k;
  c.fillRect(x, y, w, h);
}

export function slab(c, x, y, w, h, k, s = 0.21) {
  c.fillStyle = k;
  c.beginPath();
  c.moveTo(x + h * s, y);
  c.lineTo(x + w + h * s, y);
  c.lineTo(x + w, y + h);
  c.lineTo(x, y + h);
  c.closePath();
  c.fill();
}

export function line(c, x, y, X, Y, w, k) {
  c.strokeStyle = k;
  c.lineWidth = w;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(X, Y);
  c.stroke();
}

export function text(
  c,
  str,
  x,
  y,
  size,
  k = COLORS.white,
  align = "left",
  font = "race",
  max = 3000,
) {
  c.fillStyle = k;
  c.textAlign = align;
  c.font = fontSpec(size, font);
  c.textBaseline = "alphabetic";
  c.fillText(str, x, y, max);
}

export function center(c, x, y, s = 1, angle = 0) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.scale(s, s);
}

export function glow(c, x, y, r, col, k) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, col);
  g.addColorStop(1, k || "transparent");
  box(c, x - r, y - r, 2 * r, 2 * r, g);
}

export function vignette(c) {
  const v = c.createRadialGradient(960, 514, 407, 960, 514, 1115);
  v.addColorStop(0, "#01082700");
  v.addColorStop(1, "#02062385");
  box(c, 0, 0, W, H, v);
}

let dotPattern;
function dots(c) {
  if (dotPattern) return dotPattern;
  const tile = document.createElement("canvas");
  tile.width = 8;
  tile.height = 8;
  const g = tile.getContext("2d");
  g.fillStyle = "#ffffff33";
  g.beginPath();
  g.arc(3, 3, 1.35, 0, Math.PI * 2);
  g.fill();
  dotPattern = c.createPattern(tile, "repeat");
  return dotPattern;
}

export function backdrop(c, t, pan = 0) {
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#081635");
  g.addColorStop(0.5, "#163da6");
  g.addColorStop(1, "#0a1031");
  box(c, 0, 0, W, H, g);
  c.save();
  c.translate(pan, 0);
  for (let j = 0; j < 2; j++) {
    c.save();
    if (j) {
      c.translate(W, 0);
      c.scale(-1, 1);
    }
    const dx = Math.sin(t * 0.92) * 54;
    slab(c, 100 + dx, -210, 360, 1340, "#080f345a", 0.45);
    slab(c, 65 + dx, -210, 12, 1340, "#80caff44", 0.45);
    slab(c, 0 + dx, -210, 42, 1340, "#2861ffc7", 0.45);
    slab(c, 81 + dx, -210, 6, 1340, "#6995fa7f", 0.45);
    for (let i = 0; i < 8; i++)
      slab(c, 511 + dx + i * 24, -210, 6, 1340, "#83afff12", 0.45);
    glow(c, 215 + 120 * Math.cos(t), 350, 720, "#235affcf");
    line(c, -280, 737, 950, 654, 14, "#88caff75");
    line(c, -280, 742, 970, 659, 5, "#fffcff");
    c.restore();
  }
  c.restore();
  for (let i = -5; i < 13; i++) {
    const x = i * 215 + pan * 0.4;
    line(c, x, 0, x, H, 6, "#060e2890");
    line(c, x + 4, 0, x + 4, H, 1, "#76adffa9");
  }
  box(c, 0, 0, W, H, dots(c));
  box(c, 0, 0, W, 33, "#050c21");
  for (let i = 0; i < 15; i++) {
    const x = 76 + i * 129;
    const rr = 80 + 60 * (1 + Math.sin(3 * t + i));
    glow(c, x, 25, rr, "#5cdaffa1");
    box(c, x - 41, 20, 82, 8, "#d8ffff");
  }
  glow(c, 960, 918, 1000, "#247dec74");
  vignette(c);
}

export function network(c, x = 1615, y = 62, s = 1) {
  center(c, x, y, s);
  slab(c, -12, 0, 231, 60, COLORS.black);
  slab(c, -18, 0, 8, 60, COLORS.red);
  text(c, "GLHF", 10, 47, 53, COLORS.white);
  text(c, "SPORTS", 111, 44, 34, COLORS.yellow);
  c.restore();
}

export function logo(c, x, y, s = 1, rails = true) {
  center(c, x, y, s, -0.055);
  if (rails)
    for (let i = 0; i < 3; i++)
      slab(c, -248 + i * 14, -5, 8, 38, COLORS.yellow);
  slab(c, -185, -71, 371, 105, COLORS.black);
  text(c, "PARCEL", 0, 10, 118, COLORS.white, "center");
  slab(c, -182, 27, 342, 98, COLORS.red);
  text(c, "CENTER", 0, 107, 110, COLORS.white, "center");
  if (rails)
    for (let i = 0; i < 3; i++) slab(c, 199 + i * 14, 35, 8, 38, COLORS.yellow);
  c.restore();
}

export function micro(c, x, y, w, label, k = COLORS.yellow) {
  slab(c, x, y, w, 45, k);
  text(
    c,
    label,
    x + w / 2 + 3,
    y + 32,
    26,
    COLORS.black,
    "center",
    "mono",
    w - 21,
  );
}

export function banner(
  c,
  progress,
  top,
  main,
  k = COLORS.yellow,
  x = 78,
  y = 742,
) {
  const a = cl(progress);
  if (a <= 0.001) return;
  center(c, x - (1 - a) * 860, y);
  c.font = fontSpec(76, "race");
  const w = Math.min(1240, Math.max(380, c.measureText(main).width + 92));
  slab(c, 4, 51, w, 106, "#00000044");
  slab(c, -8, 45, w, 106, COLORS.black);
  slab(c, -18, 45, 10, 106, k);
  text(c, main, 29, 126, 76, COLORS.white, "left", "race", w - 58);
  c.font = fontSpec(26, "mono");
  const tw = Math.min(w - 20, Math.max(210, c.measureText(top).width + 44));
  micro(c, 15, 0, tw, top, k);
  c.restore();
}

// The middle of the letters of a play on a robot at `x`, `y`: beside it, inside
// the picture and under the score.
export function sparkSpot([x, y], wide) {
  const aside = 150 + wide / 2;
  const room = wide / 2 + 40;
  const across = clampX(x + aside <= W - room ? x + aside : x - aside, room);
  const under = across - room < scoreBox.right * W ? scoreBox.bottom * H : 0;
  return [across, clampY(Math.max(under + 110, y + 30), 180)];
}

export function spark(c, age, pt, str, k = COLORS.yellow) {
  if (age < 0 || age > 1.15) return;
  const alpha = cl((1.15 - age) * 4.5);
  c.save();
  c.globalAlpha = alpha;
  c.font = fontSpec(86, "race");
  const w = Math.min(820, Math.max(300, c.measureText(str).width + 110));
  const [x, y] = sparkSpot(pt, w);
  center(c, x, y, 1 + 0.65 * (1 - ease(age * 5.5)), -0.085);
  slab(c, -w / 2, -52, w, 108, COLORS.black);
  slab(c, -w / 2, -64, w, 108, k);
  text(c, str, 0, 22, 86, COLORS.black, "center", "race", w - 42);
  c.restore();
  c.restore();
}

function clampX(x, pad) {
  return Math.max(pad, Math.min(W - pad, x));
}
function clampY(y, pad) {
  return Math.max(pad, Math.min(H - pad, y));
}

export function opener(c, t, dayLabel = "") {
  const k = cl(t / 1.05);
  c.save();
  c.translate(-2500 * sm((k - 0.72) / 0.28), 0);
  slab(c, -365, 0, 2350, 1080, COLORS.blue, 0.3);
  slab(c, 1985, 0, 81, 1080, COLORS.red, 0.3);
  slab(c, 2094, 0, 37, 1080, COLORS.yellow, 0.3);
  for (let j = 0; j < 7; j++) {
    const x = -192 + ((t * 1320 + j * 388) % 2500);
    slab(c, x, -20, 104, 1200, "#000c633a", 0.44);
  }
  glow(c, 960, 510, 822, "#43c9ffab");
  logo(c, 960, 466, 2.65 + 0.14 * k + 0.42 * (1 - ease(k * 3.1)));
  network(c, 803, 126, 1.36);
  if (dayLabel) {
    center(c, 960, 825, 1, -0.03);
    const label = dayLabel + "  ·  AGENT ARENA";
    c.font = fontSpec(34, "mono");
    const w = Math.max(420, c.measureText(label).width + 72);
    slab(c, -w / 2, -34, w, 66, COLORS.black);
    slab(c, -w / 2 - 12, -34, 12, 66, COLORS.yellow);
    text(c, label, 0, 11, 34, COLORS.yellow, "center", "mono", w - 40);
    c.restore();
  }
  c.restore();
}

export function wipe(c, k, replay = false) {
  if (k <= 0 || k >= 1) return;
  center(c, 960, 540, 1, 0);
  const pos = (k * 2 - 1) * (replay ? 2960 : 2460);
  slab(c, pos - 1380, -700, 2360, 1400, COLORS.black, 0.28);
  slab(c, pos - 1320, -700, 2170, 1400, COLORS.red, 0.28);
  slab(c, pos - 1456, -700, 56, 1400, COLORS.yellow, 0.28);
  slab(c, pos + 1034, -700, 72, 1400, COLORS.white, 0.28);
  if (replay) {
    const x = (k * 2 - 1) ** 3 * 3440;
    slab(c, x - 2080, -700, 3720, 1400, COLORS.blue, 0.3);
    center(c, x, 0, 1, -0.061);
    slab(c, -700, -144, 1330, 282, COLORS.black);
    text(c, "INSTANT", -29, 68, 189, COLORS.white, "right", "race", 572);
    text(c, "REPLAY", 18, 68, 189, COLORS.yellow, "left", "race", 528);
    for (let i = 0; i < 3; i++) {
      slab(c, -861 + i * 54, -65, 30, 148, COLORS.white);
      slab(c, 712 + i * 54, -65, 30, 148, COLORS.red);
    }
    c.restore();
  }
  c.restore();
}

// A point is paid at the bell, and the frame after it is in the next round.
export const roundShown = (segment, frame) =>
  frame?.lastEvent?.round ?? frame?.round ?? segment.round;

export function scoreBug(
  c,
  segment,
  frame,
  isReplay = false,
  scorePulse = 0,
  badgeLabel = null,
) {
  const modeShort =
    segment.mode === "hill"
      ? "HILL"
      : segment.mode === "ctf"
        ? "PARCEL"
        : segment.mode === "dom"
          ? "DOM"
          : ({ flights: "FLIGHTS", drill: "FIRE DRILL", overtime: "OVERTIME" }[
              segment.mode
            ] ?? "LAST BUS");
  const round = roundShown(segment, frame);

  if (isCoop(segment.mode)) {
    const drill = segment.mode === "drill",
      overtime = segment.mode === "overtime";
    const progress = drill
      ? (frame?.mission?.charge ?? segment.progress)
      : overtime
        ? (frame?.mission?.cleared ?? segment.progress)
        : (frame?.aboard ?? segment.aboard);
    center(c, 80, 57);
    slab(c, -11, 0, 385, 76, COLORS.black);
    slab(c, -18, 0, 10, 76, COLORS.yellow);
    text(
      c,
      drill ? "HVAC" : overtime ? "WAVES" : "ABOARD",
      24,
      54,
      48,
      COLORS.white,
      "left",
      "bold",
    );
    text(
      c,
      `${progress ?? 0}/${drill ? 3 : overtime ? 5 : 4}`,
      344,
      58,
      58 + Math.sin(cl(scorePulse) * Math.PI) * 16,
      COLORS.yellow,
      "right",
      "race",
    );
    micro(c, -12, 76, 260, `${modeShort}  /  R${round}`, COLORS.white);
    if (isReplay) micro(c, 252, 76, 178, "REPLAY", COLORS.yellow);
    else if (badgeLabel) micro(c, 252, 76, 195, badgeLabel, COLORS.sky);
    c.restore();
    return;
  }

  const scoreA = frame?.score?.A ?? segment.teams.A.scoreAfter;
  const scoreB = frame?.score?.B ?? segment.teams.B.scoreAfter;
  const changedA = scoreA !== segment.teams.A.scoreBefore;
  const changedB = scoreB !== segment.teams.B.scoreBefore;
  const pulse = Math.sin(cl(scorePulse) * Math.PI) * 18;

  center(c, 80, 57);
  slab(c, -11, 0, 555, 79, COLORS.black);
  slab(c, -4, 0, 178, 79, COLORS.teamBlue);
  slab(c, 278, 0, 178, 79, COLORS.teamRed);
  text(c, "TEAM A", 93, 57, 52, COLORS.white, "center", "race", 156);
  text(c, "TEAM B", 375, 57, 52, COLORS.white, "center", "race", 156);
  text(
    c,
    String(scoreA),
    226,
    62,
    62 + (changedA ? pulse : 0),
    changedA && scorePulse > 0 ? COLORS.yellow : COLORS.white,
    "center",
  );
  text(
    c,
    String(scoreB),
    501,
    62,
    62 + (changedB ? pulse : 0),
    changedB && scorePulse > 0 ? COLORS.yellow : COLORS.white,
    "center",
  );
  micro(c, -12, 79, 323, `${modeShort}  /  ROUND ${round}`, COLORS.white);
  if (isReplay) {
    micro(c, 314, 79, 200, "REPLAY", COLORS.yellow);
  } else if (badgeLabel) {
    micro(c, 314, 79, 200, badgeLabel, COLORS.sky);
  } else if (frame?.phase === "ended") {
    micro(c, 314, 79, 200, "FINAL", COLORS.yellow);
  } else if (scoreA === scoreB && scoreA > 0) {
    micro(c, 314, 79, 200, "TIED", COLORS.yellow);
  }
  c.restore();
}

// The corner of the picture the score has, as shares of it.
export const scoreBox = { left: 0, right: 0.35, top: 0, bottom: 0.18 };

// Where the name of a robot at `x`, `y` goes: over it, inside the picture and
// clear of the score, the countdown's number and the network's mark. Without
// that room it has no tag, nor has a robot outside the picture. The quote
// names it.
export function tagSpot([x, y], wide) {
  if (x < 0 || x > W || y > H) return null;
  let left = Math.max(30, Math.min(W - 30 - wide, x - 103));
  let top = Math.max(60, y - 154);
  if (left < scoreBox.right * W) top = Math.max(top, scoreBox.bottom * H);
  if (left < 300 && top < 410) left = 300;
  if (top < 135) left = Math.min(left, 1580 - wide);
  return y - top < 90 ? null : [left, top];
}

export function playerCallout(c, pt, seat, name, team, alpha) {
  if (!pt || alpha <= 0.01) return;
  const label = (name || seat).toUpperCase();
  c.font = fontSpec(42, "race");
  const nameW = Math.min(340, Math.max(190, c.measureText(label).width + 44));
  const spot = tagSpot(pt, 85 + nameW);
  if (!spot) return;
  const [left, top] = spot;
  const foot = Math.max(left + 20, Math.min(left + 60 + nameW, pt[0] + 35));
  c.save();
  c.globalAlpha = cl(alpha);
  line(c, pt[0], pt[1] - 9, foot, top + 49, 5, COLORS.black);
  line(c, pt[0], pt[1] - 12, foot, top + 49, 2, COLORS.white);
  center(c, left + 103, top + 154);
  slab(c, -103, -154, 72 + nameW, 60, COLORS.black);
  text(
    c,
    label,
    -20 + nameW / 2,
    -109,
    42,
    COLORS.white,
    "center",
    "race",
    nameW - 22,
  );
  slab(c, -103, -154, 68, 60, team === "A" ? COLORS.teamBlue : COLORS.teamRed);
  text(c, seat, -63, -110, 36, COLORS.white, "center");
  c.restore();
  c.restore();
}

export function telestrate(c, points, progress, alpha = 1) {
  if (!points?.length || alpha <= 0.01) return;
  for (const [j, pt] of points.entries()) {
    if (!pt) continue;
    const k = cl((progress - j * 0.16) / 0.32);
    if (k <= 0) continue;
    const [u, v] = pt;
    c.save();
    c.globalAlpha = cl(alpha);
    for (const [r, col] of [
      [17, "#101128dd"],
      [10, COLORS.yellow],
    ]) {
      c.strokeStyle = col;
      c.lineCap = "round";
      c.lineWidth = r;
      c.beginPath();
      c.ellipse(u, v, 118, 108, -0.32, -0.93, -0.93 + k * 6.66);
      c.stroke();
    }
    c.restore();
  }
}

export function statCard(c, enterProgress, stampProgress, card) {
  if (!card) return;
  const a = ease(enterProgress);
  if (a <= 0.001) return;
  center(c, 426, 488, 1, -0.055 + (1 - a) * 0.14);
  c.translate(0, (1 - a) * 900);
  c.shadowColor = "#00000066";
  c.shadowBlur = 30;
  box(c, -283, -270, 566, 540, COLORS.white);
  c.shadowBlur = 0;
  for (let n = 0; n < 26; n++)
    slab(c, -283 + n * 22, 268, 14, 10, COLORS.white);
  text(c, card.title, 0, -186, 46, COLORS.black, "center", "bold", 510);
  text(c, card.subtitle, 0, -138, 25, "#33405c", "center", "mono", 510);
  line(c, -234, -108, 234, -108, 4, COLORS.black);

  const rows = card.rows.slice(0, 4);
  const stepY = rows.length <= 3 ? 58 : 48;
  for (const [i, [label, val]] of rows.entries()) {
    const y = -52 + i * stepY;
    text(c, val, 224, y, 27, COLORS.black, "right", "mono", 230);
    // The name has the room that its number leaves.
    const room = 433 - Math.min(230, c.measureText(val).width);
    text(c, label, -229, y, 25, COLORS.black, "left", "mono", room);
  }
  const bottomLine = -52 + rows.length * stepY - 12;
  line(c, -234, bottomLine, 234, bottomLine, 4, COLORS.black);

  const d = ease(stampProgress);
  if (d > 0 && card.stamp) {
    center(c, 0, 174, 1 + 0.3 * (1 - d), -0.018);
    box(c, -236, -58, 472, 118, card.stamp.color || COLORS.red);
    text(c, card.stamp.text, 0, 32, 74, COLORS.white, "center", "race", 438);
    c.restore();
  }
  c.restore();
}

export function commsBubble(c, comm, progress, clock = 0, level = 0.5) {
  if (!comm?.text) return;
  const a = cl(progress);
  if (a <= 0.01) return;

  const teamColor = comm.team === "A" ? COLORS.teamBlue : COLORS.teamRed;
  const badgeColor = comm.channel === "All" ? COLORS.yellow : COLORS.sky;
  const chanLabel =
    comm.channel === "All" ? "MIC'D UP  ·  ALL CHAT" : "TEAM RADIO";
  const speakerLabel = `${comm.seat} · ${(comm.name || comm.seat).toUpperCase()}`;

  c.save();
  c.font = fontSpec(34, "plain");
  const maxW = 920;
  const quote = `“${comm.text}”`;
  const words = quote.split(/\s+/);
  const lines = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? cur + " " + w : w;
    if (c.measureText(next).width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  const shown = lines.slice(0, 2);
  const textW = Math.max(...shown.map((l) => c.measureText(l).width));
  const boxW = Math.min(1040, Math.max(480, textW + 108));
  const boxH = shown.length === 1 ? 94 : 136;

  center(c, 82 - (1 - a) * 760, 742 - (shown.length === 2 ? 32 : 0));

  // Main slanted radio card
  slab(c, 4, 48, boxW, boxH, "#00000052", 0.14);
  slab(c, -8, 42, boxW, boxH, "rgba(6, 14, 32, 0.94)", 0.14);
  slab(c, -18, 42, 12, boxH, teamColor, 0.14);

  // Top tag: channel + speaker name
  c.font = fontSpec(22, "mono");
  const tagText = `${chanLabel}  /  ${speakerLabel}`;
  const tagW = Math.min(
    boxW - 12,
    Math.max(290, c.measureText(tagText).width + 54),
  );
  slab(c, 12, 0, tagW, 42, badgeColor, 0.18);
  text(c, tagText, 30, 29, 22, COLORS.black, "left", "mono", tagW - 34);

  // Animated audio equalizer bars on the left of the quote
  const eqBaseY = 42 + boxH / 2 + 16;
  for (let i = 0; i < 4; i++) {
    const wave =
      0.28 +
      0.72 * Math.abs(Math.sin(clock * 14 + i * 1.45)) * Math.max(0.35, level);
    const barH = 10 + wave * 30;
    box(c, 22 + i * 11, eqBaseY - barH, 6, barH, badgeColor);
  }

  for (const [i, lineStr] of shown.entries()) {
    text(
      c,
      lineStr,
      78,
      42 + 44 + i * 44,
      34,
      COLORS.white,
      "left",
      "plain",
      boxW - 102,
    );
  }
  c.restore();
  c.restore();
}

export function captionBar(c, host, textStr) {
  if (!textStr) return;
  const isHal = host === "anchor";
  const speaker = isHal ? "HAL HERTZ" : "PIP SPARKS";
  const accent = isHal ? COLORS.sky : COLORS.yellow;

  c.save();
  c.font = fontSpec(34, "plain");
  const maxLineW = 1320;
  const words = textStr.split(/\s+/);
  const lines = [];
  let current = "";
  for (const word of words) {
    const next = current ? current + " " + word : word;
    if (c.measureText(next).width > maxLineW && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  const shown = lines.slice(0, 2);

  const lineH = 44;
  const padX = 36;
  const padY = 18;
  const pillW = 190;
  const textW = Math.max(...shown.map((l) => c.measureText(l).width));
  const boxW = Math.min(1680, Math.max(540, pillW + textW + padX * 2 + 24));
  const boxH = shown.length * lineH + padY * 2;
  const x = (W - boxW) / 2;
  const y = H - boxH - 32;

  c.fillStyle = "rgba(6, 14, 32, 0.88)";
  c.fillRect(x, y, boxW, boxH);
  c.fillStyle = accent;
  c.fillRect(x, y, 10, boxH);

  slab(c, x + 22, y + 14, 166, 36, accent, 0.16);
  text(c, speaker, x + 107, y + 40, 21, COLORS.black, "center", "mono", 154);

  for (const [i, lineStr] of shown.entries()) {
    text(
      c,
      lineStr,
      x + 214,
      y + padY + 32 + i * lineH,
      34,
      COLORS.white,
      "left",
      "plain",
      boxW - 236,
    );
  }
  c.restore();
}

export function slate(c, t, markImg, dayLabel = "", count = 0) {
  const u = cl(t / 2.6);
  backdrop(c, t + 10);
  glow(c, 960, 538, 790, "#2188ff99");
  center(c, 960, 476, 1 + 0.08 * (1 - ease(u * 5)) + 0.032 * u, -0.027);
  for (let j = 0; j < 2; j++) {
    c.save();
    c.scale(j ? -1 : 1, 1);
    for (let i = 0; i < 3; i++)
      slab(
        c,
        576 + i * 53,
        -143,
        31,
        243,
        [COLORS.white, COLORS.red, COLORS.yellow][i],
      );
    c.restore();
  }
  if (markImg?.complete && markImg.naturalWidth) {
    c.drawImage(markImg, -570, -232, 334, 334);
  }
  text(c, "GLHF", 151, 106, 440, COLORS.white, "center", "race", 731);
  slab(c, -485, 164, 944, 101, COLORS.black);
  text(c, "GOOD LUCK, HAVE FUN", 0, 240, 87, COLORS.white, "center");
  c.restore();
  const sub = dayLabel
    ? `PARCEL CENTER  ·  ${dayLabel}${count ? `  ·  ${count} PLAY${count === 1 ? "" : "S"}` : ""}`
    : "PARCEL CENTER  ·  glhf.cgic.ai";
  text(c, sub, 960, 895, 52, COLORS.yellow, "center", "mono", 1600);
}
