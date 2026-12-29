#!/usr/bin/env node
/**
 * check-display-status-mirror (#4661)
 *
 * The API answers a status as a kind and a reason (core
 * `display-status.types.ts`); the browser keeps a copy of both lists and one
 * text per reason. This fails when a list differs from core, or when a reason
 * other than the two silent ones has no English text (Polish gaps are
 * `check-locales`'s job).
 *
 *   node scripts/check-display-status-mirror.mjs              (check)
 *   node scripts/check-display-status-mirror.mjs --self-check (check the checker)
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const LISTS = [
  ['DisplayStatusKindValues', 'DISPLAY_STATUS_KIND_VALUES'],
  ['DisplayStatusReasonValues', 'DISPLAY_STATUS_REASON_VALUES'],
  ['DoNotSendReasonValues', 'DO_NOT_SEND_REASON_VALUES'],
];
/** Delivered and plainly cancelled say it all with the word. */
const SILENT = ['delivered', 'cancelled'];

/** The members of `export const <name> = [...]`, comments left out. */
function parseCodeValues(source, name) {
  const body = new RegExp(`export const ${name} = \\[([^\\]]*)\\]`).exec(source.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ''));
  if (!body) return null;
  // A list may start with another one: `[...OtherValues, 'x']`.
  return [...body[1].matchAll(/'([^']+)'|\.\.\.(\w+)/g)].flatMap((m) => m[1] ?? parseCodeValues(source, m[2]) ?? []);
}

/** Every rule violation, as readable lines. Empty when core, the browser and the texts agree. */
function findIssues(core, web, { guides, kinds }) {
  const issues = [];
  for (const [coreName, webName] of LISTS) {
    const a = parseCodeValues(core, coreName);
    const b = parseCodeValues(web, webName);
    if (!a?.length || a.join() !== b?.join()) issues.push(`${webName} differs from core ${coreName}`);
  }
  const spoken = (parseCodeValues(core, 'DisplayStatusReasonValues') ?? []).filter((r) => !SILENT.includes(r));
  if (spoken.toSorted().join() !== Object.keys(guides).toSorted().join()) {
    issues.push('displayStatus.guides in locales/en/shipments.json does not name every reason exactly once');
  }
  if ((parseCodeValues(core, 'DisplayStatusKindValues') ?? []).some((kind) => !kinds[kind])) {
    issues.push('displayStatus.kinds in locales/en/shipments.json misses a kind');
  }
  return issues;
}

function selfCheck() {
  const source = (names, reasons = "'held', 'delivered'") =>
    `/** ['not-a-code'] */
     export const ${names[0]} = ['todo', 'hold'] as const;
     export const ${names[2]} = ['held'] as const;
     export const ${names[1]} = [ // 'not-this-one',
       ${reasons},
     ] as const;`;
  const coreNames = LISTS.map(([name]) => name);
  const webNames = LISTS.map(([, name]) => name);
  const core = source(coreNames, "...DoNotSendReasonValues, 'delivered'");
  const web = source(webNames);
  const texts = { guides: { held: {} }, kinds: { todo: 'To send', hold: 'On hold' } };

  const cases = [
    ['agreeing lists', 0, core, web, texts],
    ['a reason missing from the web list', 1, core, source(webNames, "'delivered'"), texts],
    ['the web list in another order', 1, core, source(webNames, "'delivered', 'held'"), texts],
    ['a web list that is gone', 1, core, web.replace(webNames[0], 'RENAMED'), texts],
    ['a reason with no guide', 1, core, web, { ...texts, guides: {} }],
    ['a guide for an unknown reason', 1, core, web, { ...texts, guides: { held: {}, gone: {} } }],
    ['a kind with no word', 1, core, web, { ...texts, kinds: { todo: 'To send' } }],
    // Nothing parsed on either side must not read as agreement.
    ['two empty sources', LISTS.length, '', '', { guides: {}, kinds: {} }],
  ];
  const failures = cases.flatMap(([name, expected, ...args]) => {
    const found = findIssues(...args);
    return found.length === expected ? [] : [`${name}: expected ${expected} issue(s), got ${JSON.stringify(found)}`];
  });
  report('check-display-status-mirror --self-check', failures);
}

function report(name, issues) {
  if (issues.length > 0) {
    console.error(`${name}:\n  ${issues.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`${name}: OK`);
}

if (process.argv.includes('--self-check')) {
  selfCheck();
} else {
  const read = (path) => readFile(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');
  const [core, web, english] = await Promise.all([
    read('libs/core/src/orders/domain/types/display-status.types.ts'),
    read('apps/web/src/features/shipments/api/display-status.types.ts'),
    read('apps/web/src/locales/en/shipments.json'),
  ]);
  report('check-display-status-mirror', findIssues(core, web, JSON.parse(english).displayStatus));
}
