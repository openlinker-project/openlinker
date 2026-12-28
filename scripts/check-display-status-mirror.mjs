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
 *   node scripts/check-display-status-mirror.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const read = (path) => readFile(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');
const [core, web, english] = await Promise.all([
  read('libs/core/src/orders/domain/types/display-status.types.ts'),
  read('apps/web/src/features/shipments/api/display-status.types.ts'),
  read('apps/web/src/locales/en/shipments.json'),
]);
/** The members of `export const <name> = [...]`, comments left out. */
function parseCodeValues(source, name) {
  const body = new RegExp(`export const ${name} = \\[([^\\]]*)\\]`).exec(source.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ''));
  if (!body) return null;
  // A list may start with another one: `[...OtherValues, 'x']`.
  return [...body[1].matchAll(/'([^']+)'|\.\.\.(\w+)/g)].flatMap((m) => m[1] ?? parseCodeValues(source, m[2]) ?? []);
}
/** Delivered and plainly cancelled say it all with the word. */
const SILENT = ['delivered', 'cancelled'];

const issues = [];
for (const [coreName, webName] of [
  ['DisplayStatusKindValues', 'DISPLAY_STATUS_KIND_VALUES'],
  ['DisplayStatusReasonValues', 'DISPLAY_STATUS_REASON_VALUES'],
  ['DoNotSendReasonValues', 'DO_NOT_SEND_REASON_VALUES'],
]) {
  const a = parseCodeValues(core, coreName);
  const b = parseCodeValues(web, webName);
  if (!a?.length || a.join() !== b?.join()) issues.push(`${webName} differs from core ${coreName}`);
}
const { guides, kinds } = JSON.parse(english).displayStatus;
const spoken = (parseCodeValues(core, 'DisplayStatusReasonValues') ?? []).filter((r) => !SILENT.includes(r));
if (spoken.toSorted().join() !== Object.keys(guides).toSorted().join()) {
  issues.push('displayStatus.guides in locales/en/shipments.json does not name every reason exactly once');
}
if ((parseCodeValues(core, 'DisplayStatusKindValues') ?? []).some((kind) => !kinds[kind])) {
  issues.push('displayStatus.kinds in locales/en/shipments.json misses a kind');
}
if (issues.length > 0) {
  console.error(`check-display-status-mirror:\n  ${issues.join('\n  ')}`);
  process.exit(1);
}
console.log('check-display-status-mirror: OK');
