// All values come from rosterFor or the two fixed policy choices.
export function leadPicker(ids, policy, scope = "") {
  return `<div class="lead-picker">${[...new Set(ids.map((id) => id[0]))]
    .map((team) => {
      const choices = ["off", "random", ...ids.filter((id) => id[0] === team)];
      const value = policy === "random" ? "random" : policy?.[team];
      return `<label>${scope}Shift Lead · ${team}<select data-lead="${team}">${choices
        .map(
          (id) =>
            `<option value="${id}" ${value === id ? "selected" : ""}>${id === "off" ? "Off" : id === "random" ? "Random" : id}</option>`,
        )
        .join("")}</select></label>`;
    })
    .join("")}</div>`;
}
export function readLeads(parent) {
  const leads = [...parent.querySelectorAll("[data-lead]")].filter(
    (el) => el.value !== "off",
  );
  return leads.length
    ? Object.fromEntries(leads.map((el) => [el.dataset.lead, el.value]))
    : "off";
}
