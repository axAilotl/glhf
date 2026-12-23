// The tile under a courier lights up in its team colour, brighter in turn.
import * as T from "three";
import { teams } from "./livery.js";

const glow = { A: 0x3fa9ff, B: 0xff6152 };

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
  const lights = Object.fromEntries(
    Object.entries(glow).map(([team, color]) => [
      team,
      {
        idle: paint(color, 0.55),
        turn: paint(color, 0.9),
        rim: paint(teams[team], 1),
      },
    ]),
  );
  return {
    add(parent, team) {
      const tile = new T.Group();
      const fill = new T.Mesh(pane, lights[team].idle);
      const edge = new T.Mesh(rim, lights[team].rim);
      edge.position.y = 0.006;
      tile.add(fill, edge);
      parent.add(tile);
      return tile;
    },
    turn(tile, team, active) {
      tile.children[0].material = lights[team][active ? "turn" : "idle"];
    },
    dispose() {
      for (const thing of [pane, rim, ...paints]) thing.dispose();
    },
  };
}
