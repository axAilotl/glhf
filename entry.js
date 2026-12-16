import "./navigation.js";
// Browsing or downloading doesn't need WebGL, audio, or an active game room.
if (/^\/community\/?$/.test(location.pathname)) import("./community.js");
else if (/^\/feedback\/?$/.test(location.pathname)) import("./feedback.js");
else if (/^\/agents\/?$/.test(location.pathname)) import("./agents.js");
else if (
  location.pathname.replace(/\/$/, "") === "/multiplayer" ||
  document.querySelector("meta[name=glhf][content=multiplayer]")
)
  import("./multiplayer.js");
else import("./main.js");
