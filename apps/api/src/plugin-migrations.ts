/**
 * API Plugin Migrations (#599)
 *
 * The single edit point an OSS contributor touches to enable a plugin's
 * tables. Read by the TypeORM CLI data-source at
 * `apps/api/src/database/data-source.ts` AND mirrored at
 * `scripts/plugin-migration-dirs.json` (the lint-time invariant manifest).
 *
 * **If a plugin in `apps/api/src/plugins.ts` ships migrations:**
 *   1. Add its directory glob entry below.
 *   2. Add the same directory (without glob suffix) to
 *      `scripts/plugin-migration-dirs.json`.
 *
 * The two lists are checked for equality by the invariant script — drift
 * fails `pnpm lint`. Mirrors the `apps/api/src/plugins.ts` pattern from
 * #604/#605.
 *
 * Each entry is a plugin's `src/migrations` directory; compiled code reads
 * the matching `dist/migrations` instead (see `apiPluginMigrations`).
 *
 * @module apps/api/src
 */
import { join, resolve } from 'node:path';

/**
 * Repo-root-relative directories, matched against
 * `scripts/plugin-migration-dirs.json` at lint time.
 *
 * Keep alphabetical for diff stability.
 */
const PLUGIN_MIGRATION_DIRS_FROM_REPO_ROOT = [
  'libs/integrations/allegro/src/migrations',
  'libs/integrations/inpost-vonhalsky/src/migrations',
  'libs/oms/src/migrations',
];

/**
 * Under ts-node this file is `apps/api/src/plugin-migrations.ts`, so the repo
 * root is `../../..` and the migrations are the `.ts` sources. Compiled, it is
 * `apps/api/dist/apps/api/src/plugin-migrations.js`: the repo root is three
 * levels further up and each plugin's migrations are the `.js` files in its own
 * `dist/migrations`, because the production image ships no `src`.
 * Each mode globs only its own extension, so a local `dist` never doubles a
 * migration under ts-node.
 */
const IS_COMPILED = __filename.endsWith('.js');

// The compiled path is derived from the `src/migrations` suffix; a directory
// named otherwise would glob nothing in the image and be skipped silently.
for (const relDir of PLUGIN_MIGRATION_DIRS_FROM_REPO_ROOT) {
  if (!relDir.endsWith('/src/migrations')) {
    throw new Error(`plugin migration directory must end in /src/migrations: ${relDir}`);
  }
}
const REPO_ROOT = resolve(__dirname, IS_COMPILED ? '../../../../../..' : '../../..');

/**
 * Plugin migration globs the TypeORM CLI expands.
 */
export const apiPluginMigrations: string[] = PLUGIN_MIGRATION_DIRS_FROM_REPO_ROOT.map((relDir) =>
  IS_COMPILED
    ? join(resolve(REPO_ROOT, relDir.replace(/\/src\/migrations$/, '/dist/migrations')), '**', '*.js')
    : join(resolve(REPO_ROOT, relDir), '**', '*.ts'),
);

/**
 * Exported so the lint-time invariant script can cross-check that
 * `scripts/plugin-migration-dirs.json` carries the same set.
 * Not part of the public API; consumers should use `apiPluginMigrations`.
 */
export const _pluginMigrationDirsForLintCheck: readonly string[] =
  PLUGIN_MIGRATION_DIRS_FROM_REPO_ROOT;
