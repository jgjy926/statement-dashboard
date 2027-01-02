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
