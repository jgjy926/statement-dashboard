// Small pure helpers shared by every tab. No imports, so nothing here can be
// caught in the app.js <-> tab import cycle.

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

// Every string that came from a statement, the Worker or the user must go
// through this before it is placed in an HTML template (text or attribute).
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ENTITIES[c]);
}

// Today as "YYYY-MM-DD" in the user's own time zone. Date.toISOString() is UTC,
// which is still yesterday in Malaysia until 8 am.
export function todayIso(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Credit tags store a positive amount; everything else is spend (negative).
// Matches the parser's convention (see transaction_parser.py).
const CREDIT_TAGS = new Set(["Cash Back", "Payment", "Refund"]);

export function isCreditTag(tag) {
  return CREDIT_TAGS.has(tag);
}

export function signedAmount(tag, magnitude) {
  const m = Math.abs(Number(magnitude) || 0);
  return isCreditTag(tag) ? m : -m;
}

// A "nothing here" block with one-tap ways out. Title, hint and labels are plain
// text (escaped here). Each action is [name, label]; the tab wires the buttons
// by their data-act name.
export function emptyHtml(title, hint = "", actions = []) {
  return `<div class="empty">
    <div class="empty-title">${esc(title)}</div>
    ${hint ? `<small>${esc(hint)}</small>` : ""}
    ${actions.length ? `<div class="empty-actions">${actions.map(([act, label]) =>
      `<button type="button" class="ghost-btn" data-act="${esc(act)}">${esc(label)}</button>`).join("")}</div>` : ""}
  </div>`;
}
