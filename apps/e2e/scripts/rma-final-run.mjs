#!/usr/bin/env node
/**
 * RMA v2: data for the mockup's "Testy końcowe" tab (#4624).
 *
 * Reads one Playwright JSON report of the whole `tests/rma` run, the e2e matrix
 * and the pixel-parity log written since the run started, and writes
 * `src/rma-final-run.json` for the mockup build. Every number in the tab comes
 * from these files, so the sign-off cannot say more than the run proved.
 *
 * Usage: node scripts/rma-final-run.mjs <report.json> <mockup-out-dir>
 */
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const RUN = resolve(HERE, '../local-e2e-runs/rma');
const SRC = resolve(HERE, '../../../docs/plans/mockups/returns-rma-v2/src');
const [reportPath, out] = process.argv.slice(2);
if (!reportPath || !out) {
  console.error('usage: rma-final-run.mjs <report.json> <mockup-out-dir>');
  process.exit(1);
}

const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const startedAt = report.stats.startTime;
const since = (r) => r.at >= startedAt;
const readJsonl = (file) =>
  existsSync(file)
    ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : [];

// Every test, grouped by spec file, with its final status and the reason a skip gave.
const specs = new Map();
const walk = (suite) => {
  for (const spec of suite.specs ?? []) {
    for (const t of spec.tests) {
      if (t.projectName !== 'rma') continue;
      const last = t.results.at(-1);
      const skip = t.annotations.find((a) => a.type === 'skip');
      const file = spec.file.replace(/^.*tests\/rma\//, '');
      const row = {
        title: spec.title,
        status: t.status === 'expected' ? 'passed' : t.status === 'skipped' ? 'skipped' : t.status === 'flaky' ? 'flaky' : 'failed',
        durationMs: t.results.reduce((s, r) => s + r.duration, 0),
        reason: skip?.description ?? null,
        error: t.status === 'unexpected' ? (last?.error?.message ?? '').split('\n')[0].slice(0, 300) : null,
      };
      if (!specs.has(file)) specs.set(file, []);
      specs.get(file).push(row);
    }
  }
  for (const child of suite.suites ?? []) walk(child);
};
for (const suite of report.suites) walk(suite);

const all = [...specs.values()].flat();
const count = (s) => all.filter((t) => t.status === s).length;

// The matrix cells this run wrote, latest per feature and platform, with their screenshots.
mkdirSync(resolve(out, 'shots/final'), { recursive: true });
const latest = new Map();
for (const r of readJsonl(resolve(RUN, 'matrix.jsonl')).filter(since)) latest.set(`${r.feature}|${r.platform}`, r);
const cells = [...latest.values()].map((r) => {
  let shot = null;
  if (r.shot && existsSync(r.shot)) {
    shot = `shots/final/${basename(r.shot)}`;
    copyFileSync(r.shot, resolve(out, shot));
  }
  return { feature: r.feature, platform: r.platform, status: r.status, note: r.note, test: r.test, at: r.at, shot };
});

// Pixel parity from this run: every state, viewport and theme.
const parityRows = new Map();
for (const r of readJsonl(resolve(RUN, 'parity.jsonl')).filter(since)) parityRows.set(`${r.state}|${r.viewport}|${r.theme}`, r);
const parity = [...parityRows.values()];
const BUDGET = 0.01;

const git = (cmd) => execSync(`git ${cmd}`, { cwd: HERE }).toString().trim();
const data = {
  generatedAt: new Date().toISOString(),
  startedAt,
  durationMs: report.stats.duration,
  commit: git('rev-parse --short HEAD'),
  branch: git('rev-parse --abbrev-ref HEAD'),
  totals: { all: all.length, passed: count('passed'), failed: count('failed'), skipped: count('skipped'), flaky: count('flaky') },
  parity: {
    total: parity.length,
    within: parity.filter((p) => p.ratio <= BUDGET).length,
    worst: parity.reduce((m, p) => Math.max(m, p.ratio), 0),
    budget: BUDGET,
  },
  specs: [...specs.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([file, tests]) => ({ file, tests })),
  cells,
};
writeFileSync(resolve(SRC, 'rma-final-run.json'), `${JSON.stringify(data, null, 2)}\n`);
console.log(
  `tests ${data.totals.passed}/${data.totals.all} passed, ${data.totals.failed} failed, ${data.totals.skipped} skipped; ` +
    `parity ${data.parity.within}/${data.parity.total}; cells ${cells.length}`
);
