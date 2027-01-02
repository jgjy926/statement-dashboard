// Worker connection. API_BASE has no trailing slash.
//
// SECURITY: this file is public on GitHub Pages, so no secret may go in it. The
// Worker access code is typed on each device (see auth.js); Koofr credentials
// live only in the Worker's env.
export const API_BASE = "https://statement-parser-api.jgjy926.workers.dev";

// Local LLM bridge (python llm_bridge.py). Only reachable when the dashboard
// is opened on the same PC; the Merchants tab degrades gracefully if it's down.
export const LLM_BRIDGE = "http://localhost:5057";
