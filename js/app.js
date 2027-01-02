// App shell: shared conventions, components, tab routing, init.
import { fetchData, fetchConfig, flattenTransactions, deriveCards } from "./api.js";

import * as overview from "./overview.js";
import * as transactions from "./transactions.js";
import * as cards from "./cards.js";
import * as activity from "./activity.js";
import * as entry from "./entry.js";
import * as merchants from "./merchants.js";
import * as cashback from "./cashback.js";
import * as instalments from "./instalments.js";
import * as settings from "./settings.js";
import { initMobile } from "./mobile.js";
import { getToken, setToken } from "./auth.js";
import { esc } from "./util.js";

/* ----------------------------------------------- §2 shared conventions */

// Tag → color (matches app.css CSS vars; keep both in sync).
export const TAG_COLORS = {
  Expenses: "#1a73e8",
  "Cash Back": "#34a853",
  Payment: "#00897b",
  Refund: "#fb8c00",
  Fees: "#e53935",
  Instalment: "#8e24aa",
  "Balance Transfer": "#f9a825",
};

// entry_type → badge (text shown next to the icon; automated shows nothing).
export const ENTRY_BADGES = {
  automated: null,
  manual: { icon: "🖊️", label: "manual" },
  adjusted: { icon: "✏️", label: "adjusted" },
};

export function formatMYR(amount) {
  const n = Number(amount) || 0;
  const sign = n < 0 ? "-" : "";
  return `${sign}RM ${Math.abs(n).toLocaleString("en-MY", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

// Returns HTML-safe text (an unreadable date is shown as it came, escaped).
export function formatDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d)) return esc(iso);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function tagChip(tag) {
  if (!tag) return "";
  const color = TAG_COLORS[tag] || "#5f6368";
  return `<span class="chip" style="--chip:${color}">${esc(tag)}</span>`;
}

export function entryBadge(entryType) {
  const b = ENTRY_BADGES[entryType];
  if (!b) return "";
  return `<span class="badge" title="${b.label}">${b.icon}</span>`;
}

/* ------------------------------------------------------- shared store */
// Cache the Worker responses so tabs don't each refetch. Call refresh() to
// reload from the Worker (used by pull-to-refresh and Settings sync).
export const store = {
  raw: null, // /data response
  rows: [], // flattened transactions
  config: null, // /config response
};

// Two loads can overlap (e.g. switching tabs during a slow first load). A reply
// to an older request must not replace the data from a newer one.
let loadSeq = 0;
let appliedSeq = 0;

export async function loadStore() {
  const seq = ++loadSeq;
  const [raw, config] = await Promise.all([fetchData(), fetchConfig()]);
  if (seq < appliedSeq) return store;
  appliedSeq = seq;
  store.raw = raw;
  store.rows = flattenTransactions(raw);
  store.config = config;
  updateActivityBadge();
  return store;
}

// Every card that has transactions, for a card dropdown: [{ id: last4, label }],
// labelled "Card name ••1234" and sorted by label. A card without a name shows
// its bank instead. Two banks can share the same last four digits; those cards
// share one entry, which names both.
export function cardOptions() {
  const cards = deriveCards(store.raw);
  const bankName = (id) => store.config?.banks?.[id]?.bank_name || id;
  const last4s = [...new Set(store.rows.map((t) => t.card?.last4).filter(Boolean))];
  return last4s
    .map((last4) => {
      const names = cards
        .filter((c) => c.last4 === last4)
        .map((c) => (c.name && c.name !== last4 ? c.name : bankName(c.bank_id)))
        .filter(Boolean);
      return { id: last4, label: `${[...new Set(names)].join(" / ")} ••${last4}`.trim() };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

// Count of awaiting statements + unresolved parse failures on the Activity tab.
export function updateActivityBadge() {
  const ico = document.querySelector('.nav-btn[data-tab="activity"] .nav-ico');
  if (!ico) return;
  const n = activity.attentionCount(store.raw);
  ico.dataset.badge = n ? String(n) : "";
}

/* ----------------------------------------------- shared components */

let toastTimer = null;
export function showToast(message, variant = "success") {
  const host = document.getElementById("toast");
  if (!host) return;
  host.textContent = message;
  host.className = `toast show ${variant}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (host.className = "toast"), 3200);
}

export function skeleton(lines = 5) {
  const items = Array.from({ length: lines }, () => `<div class="skel-row"></div>`).join("");
  return `<div class="skeleton">${items}</div>`;
}

// Bottom sheet: slide-up panel for detail/edit views.
export function openSheet(contentNode) {
  const overlay = document.getElementById("sheet-overlay");
  const sheet = document.getElementById("sheet");
  sheet.innerHTML = "";
  sheet.appendChild(contentNode);
  overlay.classList.add("show");
  sheet.classList.add("show");
}
export function closeSheet() {
  document.getElementById("sheet-overlay").classList.remove("show");
  document.getElementById("sheet").classList.remove("show");
}

/* --------------------------------------------------------- routing */

const TABS = {
  overview: { mod: overview, label: "Overview" },
  cards: { mod: cards, label: "Cards" },
  activity: { mod: activity, label: "Activity" },
  transactions: { mod: transactions, label: "Transactions" },
  add: { mod: entry, label: "Add" },
  merchants: { mod: merchants, label: "Merchants" },
  cashback: { mod: cashback, label: "Cash Back" },
  instalments: { mod: instalments, label: "Instalments" },
  settings: { mod: settings, label: "Settings" },
};

// The tab on screen and the element it renders into. Every visit gets a new
// element, so a slow render for a tab the user has left writes to a detached
// node instead of over the tab now showing (each tab checks isConnected).
let currentTab = null;
let currentHost = null;

// Re-render `name` only if it is the tab on screen.
export function rerenderTab(name) {
  if (currentTab === name && currentHost?.isConnected) TABS[name].mod.render(currentHost);
}

function currentRoute() {
  const hash = (location.hash || "#overview").replace(/^#/, "");
  return TABS[hash] ? hash : "overview";
}

// Returns true once the tab has rendered, false if it could not.
async function renderRoute() {
  if (!getToken()) return showUnlock();
  document.body.classList.remove("locked");

  const name = currentRoute();
  const host = document.createElement("div");
  currentTab = name;
  currentHost = host;
  document.getElementById("view").replaceChildren(host);

  // Highlight active nav button.
  document.querySelectorAll(".nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === name);
  });

  host.innerHTML = skeleton(6);
  try {
    await TABS[name].mod.render(host);
    return true;
  } catch (err) {
    if (!host.isConnected) return false; // the user has moved on
    if (err.status === 401 || err.status === 403) return showUnlock("That access code was not accepted.");
    host.innerHTML = `<div class="empty">Could not load this tab.<br><small>${esc(err.message)}</small>
      <div class="empty-actions">
        <button class="ghost-btn" data-act="retry">Try again</button>
        <button class="ghost-btn" data-act="code">Change access code</button>
      </div></div>`;
    host.querySelector('[data-act="retry"]').addEventListener("click", renderRoute);
    host.querySelector('[data-act="code"]').addEventListener("click", () => showUnlock());
    return false;
  }
}

// Ask for the Worker access code: on first use of a device, when the Worker
// refuses the saved one, or from Settings. Always returns false (no tab shown).
export function showUnlock(message = "") {
  currentTab = null;
  currentHost = null;
  document.body.classList.add("locked");
  closeSheet();
  const form = document.createElement("form");
  form.className = "form unlock";
  form.innerHTML = `
    <h1>Statement Dashboard</h1>
    <label>Access code<input id="unlock-code" type="password" autocomplete="current-password" required></label>
    ${message ? `<div class="unlock-error" role="alert">${esc(message)}</div>` : ""}
    <div class="field-hint">Saved on this device only. You won't be asked again here unless the code changes.</div>
    <button type="submit" class="primary-btn">Open dashboard</button>`;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const code = form.querySelector("#unlock-code").value.trim();
    if (!code) return;
    setToken(code);
    store.raw = null;
    renderRoute();
  });
  document.getElementById("view").replaceChildren(form);
  form.querySelector("#unlock-code").focus();
  return false;
}

// Pull-to-refresh: drag down at scrollTop===0 to reload the current tab.
function wirePullToRefresh() {
  const view = document.getElementById("view");
  let startY = null;
  const indicator = document.getElementById("ptr");

  view.addEventListener("touchstart", (e) => {
    startY = view.scrollTop <= 0 ? e.touches[0].clientY : null;
  }, { passive: true });

  view.addEventListener("touchmove", (e) => {
    if (startY === null) return;
    const dy = e.touches[0].clientY - startY;
    if (dy > 0) indicator.style.height = `${Math.min(dy / 2, 56)}px`;
  }, { passive: true });

  view.addEventListener("touchend", async (e) => {
    if (startY === null) return;
    const dy = e.changedTouches[0].clientY - startY;
    indicator.style.height = "0px";
    startY = null;
    if (dy > 90) {
      store.raw = null; // force reload
      if (await renderRoute()) showToast("Refreshed");
    }
  });
}

function init() {
  // Build nav.
  const nav = document.getElementById("nav");
  const icons = {
    overview: "📊", cards: "💳", activity: "🔔", transactions: "📋", add: "➕",
    merchants: "🏷️", cashback: "💰", instalments: "📅", settings: "⚙️",
  };
  nav.innerHTML = Object.entries(TABS)
    .map(([k, t]) =>
      `<a class="nav-btn" data-tab="${k}" href="#${k}"><span class="nav-ico">${icons[k]}</span><span class="nav-lbl">${t.label}</span></a>`
    )
    .join("");

  document.getElementById("sheet-overlay").addEventListener("click", closeSheet);
  window.addEventListener("hashchange", renderRoute);
  wirePullToRefresh();
  initMobile(() => { store.raw = null; renderRoute(); });
  renderRoute();
}

document.addEventListener("DOMContentLoaded", init);
