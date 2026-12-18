#!/usr/bin/env node
/**
 * check-pack-policy-mirror.mjs
 *
 * Lint-time invariant for the hand-copied frontend mirror of the bench pack
 * policy vocabulary (#4393, ADR-045 amendment).
 *
 * `PackDoneCheckValues`, `PackAfterDoneValues`, `PackShelfValues` and
 * `DEFAULT_PACK_POLICY` in
 *   libs/oms/src/packing/pack-policy.types.ts                       (authoritative)
 * and
 *   apps/web/src/features/packing-rules/lib/pack-policy.ts          (mirror)
 * must list the same members in the same order and the same defaults. The browser
 * cannot import `@openlinker/oms` (#591), so a value added backend-side would
 * otherwise be refused by the server while the form still offered it.
 *
 * Textual parse, no deps. Run with `--self-check` to exercise the extractors.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BACKEND = join('libs', 'oms', 'src', 'packing', 'pack-policy.types.ts');
const FRONTEND = join('apps', 'web', 'src', 'features', 'packing-rules', 'lib', 'pack-policy.ts');
const LISTS = ['PackDoneCheckValues', 'PackAfterDoneValues', 'PackShelfValues'];
const FIELDS = ['doneCheck', 'afterDone', 'shelf'];

export function extractValues(source, name) {
  const m = source.match(new RegExp(`export const ${name}\\s*=\\s*\\[([^\\]]*)\\]\\s*as const`));
  if (!m) return null;
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

export function extractDefaults(source) {
  const m = source.match(/DEFAULT_PACK_POLICY[^=]*=\s*\{([^}]*)\}/);
  if (!m) return null;
  const out = {};
  for (const f of FIELDS) {
    const v = m[1].match(new RegExp(`${f}\\s*:\\s*'([^']+)'`));
    if (!v) return null;
    out[f] = v[1];
  }
  return out;
}

function selfCheck() {
  const src = "export const PackShelfValues = ['hold', 'report'] as const;";
  if (JSON.stringify(extractValues(src, 'PackShelfValues')) !== '["hold","report"]') throw new Error('values');
  if (extractValues('nothing', 'PackShelfValues') !== null) throw new Error('absent');
  const d = "export const DEFAULT_PACK_POLICY: PackPolicy = { doneCheck: 'printed', afterDone: 'stay', shelf: 'hold' };";
  if (extractDefaults(d)?.afterDone !== 'stay') throw new Error('defaults');
  if (extractDefaults('x') !== null) throw new Error('absent defaults');
  console.log('check-pack-policy-mirror self-check ok');
}

async function main() {
  if (process.argv.includes('--self-check')) return selfCheck();
  const [be, fe] = await Promise.all([
    readFile(join(root, BACKEND), 'utf8'),
    readFile(join(root, FRONTEND), 'utf8'),
  ]);
  const errors = [];
  for (const name of LISTS) {
    const b = extractValues(be, name);
    const f = extractValues(fe, name);
    if (!b) errors.push(`${BACKEND}: ${name} not found`);
    if (!f) errors.push(`${FRONTEND}: ${name} not found`);
    if (b && f && JSON.stringify(b) !== JSON.stringify(f)) {
      errors.push(`${name} differ: oms ${JSON.stringify(b)} vs web ${JSON.stringify(f)}`);
    }
  }
  // A default that cannot be found is an error, not a skipped comparison.
  const bd = extractDefaults(be);
  const fd = extractDefaults(fe);
  if (!bd) errors.push(`${BACKEND}: DEFAULT_PACK_POLICY not found`);
  if (!fd) errors.push(`${FRONTEND}: DEFAULT_PACK_POLICY not found`);
  if (bd && fd && JSON.stringify(bd) !== JSON.stringify(fd)) {
    errors.push(`DEFAULT_PACK_POLICY differs: oms ${JSON.stringify(bd)} vs web ${JSON.stringify(fd)}`);
  }
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  console.log('check-pack-policy-mirror ok');
}

main();
