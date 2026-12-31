#!/usr/bin/env node
/**
 * check-vonhalsky-listing-rules-mirror.mjs
 *
 * The offer wizard checks InPost Von Halsky's limits before the submit, and the
 * adapter checks them again (#4694). `apps/web` cannot import the plugin
 * (#591), so the limits exist twice. A stricter wizard would block an offer
 * that InPost takes, and a looser one would let a whole batch fail.
 *
 * Compared as text: the three length limits, the local host names, the image
 * address condition and the tax rate pattern. A part that cannot be found on
 * one side fails the check.
 *
 * `--self-check` runs the comparison on made-up sources.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const ADAPTER = 'libs/integrations/inpost-vonhalsky/src/domain/policies/vonhalsky-listing-rules.policy.ts';
const WIZARD = 'apps/web/src/plugins/inpost-vonhalsky/vonhalsky-offer-validation.ts';

const RULES = {
  'title limit': /VONHALSKY_MAX_NAME = ([\d_]+);/,
  'shortest description': /VONHALSKY_MIN_DESCRIPTION = ([\d_]+);/,
  'longest description': /VONHALSKY_MAX_DESCRIPTION = ([\d_]+);/,
  'local host names': /LOCAL_HOST_SUFFIXES = (\[[^\]]*\]);/,
  'image address': /return \(\s*(url\.protocol === [\s\S]*?)\s*\);/,
  'tax rate': /(\/\^\\d\{1,2\}[^/]*\/)\.test\(/,
};

/** One message for each rule that differs or is missing. */
export function compare(adapter, wizard) {
  return Object.entries(RULES).flatMap(([name, pattern]) => {
    const [left, right] = [adapter, wizard].map((source) =>
      pattern.exec(source)?.[1].replace(/\s+/g, ' '),
    );
    if (left === undefined || right === undefined) {
      return [`${name}: not found in the ${left === undefined ? 'adapter' : 'wizard'}`];
    }
    return left === right ? [] : [`${name}: the adapter has ${left}, the wizard has ${right}`];
  });
}

function selfCheck() {
  const source = `
    const VONHALSKY_MAX_NAME = 150;
    const VONHALSKY_MIN_DESCRIPTION = 100;
    const VONHALSKY_MAX_DESCRIPTION = 100_000;
    const LOCAL_HOST_SUFFIXES = ['.local'];
    return (
      url.protocol === 'https:' && host.includes('.')
    );
    return /^\\d{1,2}$/.test(rate);`;
  const cases = [
    [source, source, 0],
    [source, source.replace('150', '151'), 1],
    [source, source.replace("'https:'", "'http:'"), 1],
    [source, source.replace('{1,2}$', '{1,2}x$'), 1],
    [source, '', 6],
  ];
  const wrong = cases.filter(([left, right, count]) => compare(left, right).length !== count);
  if (wrong.length > 0) {
    console.error(`✗ check-vonhalsky-listing-rules-mirror --self-check: ${wrong.length} case(s) failed`);
    process.exit(1);
  }
  console.log('✓ check-vonhalsky-listing-rules-mirror --self-check');
}

async function main() {
  const [adapter, wizard] = await Promise.all(
    [ADAPTER, WIZARD].map((path) => readFile(join(ROOT, path), 'utf8')),
  );
  const problems = compare(adapter, wizard);
  if (problems.length > 0) {
    console.error('✗ check-vonhalsky-listing-rules-mirror: the InPost Von Halsky limits differ.\n');
    problems.forEach((problem) => console.error(`  ${problem}`));
    console.error(`\n  Adapter: ${ADAPTER}\n  Wizard:  ${WIZARD}`);
    process.exit(1);
  }
  console.log('✓ check-vonhalsky-listing-rules-mirror: the wizard and the adapter have the same limits');
}

if (process.argv.includes('--self-check')) {
  selfCheck();
} else {
  await main();
}
