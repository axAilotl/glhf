// A turning picture of one robot, for the loadout form. The page keeps a single
// canvas for it, because a browser only grants a few of them.
import * as T from "three";
import { createRenderer, lightScene } from "./look.js";
import { robot } from "./models.js";

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const turnMs = 9000,
  stepMs = 900;
let stage, model, shown, running;

function open() {
  const renderer = createRenderer({ shadows: false });
  const scene = new T.Scene();
  lightScene(scene, "solo");
  const camera = new T.PerspectiveCamera(30, 1, 0.1, 40);
  return { renderer, scene, camera };
}
// Fit the whole robot, however tall its legs make it.
function frame() {
  const box = new T.Box3().setFromObject(model);
  const middle = box.getCenter(new T.Vector3());
  const { radius } = box.getBoundingSphere(new T.Sphere());
  stage.camera.position.set(0, middle.y + radius * 0.9, radius * 4);
  stage.camera.lookAt(0, middle.y, 0);
}
function draw(time) {
  const { renderer, scene, camera } = stage;
  const canvas = renderer.domElement;
  // The form closed or went back to a stock chassis.
  if (!canvas.offsetParent) return (running = false);
  const { clientWidth, clientHeight } = canvas.parentElement;
  const ratio = Math.min(devicePixelRatio, 2);
  if (
    canvas.width !== Math.floor(clientWidth * ratio) ||
    canvas.height !== Math.floor(clientHeight * ratio)
  ) {
    renderer.setPixelRatio(ratio);
    renderer.setSize(clientWidth, clientHeight);
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
  }
  model.rotation.y = calm.matches ? 0.6 : (time / turnMs) * Math.PI * 2;
  if (!calm.matches) model.userData.stride?.((time % stepMs) / stepMs);
  renderer.render(scene, camera);
  running = !calm.matches;
  if (running) requestAnimationFrame(draw);
}
export function showBot(host, { bot, weapon, utility, team }) {
  stage ??= open();
  const canvas = stage.renderer.domElement;
  if (canvas.parentElement !== host) host.append(canvas);
  const next = [bot, weapon, utility, team].join();
  if (shown !== next) {
    shown = next;
    model?.removeFromParent();
    model = robot(stage.scene, bot, weapon, team, utility);
    frame();
  }
  if (!running) {
    running = true;
    requestAnimationFrame(draw);
  }
}
