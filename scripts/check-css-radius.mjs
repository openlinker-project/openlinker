#!/usr/bin/env node
/**
 * Border-radius Scale Guard
 *
 * Fails `pnpm lint` if any tracked stylesheet under `apps/web/src` sets a
 * `border-radius` (or a per-corner `border-*-radius`) outside the four-step
 * scale declared in `apps/web/src/index.css`:
 *
 *   var(--radius-inner)    4px   small parts inside a control
 *   var(--radius-control)  6px   clickable / typeable things, nested boxes
 *   var(--radius-surface)  10px  standalone containers
 *   var(--radius-pill)     9999px  shapes that are round by nature
 *
 * plus the values that are not a size choice at all: `0`, `50%` / `100%`
 * (circles), `inherit`, and `1px` (the rounded line ends of a chevron drawn
 * from borders). A `calc()` / `min()` / `max()` is legal when every `var()`
 * inside it names a scale token, so a nested radius can still be derived as
 * `calc(var(--radius-surface) - 4px)`.
 *
 * Why: before this guard the stylesheet carried 6 radius tokens and about
 * 15 raw values (2px, 0.375rem, 0.625rem, 999px, 18px...), so a card at 14px
 * held a table header at 0 and a button at 8px sat next to one at 6px. Each
 * value was locally reasonable; together they read as two design systems.
 * The scale only stays a scale if a new raw value fails the build.
 *
 * Run with `--self-check` to exercise the value validator against synthetic
 * inputs. An empty corpus is fatal: a guard that finds nothing to check must
 * not report green.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_ROOT = resolve(ROOT, 'apps/web/src');
const REQUIRED_STYLESHEET = 'apps/web/src/index.css';

/**
 * The walk is filesystem-based, not `git ls-files`: the CI runner that runs
 * `pnpm lint` has no `git` on PATH, so a git-based walk passes locally and dies
 * with `spawnSync git ENOENT` in CI (`check-css-structure.mjs`,
 * `check-nul-bytes.mjs` and `check-repo-urls.mjs` document the same trap).
 *
 * Because a disk walk also sees untracked files, two name patterns are skipped:
 * a directory starting with `.` and one starting with a single `_`. No tracked
 * source under `apps/web/src` uses either (`__tests__` starts with two and is
 * still walked); both are the shape of local scratch, which would otherwise
 * fail a developer's lint for files CI never sees.
 */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage']);

export function isSkippedDir(name) {
  return SKIP_DIRS.has(name) || name.startsWith('.') || /^_[^_]/.test(name);
}

function listStylesheets(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!isSkippedDir(entry.name)) out.push(...listStylesheets(join(dir, entry.name)));
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      out.push(relative(ROOT, join(dir, entry.name)));
    }
  }
  return out;
}

const TOKEN = /^var\(--radius-(inner|control|surface|pill)\)$/;
const KEYWORDS = new Set(['0', '50%', '100%', 'inherit', '1px']);
const ANY_VAR = /var\(\s*--([a-zA-Z0-9-]+)[^)]*\)/g;
const ALLOWED_VARS = new Set(['radius-inner', 'radius-control', 'radius-surface', 'radius-pill']);

/** Returns null when the value is on the scale, else a reason string. */
export function validateRadiusValue(raw) {
  let value = raw.trim().replace(/\s*!important$/, '');
  if (value === '') return 'empty value';
  if (/^(calc|min|max|clamp)\(/.test(value)) {
    const vars = [...value.matchAll(ANY_VAR)].map((m) => m[1]);
    if (vars.length === 0) return `"${raw.trim()}" computes a radius without a scale token`;
    const bad = vars.filter((v) => !ALLOWED_VARS.has(v));
    return bad.length ? `"${raw.trim()}" uses --${bad.join(', --')}` : null;
  }
  const parts = value.match(/var\([^)]*\)|[^\s/]+/g) ?? [];
  for (const part of parts) {
    if (TOKEN.test(part) || KEYWORDS.has(part)) continue;
    return `"${part}" is not on the radius scale`;
  }
  return null;
}

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

export function findViolations(css) {
  const out = [];
  const clean = stripComments(css);
  const re = /border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius\s*:\s*([^;}]+)/g;
  let m;
  while ((m = re.exec(clean)) !== null) {
    const reason = validateRadiusValue(m[1]);
    if (reason) out.push({ line: clean.slice(0, m.index).split('\n').length, reason });
  }
  return out;
}

function selfCheck() {
  const ok = [
    'var(--radius-control)', '0', '50%', 'inherit', '1px',
    'var(--radius-surface) var(--radius-surface) 0 0',
    'calc(var(--radius-surface) - 4px)', 'var(--radius-pill) !important',
  ];
  const bad = ['8px', '999px', '0.5rem', 'var(--radius-md)', 'calc(8px - 2px)', 'var(--radius-surface) 4px', 'calc(var(--radius-lg) - 3px)'];
  const failures = [
    ...ok.filter((v) => validateRadiusValue(v) !== null).map((v) => `should pass: ${v}`),
    ...bad.filter((v) => validateRadiusValue(v) === null).map((v) => `should fail: ${v}`),
  ];
  const sample = '/* border-radius: 8px; */\n.a { border-radius: 3px; }\n.b{border-top-left-radius:var(--radius-inner)}';
  const found = findViolations(sample);
  if (found.length !== 1 || found[0].line !== 2) failures.push(`findViolations sample: ${JSON.stringify(found)}`);
  for (const [name, skipped] of [['_scratch', true], ['.cache', true], ['__tests__', false], ['features', false], ['node_modules', true]]) {
    if (isSkippedDir(name) !== skipped) failures.push(`isSkippedDir(${name}) should be ${skipped}`);
  }
  if (failures.length) {
    console.error(`check-css-radius self-check failed:\n  ${failures.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`check-css-radius self-check: ${ok.length + bad.length + 6} cases pass`);
}

function main() {
  const files = listStylesheets(SCAN_ROOT).sort();
  if (files.length === 0 || !files.includes(REQUIRED_STYLESHEET)) {
    console.error(
      `check-css-radius: ${REQUIRED_STYLESHEET} not found by the walk of apps/web/src - refusing to report green over nothing`,
    );
    process.exit(1);
  }
  const problems = [];
  for (const file of files) {
    for (const v of findViolations(readFileSync(resolve(ROOT, file), 'utf8'))) problems.push(`${file}:${v.line}  ${v.reason}`);
  }
  if (problems.length) {
    console.error(
      `check-css-radius: ${problems.length} border-radius value(s) off the scale. Use var(--radius-inner|control|surface|pill), 0, 50% or inherit:\n  ${problems.join('\n  ')}`,
    );
    process.exit(1);
  }
  console.log(`check-css-radius: ${files.length} stylesheet(s), every border-radius on the scale`);
}

if (process.argv.includes('--self-check')) selfCheck();
else main();
