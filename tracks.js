// The soundtrack. A track shares its id with the map theme it belongs to. The
// warehouse track plays anywhere without one. Scores for the rest live in
// soundtrack/. `seconds` is the length of their loop. Each file carries a
// little extra music at both ends, so no decoder's padding is ever heard.
export const LEAD = 0.25;
const loop = (title, seconds) => ({ title, seconds });
export const tracks = {
  warehouse: { title: "Unauthorized Overtime" },
  server: loop("Uptime Anxiety", 68.57),
  diner: loop("Extra Pickles", 83.47667),
  desert: loop("No Forwarding Address", 81.70333),
  office: loop("Reply All", 64),
  city: loop("Double Parked", 78.14),
  cyberpunk: loop("Terms and Conditions", 75),
  space: loop("Signature Required in Orbit", 82.28667),
  forest: loop("Leave It at the Trailhead", 80),
  lab: loop("Handle With Gloves", 72.72667),
  factory: loop("Quota", 76.8),
  airport: loop("Final Boarding Call", 72.45333),
};
export const trackFor = (theme) =>
  typeof theme === "string" && Object.hasOwn(tracks, theme)
    ? theme
    : "warehouse";
export const trackURL = (id) =>
  id === "warehouse" ? "/overtime.mp3" : "/music/" + id + ".mp3";
