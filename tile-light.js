// The tile under a courier lights up in its team colour, brighter in turn.
import * as T from "three";
import { liveries } from "./livery.js";

export function createTileLights() {
  const pane = new T.PlaneGeometry(0.95, 0.95).rotateX(-Math.PI / 2);
  const rim = new T.RingGeometry(0.6, 0.7, 4, 1, Math.PI / 4).rotateX(
    -Math.PI / 2,
  );
  const paints = [];
  const paint = (color, opacity) => {
    const made = new T.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    paints.push(made);
    return made;
  };
  // Mixed for a side when its first robot steps on a tile.
  const lights = new Map();
  function lightsOf(team) {
    if (!lights.has(team)) {
      const { flat, glow } = liveries[team];
      lights.set(team, {
        idle: paint(glow, 0.55),
        turn: paint(glow, 0.9),
        rim: paint(flat, 1),
      });
    }
    return lights.get(team);
  }
  return {
    add(parent, team) {
      const tile = new T.Group();
      const { idle, rim: border } = lightsOf(team);
      const fill = new T.Mesh(pane, idle);
      const edge = new T.Mesh(rim, border);
      edge.position.y = 0.006;
      tile.add(fill, edge);
      parent.add(tile);
      return tile;
    },
    turn(tile, team, active) {
      tile.children[0].material = lightsOf(team)[active ? "turn" : "idle"];
    },
    dispose() {
      for (const thing of [pane, rim, ...paints]) thing.dispose();
    },
  };
}
