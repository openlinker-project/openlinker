#!/usr/bin/env node
/**
 * check-app-tsconfig-paths.mjs
 *
 * Lint-time invariant (#4574): every `@openlinker/*` package that a host app's
 * production source imports must resolve through a `paths` alias in that app's
 * `tsconfig.json`.
 *
 * Why. `apps/worker` starts with `ts-node -r tsconfig-paths/register` and
 * `apps/api` with `nest start --watch`; both resolve workspace packages through
 * the `paths` aliases. A package without an alias falls back to its `dist/`,
 * which does not exist on a clean clone until `pnpm build` runs, so the app
 * fails to start with `TS2307: Cannot find module '@openlinker/…'`. CI does not
 * see this because it builds first. Four integrations (shoper, amazon, shopify,
 * furgonetka) shipped without an alias in both apps.
 *
 * Rule. For each app in `APPS`, every `@openlinker/*` specifier imported by a
 * non-test `.ts` file under `src/` must match a `paths` key (an exact key, or a
 * `prefix/*` key with the specifier under `prefix/`). Every exact key of an
 * `@openlinker/integrations-*` package must also have its `/*` sibling, and
 * every exact key must point at a file that exists. Failures name the app, the
 * specifier and the lines to add.
 *
 * Test files are skipped: Jest resolves through `moduleNameMapper`, which
 * `check-jest-integration-mappers.mjs` guards.
 *
 * Run with `--self-check` to exercise the pure rules on synthetic input.
 */

import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = join(__dirname, '..');

const APPS = [
  { name: 'api', srcDir: 'apps/api/src', tsconfig: 'apps/api/tsconfig.json' },
  { name: 'worker', srcDir: 'apps/worker/src', tsconfig: 'apps/worker/tsconfig.json' },
];

const TEST_FILE = /(\.spec|\.int-spec|\.e2e-spec|\.test)\.ts$/;

/** Collect every `@openlinker/*` specifier from `from '…'`, `import('…')` and `require('…')`. */
function parseSpecifiers(content) {
  const re = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](@openlinker\/[^'"]+)['"]/g;
  const specs = new Set();
  let m;
  while ((m = re.exec(content)) !== null) specs.add(m[1]);
  return specs;
}

/** True when `spec` matches a `paths` key exactly or through a `prefix/*` key. */
function isAliased(spec, pathKeys) {
  for (const key of pathKeys) {
    if (key === spec) return true;
    if (key.endsWith('/*') && spec.startsWith(key.slice(0, -1))) return true;
  }
  return false;
}

/** The package root of a specifier: `@openlinker/core/orders` -> `@openlinker/core`. */
function packageOf(spec) {
  return spec.split('/').slice(0, 2).join('/');
}

/**
 * Pure classifier. `targetExists` is injected so the self-check needs no
 * filesystem. Returns the unaliased specifiers, the integration packages
 * missing their `/*` key, and the exact keys whose target file is absent.
 */
function classify(specifiers, paths, targetExists) {
  const keys = Object.keys(paths);
  const unaliased = [...specifiers].filter((s) => !isAliased(s, keys)).sort();
  const missingWildcard = keys
    .filter((k) => k.startsWith('@openlinker/integrations-') && !k.endsWith('/*'))
    .filter((k) => !keys.includes(`${k}/*`))
    .sort();
  const brokenTargets = keys
    .filter((k) => !k.endsWith('/*'))
    .map((k) => ({ key: k, target: (paths[k] ?? [])[0] }))
    .filter(({ target }) => typeof target !== 'string' || !targetExists(target));
  return { unaliased, missingWildcard, brokenTargets };
}

/** The two `paths` lines to add for a package, relative to an app tsconfig. */
function suggestedLines(pkg) {
  const name = pkg.replace('@openlinker/', '');
  const dir = name.startsWith('integrations-')
    ? `../../libs/integrations/${name.slice('integrations-'.length)}/src`
    : `../../libs/${name}/src`;
  return [`"${pkg}": ["${dir}/index.ts"],`, `"${pkg}/*": ["${dir}/*"],`];
}

async function listSourceFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      out.push(...(await listSourceFiles(full)));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') && !TEST_FILE.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

async function main() {
  const violations = [];

  for (const app of APPS) {
    const tsconfigPath = join(repoRoot, app.tsconfig);
    const compilerOptions = JSON.parse(await readFile(tsconfigPath, 'utf8')).compilerOptions ?? {};
    const paths = compilerOptions.paths ?? {};
    const baseDir = resolve(dirname(tsconfigPath), compilerOptions.baseUrl ?? '.');

    const specifiers = new Set();
    for (const file of await listSourceFiles(join(repoRoot, app.srcDir))) {
      for (const spec of parseSpecifiers(await readFile(file, 'utf8'))) specifiers.add(spec);
    }

    const { unaliased, missingWildcard, brokenTargets } = classify(specifiers, paths, (target) =>
      existsSync(resolve(baseDir, target))
    );
    const unaliasedPackages = [...new Set(unaliased.map(packageOf))];

    for (const pkg of unaliasedPackages) violations.push({ app, kind: 'unaliased', pkg });
    for (const key of missingWildcard) violations.push({ app, kind: 'wildcard', pkg: key });
    for (const b of brokenTargets) violations.push({ app, kind: 'broken', pkg: b.key, target: b.target });
  }

  if (violations.length === 0) {
    console.log(
      `✓ check-app-tsconfig-paths: ${APPS.length} app(s) checked. Every imported @openlinker/* package has a paths alias.`
    );
    process.exit(0);
  }

  console.error(`✗ check-app-tsconfig-paths: ${violations.length} problem(s).\n`);
  for (const v of violations) {
    if (v.kind === 'unaliased') {
      console.error(`  ${v.app.name}: ${v.pkg} is imported by ${v.app.srcDir} but has no alias in ${v.app.tsconfig}`);
      console.error('    add inside compilerOptions.paths:');
      for (const line of suggestedLines(v.pkg)) console.error(`      ${line}`);
    } else if (v.kind === 'wildcard') {
      console.error(`  ${v.app.name}: ${v.pkg} has no "${v.pkg}/*" alias in ${v.app.tsconfig}`);
      console.error(`      ${suggestedLines(v.pkg)[1]}`);
    } else {
      console.error(`  ${v.app.name}: alias ${v.pkg} in ${v.app.tsconfig} points at a missing file: ${v.target}`);
    }
    console.error('');
  }
  console.error('  Without an alias the app needs `pnpm build` before `pnpm start:dev:*` works.');
  process.exit(1);
}

function selfCheck() {
  const specs = parseSpecifiers(
    [
      `import { A } from '@openlinker/integrations-allegro';`,
      `import type { B } from "@openlinker/core/orders";`,
      `const c = await import('@openlinker/integrations-shoper');`,
      `import { D } from './local';`,
    ].join('\n')
  );
  const paths = {
    '@openlinker/core': ['../../libs/core/src/index.ts'],
    '@openlinker/core/*': ['../../libs/core/src/*'],
    '@openlinker/integrations-allegro': ['../../libs/integrations/allegro/src/index.ts'],
    '@openlinker/integrations-allegro/*': ['../../libs/integrations/allegro/src/*'],
    '@openlinker/integrations-ai': ['../../libs/integrations/ai/src/index.ts'],
    '@openlinker/integrations-erli': ['../../libs/typo/src/index.ts'],
    '@openlinker/integrations-erli/*': ['../../libs/typo/src/*'],
  };
  const result = classify(specs, paths, (target) => !target.includes('/typo/'));

  const cases = [
    ['parse: finds static, type and dynamic imports', specs.size === 3],
    ['parse: ignores relative imports', ![...specs].some((s) => s.startsWith('.'))],
    ['alias: subpath matched by prefix/* key', isAliased('@openlinker/core/orders', Object.keys(paths))],
    ['alias: exact key without /* does not match a subpath', !isAliased('@openlinker/integrations-ai/x', ['@openlinker/integrations-ai'])],
    ['classify: unaliased package reported', result.unaliased.length === 1 && result.unaliased[0] === '@openlinker/integrations-shoper'],
    ['classify: integration without /* reported', result.missingWildcard.length === 1 && result.missingWildcard[0] === '@openlinker/integrations-ai'],
    ['classify: missing target reported', result.brokenTargets.length === 1 && result.brokenTargets[0].key === '@openlinker/integrations-erli'],
    ['packageOf: strips subpath', packageOf('@openlinker/core/orders/types') === '@openlinker/core'],
    ['suggestion: integration path', suggestedLines('@openlinker/integrations-shoper')[0] === '"@openlinker/integrations-shoper": ["../../libs/integrations/shoper/src/index.ts"],'],
  ];

  const failures = cases.filter(([, ok]) => !ok).map(([name]) => `  ✗ ${name}`);
  if (failures.length === 0) {
    console.log(`✓ check-app-tsconfig-paths --self-check: ${cases.length} case(s) passed.`);
    process.exit(0);
  }
  console.error('✗ check-app-tsconfig-paths --self-check failed:\n');
  console.error(failures.join('\n'));
  process.exit(1);
}

const run = process.argv.includes('--self-check') ? selfCheck : main;
Promise.resolve(run()).catch((err) => {
  console.error('check-app-tsconfig-paths: fatal error:', err);
  process.exit(1);
});
