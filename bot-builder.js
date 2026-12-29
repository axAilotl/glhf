// The Tier 3 builder in the loadout form. A courier picks what it moves on, then
// its size and armor. Every number, trait and refusal comes from drives.js and
// gear-facts.js, so the form can't promise what the engine won't play.
import {
  armors,
  buildProblem,
  chassisOf,
  chassisSizes,
  customKey,
  isCustom,
  motions,
} from "./drives.js";
import { botDetails } from "./gear-facts.js";
import { courierStats, kitStats } from "./match-kit.js";
import "./bot-builder.css";

const titled = (id) =>
  id.replace("-", " ").replace(/^./, (c) => c.toUpperCase());
const armorName = (id) => (id === "none" ? "No armor" : titled(id) + " armor");
// A chassis in words, for a tooltip or a line under a name.
export function buildText(bot) {
  if (!isCustom(bot)) return bot;
  const { motion, size, armor } = chassisOf(bot);
  return [titled(motion), size, armorName(armor).toLowerCase()].join(", ");
}

const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n);
const list = (names) =>
  names.length > 1
    ? names.slice(0, -1).join(", ") + " and " + names.at(-1)
    : names[0];
// `ground` is false where there is none, as on the boards of a mission.
export const motionTraits = (
  { travel, special, anchored, bars = [] },
  { ground = true } = {},
) =>
  [
    ground &&
      (travel.rubble > 1 ? "Rubble costs " + travel.rubble : "Ignores rubble"),
    ground && (travel.belts ? "Belts carry it" : "Ignores belts"),
    "Takes " + list(["ramps", ...travel.climbs, "lifts"]),
    special === "leap" &&
      `Leaps up to ${kitStats.Jetpack.range} tiles on its floor`,
    travel.floats && "Lands softly, slides when pushed, no slip on grease",
    anchored && "Shoves do not move it",
    bars.includes("heavy") && "No heavy armor",
    bars.includes("small") && "Not on a small frame",
  ].filter(Boolean);

const first = { motion: "wheels", size: "medium", armor: "none" };
const partOf = {
  motion: [motions, titled],
  size: [chassisSizes, titled],
  armor: [armors, armorName],
};
// Every option of one part, with the reason it can't join the other two.
export const partOptions = (build, part) =>
  Object.entries(partOf[part][0]).map(([id, { hp, walk }]) => ({
    id,
    title: partOf[part][1](id),
    hp,
    walk,
    chosen: build[part] === id,
    problem: buildProblem({ ...build, [part]: id }),
  }));

const cost = ({ hp, walk }, part) =>
  part === "size"
    ? `${hp} HP · walk ${signed(walk)}`
    : part === "armor"
      ? `${signed(hp)} HP · walk ${signed(walk)}`
      : `Walk ${walk} · ${signed(hp)} HP`;
const choice = (part, option, rules) =>
  `<label class="build-option"><input type="radio" name="build-${part}" value="${option.id}" ${option.chosen ? "checked" : ""}>
    <span><b>${option.title}</b><small>${cost(option, part)}</small>${
      part === "motion"
        ? `<small>${motionTraits(motions[option.id], rules).join(". ")}.</small>`
        : ""
    }<small class="build-clash" data-clash="${part}-${option.id}" title="${option.problem ?? ""}" ${option.problem ? "" : "hidden"}>Not with this build</small></span></label>`;
const step = (build, part, title, rules) =>
  `<fieldset class="build-step build-${part}"><legend>${title}</legend><div>${partOptions(
    build,
    part,
  )
    .map((option) => choice(part, option, rules))
    .join("")}</div></fieldset>`;

// Fills `root` and keeps its numbers, clashes and picture up to date. `changed`
// hears about each choice. `show` draws the build with what it holds. The
// numbers are the ones of a match. A mission passes its own.
export function botBuilder(
  root,
  {
    bot,
    team,
    board,
    changed,
    rules,
    stats = (key) => courierStats(key, board),
    details = (key) => botDetails(key, board),
  },
) {
  const saved = isCustom(bot) ? chassisOf(bot) : first;
  const build = { motion: saved.motion, size: saved.size, armor: saved.armor };
  root.innerHTML = `${step(build, "motion", "1. Motion", rules)}
    <div class="build-frame">${step(build, "size", "2. Size")}${step(build, "armor", "3. Armor")}</div>
    <div class="build-result">
      <div class="build-picture" aria-hidden="true" hidden></div>
      <div aria-live="polite"><p class="build-stats"></p><p class="build-problem"></p><small></small></div>
    </div>`;
  const find = (selector) => root.querySelector(selector);
  const problem = () => buildProblem(build);
  function describe() {
    const why = problem();
    root.classList.toggle("refused", !!why);
    find(".build-problem").textContent = why ?? "";
    for (const part of Object.keys(partOf))
      for (const option of partOptions(build, part)) {
        const mark = find(`[data-clash="${part}-${option.id}"]`);
        mark.hidden = !option.problem;
        mark.title = option.problem ?? "";
      }
    if (why) {
      find(".build-stats").innerHTML = "Not allowed";
      find(".build-result small").textContent =
        "Change the motion, size or armor to save this loadout.";
      return;
    }
    const key = customKey(build);
    const { maxHP, maxMoves } = stats(key);
    find(".build-stats").innerHTML =
      `<b>${maxHP}</b> HP <b>${maxMoves}</b> walk`;
    find(".build-result small").textContent = details(key);
  }
  // Without WebGL the numbers still say everything.
  async function show(weapon, utility) {
    if (problem()) return;
    const host = find(".build-picture");
    try {
      const { showBot } = await import("./bot-preview.js");
      host.hidden = false;
      showBot(host, { bot: customKey(build), weapon, utility, team });
    } catch (e) {
      host.hidden = true;
      console.warn("No picture of this build", e);
    }
  }
  root.addEventListener("change", (e) => {
    const [, part] = e.target.name?.split("build-") ?? [];
    if (!part) return;
    build[part] = e.target.value;
    describe();
    changed();
  });
  describe();
  return {
    show,
    get problem() {
      return problem();
    },
    get bot() {
      return customKey(build);
    },
  };
}
