// Live 3D studio desk renderer for Hal Hertz and Pip Sparks, ported directly
// from GLHF-Parcel-Center/desk.js using GLHF's real hostStage & host-moves.
import * as T from "three";
import { applyPose } from "./host-models.js";
import { poseOf } from "./host-moves.js";
import { hostStage } from "./host-stage.js";
import { H, W, backdrop, cl, logo } from "./parcel-graphics.js";

const RENDER_W = 1280;
const RENDER_H = 720;

export function createStudioDesk() {
  let renderer = null;
  let setups = null;
  let fallbackImages = null;

  try {
    renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setSize(RENDER_W, RENDER_H, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    setups = {
      both: hostStage(null, true),
      anchor: hostStage("anchor", true),
      color: hostStage("color", true),
    };
    renderer.domElement.addEventListener("webglcontextlost", () => {
      renderer = null;
      setups = null;
      loadFallback();
    });
  } catch {
    loadFallback();
  }

  function loadFallback() {
    if (fallbackImages) return;
    fallbackImages = {};
    for (const role of ["anchor", "color"]) {
      const img = new Image();
      img.src = `/booth/${role}.webp`;
      fallbackImages[role] = img;
    }
  }

  function render(
    ctx,
    {
      t = 0,
      shot = "both",
      zoom = 0.94,
      pan = 0,
      shift = 0,
      talking = null,
      level = 0,
      reactions = {},
      reactionProgress = 0,
      showLogo = true,
      calm = false,
    },
  ) {
    backdrop(ctx, t, pan * 350);
    if (showLogo) {
      if (shot === "both") {
        logo(ctx, 960 + pan * 120, 186, 0.72);
      } else {
        const x = shot === "anchor" ? 1480 : 440;
        logo(ctx, x, 345, 1.24);
      }
    }

    if (renderer && setups) {
      const st = setups[shot] ?? setups.both;
      for (const h of st.cast) {
        const isTalking = talking === h.role;
        const isListening = !!talking && talking !== h.role;
        const reaction = reactions[h.role] ?? null;
        const p = poseOf(h.role, {
          s: t,
          reaction,
          t: cl(reactionProgress),
          talking: isTalking,
          listening: isListening,
          level: isTalking ? level : 0,
          calm,
        });
        if (!isTalking && !reaction) p.open *= 0.45;
        applyPose(h.model, p);
      }
      st.frame(shot === "both" ? "desk" : "corner", 16 / 9, { zoom, pan });
      if (shot === "both") {
        st.cam.position.y += 0.19;
      } else {
        st.cam.position.x += shift;
        st.cam.position.y += 0.1;
      }
      renderer.render(st.scene, st.cam);
      ctx.drawImage(renderer.domElement, 0, 0, W, H);
      return;
    }

    // Graceful 2D fallback when WebGL is unavailable.
    loadFallback();
    const drawPortrait = (role, x, y, size, active) => {
      const img = fallbackImages?.[role];
      if (!img?.complete || !img.naturalWidth) return;
      ctx.save();
      const bounce = active ? Math.sin(t * 14) * 6 * (0.4 + level * 0.6) : 0;
      ctx.drawImage(img, x - size / 2, y - size / 2 + bounce, size, size);
      ctx.restore();
    };
    if (shot === "both") {
      drawPortrait("anchor", 540, 620, 640, talking === "anchor");
      drawPortrait("color", 1380, 620, 640, talking === "color");
    } else if (shot === "anchor") {
      drawPortrait("anchor", 640, 600, 760, talking === "anchor");
    } else {
      drawPortrait("color", 1300, 600, 760, talking === "color");
    }
  }

  function destroy() {
    if (renderer) {
      renderer.dispose();
      renderer = null;
    }
    setups = null;
  }

  return { render, destroy };
}
