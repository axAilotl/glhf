// The custom chassis in mission setup: its button, its words over the picture
// and the builder. Multiplayer has the same builder with the numbers of a match.
import { LockKeyhole } from "lucide";
import { botBuilder, buildText, motionTraits } from "./bot-builder.js";
import { customDeliveries, soloSpecial, stats } from "./catalog.js";
import { chassisOf, isCustom, motions } from "./drives.js";
import { customBot } from "./gear-facts.js";
import { thumbs } from "./scene.js";
import { $, icon, modal, show } from "./ui.js";

// The build is done, so the parts its motion refuses are left out.
const traits = (bot) =>
  motionTraits(
    { ...motions[chassisOf(bot).motion], bars: [] },
    { ground: false },
  ).join(". ") + ".";
// The last build of this visit, so that a look at another robot keeps it.
let latest;

export function customButton(s, wins) {
  if (isCustom(s.bot)) latest = s.bot;
  const locked = wins < customDeliveries;
  const on = isCustom(s.bot);
  return `<button class="choice custom-choice ${locked ? "locked" : ""} ${on ? "on" : ""}" data-field="bot" data-value="${customBot}" aria-pressed="${on}" title="Build a chassis from a motion, a size and armor"><img src="${thumbs[customBot]}" alt=""><span>Custom chassis<small>${locked ? `${icon(LockKeyhole)} ${wins}/${customDeliveries}` : on ? buildText(s.bot) : "Build your own"}</small></span></button>`;
}
export const customPerk = (bot) => ({
  title: soloSpecial(bot)?.title ?? "Custom chassis",
  detail: traits(bot),
});

export function openBuilder(s, wins, change) {
  const locked = wins < customDeliveries;
  show(
    "Custom chassis",
    `<form id="custom-chassis"><p>HP and walk are the sums of the three parts. Missions have no rubble or belts, so rover moves like wheels here. Both are on multiplayer and Practice maps.</p>
    <section class="bot-builder"></section>
    <button class="dark">${locked ? `${icon(LockKeyhole)} ${wins} / ${customDeliveries} deliveries` : "Use this chassis"}</button></form>`,
  );
  const form = $("#custom-chassis");
  const button = form.querySelector("button");
  const refresh = () => {
    button.disabled = !locked && !!builder.problem;
    builder.show(s.weapon, s.utility);
  };
  const builder = botBuilder(form.querySelector(".bot-builder"), {
    bot: latest,
    changed: refresh,
    rules: { ground: false },
    stats: (bot) => stats(bot, s.level, s.goal === "Rush"),
    details: traits,
  });
  refresh();
  form.onsubmit = (e) => {
    e.preventDefault();
    modal.close();
    if (!locked) change({ bot: builder.bot });
  };
}
