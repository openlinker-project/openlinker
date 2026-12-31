#!/usr/bin/env node
/**
 * check-channel-writes-mirror.mjs
 *
 * Lint-time invariant for the channel write switches (#4775). Three string
 * values are hardcoded on both sides of the browser boundary (the web bundle
 * cannot import `@openlinker/core`, #591):
 *
 *   - `sendStock` / `sendPrices`: the `Connection.config` keys the connection
 *     page writes and core reads. A drift would save a key nothing reads, so
 *     the switch would look off while stock kept going out.
 *   - `stock_sending_off`: the `errorCode` of a push skipped because stock
 *     sending is off. A drift would show "the channel had a newer number"
 *     for a write that was switched off.
 *
 * Parsed TEXTUALLY, zero-dependency, like its siblings. `--self-check` runs
 * the pure parser against synthetic input.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');

const PAIRS = [
  {
    name: 'SEND_STOCK_CONFIG_KEY',
    core: 'libs/core/src/identifier-mapping/domain/types/channel-write-switches.types.ts',
    web: 'apps/web/src/features/connections/components/channel-writes-section.tsx',
  },
  {
    name: 'SEND_PRICES_CONFIG_KEY',
    core: 'libs/core/src/identifier-mapping/domain/types/channel-write-switches.types.ts',
    web: 'apps/web/src/features/connections/components/channel-writes-section.tsx',
  },
  {
    name: 'STOCK_SENDING_OFF_PUSH_CODE',
    core: 'libs/core/src/inventory/application/services/inventory-sync.service.ts',
    web: 'apps/web/src/features/inventory/components/stock-movement-detail-panel.tsx',
  },
];

/** The literal of `const <name> = '...'`, whatever modifiers precede it. */
export function parseStringConst(source, name) {
  const match = source.match(new RegExp(`\\b${name}\\s*(?::\\s*[^=]+)?=\\s*['"]([^'"]*)['"]`));
  return match ? match[1] : null;
}

function selfCheck() {
  const cases = [
    [parseStringConst("export const A_KEY = 'x';", 'A_KEY'), 'x'],
    [parseStringConst('const A_KEY: string = "y";', 'A_KEY'), 'y'],
    [parseStringConst('const OTHER = 1;', 'A_KEY'), null],
  ];
  for (const [got, want] of cases) {
    if (got !== want) {
      console.error(`check-channel-writes-mirror self-check failed: got ${got}, want ${want}`);
      process.exit(1);
    }
  }
  console.log('check-channel-writes-mirror self-check OK');
}

async function main() {
  if (process.argv.includes('--self-check')) {
    selfCheck();
    return;
  }
  const problems = [];
  for (const pair of PAIRS) {
    const [core, web] = await Promise.all([
      readFile(join(ROOT, pair.core), 'utf8'),
      readFile(join(ROOT, pair.web), 'utf8'),
    ]);
    const coreValue = parseStringConst(core, pair.name);
    const webValue = parseStringConst(web, pair.name);
    if (coreValue === null) problems.push(`${pair.core}: ${pair.name} not found`);
    if (webValue === null) problems.push(`${pair.web}: ${pair.name} not found`);
    if (coreValue !== null && webValue !== null && coreValue !== webValue) {
      problems.push(`${pair.name}: core '${coreValue}' != web '${webValue}'`);
    }
  }
  if (problems.length > 0) {
    console.error('check-channel-writes-mirror failed:\n  ' + problems.join('\n  '));
    process.exit(1);
  }
  console.log('check-channel-writes-mirror OK');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
