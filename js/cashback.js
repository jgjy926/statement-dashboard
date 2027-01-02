// Cash Back tab: analytics (KPIs + 3/6/12-month trend) · by bank/card
// (clickable to filter) · transaction list. Period filter by year / month.
import { store, loadStore, formatMYR, formatDate, skeleton } from "./app.js";
import { monthlyBars } from "./charts.js";
import { nonPurchaseSpend } from "./filters.js";
import { esc, emptyHtml } from "./util.js";

let year = "";       // "" = all years
let month = "";      // "" = all months ("01".."12")
let trendWin = 6;    // 3 | 6 | 12
let selectedCard = null; // last4 filter for the list

const isCashback = (t) => t.tag === "Cash Back" && Number(t.amount) > 0;

function inPeriod(t) {
  const d = t.posting_date || t.transaction_date || "";
  return (!year || d.slice(0, 4) === year) && (!month || d.slice(5, 7) === month);
}

export async function render(container) {
  if (!store.raw) await loadStore();
  if (!container.isConnected) return; // the user left this tab while it loaded

  const allCB = store.rows.filter(isCashback);
  const cb = allCB.filter(inPeriod);

  // KPIs
  const total = cb.reduce((s, t) => s + Number(t.amount), 0);
  const monthsSpan = new Set(cb.map((t) => (t.posting_date || t.transaction_date || "").slice(0, 7))).size || 1;
  const monthlyAvg = total / monthsSpan;
  // Effective rate = cash back ÷ spend in the same period.
  const spendRows = store.rows.filter((t) => Number(t.amount) < 0 && inPeriod(t));
  const spend = spendRows.reduce((s, t) => s + Math.abs(Number(t.amount)), 0);
  const rate = spend ? (total / spend) * 100 : 0;
  const extras = nonPurchaseSpend(spendRows);

  // By bank → card
  const byBank = {};
  for (const t of cb) {
    const b = (byBank[t.bank_id] = byBank[t.bank_id] || { total: 0, cards: {} });
    b.total += Number(t.amount);
    const l4 = t.card?.last4 || "—";
    const c = (b.cards[l4] = b.cards[l4] || { total: 0, name: t.card?.name, network: t.card?.network });
    c.total += Number(t.amount);
  }
  const bestCard = Object.values(byBank)
    .flatMap((b) => Object.entries(b.cards).map(([l4, c]) => ({ l4, ...c })))
    .sort((a, b) => b.total - a.total)[0];

  // Years for the filter
  const years = [...new Set(allCB.map((t) => (t.posting_date || t.transaction_date || "").slice(0, 4)))].sort().reverse();

  const list = (selectedCard ? cb.filter((t) => (t.card?.last4 || "—") === selectedCard) : cb)
    .sort((a, b) =>
      (b.posting_date || b.transaction_date || "").localeCompare(a.posting_date || a.transaction_date || "")
    );

  container.innerHTML = `
    <div class="tab-head"><h1>Cash Back</h1></div>

    <div class="panel">
      <div class="cb-filters">
        <label>Year<select id="cb-year"><option value="">All</option>${years.map((y) => `<option value="${esc(y)}" ${y === year ? "selected" : ""}>${esc(y)}</option>`).join("")}</select></label>
        <label>Month<select id="cb-month"><option value="">All</option>${monthOptions(month)}</select></label>
      </div>
      <div class="cards-grid">
        <div class="stat-card"><div class="stat-lbl">Total earned</div><div class="stat-val">${formatMYR(total)}</div></div>
        <div class="stat-card"><div class="stat-lbl">Monthly avg</div><div class="stat-val">${formatMYR(monthlyAvg)}</div></div>
        <div class="stat-card"><div class="stat-lbl">Effective rate</div><div class="stat-val">${rate.toFixed(2)}%</div>${
          extras ? `<div class="stat-note">Spend includes ${formatMYR(extras.total)} in ${extras.label}</div>` : ""}</div>
        <div class="stat-card"><div class="stat-lbl">Top card</div><div class="stat-val sm">${bestCard ? `••${esc(bestCard.l4)}<br><small>${formatMYR(bestCard.total)}</small>` : "—"}</div></div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Trend</h2>
        <div class="seg" id="cb-trend">
          ${[3, 6, 12].map((w) => `<button data-w="${w}" class="${trendWin === w ? "on" : ""}">${w}M</button>`).join("")}
        </div>
      </div>
      <div class="chart-box"><canvas id="cb-bars"></canvas></div>
    </div>

    ${cb.length ? `<div class="panel">
      <h2>By bank &amp; card</h2>
      <p class="hint">Tap a card to filter the list below.</p>
      ${Object.entries(byBank).map(([bank, b]) => `
        <div class="cb-bank">
          <div class="cb-bank-head"><b>${esc(store.config?.banks?.[bank]?.bank_name || bank)}</b><span>${formatMYR(b.total)}</span></div>
          ${Object.entries(b.cards).map(([l4, c]) => `
            <div class="cb-card-row ${selectedCard === l4 ? "sel" : ""}" data-last4="${esc(l4)}">
              <span>${esc(c.name || "Card")} ••${esc(l4)}</span><b>${formatMYR(c.total)}</b>
            </div>`).join("")}
        </div>`).join("")}
    </div>

    <div class="panel">
      <h2>Transactions ${selectedCard ? `<span class="count-pill">••${esc(selectedCard)}</span>` : ""}</h2>
      <ul class="list">
        ${list.map((t) => `
          <li class="list-row">
            <div><strong>${esc(t.merchant || t.description)}</strong><div class="txn-sub">${formatDate(t.posting_date || t.transaction_date)} · ••${esc(t.card?.last4 || "—")}</div></div>
            <div class="right txn-amt pos">${formatMYR(t.amount)}</div>
          </li>`).join("")}
      </ul>
    </div>` : `<div class="panel">${noCashBackHtml()}</div>`}
  `;

  monthlyBars(document.getElementById("cb-bars"), allCB, trendWin, "#34a853");

  container.querySelector('[data-act="all-periods"]')?.addEventListener("click", () => {
    year = ""; month = ""; selectedCard = null;
    render(container);
  });
  document.getElementById("cb-year").addEventListener("change", (e) => { year = e.target.value; selectedCard = null; render(container); });
  document.getElementById("cb-month").addEventListener("change", (e) => { month = e.target.value; selectedCard = null; render(container); });
  container.querySelectorAll("#cb-trend button").forEach((b) =>
    b.addEventListener("click", () => { trendWin = Number(b.dataset.w); render(container); }));
  container.querySelectorAll(".cb-card-row").forEach((row) =>
    row.addEventListener("click", () => {
      selectedCard = selectedCard === row.dataset.last4 ? null : row.dataset.last4;
      render(container);
    }));
}

const monthName = (i) => new Date(2000, i, 1).toLocaleDateString("en-GB", { month: "long" });

// Shown in place of both lists when the chosen period has no cash back.
function noCashBackHtml() {
  if (!year && !month) {
    return emptyHtml("No cash back yet", "Transactions tagged Cash Back show up here.");
  }
  const period = [month && monthName(Number(month) - 1), year].filter(Boolean).join(" ");
  return emptyHtml(`No cash back in ${period}`, "", [["all-periods", "Show all periods"]]);
}

function monthOptions(sel) {
  return Array.from({ length: 12 }, (_, i) => {
    const m = String(i + 1).padStart(2, "0");
    const name = monthName(i);
    return `<option value="${m}" ${m === sel ? "selected" : ""}>${name}</option>`;
  }).join("");
}
