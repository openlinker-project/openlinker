#!/usr/bin/env node
/**
 * Guard: component CSS stays in @openlinker/ui and the cascade layers stay intact
 *
 * The app stylesheet and the package stylesheet are ordered by cascade layers
 * (`@layer ol.tokens, ol.base, ol.components, app;`): the app always wins over
 * the package, whatever the specificity. That contract breaks quietly, so this
 * checks the four ways it has broken or would break:
 *
 *  1. Both entry files declare the same layer order, first.
 *  2. Every package stylesheet is imported into a package layer, and every app
 *     stylesheet in index.css into `app`.
 *  3. CSS imported from TypeScript (outside index.css) wraps itself in
 *     `@layer app`. Unlayered CSS beats every layer, so one such file silently
 *     overrides the whole design system.
 *  4. No app rule styles a package component on its own (every selector owned
 *     by one component in block-owners.json): that CSS belongs in the
 *     component's file. Overrides in an app context (`.page .button`) are fine.
 *     Exceptions go in ALLOWED with a reason.
 *
 * Run with --self-check to prove the checker still catches each case.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LAYER_ORDER = '@layer ol.tokens, ol.base, ol.components, app;';
const PACKAGE_LAYERS = new Set(['ol.tokens', 'ol.base', 'ol.components']);
const APP_INDEX = 'apps/web/src/index.css';
const PKG_INDEX = 'libs/ui/src/styles/index.css';

/** Selector -> reason. An app rule listed here may style a package block on its own. */
const ALLOWED = {};

const owners = JSON.parse(readFileSync(join(ROOT, 'libs/ui/src/styles/block-owners.json'), 'utf8'));

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const importsOf = (css) =>
  [...stripComments(css).matchAll(/@import\s+['"]([^'"]+)['"](?:\s+layer\(([\w.-]+)\))?\s*;/g)].map((m) => ({ spec: m[1], layer: m[2] }));

/** Selector lists of every style rule (not at-rule preludes), at any depth. */
function selectorsOf(css) {
  const out = [];
  let depth = 0;
  let start = 0;
  const text = stripComments(css);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') {
      const prelude = text.slice(start, i).trim();
      if (prelude && !prelude.startsWith('@')) out.push(prelude);
      depth++;
      start = i + 1;
    } else if (ch === '}') {
      depth--;
      start = i + 1;
    } else if (ch === ';' ) {
      start = i + 1;
    }
  }
  return out;
}

function splitList(prelude) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of prelude) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** The component a selector styles on its own, or null (mirrors the extraction rule). */
export function soleOwner(selector) {
  if (/\[data-testid|(^|[\s>+~(,])html\b|:root|body/.test(selector)) return null;
  const blocks = [...selector.matchAll(/\.([a-zA-Z][\w-]*)/g)]
    .map((m) => m[1])
    .filter((c) => !/^(is|has)-/.test(c))
    .map((c) => c.split('__')[0].split('--')[0]);
  if (!blocks.length) return null;
  const set = new Set(blocks.map((b) => owners[b] ?? null));
  return set.size === 1 && !set.has(null) ? [...set][0] : null;
}

export function check({ appIndex, pkgIndex, appFiles, tsImportedCss }) {
  const problems = [];
  for (const [label, css] of [[APP_INDEX, appIndex], [PKG_INDEX, pkgIndex]]) {
    const first = stripComments(css).match(/@(layer|import)[^;]*;/)?.[0];
    if (first !== LAYER_ORDER) problems.push(`${label}: the first statement must be \`${LAYER_ORDER}\``);
  }
  for (const { spec, layer } of importsOf(pkgIndex)) {
    if (!PACKAGE_LAYERS.has(layer)) problems.push(`${PKG_INDEX}: ${spec} is not imported into a package layer`);
  }
  for (const { spec, layer } of importsOf(appIndex)) {
    if (spec.startsWith('@openlinker/ui')) continue;
    if (layer !== 'app') problems.push(`${APP_INDEX}: ${spec} is not imported with layer(app)`);
  }
  for (const [file, css] of tsImportedCss) {
    if (!/^@layer app\s*\{/m.test(stripComments(css).trimStart())) problems.push(`${file}: CSS imported from TypeScript must wrap itself in \`@layer app { ... }\``);
  }
  for (const [file, css] of appFiles) {
    for (const prelude of selectorsOf(css)) {
      const sels = splitList(prelude);
      const sole = sels.map(soleOwner);
      if (sole.every((o) => o && o === sole[0]) && !ALLOWED[prelude]) {
        problems.push(`${file}: \`${prelude}\` only styles the package component "${sole[0]}"; move it into its stylesheet (or allow it with a reason)`);
      }
    }
  }
  return problems;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules' || name.startsWith('_')) continue;
      walk(full, out);
    } else out.push(full);
  }
  return out;
}

function realInputs() {
  const read = (p) => readFileSync(join(ROOT, p), 'utf8');
  const appIndex = read(APP_INDEX);
  const appFiles = importsOf(appIndex)
    .filter(({ spec }) => spec.startsWith('.'))
    .map(({ spec }) => {
      const file = relative(ROOT, resolve(dirname(join(ROOT, APP_INDEX)), spec));
      return [file, read(file)];
    });
  const tsImportedCss = [];
  for (const file of walk(join(ROOT, 'apps/web/src'))) {
    if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
    for (const m of readFileSync(file, 'utf8').matchAll(/^import\s+['"](\.[^'"]+\.css)['"];/gm)) {
      const css = resolve(dirname(file), m[1]);
      if (relative(ROOT, css) === APP_INDEX) continue;
      tsImportedCss.push([relative(ROOT, css), readFileSync(css, 'utf8')]);
    }
  }
  return { appIndex, pkgIndex: read(PKG_INDEX), appFiles, tsImportedCss };
}

if (process.argv.includes('--self-check')) {
  const ok = {
    appIndex: `/* x */\n${LAYER_ORDER}\n@import '@openlinker/ui/styles.css';\n@import './a.css' layer(app);`,
    pkgIndex: `${LAYER_ORDER}\n@import './tokens.css' layer(ol.tokens);`,
    appFiles: [['a.css', '.page .button { color: red; }']],
    tsImportedCss: [['lazy.css', '@layer app {\n.x { color: red; }\n}']],
  };
  const cases = [
    ['a clean setup passes', ok, 0],
    ['a missing layer order fails', { ...ok, appIndex: "@import './a.css' layer(app);" }, 1],
    ['an app import without layer(app) fails', { ...ok, appIndex: `${LAYER_ORDER}\n@import './a.css';` }, 1],
    ['a package import without a layer fails', { ...ok, pkgIndex: `${LAYER_ORDER}\n@import './x.css';` }, 1],
    ['unlayered CSS imported from TS fails', { ...ok, tsImportedCss: [['lazy.css', '.x { color: red; }']] }, 1],
    ['an app rule that only styles a component fails', { ...ok, appFiles: [['a.css', '.button--danger:hover { color: red; }']] }, 1],
  ];
  let failed = 0;
  for (const [name, input, want] of cases) {
    const got = check(input).length;
    if ((want === 0) !== (got === 0)) {
      failed++;
      console.error(`✗ self-check: ${name} (got ${got} problem(s))`);
    }
  }
  if (!owners.button) failed++;
  if (failed) process.exit(1);
  console.log(`check-component-css-layers --self-check passed (${cases.length} cases)`);
} else {
  const problems = check(realInputs());
  if (problems.length) {
    console.error(`✗ check-component-css-layers:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log('check-component-css-layers: OK (layer order, imports, lazy CSS, no component-only app rules)');
}
