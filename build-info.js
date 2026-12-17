// Cloudflare names every deployed Worker version. Public, so a report or an
// evaluation can say which build answered. Absent where nothing was deployed.
export function buildInfo(env) {
  const { id, tag, timestamp } = env.VERSION ?? {};
  return id
    ? { id, ...(tag && { tag }), ...(timestamp && { deployed: timestamp }) }
    : undefined;
}
