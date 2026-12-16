// activeSeat may have advanced to another deck on the last move of a turn.
// A replay shows the action that just happened, including the landing tile.
export function playPoint(frame, leadIn = false) {
  const e = leadIn ? null : frame.lastEvent;
  const actor = frame.seats.find((s) => s.id === (e?.seat ?? frame.activeSeat));
  return e?.to ?? actor?.pos ?? e?.from ?? e?.target;
}

// A short easing orbit on the opening shot only. Any manual interaction,
// seek, pause or cut should immediately leave the viewer in charge.
export function cameraSweep(rotate) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const start = performance.now();
  let frame,
    last = 0;
  function tick(now) {
    const t = Math.min(1, Math.max(0, (now - start) / 2700));
    const angle = 0.36 * t * (2 - t);
    if (angle > last) rotate(angle - last);
    last = angle;
    if (t < 1) frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}
