#!/usr/bin/env node
/**
 * check-auto-dispatch-refusal-mirror.mjs
 *
 * Lint-time invariant for the reason codes the automatic-label screen renders
 * (#3572). The authoritative list is spread over two declarations in
 *   libs/core/src/shipping/domain/auto-dispatch.ts
 * (`AUTO_DISPATCH_OUTCOME_REASONS` and the extra members of
 * `AutoDispatchRefusalCode`); the mirror is `AutoDispatchRefusalCodeValues` in
 *   apps/web/src/features/auto-dispatch/api/auto-dispatch.types.ts
 * because the browser bundle does not depend on `@openlinker/core` (#591).
 *
 * A code core adds and the mirror lacks compiles on both sides, and the screen
 * then tells the operator it does not recognise the reason. The mirror to copy
 * direction is the compiler's: the copy is indexed by the union.
 *
 * MEMBERSHIP only, not order. "Matched nothing" is a failure, not a pass.
 *
 * Usage:
 *   node scripts/check-auto-dispatch-refusal-mirror.mjs
 *   node scripts/check-auto-dispatch-refusal-mirror.mjs --self-check
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const CORE_FILE = 'libs/core/src/shipping/domain/auto-dispatch.ts';
const FRONTEND_FILE = 'apps/web/src/features/auto-dispatch/api/auto-dispatch.types.ts';
const FRONTEND_DECLARATION = 'AutoDispatchRefusalCodeValues';

/** Comments removed first: a quote or a bracket inside one must not be read as a value. */
function strip(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

const literals = (text) => [...text.matchAll(/'([^']+)'/g)].map((match) => match[1]);

/** The values of the outcome-reason map, plus the literal members of the code union. `null` = not found. */
export function parseCoreCodes(content) {
  const source = strip(content);
  const map = /export const AUTO_DISPATCH_OUTCOME_REASONS = \{([\s\S]*?)\} as const;/.exec(source);
  const union = /export type AutoDispatchRefusalCode =([\s\S]*?);/.exec(source);
  if (map === null || union === null) return null;
  return [...new Set([...literals(map[1]), ...literals(union[1])])];
}

/** The mirror's `as const` array. `null` = not found. */
export function parseMirrorCodes(content) {
  const list = new RegExp(`export const ${FRONTEND_DECLARATION} = \\[([\\s\\S]*?)\\]`).exec(
    strip(content)
  );
  return list === null ? null : literals(list[1]);
}

/** Both directions; an empty result means the two lists hold the same codes. */
export function diffCodes(core, mirror) {
  return [
    ...core
      .filter((c) => !mirror.includes(c))
      .map((c) => `'${c}' is in core but not in the screen`),
    ...mirror
      .filter((c) => !core.includes(c))
      .map((c) => `'${c}' is in the screen but not in core`),
  ];
}

function selfCheck() {
  const core = `
    export const AUTO_DISPATCH_OUTCOME_REASONS = {
      auto_a: 'a', // not 'x'
      auto_b: 'b',
    } as const;
    export type AutoDispatchRefusalCode =
      | (typeof AUTO_DISPATCH_OUTCOME_REASONS)[Reason]
      | 'unknown';`;
  const cases = [
    ['core codes', parseCoreCodes(core), ['a', 'b', 'unknown']],
    ['core not found', parseCoreCodes('export const Other = {};'), null],
    [
      'mirror codes',
      parseMirrorCodes(`export const ${FRONTEND_DECLARATION} = ['a', /* 'x' */ 'b'] as const;`),
      ['a', 'b'],
    ],
    ['mirror not found', parseMirrorCodes('nothing here'), null],
    ['agree in any order', diffCodes(['a', 'b'], ['b', 'a']), []],
    ['missing from the screen', diffCodes(['a', 'b'], ['a']).length, 1],
    ['missing from core', diffCodes(['a'], ['a', 'b']).length, 1],
  ];
  const failed = cases.filter(([, got, want]) => JSON.stringify(got) !== JSON.stringify(want));
  for (const [label, got, want] of failed) {
    console.error(`  - ${label}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
  if (failed.length > 0) process.exit(1);
  console.log('check-auto-dispatch-refusal-mirror --self-check passed');
}

async function main() {
  const core = parseCoreCodes(await readFile(join(repoRoot, CORE_FILE), 'utf8'));
  const mirror = parseMirrorCodes(await readFile(join(repoRoot, FRONTEND_FILE), 'utf8'));
  const problems = [];
  if (core === null || core.length === 0) problems.push(`no refusal codes found in ${CORE_FILE}`);
  if (mirror === null || mirror.length === 0) {
    problems.push(`no ${FRONTEND_DECLARATION} found in ${FRONTEND_FILE}`);
  }
  if (problems.length === 0) problems.push(...diffCodes(core, mirror));
  if (problems.length > 0) {
    console.error('check-auto-dispatch-refusal-mirror FAILED:');
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error(`\n  core:   ${CORE_FILE}\n  screen: ${FRONTEND_FILE}`);
    process.exit(1);
  }
  console.log(`check-auto-dispatch-refusal-mirror OK (${core.length} codes)`);
}

if (process.argv.includes('--self-check')) selfCheck();
else await main();
