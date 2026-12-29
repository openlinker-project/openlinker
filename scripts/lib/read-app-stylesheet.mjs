/**
 * Read the app stylesheet the way the browser gets it (repo scripts' copy)
 *
 * `apps/web/src/index.css` is a list of `@import`s; this returns it with every
 * import inlined in cascade order. Twin of `apps/web/src/test/read-app-stylesheet.ts`
 * (the tests' copy, which cannot import from `scripts/`); that file's test keeps
 * the two returning the same text.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// `layer(name)` is kept: the import becomes an `@layer name { ... }` block, as the browser sees it.
const IMPORT = /^@import\s+(?:url\()?['"]([^'"]+)['"]\)?(?:\s+layer\(([\w.-]+)\))?\s*;[ \t]*\r?\n?/gm;

export const APP_STYLESHEET_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps/web/src/index.css');

function inline(file, seen) {
  if (seen.has(file)) throw new Error(`stylesheet import cycle at ${file}`);
  seen.add(file);
  const css = readFileSync(file, 'utf8');
  return css.replace(IMPORT, (_line, spec, layer) => {
    const target = spec.startsWith('.') ? resolve(dirname(file), spec) : createRequire(file).resolve(spec);
    const body = inline(target, new Set(seen));
    return layer ? `@layer ${layer} {\n${body}\n}\n` : body;
  });
}

/** The full app stylesheet, imports inlined in order. */
export function readAppStylesheet(entry = APP_STYLESHEET_PATH) {
  return inline(entry, new Set());
}
