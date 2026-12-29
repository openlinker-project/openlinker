/**
 * Renders local-e2e-runs/rma/matrix.jsonl as matrix.json + matrix.html (#4624).
 * The last record per (feature, platform) wins. Usage: node scripts/rma-matrix-report.mjs
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const DIR = resolve(import.meta.dirname, '../local-e2e-runs/rma');
const SRC = resolve(DIR, 'matrix.jsonl');
if (!existsSync(SRC)) {
  console.error(`no ${SRC} yet - run the tests/rma platform specs first`);
  process.exit(1);
}
const cells = new Map();
for (const line of readFileSync(SRC, 'utf8').split('\n').filter(Boolean)) {
  const c = JSON.parse(line);
  cells.set(`${c.feature}|${c.platform}`, c);
}
const list = [...cells.values()].sort((a, b) => a.feature.localeCompare(b.feature) || a.platform.localeCompare(b.platform));
writeFileSync(resolve(DIR, 'matrix.json'), JSON.stringify(list, null, 2));
const platforms = ['allegro', 'shopify', 'prestashop', 'woocommerce', 'shoper', 'erli', 'amazon'];
const features = [...new Set(list.map((c) => c.feature))];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
const row = (f) =>
  `<tr><th>${esc(f)}</th>${platforms
    .map((p) => {
      const c = cells.get(`${f}|${p}`);
      if (!c) return '<td>-</td>';
      const shot = c.shot ? ` <a href="${esc(c.shot)}">zrzut</a>` : '';
      return `<td title="${esc(c.note)}">${esc(c.status)}${shot}</td>`;
    })
    .join('')}</tr>`;
writeFileSync(
  resolve(DIR, 'matrix.html'),
  `<!doctype html><meta charset="utf-8"><title>RMA matrix</title><table border="1" cellpadding="4"><tr><th></th>${platforms
    .map((p) => `<th>${p}</th>`)
    .join('')}</tr>${features.map(row).join('')}</table>`,
);
console.log(`${list.length} cells -> ${DIR}/matrix.html`);
