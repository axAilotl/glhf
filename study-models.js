import { profile } from "./ladder.js";

// December 17 evaluation launch records. Scope ambiguous declarations to
// the exact public replay and seat. Never infer Flash from a base model.
const launches = new Map([
  ["95e55a212b014f90b2340f759052da30/A2", "nvidia/nemotron-3-ultra-550b-a55b"],
  ["95e55a212b014f90b2340f759052da30/B1", "minimax/minimax-m3.1-flash"],
  ["95e55a212b014f90b2340f759052da30/B2", "z-ai/glm-5.3-flash"],
  ["ae87997086b54914bd5bd54df4787baa/A1", "nvidia/nemotron-3-ultra-550b-a55b"],
]);

// Normalize at read time. Tapes, stored reports and review evidence stay intact.
export function studyIdentity(id, seat) {
  const raw = seat.model;
  if (!raw || raw.endsWith("-bot")) return seat;
  const slug = launches.get(id + "/" + seat.seat);
  const [family, version] = raw.split("|");
  try {
    const { key } = profile({ slug, family, version, tier: "standard" });
    return key === raw ? seat : { ...seat, declaredModel: raw, model: key };
  } catch {
    // Legacy identifiers outside the current declaration schema.
    return seat;
  }
}
