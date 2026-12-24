import { createElement } from "lucide";
export const $ = (selector) => document.querySelector(selector);
export const icon = (i) => createElement(i).outerHTML;
export const modal = $("dialog");
export function show(title, html) {
  $("article").innerHTML = "<h2>" + title + "</h2>" + html;
  modal.showModal();
}
export function safe(text) {
  const node = document.createElement("span");
  node.textContent = text ?? "";
  return node.innerHTML;
}
let timer;
export function toast(text) {
  clearTimeout(timer);
  $("[role=status]").textContent = text;
  timer = setTimeout(() => ($("[role=status]").textContent = ""), 3000);
}
// A dialog covers the page and its toasts, so a form in one shows why it was
// refused.
export function refusal(text) {
  const spot = modal.open && modal.querySelector("form [role=alert]");
  if (!spot) return toast(text);
  spot.textContent = text;
  spot.scrollIntoView({ block: "nearest" });
}
export function textPrompt(title, label, initial, limit, submit) {
  show(
    title,
    `<form id="prompt"><label>${label}<textarea rows="4" maxlength="${limit}"></textarea></label><button class="dark">Confirm</button></form>`,
  );
  const field = $("#prompt textarea");
  field.value = initial;
  field.focus();
  $("#prompt").onsubmit = (e) => {
    e.preventDefault();
    modal.close();
    submit(field.value.trim());
  };
}
