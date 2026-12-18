#!/usr/bin/env node
/**
 * check-description-format-mirror.mjs
 *
 * Lint-time invariant for the hand-maintained frontend mirror of the
 * `DescriptionFormat` contract (#2199, ADR-046).
 *
 * Rule. The property names of `DescriptionFormat` in
 *   libs/core/src/listings/domain/types/description-format.types.ts  (authoritative)
 * and
 *   libs/ui/src/components/rich-text-types/rich-text.types.ts       (mirror)
 * MUST match, except for the fields the HTTP response adds on top of the domain
 * type (`FRONTEND_ONLY` below), which the frontend legitimately carries and core
 * does not. The `DescriptionFormatSourceValues` array must match exactly.
 *
 * Why a guard rather than a comment. The browser bundle does not depend on
 * `@openlinker/core`, so the FE cannot import the type - it is a copy, and a copy
 * drifts in both directions. Drift here is not cosmetic: the editor derives every
 * control it offers from these fields, so a field core starts honouring but the FE
 * never reads means the editor offers something the applier then strips, which is
 * precisely the failure ADR-046 exists to remove.
 *
 * SCOPE, so the wrong guard is not trusted: this compares NAMES, not types. A
 * field whose type diverges (say `string[]` vs `string`) passes here. What catches
 * that is the endpoint's response DTO plus `rich-text-profiles.test.ts`.
 *
 * Parsed TEXTUALLY (no transpile) so it stays a zero-dependency
 * `check:invariants` step like its siblings. Run with `--self-check` to exercise
 * the parser against synthetic input.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = join(__dirname, '..');

const BACKEND_FILE = join(
  'libs', 'core', 'src', 'listings', 'domain', 'types', 'description-format.types.ts',
);
const FRONTEND_FILE = join('libs', 'ui', 'src', 'components', 'rich-text-types', 'rich-text.types.ts');

/** Fields the HTTP response adds on top of the domain type. */
const FRONTEND_ONLY = ['declared', 'resolvedVia'];

const DOCS_REF = 'docs/architecture/adrs/046-adapter-declared-description-format.md';

/**
 * Top-level property names of `export interface <name> { … }`, in order.
 * Nested object literals are skipped by depth tracking, and comments are stripped
 * so an annotated field cannot be read as a property.
 */
export function parseInterfaceFields(content, name) {
  const declRe = new RegExp(`export\\s+interface\\s+${name}\\s*\\{`);
  const declMatch = declRe.exec(content);
  if (!declMatch) return null;

  const open = declMatch.index + declMatch[0].length - 1;
  let depth = 0;
  let end = -1;
  for (let i = open; i < content.length; i++) {
    if (content[i] === '{') depth += 1;
    else if (content[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end === -1) return null;

  const body = content
    .slice(open + 1, end)
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');

  const fields = [];
  let nesting = 0;
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (nesting === 0) {
      const m = /^(?:readonly\s+)?([A-Za-z_][\w]*)\s*\??\s*:/.exec(line);
      if (m) fields.push(m[1]);
    }
    nesting += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
    if (nesting < 0) nesting = 0;
  }

  const line = content.slice(0, declMatch.index).split('\n').length;
  return { line, fields };
}

/**
 * Blank `//` and `/* ... *\/` comments to spaces (newlines preserved), so a `]`
 * written inside a comment can never be mistaken for an array's real closing
 * bracket. Length-preserving: any index found in the blanked string is a valid
 * index into the original.
 */
function blankComments(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      out += '  ';
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Literals of `export const <name> = [...] as const;`. The closing bracket is
 * located on a comment-BLANKED copy of the content, or a `]` written inside a
 * comment between the real brackets is mistaken for the declaration's own
 * close and truncates everything after it (#3002).
 */
export function parseConstArray(content, name) {
  const declRe = new RegExp(`export\\s+const\\s+${name}\\s*=\\s*\\[`);
  const m = declRe.exec(content);
  if (!m) return null;
  const open = m.index + m[0].length - 1;
  const close = blankComments(content).indexOf(']', open);
  if (close === -1) return null;
  const body = content
    .slice(open + 1, close)
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const values = [];
  const literalRe = /'([^']*)'|"([^"]*)"/g;
  let lit;
  while ((lit = literalRe.exec(body)) !== null) values.push(lit[1] ?? lit[2]);
  return values;
}

/** Pure differ. `{ ok, issues }`. */
export function diffMirror(backend, frontend, frontendOnly) {
  const issues = [];
  if (backend === null) {
    issues.push(`DescriptionFormat not found in ${BACKEND_FILE}`);
    return { ok: false, issues };
  }
  if (frontend === null) {
    issues.push(`DescriptionFormat not found in ${FRONTEND_FILE}`);
    return { ok: false, issues };
  }

  const expected = [...backend.fields, ...frontendOnly].sort();
  const actual = [...frontend.fields].sort();

  for (const field of expected) {
    if (!actual.includes(field)) {
      issues.push(
        `\`${field}\` is in the core contract but missing from the frontend mirror ` +
          `(${FRONTEND_FILE}:${frontend.line}) — the editor cannot honour a field it does not read`,
      );
    }
  }
  for (const field of actual) {
    if (!expected.includes(field)) {
      issues.push(
        `\`${field}\` is in the frontend mirror (${FRONTEND_FILE}:${frontend.line}) but not in the ` +
          `core contract (${BACKEND_FILE}:${backend.line}) — the API will never send it`,
      );
    }
  }
  return { ok: issues.length === 0, issues };
}

function selfCheck() {
  const be = parseInterfaceFields(
    'export interface DescriptionFormat {\n  shape: string;\n  nested: { a: 1 };\n  maxBytes: number | null;\n}',
    'DescriptionFormat',
  );
  if (be === null || be.fields.join(',') !== 'shape,nested,maxBytes') {
    throw new Error(`parser regression: ${JSON.stringify(be)}`);
  }
  const drift = diffMirror({ line: 1, fields: ['a', 'b'] }, { line: 1, fields: ['a'] }, []);
  if (drift.ok) throw new Error('differ regression: missing field not reported');
  const clean = diffMirror({ line: 1, fields: ['a'] }, { line: 1, fields: ['a', 'declared'] }, [
    'declared',
  ]);
  if (!clean.ok) throw new Error(`differ regression: ${clean.issues.join('; ')}`);
  const via = parseResolvedViaUnion("  resolvedVia: 'A' | 'B' | null;\n");
  if (via === null || via.join('|') !== 'A|B') {
    throw new Error(`resolvedVia parser regression: ${JSON.stringify(via)}`);
  }
  if (parseResolvedViaUnion('  somethingElse: string;\n') !== null) {
    throw new Error('resolvedVia parser regression: matched a file with no union');
  }

  // #3002: a `]` inside a comment BETWEEN the real brackets must not truncate
  // parseConstArray. Red-first against the pre-fix `indexOf(']', open)` on raw
  // content: that stopped at the comment's own `]`.
  const arrFile = (entries) => `/** h */\nexport const X = [\n${entries}\n] as const;\n`;
  const withLineComment = parseConstArray(
    arrFile("  'a', // e.g. resolvedVia: []\n  'b',"),
    'X',
  );
  if (withLineComment === null || withLineComment.join(',') !== 'a,b') {
    throw new Error(
      `parseConstArray regression: a "]" inside a line comment truncated the array, got ${JSON.stringify(withLineComment)}`,
    );
  }
  const withBlockComment = parseConstArray(
    arrFile("  'a', /* e.g. resolvedVia: [] */\n  'b',"),
    'X',
  );
  if (withBlockComment === null || withBlockComment.join(',') !== 'a,b') {
    throw new Error(
      `parseConstArray regression: a "]" inside a block comment truncated the array, got ${JSON.stringify(withBlockComment)}`,
    );
  }
  const zeroValues = parseConstArray(arrFile("  // 'a',"), 'X');
  if (zeroValues === null || zeroValues.length !== 0) {
    throw new Error(
      `parseConstArray regression: expected zero parsed values, got ${JSON.stringify(zeroValues)}`,
    );
  }

  console.log('check-description-format-mirror: self-check passed');
}

/**
 * The frontend's copy of `DescriptionFormatSourceValues`, read off the inline
 * union it actually declares:
 *
 *   resolvedVia: 'OfferManager' | 'ProductPublisher' | null;
 *
 * `null` is dropped: it is a frontend-only state meaning no adapter could be
 * resolved for the connection, which core has no member for. Order is preserved,
 * because the caller compares by join and core declares an ordered `as const`.
 *
 * Returns null when the union cannot be found, which the caller reports as a
 * FAILURE rather than skipping — that conflation is the defect this replaced.
 */
export function parseResolvedViaUnion(source) {
  const match = source.match(/^\s*resolvedVia\s*:\s*([^;]+);/m);
  if (!match) return null;
  const members = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  return members.length > 0 ? members : null;
}

async function main() {
  if (process.argv.includes('--self-check')) {
    selfCheck();
    return;
  }

  const backendSource = await readFile(join(repoRoot, BACKEND_FILE), 'utf8');
  const frontendSource = await readFile(join(repoRoot, FRONTEND_FILE), 'utf8');

  const { ok, issues } = diffMirror(
    parseInterfaceFields(backendSource, 'DescriptionFormat'),
    parseInterfaceFields(frontendSource, 'DescriptionFormat'),
    FRONTEND_ONLY,
  );

  const backendValues = parseConstArray(backendSource, 'DescriptionFormatSourceValues');
  const frontendValues = parseResolvedViaUnion(frontendSource);
  // "not found" must never read as "agrees" (#2790). Until this fix the
  // frontend was searched for a `DescriptionFormatSourceValues` const array it
  // has never declared — it encodes the same vocabulary as the inline union on
  // `resolvedVia` — so `frontendValues` was always null, the `&&` short-circuited,
  // and this half of the mirror compared nothing for its whole life.
  if (backendValues === null) {
    issues.push(`DescriptionFormatSourceValues not found in ${BACKEND_FILE}`);
  } else if (backendValues.length === 0) {
    issues.push(
      `DescriptionFormatSourceValues in ${BACKEND_FILE} parsed to ZERO values - the PARSER is ` +
        'broken (a bracket inside a comment likely truncated the array), not the union legitimately empty',
    );
  } else if (frontendValues === null) {
    issues.push(
      `the 'resolvedVia' union was not found in ${FRONTEND_FILE} — it carries the frontend's ` +
        'copy of DescriptionFormatSourceValues, so without it this mirror checks nothing',
    );
  } else if (backendValues.join('|') !== frontendValues.join('|')) {
    issues.push(
      `DescriptionFormatSourceValues differ: core [${backendValues.join(', ')}] vs frontend ` +
        `resolvedVia [${frontendValues.join(', ')}]`,
    );
  }

  if (!ok || issues.length > 0) {
    console.error('check-description-format-mirror: FAILED\n');
    for (const issue of issues) console.error(`  - ${issue}`);
    console.error(`\nSee ${DOCS_REF}.`);
    process.exit(1);
  }
  console.log('check-description-format-mirror: frontend mirror matches the core contract');
}

await main();
