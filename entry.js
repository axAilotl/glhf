// Browsing or downloading doesn't need WebGL, audio, or an active game room.
if (/^\/community\/?$/.test(location.pathname)) import("./community.js");
else import("./main.js");
