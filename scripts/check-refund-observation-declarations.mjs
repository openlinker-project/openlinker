#!/usr/bin/env node
/**
 * check-refund-observation-declarations.mjs
 *
 * Lint-time invariant for #4767: a plugin manifest declares
 * `refundObservationDefault` if and only if one of its adapters reads refunds
 * (`listRefunds()`, the `RefundSourceReader` method).
 *
 * ## Why a script, not a type
 *
 * The declaration lives in the static manifest, which the connection page reads
 * without building an adapter, while the ability lives in an optional adapter
 * method. No compiler relates the two. A manifest that declares the default for
 * an adapter without `listRefunds()` shows a setting that does nothing; an
 * adapter that gains `listRefunds()` without a declaration reads refunds only
 * through the env flag and hides the setting.
 *
 * ## What it does NOT catch
 *
 *   - It does not run anything. Detection is textual and comment-stripped.
 *   - It does not judge the value (`'on'` or `'off'`). That is a product choice.
 *
 * "SCANNED NOTHING" is a failure (the floor below), so a moved directory cannot
 * leave the check green over an empty set.
 *
 * Usage:
 *   node scripts/check-refund-observation-declarations.mjs
 *   node scripts/check-refund-observation-declarations.mjs --self-check
 */

import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = join(__dirname, '..');
const INTEGRATIONS = join('libs', 'integrations');

export function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
}

/** The declared value, `null` when the key is absent, `'invalid'` for any other value. */
export function parseDeclaration(pluginText) {
  const match = /refundObservationDefault\s*:\s*([^,\n}]+)/.exec(stripComments(pluginText));
  if (match === null) return null;
  const value = /^['"](on|off)['"]\s*$/.exec(match[1].trim());
  return value === null ? 'invalid' : value[1];
}

/** A real method declaration (`listRefunds(` or `async listRefunds(` at line start), not a call. */
export function hasListRefunds(source) {
  return /^\s*(?:public\s+)?(?:async\s+)?listRefunds\s*\(/m.test(stripComments(source));
}

/** @returns {string[]} problems, empty when the plugin conforms */
export function checkPlugin({ name, pluginText, adapterText }) {
  const declared = parseDeclaration(pluginText);
  const reads = hasListRefunds(adapterText);
  if (declared === 'invalid') {
    return [`${name}: refundObservationDefault must be 'on' or 'off'`];
  }
  if (declared !== null && !reads) {
    return [`${name}: declares refundObservationDefault but no adapter has listRefunds()`];
  }
  if (declared === null && reads) {
    return [
      `${name}: an adapter has listRefunds() but the manifest does not declare refundObservationDefault ('on' or 'off')`,
    ];
  }
  return [];
}

async function walk(dir, out) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'dist', 'coverage', '__tests__'].includes(entry.name)) continue;
      await walk(full, out);
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')) {
      out.push(full);
    }
  }
  return out;
}

function selfCheck() {
  const failures = [];
  const expect = (label, problems, fragment) => {
    const hit = problems.some((p) => p.includes(fragment));
    if (fragment === null ? problems.length !== 0 : !hit) {
      failures.push(
        `${label}: expected ${fragment === null ? 'no problems' : `a problem containing "${fragment}"`}, got ${JSON.stringify(problems)}`
      );
    }
  };
  const reader = '  async listRefunds(input) {}';
  const run = (pluginText, adapterText) => checkPlugin({ name: 'p', pluginText, adapterText });

  expect('declared off with a reader', run("refundObservationDefault: 'off',", reader), null);
  expect('declared on with a reader', run('refundObservationDefault: "on",', reader), null);
  expect('neither', run("orderSyncStartModes: ['now'],", 'class A {}'), null);
  expect('declared without a reader', run("refundObservationDefault: 'on',", 'class A {}'), 'no adapter has listRefunds');
  expect('reader without a declaration', run("orderSyncStartModes: ['now'],", reader), 'does not declare refundObservationDefault');
  expect('invalid value', run("refundObservationDefault: 'yes',", reader), "must be 'on' or 'off'");
  expect('commented declaration is absent', run("// refundObservationDefault: 'off',", reader), 'does not declare');
  expect('a call is not a reader', run("refundObservationDefault: 'off',", 'await this.listRefunds(x);'), 'no adapter has listRefunds');
  expect('commented reader is absent', run("refundObservationDefault: 'off',", '// async listRefunds(i) {}'), 'no adapter has listRefunds');

  if (failures.length > 0) {
    console.error('check-refund-observation-declarations SELF-CHECK FAILED:');
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log('check-refund-observation-declarations self-check OK (9 assertions)');
}

async function main() {
  if (process.argv.includes('--self-check')) {
    selfCheck();
    return;
  }

  const problems = [];
  const root = join(repoRoot, INTEGRATIONS);
  const packages = (await readdir(root, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => e.name);

  let scanned = 0;
  let readers = 0;
  for (const pkg of packages) {
    const files = await walk(join(root, pkg, 'src'), []);
    const pluginFile = files.find((f) => /[\\/][^\\/]*-plugin\.ts$/.test(f));
    if (pluginFile === undefined) continue;
    scanned += 1;
    const pluginText = await readFile(pluginFile, 'utf8');
    const adapterText = (await Promise.all(files.map((f) => readFile(f, 'utf8')))).join('\n');
    if (hasListRefunds(adapterText)) readers += 1;
    problems.push(...checkPlugin({ name: pkg, pluginText, adapterText }));
  }

  if (scanned === 0 || readers === 0) {
    problems.push(
      `scanned ${scanned} plugins and ${readers} refund readers under ${relative(repoRoot, root)} - an empty walk is a defect, not a pass`
    );
  }

  if (problems.length > 0) {
    console.error('check-refund-observation-declarations FAILED:');
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(
    `check-refund-observation-declarations OK (${scanned} plugins scanned, ${readers} read refunds)`
  );
}

await main();
