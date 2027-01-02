// Transactions tab: list, search, filter bar, row detail + edit.
import {
  store, loadStore, formatMYR, formatDate, tagChip, entryBadge,
  openSheet, closeSheet, showToast, TAG_COLORS, cardOptions, dropTransaction, rerenderTab,
} from "./app.js";
import { updateTransaction, deleteTransaction } from "./api.js";
import { searchRows, applyFilters, distinct } from "./filters.js";
import { esc, emptyHtml, isCreditTag, signedAmount } from "./util.js";

let query = "";
let criteria = {};
let filtersOpen = false;

// Every filter: its key in `criteria`, its form control, and the plain text its
// chip shows for a value (the value itself unless `text` says otherwise).
const FILTERS = [
  { key: "bank", id: "f-bank", label: "Bank", text: (v) => store.config?.banks?.[v]?.bank_name || v },
  { key: "last4", id: "f-card", label: "Card", text: (v) => cardOptions().find((o) => o.id === v)?.label || `••${v}` },
  { key: "tag", id: "f-tag", label: "Tag" },
  { key: "category", id: "f-cat", label: "Category" },
  { key: "statementId", id: "f-stmt", label: "Statement", text: (v) => statementOptions(store.rows).find((o) => o.id === v)?.label || v },
  { key: "entryType", id: "f-type", label: "Type" },
  { key: "dateFrom", id: "f-from", label: "From", text: (v) => formatDate(v) },
  { key: "dateTo", id: "f-to", label: "To", text: (v) => formatDate(v) },
  { key: "minAmount", id: "f-min", label: "Min", text: (v) => formatMYR(v) },
  { key: "maxAmount", id: "f-max", label: "Max", text: (v) => formatMYR(v) },
];

// Cards tab calls this before routing to #transactions to pre-filter by card.
export function setFilter(next) {
  criteria = { ...next };
  query = "";
  filtersOpen = true;
}

function rowHtml(t) {
  const amt = Number(t.amount) || 0;
  const cls = amt < 0 ? "neg" : "pos";
  return `
    <li class="txn-row" data-id="${esc(t.id)}">
      <div class="txn-main">
        <div class="txn-merchant">${esc(t.merchant || t.description || "—")} ${entryBadge(t.entry_type)}</div>
        <div class="txn-sub">${formatDate(t.posting_date || t.transaction_date)} | ${esc(t.card?.name || t.bank_id || "—")} · ••${esc(t.card?.last4 || "—")}</div>
      </div>
      <div class="txn-right">
        <div class="txn-amt ${cls}">${formatMYR(amt)}</div>
        ${tagChip(t.tag)}
      </div>
    </li>`;
}

function optionList(values, selected) {
  return [`<option value="">All</option>`]
    .concat(values.map((v) => `<option value="${esc(v)}" ${v === selected ? "selected" : ""}>${esc(v)}</option>`))
    .join("");
}

// Options whose value differs from their visible label (e.g. statement_id vs.
// "date · bank ••last4"). Each item is { id, label }.
function labelOptionList(items, selected) {
  return [`<option value="">All</option>`]
    .concat(items.map((o) =>
      `<option value="${esc(o.id)}" ${o.id === selected ? "selected" : ""}>${esc(o.label)}</option>`))
    .join("");
}

// Distinct statements for the Statement filter, newest first. Each entry is one
// statement (so a date shared by several statements yields several entries),
// labelled "<statement_date> · <bank> ••<last4>". The principal last4 is the
// second-to-last underscore segment of the statement_id (…_<last4>_<YYYY-MM>).
function statementOptions(rows) {
  const seen = new Map(); // statement_id -> { id, label, date }
  for (const t of rows) {
    if (!t.statement_id || seen.has(t.statement_id)) continue;
    const parts = String(t.statement_id).split("_");
    const last4 = parts.length >= 2 ? parts[parts.length - 2] : "";
    const date = t.statement_date || "?";
    const label = `${date} · ${t.bank_id || "?"}${last4 ? " ••" + last4 : ""}`;
    seen.set(t.statement_id, { id: t.statement_id, label, date });
  }
  return [...seen.values()].sort((a, b) => b.date.localeCompare(a.date));
}

function activeFilters() {
  return FILTERS.filter((f) => criteria[f.key] != null && criteria[f.key] !== "");
}

function chipsHtml() {
  return activeFilters().map((f) => {
    const value = criteria[f.key];
    const label = esc(`${f.label}: ${f.text ? f.text(value) : value}`);
    return `<span class="filter-chip">${label}<button type="button" data-key="${f.key}" aria-label="Remove filter ${label}">×</button></span>`;
  }).join("");
}

function filtersLabel() {
  const n = activeFilters().length;
  return `Filters ${n ? `(${n})` : ""}`;
}

// The rows, or why there are none and the quickest way out.
function listHtml(rows) {
  if (rows.length) return rows.map(rowHtml).join("");
  if (!store.rows.length) {
    return `<li>${emptyHtml("No transactions yet", "They show up here once a statement is read or you add one.", [["add", "Add a transaction"]])}</li>`;
  }
  const actions = [];
  if (query) actions.push(["clear-search", "Clear search"]);
  if (activeFilters().length) actions.push(["clear-filters", "Clear filters"]);
  const what = actions.length === 2 ? "your search and filters" : query ? "your search" : "your filters";
  return `<li>${emptyHtml("No matching transactions", `Nothing fits ${what}.`, actions)}</li>`;
}

export async function render(container) {
  if (!store.raw) await loadStore();
  if (!container.isConnected) return; // the user left this tab while it loaded
  const all = store.rows;

  const banks = distinct(all, (t) => t.bank_id);
  const tags = distinct(all, (t) => t.tag);
  const cats = distinct(all, (t) => t.category || t.merchant_category);
  const types = distinct(all, (t) => t.entry_type);
  const stmts = statementOptions(all);

  const filtered = applyFilters(searchRows(all, query), criteria);

  container.innerHTML = `
    <div class="tab-head"><h1>Transactions</h1></div>
    <div class="search-bar">
      <input id="q" type="search" placeholder="Search merchant, description, amount" value="${esc(query)}">
      <button id="toggle-filters" class="ghost-btn">${filtersLabel()}</button>
    </div>
    <div class="filter-chips" role="group" aria-label="Active filters">${chipsHtml()}</div>

    <div class="filter-bar ${filtersOpen ? "" : "hidden"}" id="filter-bar">
      <label>Bank<select id="f-bank">${optionList(banks, criteria.bank)}</select></label>
      <label>Card<select id="f-card">${labelOptionList(cardOptions(), criteria.last4)}</select></label>
      <label>Tag<select id="f-tag">${optionList(tags, criteria.tag)}</select></label>
      <label>Category<select id="f-cat">${optionList(cats, criteria.category)}</select></label>
      <label>Statement<select id="f-stmt">${labelOptionList(stmts, criteria.statementId)}</select></label>
      <label>Type<select id="f-type">${optionList(types, criteria.entryType)}</select></label>
      <label>From<input type="date" id="f-from" value="${criteria.dateFrom || ""}"></label>
      <label>To<input type="date" id="f-to" value="${criteria.dateTo || ""}"></label>
      <label>Min<input type="number" id="f-min" value="${criteria.minAmount || ""}"></label>
      <label>Max<input type="number" id="f-max" value="${criteria.maxAmount || ""}"></label>
      <button id="clear-filters" class="ghost-btn">Clear</button>
    </div>

    <div class="count-line">${filtered.length} of ${all.length} transactions</div>
    <ul class="list txn-list">${listHtml(filtered)}</ul>
  `;

  // Search (live).
  const q = document.getElementById("q");
  q.addEventListener("input", () => {
    query = q.value;
    rerenderList(container);
  });

  document.getElementById("toggle-filters").addEventListener("click", () => {
    filtersOpen = !filtersOpen;
    document.getElementById("filter-bar").classList.toggle("hidden", !filtersOpen);
  });

  for (const f of FILTERS) {
    document.getElementById(f.id).addEventListener("change", (e) => setCriterion(f, e.target.value, container));
  }
  container.querySelector(".filter-chips").addEventListener("click", (e) => {
    const f = FILTERS.find((x) => x.key === e.target.dataset.key);
    if (!f) return;
    document.getElementById(f.id).value = "";
    setCriterion(f, "", container);
  });

  document.getElementById("clear-filters").addEventListener("click", () => {
    criteria = {}; query = ""; render(container);
  });

  wireRows(container);
}

// Set one filter (an empty value removes it) and show the result.
function setCriterion(f, value, container) {
  if (value === "" || value == null) delete criteria[f.key];
  else criteria[f.key] = value;
  container.querySelector(".filter-chips").innerHTML = chipsHtml();
  document.getElementById("toggle-filters").textContent = filtersLabel();
  rerenderList(container);
}

function rerenderList(container) {
  const filtered = applyFilters(searchRows(store.rows, query), criteria);
  container.querySelector(".count-line").textContent =
    `${filtered.length} of ${store.rows.length} transactions`;
  container.querySelector(".txn-list").innerHTML = listHtml(filtered);
  wireRows(container);
}

function wireRows(container) {
  container.querySelectorAll(".txn-row").forEach((el) =>
    el.addEventListener("click", () => openDetail(el.dataset.id, container))
  );
  // The empty state's buttons.
  const on = (act, run) =>
    container.querySelector(`.txn-list [data-act="${act}"]`)?.addEventListener("click", run);
  on("clear-search", () => { query = ""; render(container); });
  on("clear-filters", () => { criteria = {}; render(container); });
  on("add", () => { location.hash = "#add"; });
}

// Hand-typed entries only. The Worker relabels one "adjusted" once it has been
// edited, but it stays in the manual statement, so check that as well.
function isHandTyped(t) {
  return t.entry_type === "manual" || t.statement_type === "manual";
}

function openDetail(id, container) {
  const t = store.rows.find((r) => r.id === id);
  if (!t) return;
  const node = document.createElement("div");
  node.className = "sheet-content";
  node.innerHTML = detailView(t);
  node.querySelector("#sheet-close").addEventListener("click", closeSheet);
  node.querySelector("#edit-btn").addEventListener("click", () => {
    node.innerHTML = editView(t);
    node.querySelector("#cancel-btn").addEventListener("click", closeSheet);
    node.querySelector("#save-btn").addEventListener("click", () => saveEdit(t, node, container));
    wireAmount(t, node);
  });
  node.querySelector("#delete-btn")?.addEventListener("click", (e) => removeEntry(t, e.target));
  openSheet(node);
}

function field(label, value) {
  return `<div class="kv"><span>${label}</span><b>${esc(value ?? "—")}</b></div>`;
}

function detailView(t) {
  return `
    <div class="sheet-head"><h2>${esc(t.merchant || t.description)}</h2><button id="sheet-close" class="icon-btn">✕</button></div>
    ${field("Amount", formatMYR(t.amount))}
    ${field("Date", formatDate(t.posting_date || t.transaction_date))}
    ${field("Description", t.description)}
    ${field("Tag", t.tag)}
    ${field("Category", t.category || t.merchant_category)}
    ${field("Bank / Card", `${t.bank_id || "—"} · ••${t.card?.last4 || "—"} (${t.card?.network || "—"})`)}
    ${field("Currency", t.currency)}
    ${field("Original", t.original_amount ? `${t.original_amount} ${t.original_currency || ""}` : "—")}
    ${field("Entry type", t.entry_type)}
    ${field("Notes", t.notes)}
    <div class="sheet-actions">
      ${isHandTyped(t) ? `<button id="delete-btn" class="ghost-btn danger">Delete</button>` : ""}
      <button id="edit-btn" class="primary-btn">Edit</button>
    </div>
  `;
}

function editView(t) {
  const tagOpts = (store.config?.tags?.fixed || Object.keys(TAG_COLORS))
    .map((tg) => `<option value="${esc(tg)}" ${tg === t.tag ? "selected" : ""}>${esc(tg)}</option>`).join("");
  // Edit the single "date" the rest of the UI keys off (posting_date, with
  // transaction_date kept in sync — same convention as manual entries).
  const dateVal = (t.posting_date || t.transaction_date || "").slice(0, 10);
  return `
    <div class="sheet-head"><h2>Edit transaction</h2></div>
    <label>Date<input id="e-date" type="date" value="${esc(dateVal)}"></label>
    <label>Description<input id="e-desc" value="${esc(t.description)}"></label>
    <label>Amount<input id="e-amt" type="number" step="0.01" value="${esc(t.amount)}" aria-describedby="e-amt-preview"></label>
    <div id="e-amt-preview" class="amt-preview" aria-live="polite"></div>
    <label>Tag<select id="e-tag">${tagOpts}</select></label>
    <label>Category<input id="e-cat" value="${esc(t.category)}"></label>
    <label>Notes<textarea id="e-notes">${esc(t.notes)}</textarea></label>
    <div class="sheet-actions">
      <button id="cancel-btn" class="ghost-btn">Cancel</button>
      <button id="save-btn" class="primary-btn">Save</button>
    </div>
  `;
}

// The amount that will be saved for what is in the edit form, or null if there
// is no number. As on the Add tab, a plain number takes the tag's sign. A typed
// minus is kept, and so is the plus on a row that is already a credit under
// this tag (e.g. a reversed fee), so editing its notes can't turn it into spend.
function amountToSave(t, typed, tag) {
  if (String(typed).trim() === "" || !Number.isFinite(Number(typed))) return null;
  const n = Number(typed);
  if (n < 0 || (Number(t.amount) > 0 && tag === t.tag)) return n;
  return n === 0 ? 0 : signedAmount(tag, n);
}

// Keep the sign right as the tag changes, and say what will be saved.
function wireAmount(t, node) {
  const amt = node.querySelector("#e-amt");
  const tagSel = node.querySelector("#e-tag");
  const preview = node.querySelector("#e-amt-preview");
  let lastTag = tagSel.value;

  const show = () => {
    const n = amountToSave(t, amt.value, tagSel.value);
    preview.textContent = n === null
      ? "Enter an amount"
      : `Saves as: ${formatMYR(n)}${n ? ` (${n < 0 ? "Spend" : "Credit"})` : ""}`;
    preview.className = `amt-preview ${n === null ? "" : n < 0 ? "neg" : "pos"}`;
  };
  tagSel.addEventListener("change", () => {
    const tag = tagSel.value;
    if (isCreditTag(tag) !== isCreditTag(lastTag) && Number(amt.value)) {
      const size = Math.abs(Number(amt.value));
      // Back on the saved tag: the sign it was saved with, which may be unusual.
      amt.value = tag === t.tag && Number(t.amount) ? size * Math.sign(t.amount) : signedAmount(tag, size);
    }
    lastTag = tag;
    show();
  });
  amt.addEventListener("input", show);
  show();
}

async function removeEntry(t, btn) {
  const what = `"${t.merchant || t.description || "this entry"}" (${formatMYR(t.amount)})`;
  if (!window.confirm(`Delete ${what}? This can't be undone.`)) return;
  btn.disabled = true; btn.textContent = "Deleting…";
  try {
    await deleteTransaction(t.id);
  } catch { // the API helper already showed why
    btn.disabled = false; btn.textContent = "Delete";
    return;
  }
  dropTransaction(t.id);
  closeSheet();
  showToast("Entry deleted");
  rerenderTab("transactions");
}

async function saveEdit(t, node, container) {
  const tag = node.querySelector("#e-tag").value;
  const amount = amountToSave(t, node.querySelector("#e-amt").value, tag);
  if (amount === null) { showToast("Amount is required", "error"); return; }
  const payload = {
    id: t.id,
    description: node.querySelector("#e-desc").value,
    amount: String(amount),
    tag,
    category: node.querySelector("#e-cat").value,
    notes: node.querySelector("#e-notes").value,
  };
  // Keep posting_date and transaction_date in sync to the edited date.
  const date = node.querySelector("#e-date").value;
  if (date) {
    payload.posting_date = date;
    payload.transaction_date = date;
  }
  const btn = node.querySelector("#save-btn");
  btn.disabled = true; btn.textContent = "Saving…";
  try {
    await updateTransaction(payload);
    store.raw = null; // force reload so the edit (and adjusted badge) shows
    await loadStore();
    closeSheet();
    showToast("Transaction updated");
    render(container);
  } catch {
    btn.disabled = false; btn.textContent = "Save";
  }
}
