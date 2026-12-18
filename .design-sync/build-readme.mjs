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
 * The stamp changes with every commit and every day, so each sync re-uploads the README.
 * That is the point: a header that never changed could not say how old the copy is.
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

const { version } = JSON.parse(readFileSync(resolve(root, 'libs/ui/package.json'), 'utf8'));
const commit = git('rev-parse', '--short=12', 'HEAD') || 'unknown';
// A CI checkout is usually a detached HEAD, where git answers the literal 'HEAD'. Fall
// back to the CI's own ref name, and drop the branch rather than print a false one.
const gitBranch = git('rev-parse', '--abbrev-ref', 'HEAD');
const branch = gitBranch && gitBranch !== 'HEAD' ? gitBranch : process.env.GITHUB_REF_NAME || '';
const dirty = git('status', '--porcelain', '--', 'libs/ui', '.design-sync') !== '';
// toISOString is UTC; labelled so a stamp written near midnight is not read as local.
const builtAt = `${new Date().toISOString().slice(0, 10)} UTC`;
// The converter caps the readme header (see .ds-sync/lib/emit.mjs); fail here, loudly,
// rather than ship a silently truncated conventions page.
const HEADER_CAP = 31_900;

const stamp = [
  `> **Published copy. Do not edit here.** Built from \`@openlinker/ui@${version}\`, commit \`${commit}\`${dirty ? ' (with uncommitted changes)' : ''}${branch ? ` on branch \`${branch}\`${branch === 'main' ? '' : ' (not main)'}` : ''}, ${builtAt}.`,
  '> The source is the `@openlinker/ui` package (`libs/ui`) in the OpenLinker repository. Change a component there, through a pull request, then re-run `/design-sync`. An edit made on this page is overwritten by the next sync.',
  '',
].join('\n');

const conventions = readFileSync(resolve(root, '.design-sync/conventions.md'), 'utf8');

const readme = `${stamp}\n${conventions}`;
if (readme.length > HEADER_CAP) {
  throw new Error(
    `design-sync readme is ${readme.length} chars, over the ${HEADER_CAP} cap: shorten conventions.md`
  );
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, readme);
console.log(`wrote ${out} (commit ${commit}${dirty ? ', dirty' : ''})`);
