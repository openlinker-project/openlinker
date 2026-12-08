/**
 * Migrations folder exports only migration classes (#4488)
 *
 * TypeORM loads every file under apps/api/src/migrations and calls `new` on
 * every runtime export. An exported function or constant there is therefore
 * "constructed" as a migration and aborts `migrate` on every install, while a
 * unit spec that imports the helper directly stays green. Type-only exports
 * are erased at build time and are fine.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS_DIR = join(__dirname, '..', '..', 'migrations');
const RUNTIME_EXPORT = /^export\s+(?:async\s+)?(?:function|const|let|var|enum)\b/m;

describe('apps/api/src/migrations', () => {
  it('should export nothing but migration classes from any migration file', () => {
    const offenders = readdirSync(MIGRATIONS_DIR)
      .filter((file) => file.endsWith('.ts'))
      .filter((file) => RUNTIME_EXPORT.test(readFileSync(join(MIGRATIONS_DIR, file), 'utf8')));

    expect(offenders).toEqual([]);
  });
});
