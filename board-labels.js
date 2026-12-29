// Lay the badges and names over the board so they never cover each other.
// Works on projected positions only, so any camera can use it.
const beside = [
  [0, 0],
  [-0.48, 0],
  [0.48, 0],
  [-0.85, 0],
  [0.85, 0],
  [0, -1],
  [-0.48, -1],
  [0.48, -1],
  [0, -2],
  [0, -3],
];
const stacked = [
  [0, 0],
  [0, -1],
  [0, 1],
  [0, -2],
  [0, 2],
  [0, -3],
  [0, 3],
];
const fixed = [[0, 0]];
// In a crowd a label may go anywhere near its place, the nearest first.
const steps = [0, -0.5, 0.5, -1, 1, -1.5, 1.5, -2, 2];
const around = steps.flatMap((dx) =>
  [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5].map((dy) => [dx, dy]),
);
// How far, in pixels, a label goes out of its way to leave something in view,
// and how much nearer a new place has to be before it moves there.
const detour = 30,
  settled = 14;
const markerSize = 13;
// A close shot of a replay puts names on the two robots it is about. `name` is
// ready for markup.
export const nameTag = (id, name, named) =>
  named?.includes(id) ? `<b class="mp-name">${name}</b>` : "";
// The dot over a unit that something hides.
export function markerTag(parent, unit) {
  const el = document.createElement("i");
  el.style.width = el.style.height = markerSize + "px";
  el.className = "mp-covered" + (unit.a.team ? " side-" + unit.a.team : "");
  parent.append(el);
  return { el, unit, marker: true };
}

const clear = (used, { left, right, top, bottom }) =>
  !used.some(
    (box) =>
      top < box.bottom + 3 &&
      bottom > box.top - 3 &&
      left < box.right + 3 &&
      right > box.left - 3,
  );

// The free place that costs the least: near the anchor, and off what is worth
// seeing. A label keeps its place while the pieces under it move.
function nearestPlace(tag, spots, used, seen) {
  let best;
  for (const spot of spots) {
    if (!clear(used, spot.box)) continue;
    const cost =
      spot.far +
      detour * seen.filter((box) => !clear([box], spot.box)).length -
      (tag.trial === spot.trial ? settled : 0);
    if (!best || cost < best.cost) best = { ...spot, cost };
  }
  tag.trial = best?.trial;
  return best;
}

function placeLabel(tag, [x, y], w, h, used, crowd) {
  const { el, body } = tag;
  el.hidden =
    body?.visible === false || Math.abs(x) > 1.08 || Math.abs(y) > 1.08;
  if (el.hidden) return;
  // Reading a size forces layout, so measure each label only once.
  tag.size ??= [el.offsetWidth, el.offsetHeight];
  const [width, height] = tag.size;
  const anchorX = ((x + 1) * w) / 2 - width / 2;
  const anchorY = ((1 - y) * h) / 2 - height;
  const trials = crowd
    ? around
    : body
      ? beside
      : el.classList.contains("mp-landmark")
        ? fixed
        : stacked;
  const spots = trials.map(([dx, dy], trial) => {
    const left = Math.round(
      Math.max(0, Math.min(w - width, anchorX + dx * width)),
    );
    const top = Math.round(
      Math.max(0, Math.min(h - height, anchorY + dy * (height + 5))),
    );
    const box = { left, right: left + width, top, bottom: top + height };
    return { trial, box, far: Math.hypot(left - anchorX, top - anchorY) };
  });
  const place = crowd
    ? nearestPlace(tag, spots, used, body ? [] : crowd.seen)
    : spots.find(({ box }) => clear(used, box));
  if ((el.hidden = !place)) return;
  const { left, top } = place.box;
  used.push(place.box);
  el.style.transform = `translate(${left}px,${top}px)`;
  // Keep displaced labels connected to the person in a crowd, and the name of a
  // spot to its floor.
  if (body) lead(el, anchorX - left, anchorY - top + 6);
  else if (tag.ground) {
    const [gx, gy] = tag.ground();
    const over = ((1 - gy) * h) / 2 < top + height / 2;
    el.style.setProperty("--from", over ? "0%" : "100%");
    if (place.far < 1) return lead(el, 0, 0);
    lead(
      el,
      ((gx + 1) * w) / 2 - left - width / 2,
      ((1 - gy) * h) / 2 - top - (over ? 0 : height),
    );
  }
}
function lead(el, dx, dy) {
  const line = Math.hypot(dx, dy);
  el.style.setProperty("--leader", line > 13 ? line + "px" : "0px");
  el.style.setProperty("--angle", Math.atan2(dy, dx) + "rad");
}

function placeMarker(el, [x, y], w, h, used, letters) {
  const left = ((x + 1) * w) / 2 - markerSize / 2,
    top = ((1 - y) * h) / 2 - markerSize / 2;
  const box = { left, top, right: left + markerSize, bottom: top + markerSize };
  if ((el.hidden = !clear(letters, box))) return;
  el.style.transform = `translate(${left}px,${top}px)`;
  used.push(box);
}

// `anchor` gives the picture position of a tag from -1 to 1, or nothing for a
// marker that is not needed. Markers come first in the list and stay put, so
// labels make room for them. `letters` are boxes in the picture that belong to
// the effects: a label finds a place beside them or stays away. On a board with
// a `crowd`, labels look further for a place. They keep off the buttons in
// `crowd.taken`, and the names of places go around what is in `crowd.seen`.
export function placeLabels(tags, w, h, letters, anchor, crowd) {
  const used = [...letters, ...(crowd?.taken ?? [])];
  for (const tag of tags) {
    const at = anchor(tag);
    if (!tag.marker) placeLabel(tag, at, w, h, used, crowd);
    else if (!(tag.el.hidden = !at))
      placeMarker(tag.el, at, w, h, used, letters);
  }
}

// The letters of a play are too big to hide. Each word goes inside the free
// part of the picture, and one that would lie on another goes to the nearest
// place beside it. `free` is the share taken at each edge. `words` come in the
// order they appeared and remember their `side`, so a moving camera doesn't
// make them jump. `taken` are the corners something else has, as shares of the
// picture. Returns how far each one moves, and the space it takes there.
const whole = { left: 0.02, right: 0.02, top: 0.03, bottom: 0.03, taken: [] };
const overlap = (a, b) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
export function placeWords(words, w, h, areas) {
  const free = { ...whole, ...areas };
  const used = free.taken.map(({ left, right, top, bottom }) => {
    return {
      left: left * w,
      right: right * w,
      top: top * h,
      bottom: bottom * h,
    };
  });
  return words.map((word) => {
    const { left, right, top, bottom } = word.box;
    const [wide, tall] = [right - left, bottom - top];
    // Room enough that two words don't read as one.
    const near = 6 + tall * 0.12;
    const into = (at, size, from, to) =>
      Math.max(from, Math.min(to - size, at));
    const columns = [
      left,
      ...used.flatMap((b) => [b.left - wide - near, b.right + near]),
    ].map((x) => into(x, wide, free.left * w, (1 - free.right) * w));
    const lines = [
      top,
      ...used.flatMap((b) => [b.top - tall - near, b.bottom + near]),
    ].map((y) => into(y, tall, free.top * h, (1 - free.bottom) * h));
    const places = columns.flatMap((x, i) =>
      lines.map((y, j) => {
        const box = { left: x, right: x + wide, top: y, bottom: y + tall };
        const by = near - 1;
        const roomy = {
          ...{ left: x - by, right: box.right + by },
          ...{ top: y - by, bottom: box.bottom + by },
        };
        return {
          side: i + "/" + j,
          box,
          far: Math.hypot(x - left, y - top),
          on: used.reduce((n, b) => n + overlap(roomy, b), 0),
        };
      }),
    );
    // In a crowd without room for everybody, cover as little as possible.
    const least = Math.min(...places.map((p) => p.on));
    const open = places
      .filter((p) => p.on === least)
      .sort((a, b) => a.far - b.far);
    const { side, box } = open.find((p) => p.side === word.side) ?? open[0];
    word.side = side;
    used.push(box);
    return [box.left - left, box.top - top, box];
  });
}
