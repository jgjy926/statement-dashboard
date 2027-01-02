// Builds mobile/www — the web bundle the Android app ships — from the same files
// GitHub Pages serves (index.html, app.css, js/). No source is forked: the phone
// app and the web app are the same code.
//
// Extras applied to the copy only:
//   - The Merchants tab is left out (merchant clean-up now runs through the local
//     enrichment flow on the PC), and so is the local LLM bridge (localhost:5057,
//     unreachable from a phone anyway): its config, Settings rows and health probe.
//     Each edit must match exactly — if the source drifts the build fails loudly
//     instead of shipping a half-patched app.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mobile = resolve(here, '..');
const repo = resolve(mobile, '..');
const www = join(mobile, 'www');

// Apply [find, replace] edits to a copied file; every find must match.
async function patch(rel, edits) {
  const file = join(www, rel);
  let src = await readFile(file, 'utf8');
  for (const [find, repl] of edits) {
    const next = src.replace(find, repl);
    if (next === src) throw new Error(`build-www: ${rel} no longer matches ${find} — update scripts/build-www.mjs`);
    src = next;
  }
  await writeFile(file, src);
}

await rm(www, { recursive: true, force: true });
await mkdir(www, { recursive: true });
await cp(join(repo, 'js'), join(www, 'js'), {
  recursive: true,
  filter: (p) => !p.endsWith('merchants.js'),
});
await cp(join(repo, 'app.css'), join(www, 'app.css'));
await cp(join(repo, 'index.html'), join(www, 'index.html'));
await cp(join(repo, 'vendor'), join(www, 'vendor'), { recursive: true }); // Chart.js

// ---- drop the Merchants tab
await patch('js/app.js', [
  [/^import \* as merchants from "\.\/merchants\.js";\r?\n/m, ''],
  [/^ *merchants: \{ mod: merchants, label: "Merchants" \},\r?\n/m, ''],
  [/ *merchants: "🏷️",/, ''],
]);

// ---- drop the local LLM bridge
await patch('js/config.js', [
  [/\r?\n\/\/ Local LLM bridge[\s\S]*?export const LLM_BRIDGE = [^\n]*\n?/, '\n'],
]);
await patch('js/settings.js', [
  ['connection + LLM bridge health', 'connection'],
  ['import { API_BASE, LLM_BRIDGE } from "./config.js";', 'import { API_BASE } from "./config.js";'],
  [/ *<div class="kv"><span>LLM bridge<\/span>[^\n]*\n/, ''],
  [/ *<div class="kv"><span>Bridge URL<\/span>[^\n]*\n/, ''],
  [/ *<p class="hint">The LLM bridge[^\n]*\n/, ''],
  [/\r?\n *\/\/ Probe the local bridge[^\n]*\n *checkBridge\(\);\r?\n/, '\n'],
  [/\r?\nasync function checkBridge\(\) \{[\s\S]*$/, '\n'],
]);

// Nothing in the bundle may still point at the removed pieces.
for (const rel of ['js/app.js', 'js/config.js', 'js/settings.js']) {
  const src = await readFile(join(www, rel), 'utf8');
  if (/merchants\.js|LLM_BRIDGE|llm_bridge|5057/.test(src)) throw new Error(`build-www: ${rel} still references Merchants/LLM`);
}
console.log(`www built from ${repo} (Merchants tab + LLM bridge excluded)`);
