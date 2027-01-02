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

// "Bank Card name", leaving the bank out when the card's own name already says
// it ("MAYBANK SHOPEE VISA", or "AFFIN CASH BACK" from Affin Bank). Whichever
// part is missing is skipped. Plain text.
function bankAndCard(bankId, name) {
  const bank = store.config?.banks?.[bankId]?.bank_name || bankId || "";
  if (!name) return bank;
  const core = bank.replace(/\s+bank$/i, "").toLowerCase();
  return !core || ` ${name.toLowerCase()} `.includes(` ${core} `) ? name : `${bank} ${name}`;
}

// Every card that has transactions, for a card dropdown or filter chip:
// [{ id: last4, label }], labelled "Bank Card name ••1234" and sorted by label.
// The name comes from the card's statements, else from its transactions (their
// digits may match no card listed on a statement); with neither, the bank alone
// is shown, never bare digits. Two banks can share the same last four digits;
// those cards share one entry, which names both.
export function cardOptions() {
  const names = new Map(deriveCards(store.raw).map((c) => [`${c.bank_id}:${c.last4}`, c.name]));
  const byLast4 = new Map(); // last4 -> Map(bank_id -> name)
  for (const t of store.rows) {
    const last4 = t.card?.last4;
    if (!last4) continue;
    if (!byLast4.has(last4)) byLast4.set(last4, new Map());
    const banks = byLast4.get(last4);
    if (banks.get(t.bank_id)) continue;
    const name = [names.get(`${t.bank_id}:${last4}`), t.card.name].find((n) => n && n !== last4);
    banks.set(t.bank_id, name || "");
  }
  return [...byLast4]
    .map(([last4, banks]) => {
      const cards = [...banks].map(([bankId, name]) => bankAndCard(bankId, name)).filter(Boolean);
      return { id: last4, label: `${[...new Set(cards)].join(" / ") || "Card"} ••${last4}` };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

// Take a deleted transaction out of the loaded data, without downloading
// everything again.
export function dropTransaction(id) {
  if (!store.raw) return; // a refresh is already fetching the new state
  for (const stmt of store.raw.statements || []) {
    if (stmt.transactions) stmt.transactions = stmt.transactions.filter((t) => t.id !== id);
  }
  store.rows = flattenTransactions(store.raw);
}

// Count of awaiting statements + unresolved parse failures. Activity lives in
// the More menu, so the count shows on More, and on Activity once it is open.
export function updateActivityBadge() {
  const n = activity.attentionCount(store.raw);
  document.querySelectorAll('#more-btn .nav-ico, .more-item[data-tab="activity"] .nav-ico')
    .forEach((ico) => (ico.dataset.badge = n ? String(n) : ""));
  document.getElementById("more-btn")?.setAttribute("aria-label",
    n ? `More, ${n} item${n === 1 ? "" : "s"} need attention in Activity` : "More");
}

/* ----------------------------------------------- shared components */

const TOAST_MS = { success: 3200, info: 6000, error: 8000 };
let toasts = []; // on screen now, oldest first

// Show a message at the bottom of the screen. It replaces the previous one,
// except that an error is never replaced: it stays for 8 seconds or until it is
// dismissed, so a failed save can't be hidden by the next message.
// `action` = { label, run } adds a button. `sticky` keeps the toast until
// close() is called. Returns { open, close() }.
export function showToast(message, variant = "success", { action, sticky = false } = {}) {
  const isError = variant === "error";
  for (const t of toasts) {
    if (isError ? t.message === message : t.variant !== "error") t.close();
  }

  const el = document.createElement("div");
  el.className = `toast ${variant}`;
  el.setAttribute("role", isError ? "alert" : "status");
  const text = document.createElement("span");
  text.textContent = message;
  el.append(text);

  let timer = null;
  const toast = {
    message, variant, open: true,
    close() {
      if (!toast.open) return;
      toast.open = false;
      clearTimeout(timer);
      toasts = toasts.filter((t) => t !== toast);
      el.classList.remove("show");
      setTimeout(() => el.remove(), 250);
    },
  };
  const addButton = (label, name, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.setAttribute("aria-label", name);
    b.addEventListener("click", () => { toast.close(); onClick?.(); });
    el.append(b);
  };
  if (action) addButton(action.label, `${action.label}: ${message}`, action.run);
  if (isError) addButton("✕", "Dismiss message");

  toasts.push(toast);
  document.getElementById("toasts").append(el);
  el.offsetHeight; // lay out once so the slide-in runs
  el.classList.add("show");
  if (!sticky) timer = setTimeout(toast.close, TOAST_MS[variant]);
  return toast;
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
  transactions: { mod: transactions, label: "Transactions" },
  add: { mod: entry, label: "Add" },
  activity: { mod: activity, label: "Activity" },
  cashback: { mod: cashback, label: "Cash Back" },
  instalments: { mod: instalments, label: "Instalments" },
  merchants: { mod: merchants, label: "Merchants" },
  settings: { mod: settings, label: "Settings" },
};
const ICONS = {
  overview: "📊", cards: "💳", activity: "🔔", transactions: "📋", add: "➕",
  merchants: "🏷️", cashback: "💰", instalments: "📅", settings: "⚙️",
};
// Tabs with their own button in the bottom bar. Every other tab, in the order
// above, goes in the More menu.
const PRIMARY_TABS = ["overview", "cards", "transactions", "add"];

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

  // Highlight the tab's own button, or More for a tab inside that menu.
  document.querySelectorAll(".nav-btn").forEach((b) => {
    const on = b.id === "more-btn" ? !PRIMARY_TABS.includes(name) : b.dataset.tab === name;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", b.id === "more-btn" ? "true" : "page");
    else b.removeAttribute("aria-current");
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

function tabLink(name, cls) {
  return `<a class="${cls}" data-tab="${name}" href="#${name}"><span class="nav-ico">${ICONS[name]}</span><span class="nav-lbl">${TABS[name].label}</span></a>`;
}

// The More menu: the tabs without a button of their own, as plain #tab links in
// the shared bottom sheet (so Android's Back button closes it too).
function openMore() {
  const node = document.createElement("nav");
  node.className = "sheet-content more-menu";
  node.setAttribute("aria-label", "More tabs");
  node.innerHTML = `
    <div class="sheet-head"><h2>More</h2><button type="button" class="icon-btn" aria-label="Close menu">✕</button></div>
    ${Object.keys(TABS).filter((k) => !PRIMARY_TABS.includes(k)).map((k) => tabLink(k, "more-item")).join("")}`;
  const current = node.querySelector(`[data-tab="${currentTab}"]`);
  current?.classList.add("active");
  current?.setAttribute("aria-current", "page");
  node.querySelector(".icon-btn").addEventListener("click", closeSheet);
  // Tapping the tab already open changes no hash, so close from here as well.
  node.querySelectorAll(".more-item").forEach((a) => a.addEventListener("click", closeSheet));
  openSheet(node);
  updateActivityBadge();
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
  document.getElementById("nav").innerHTML = `
    ${PRIMARY_TABS.map((k) => tabLink(k, "nav-btn")).join("")}
    <button type="button" id="more-btn" class="nav-btn" aria-label="More" aria-haspopup="dialog"><span class="nav-ico">☰</span><span class="nav-lbl">More</span></button>`;
  document.getElementById("more-btn").addEventListener("click", openMore);

  document.getElementById("sheet-overlay").addEventListener("click", closeSheet);
  window.addEventListener("hashchange", () => {
    closeSheet(); // a panel belongs to the tab it was opened from
    renderRoute();
  });
  wirePullToRefresh();
  initMobile(() => { store.raw = null; renderRoute(); });
  renderRoute();
}

document.addEventListener("DOMContentLoaded", init);
