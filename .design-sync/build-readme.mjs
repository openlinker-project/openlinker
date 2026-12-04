/**
 * design-sync README header: conventions plus a version stamp
 *
 * The claude.ai design system is a published copy of this repo, and a copy with no date
 * cannot say how old it is. This writes `libs/ui/dist/design-sync-readme.md`: a stamp
 * (commit, branch, build date, where the source lives) followed by
 * `.design-sync/conventions.md`. `config.json`'s `readmeHeader` points here, so every
 * sync carries the commit it was built from.
 *
 * A dirty working tree is stamped as such, so a sync from uncommitted code is visible.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'libs/ui/dist/design-sync-readme.md');

function git(...args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

const commit = git('rev-parse', '--short=12', 'HEAD') || 'unknown';
const branch = git('rev-parse', '--abbrev-ref', 'HEAD') || 'unknown';
const dirty = git('status', '--porcelain', '--', 'libs/ui', '.design-sync') !== '';
const builtAt = new Date().toISOString().slice(0, 10);

const stamp = [
  `> **Published copy. Do not edit here.** Built from commit \`${commit}\`${dirty ? ' (with uncommitted changes)' : ''} on branch \`${branch}\`, ${builtAt}.`,
  '> The source is the `@openlinker/ui` package (`libs/ui`) in the OpenLinker repository. Change a component there, through a pull request, then re-run `/design-sync`. An edit made on this page is overwritten by the next sync.',
  '',
].join('\n');

const conventions = readFileSync(resolve(root, '.design-sync/conventions.md'), 'utf8');

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${stamp}\n${conventions}`);
console.log(`wrote ${out} (commit ${commit}${dirty ? ', dirty' : ''})`);
