import { communityPlayer } from "./navigation.js";

// Decode the fonts already embedded in the stylesheet while the route
// loads. If a face fails, show its fallback with the rest of the page.
Promise.allSettled(Array.from(document.fonts, (face) => face.load())).then(() =>
  document.documentElement.classList.add("fonts-ready"),
);

// Browsing or downloading doesn't need WebGL, audio, or an active game room.
if (communityPlayer) import("./community-player.js");
else if (
  location.pathname.replace(/\/$/, "") === "/community" &&
  new URLSearchParams(location.search).has("research")
)
  import("./study-page.js");
else if (/^\/parcel-center\/?$/.test(location.pathname))
  import("./parcel-center.js");
else if (/^\/community\/?$/.test(location.pathname)) import("./community.js");
else if (/^\/feedback\/?$/.test(location.pathname)) import("./feedback.js");
else if (/^\/agents\/?$/.test(location.pathname)) import("./agents.js");
else if (/^\/practice\/?$/.test(location.pathname)) import("./practice.js");
else if (
  location.pathname.replace(/\/$/, "") === "/multiplayer" ||
  document.querySelector("meta[name=glhf][content=multiplayer]")
)
  import("./multiplayer.js");
else import("./main.js");
