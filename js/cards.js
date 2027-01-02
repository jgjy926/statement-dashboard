// Cards tab: all cards grouped by bank, derived from statements.
import { store, loadStore, formatMYR, formatDate, showToast, updateActivityBadge, rerenderTab } from "./app.js";
import { deriveCards, setCardPaid, setCardNil, setCardStatus } from "./api.js";
import { setFilter } from "./transactions.js";
import { esc } from "./util.js";

const NETWORK = {
  visa: { label: "VISA", cls: "visa" },
  mastercard: { label: "Mastercard", cls: "mc" },
  amex: { label: "AMEX", cls: "amex" },
};

function netBadge(network) {
  const n = NETWORK[(network || "").toLowerCase()] || { label: network || "Card", cls: "generic" };
  return `<span class="net ${n.cls}">${esc(n.label)}</span>`;
}

export function monthYear(iso) {
  const d = new Date(`${(iso || "").slice(0, 10)}T00:00:00`);
  if (isNaN(d)) return esc(iso) || "—";
  return d.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
}

// A short month like "Aug" (no year), for compact buttons.
function monthShort(iso) {
  const d = new Date(`${(iso || "").slice(0, 10)}T00:00:00`);
  if (isNaN(d)) return esc(iso);
  return d.toLocaleDateString("en-GB", { month: "short" });
}

// Turn a card's awaited cycles into display parts. The headline names the
// NEWEST awaited cycle (the "current" statement the Nil button clears); older
// unbilled cycles are summarised as "+N earlier". `target` is the cycle the
// Nil action acts on. Shared by the per-card banner and the top summary.
export function watchParts(w) {
  const m = w.missing;
  const newest = m[m.length - 1];
  const earlier = m.length - 1;
  const earlierNote = earlier ? ` · +${earlier} earlier` : "";

  if (w.status === "dormant") {
    return {
      icon: "⋯",
      headline: `No statement since ${monthYear(w.last_statement_date)}`,
      sub: `${m.length} cycles behind`,
      target: newest,
    };
  }
  const headline = newest.overdue
    ? `${monthYear(newest.statement_date)} statement overdue`
    : `Awaiting ${monthYear(newest.statement_date)} statement`;
  return {
    icon: newest.overdue ? "⚠" : "⏳",
    headline: `${headline}${earlierNote}`,
    sub: `${newest.overdue ? "was due" : "due ~"} ${formatDate(newest.due_date)}`,
    target: newest,
  };
}

// The full missing/no-spend block for a card: the awaited banner (with a Nil
// button that clears the current cycle, and a Close button for a card whose
// statements have stopped for good, e.g. an ended balance transfer) and/or a
// confirmed no-spend note (with Undo). Both can show at once when a card is
// part-cleared, part-awaited.
function missingBanner(c) {
  const w = c.stmt_watch;
  if (!w) return "";
  const attrs = `data-bank="${esc(c.bank_id)}" data-last4="${esc(c.last4)}"`;
  let html = "";

  if (w.missing.length) {
    const p = watchParts(w);
    html += `<div class="cc-missing ${w.status}">
      <span class="ccm-ico">${p.icon}</span>
      <span class="ccm-txt"><b>${p.headline}</b><i>${p.sub}</i></span>
      <button class="ccm-nil" ${attrs} data-cycle="${p.target.ym}"
        title="No spend this cycle — clear ${monthYear(p.target.statement_date)}">Nil ${monthShort(p.target.statement_date)}</button>
      <button class="ccm-close ${c.suggest_close ? "suggest" : ""}" ${attrs} data-after="${w.last_statement_date}"
        title="Card closed or balance transfer ended — stop expecting statements">Close</button>
    </div>
    ${c.suggest_close ? `<div class="ccm-hint">Looks finished — close the card if no more statements are coming.</div>` : ""}`;
  }

  if (w.nil.length) {
    const months = w.nil.map((n) => monthYear(n.statement_date)).join(", ");
    const cycles = w.nil.map((n) => n.ym).join(",");
    html += `<div class="cc-missing cleared">
      <span class="ccm-ico">✓</span>
      <span class="ccm-txt"><b>No spend confirmed</b><i>${months}</i></span>
      <button class="ccm-undo" ${attrs} data-cycles="${cycles}">Undo</button>
      ${w.missing.length ? "" : `<button class="ccm-close ${c.suggest_close ? "suggest" : ""}" ${attrs} data-after="${w.last_statement_date}"
        title="Card closed or balance transfer ended — stop expecting statements">Close</button>`}
    </div>`;
  }
  return html;
}

// A closed card: no figures or warnings, just what it was and a way back.
function closedCardHtml(c) {
  const bits = [esc(c.closed.reason), c.closed.closed_after && `last statement ${monthYear(c.closed.closed_after)}`]
    .filter(Boolean).join(" · ");
  return `
    <div class="credit-card is-closed" id="card-${esc(c.bank_id)}-${esc(c.last4)}" data-bank="${esc(c.bank_id)}" data-last4="${esc(c.last4)}">
      <div class="cc-head">
        <span class="cc-title">${esc(c.name || "Card")}</span>
        <span class="cc-tags"><span class="closed-badge">CLOSED</span>${netBadge(c.network)}</span>
      </div>
      <div class="cc-num">•••• ${esc(c.last4)}</div>
      ${bits ? `<div class="cc-closed-note">${bits}</div>` : ""}
      <button class="cc-reopen" data-bank="${esc(c.bank_id)}" data-last4="${esc(c.last4)}">↩︎ Reopen</button>
    </div>`;
}

function cardHtml(c) {
  const usage = c.credit_limit
    ? Math.min(100, Math.round((Math.abs(c.closing_balance || 0) / c.credit_limit) * 100))
    : null;
  const hasDue = Number(c.due_amount) > 0;
  return `
    <div class="credit-card ${c.paid ? "is-paid" : ""}" id="card-${esc(c.bank_id)}-${esc(c.last4)}" data-bank="${esc(c.bank_id)}" data-last4="${esc(c.last4)}">
      <div class="cc-head">
        <span class="cc-title">${esc(c.name || "Card")}</span>
        <span class="cc-tags">
          ${c.paid ? `<span class="paid-badge">PAID</span>` : ""}
          ${c.is_supplementary ? `<span class="supp">SUPP</span>` : ""}
          ${netBadge(c.network)}
        </span>
      </div>
      <div class="cc-num">•••• ${esc(c.last4)}</div>
      <div class="cc-figures">
        ${hasDue ? `<span><i>Due</i> ${formatMYR(c.due_amount)}</span>
        <span><i>by</i> ${formatDate(c.due_date)}</span>` : ""}
        ${c.period_subtotal != null
          ? `<span><i>Statement</i> ${formatMYR(c.period_subtotal)}</span>`
          : `<span><i>Spent</i> ${formatMYR(c.spend)}</span>`}
        ${hasDue && c.credit_limit ? `<span><i>Limit</i> ${formatMYR(c.credit_limit)}</span>` : ""}
      </div>
      ${usage != null ? `<div class="usage"><div class="usage-fill" style="width:${usage}%"></div></div>` : ""}
      ${missingBanner(c)}
      ${Number(c.required_swipes) ? `<div class="sweep">
        <span><i>Sweeps</i> ${c.sweeps}/${Number(c.required_swipes)}</span>
        <span><i>To waive</i> ${c.sweeps_pending}</span>
        ${c.months_left != null ? `<span><i>Resets in</i> ${c.months_left}mo</span>` : ""}
      </div>` : ""}
      ${!c.is_supplementary && c.cycle_statement_id ? `<button class="paid-toggle" data-stmt="${esc(c.cycle_statement_id)}" data-last4="${esc(c.last4)}" data-paid="${c.paid ? 1 : 0}">
        ${c.paid ? "↩︎ Unpaid" : "✓ Paid"}</button>` : ""}
    </div>`;
}

// Paid / no-spend / closed marks only change small dashboard_state maps that
// deriveCards reads straight from store.raw. So patch the map in place and
// re-render at once, then save in the background. The old flow reloaded /data
// after every tap, which re-downloads every year file from Koofr (slow).
// If the save fails (the API helper already shows an error toast), the
// touched keys are put back. `patch` maps key → new value; undefined deletes.
let saveQueue = Promise.resolve();
async function optimisticWrite(mapName, patch, save, toast) {
  const raw = store.raw;
  const map = (raw[mapName] = raw[mapName] || {});
  const before = {};
  for (const k of Object.keys(patch)) before[k] = map[k];
  const apply = (vals) => {
    for (const [k, v] of Object.entries(vals)) {
      if (v === undefined) delete map[k];
      else map[k] = v;
    }
  };
  const rerender = () => {
    updateActivityBadge();
    // Only if Cards is still showing: the save may outlast the visit.
    rerenderTab("cards");
  };

  apply(patch);
  rerender();
  // The Worker read-modify-writes dashboard_state.json, so two saves in flight
  // at once could drop one. Queue them: each starts after the previous ends.
  const run = saveQueue.then(save);
  saveQueue = run.catch(() => {});
  try {
    await run;
    showToast(toast);
  } catch {
    // A refresh meanwhile replaced store.raw with server truth: leave it.
    if (store.raw !== raw) return;
    apply(before);
    rerender();
  }
}

// The Activity tab links each awaiting card here: it sets the card to focus,
// then navigates to #cards, and render() scrolls to and flashes it.
let pendingFocus = null;
export function focusCard(bankId, last4) {
  pendingFocus = `card-${bankId}-${last4}`;
}

export async function render(container) {
  if (!store.raw) await loadStore();
  if (!container.isConnected) return; // the user left this tab while it loaded
  const all = deriveCards(store.raw);
  const cards = all.filter((c) => !c.closed);
  const closed = all.filter((c) => c.closed);
  const bankLabel = (b) => (store.config?.banks?.[b]?.bank_name) || b;

  const byBank = {};
  for (const c of cards) (byBank[c.bank_id] = byBank[c.bank_id] || []).push(c);

  // Closed cards sit in one collapsed panel at the bottom; it opens by itself
  // when the Activity tab asked to focus one of them.
  const focusClosed = pendingFocus && closed.some((c) => `card-${c.bank_id}-${c.last4}` === pendingFocus);
  const closedPanel = closed.length ? `
      <details class="panel closed-panel" ${focusClosed ? "open" : ""}>
        <summary><h2>Closed cards</h2><span class="count-pill">${closed.length}</span></summary>
        <div class="cards-col">${closed.map((c) => closedCardHtml({ ...c, name: `${c.name || "Card"} · ${bankLabel(c.bank_id)}` })).join("")}</div>
      </details>` : "";

  container.innerHTML = `
    <div class="tab-head"><h1>Cards</h1></div>
    ${Object.keys(byBank).length ? Object.entries(byBank).map(([bank, list]) => `
      <div class="panel">
        <h2>${esc(bankLabel(bank))}</h2>
        <div class="cards-col">${list.map(cardHtml).join("")}</div>
      </div>`).join("") : `<div class="empty">${closed.length ? "No open cards" : "No cards found"}</div>`}
    ${closedPanel}
  `;

  // Arrived from an Activity row → scroll to (and briefly flash) that card.
  if (pendingFocus) {
    const el = container.querySelector(`#${CSS.escape(pendingFocus)}`);
    pendingFocus = null;
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("flash");
      setTimeout(() => el.classList.remove("flash"), 1600);
    }
  }

  // Tap a card → open Transactions pre-filtered to that card.
  container.querySelectorAll(".credit-card").forEach((el) =>
    el.addEventListener("click", () => {
      setFilter({ bank: el.dataset.bank, last4: el.dataset.last4 });
      location.hash = "#transactions";
    })
  );

  // Paid toggle — must not also trigger the card's tap-to-filter.
  container.querySelectorAll(".paid-toggle").forEach((btn) =>
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const paid = btn.dataset.paid === "1";
      const key = `${btn.dataset.stmt}:${btn.dataset.last4}`;
      optimisticWrite("paid_status",
        { [key]: paid ? undefined : { paid: true, paid_at: new Date().toISOString() } },
        () => setCardPaid({ statement_id: btn.dataset.stmt, last4: btn.dataset.last4, paid: !paid }),
        paid ? "Marked unpaid" : "Marked paid");
    })
  );

  // "Nil <month>" → mark the current awaited cycle as no-spend; "Undo" → clear
  // the no-spend marks again. Both must not trigger the card's tap-to-filter.
  const nilWrite = (btn, cycles, nil) => {
    const patch = {};
    for (const ym of cycles) {
      patch[`${btn.dataset.bank}:${btn.dataset.last4}:${ym}`] =
        nil ? { nil: true, marked_at: new Date().toISOString() } : undefined;
    }
    optimisticWrite("nil_statements", patch,
      () => setCardNil({ bank_id: btn.dataset.bank, last4: btn.dataset.last4, cycles, nil }),
      nil ? "Marked no-spend" : "No-spend removed");
  };
  container.querySelectorAll(".ccm-nil").forEach((btn) =>
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      nilWrite(btn, [btn.dataset.cycle], true);
    })
  );
  container.querySelectorAll(".ccm-undo").forEach((btn) =>
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      nilWrite(btn, btn.dataset.cycles.split(","), false);
    })
  );

  // "Close" → mark the card closed as of its last statement (asks for a short
  // reason); "Reopen" → clear the mark. Neither may trigger tap-to-filter.
  const statusWrite = (btn, body, toast) => {
    const key = `${btn.dataset.bank}:${btn.dataset.last4}`;
    const value = body.status === "closed"
      ? {
          status: "closed",
          closed_after: body.closed_after ? body.closed_after.slice(0, 10) : null,
          reason: (body.reason || "").trim().slice(0, 80) || null,
        }
      : undefined;
    optimisticWrite("card_status", { [key]: value },
      () => setCardStatus({ bank_id: btn.dataset.bank, last4: btn.dataset.last4, ...body }),
      toast);
  };
  container.querySelectorAll(".ccm-close").forEach((btn) =>
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const reason = window.prompt(
        `Close •••• ${btn.dataset.last4}? It stops expecting statements and drops out of what's owed. ` +
        "A newer statement reopens it.\n\nReason (optional):",
        "Balance transfer ended"
      );
      if (reason === null) return; // cancelled
      statusWrite(btn, { status: "closed", closed_after: btn.dataset.after, reason }, "Card closed");
    })
  );
  container.querySelectorAll(".cc-reopen").forEach((btn) =>
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      statusWrite(btn, { status: "active" }, "Card reopened");
    })
  );
}
