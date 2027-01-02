// The Worker access code. It is typed once per device and kept in that
// browser's storage only. It must never be written into a file in this repo:
// everything here is public.
const KEY = "statement-dashboard.access-code";

// Used when the browser blocks storage (the code then lasts until reload).
let memory = "";

export function getToken() {
  try {
    return localStorage.getItem(KEY) || memory;
  } catch {
    return memory;
  }
}

export function setToken(code) {
  memory = code;
  try {
    localStorage.setItem(KEY, code);
  } catch { /* storage blocked: memory copy is used */ }
}

export function clearToken() {
  memory = "";
  try {
    localStorage.removeItem(KEY);
  } catch { /* nothing stored */ }
}
