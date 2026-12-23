#!/usr/bin/env node
/**
 * check-date-columns
 *
 * Every date column on an ORM entity is `timestamptz` (#4630).
 *
 * A bare `@CreateDateColumn()` / `@UpdateDateColumn()` and a `Date` column
 * without a type become `timestamp without time zone` on Postgres. node-postgres
 * reads such a value as local time of the Node process, while Postgres fills
 * `DEFAULT now()` in the session time zone, so an API process in another zone
 * shows every database-filled time shifted by its offset.
 *
 * Three rules, over every `*.orm-entity.ts` under `libs/` and `apps/`:
 *   - `bare-date-column` - a `@CreateDateColumn` / `@UpdateDateColumn` /
 *                          `@DeleteDateColumn` that does not say `timestamptz`.
 *   - `plain-timestamp`  - a column typed `timestamp` or
 *                          `timestamp without time zone`.
 *   - `untyped-date`     - a `@Column` with no `type` on a `Date` property.
 *
 * Run from `pnpm lint` via `pnpm check:invariants`.
 *
 * Usage:
 *   node scripts/check-date-columns.mjs
 *   node scripts/check-date-columns.mjs --self-check
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOTS = ['libs', 'apps'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git']);
/** A run that found no entity is a broken run, not a clean one. */
const MIN_SCANNED_FILES = 50;

const DATE_DECORATORS = new Set(['CreateDateColumn', 'UpdateDateColumn', 'DeleteDateColumn']);
const TZ_TYPE = /type:\s*['"`](timestamptz|timestamp with time zone)['"`]/;
const PLAIN_TYPE = /type:\s*['"`](timestamp|timestamp without time zone)['"`]/;

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.orm-entity.ts')) out.push(full);
  }
  return out;
}

/** Blank out comment lines, keeping line numbers, so a docblock is not read as code. */
function stripComments(source) {
  return source
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      return trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('//')
        ? ''
        : line;
    })
    .join('\n');
}

/** Find every date-column violation in one entity source, as `{ line, rule, text }`. */
export function findDateColumnIssues(source) {
  const code = stripComments(source);
  const lines = source.split('\n');
  const issues = [];
  const decorator =
    /@(CreateDateColumn|UpdateDateColumn|DeleteDateColumn|Column|PrimaryColumn)\s*\(/g;
  let match;
  while ((match = decorator.exec(code)) !== null) {
    let end = match.index + match[0].length;
    let depth = 1;
    while (depth > 0 && end < code.length) {
      if (code[end] === '(') depth += 1;
      else if (code[end] === ')') depth -= 1;
      end += 1;
    }
    const args = code.slice(match.index + match[0].length, end - 1);
    const line = code.slice(0, match.index).split('\n').length;
    const name = match[1];
    let rule = null;
    if (DATE_DECORATORS.has(name)) {
      if (!TZ_TYPE.test(args)) rule = 'bare-date-column';
    } else if (PLAIN_TYPE.test(args)) {
      rule = 'plain-timestamp';
    } else if (
      !/\btype\s*:/.test(args) &&
      /^\s*\w+[!?]?\s*:\s*Date\b/.test(code.slice(end, end + 200))
    ) {
      rule = 'untyped-date';
    }
    if (rule) issues.push({ line, rule, text: lines[line - 1]?.trim() ?? '' });
  }
  return issues;
}

function selfCheck() {
  const cases = [
    {
      name: 'bare create',
      source: '@CreateDateColumn()\ncreatedAt!: Date;',
      expected: ['bare-date-column'],
    },
    {
      name: 'named update',
      source: "@UpdateDateColumn({ name: 'updated_at' })\nupdatedAt!: Date;",
      expected: ['bare-date-column'],
    },
    {
      name: 'tz create',
      source: "@CreateDateColumn({ type: 'timestamptz' })\ncreatedAt!: Date;",
      expected: [],
    },
    {
      name: 'long tz name',
      source: "@CreateDateColumn({ type: 'timestamp with time zone' })\ncreatedAt!: Date;",
      expected: [],
    },
    {
      name: 'plain column',
      source: "@Column({ type: 'timestamp', nullable: true })\nx!: Date | null;",
      expected: ['plain-timestamp'],
    },
    {
      name: 'tz column',
      source: "@Column({ type: 'timestamptz', nullable: true })\nx!: Date | null;",
      expected: [],
    },
    {
      name: 'untyped date',
      source: '@Column({ nullable: true })\nseenAt!: Date | null;',
      expected: ['untyped-date'],
    },
    { name: 'untyped string', source: '@Column({ nullable: true })\nname!: string;', expected: [] },
    { name: 'date-only', source: "@Column({ type: 'date' })\nday!: string;", expected: [] },
    { name: 'docblock', source: ' * rather than `@CreateDateColumn()`, which', expected: [] },
    {
      name: 'multi-line',
      source: "@CreateDateColumn({\n  name: 'created_at',\n})\ncreatedAt!: Date;",
      expected: ['bare-date-column'],
    },
  ];
  let failed = 0;
  for (const c of cases) {
    const got = findDateColumnIssues(c.source).map((i) => i.rule);
    if (JSON.stringify(got) !== JSON.stringify(c.expected)) {
      failed += 1;
      console.error(
        `✗ self-check ${c.name}: expected ${JSON.stringify(c.expected)}, got ${JSON.stringify(got)}`
      );
    }
  }
  if (failed > 0) process.exit(1);
  console.log(`✓ check-date-columns self-check: ${cases.length} case(s) passed.`);
}

function main() {
  const files = ROOTS.flatMap((root) => walk(join(REPO_ROOT, root)));
  if (files.length < MIN_SCANNED_FILES) {
    console.error(
      `✗ check-date-columns: only ${files.length} entity file(s) found; expected at least ${MIN_SCANNED_FILES}.`
    );
    process.exit(1);
  }
  const problems = [];
  for (const file of files) {
    for (const issue of findDateColumnIssues(readFileSync(file, 'utf8'))) {
      problems.push(`  ${relative(REPO_ROOT, file)}:${issue.line} [${issue.rule}] ${issue.text}`);
    }
  }
  if (problems.length > 0) {
    console.error('✗ check-date-columns: date columns must be timestamptz (#4630).');
    console.error(problems.join('\n'));
    console.error(
      "  Fix: declare `{ type: 'timestamptz' }` and add a migration that converts the column."
    );
    process.exit(1);
  }
  console.log(
    `✓ check-date-columns: ${files.length} entity file(s) checked. Every date column is timestamptz.`
  );
}

if (process.argv.includes('--self-check')) selfCheck();
else main();
