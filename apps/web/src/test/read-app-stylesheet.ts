/**
 * Read the app stylesheet the way the browser gets it
 *
 * `index.css` is a list of `@import`s, so a test that reads it from disk sees
 * import lines and no rules. This returns the stylesheet with every import
 * inlined, in cascade order, so a test can assert that a rule exists (or
 * comes after another) exactly as it did when everything lived in one file.
 *
 * A relative specifier resolves against the importing file; a bare one
 * (`@openlinker/ui/styles.css`) resolves through the package's `exports`.
 * `scripts/lib/read-app-stylesheet.mjs` is the twin the repo scripts use;
 * `read-app-stylesheet.test.ts` keeps the two returning the same text.
 *
 * @module test
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// `layer(name)` is kept: the import becomes an `@layer name { ... }` block, as the browser sees it.
const IMPORT = /^@import\s+(?:url\()?['"]([^'"]+)['"]\)?(?:\s+layer\(([\w.-]+)\))?\s*;[ \t]*\r?\n?/gm;

export const APP_STYLESHEET_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'index.css');

function inline(file: string, seen: Set<string>): string {
  if (seen.has(file)) throw new Error(`stylesheet import cycle at ${file}`);
  seen.add(file);
  const css = readFileSync(file, 'utf8');
  return css.replace(IMPORT, (_line, spec: string, layer: string | undefined) => {
    const target = spec.startsWith('.') ? resolve(dirname(file), spec) : createRequire(file).resolve(spec);
    const body = inline(target, new Set(seen));
    return layer ? `@layer ${layer} {\n${body}\n}\n` : body;
  });
}

/** The full app stylesheet, imports inlined in order. */
export function readAppStylesheet(entry: string = APP_STYLESHEET_PATH): string {
  return inline(entry, new Set());
}
