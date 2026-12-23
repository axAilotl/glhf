// Cloudflare names every deployed Worker version. Public, so a report or an
// evaluation can say which build answered. Absent where nothing was deployed.
export function buildInfo(env) {
  const { id, tag, timestamp } = env.VERSION ?? {};
  return id
    ? { id, ...(tag && { tag }), ...(timestamp && { deployed: timestamp }) }
    : undefined;
}

// Which turn data and tools players have. Results from different versions
// measure different things, so a match keeps the number it was launched with in
// its room, replay and study record. Nothing stored means 1. Raise it when the
// turn data or tools change, and list the change in public/guide/runners.md.
export const interfaceVersion = 2;
