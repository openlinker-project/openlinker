/**
 * Convert Mirakl date columns to timestamptz (#4630)
 *
 * These date columns were `timestamp without time zone`. node-postgres reads
 * such a value as local time of the Node process, while Postgres fills
 * `DEFAULT now()` in the session time zone (UTC). An API process in another
 * zone then showed every database-filled time shifted by its offset.
 * `timestamptz` stores an instant, so the reading no longer depends on the
 * process zone.
 *
 * Existing values are read as UTC wall time (`AT TIME ZONE 'UTC'`), which is
 * what a UTC Node process and the UTC session wrote. A value written by a Node
 * process in another zone (a developer host) stays off by that offset.
 *
 * Only a column that is still `timestamp without time zone` is changed, so a
 * column converted by hand is not shifted a second time.
 *
 * @module libs/integrations/mirakl/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

const COLUMNS: Record<string, readonly string[]> = {
  mirakl_offer_writes: ['createdAt', 'updatedAt'],
  mirakl_refund_attempts: ['createdAt', 'updatedAt'],
  mirakl_sent_line_refunds: ['createdAt'],
};

async function columnsOfType(
  queryRunner: QueryRunner,
  dataType: string
): Promise<Map<string, string[]>> {
  const rows = (await queryRunner.query(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = ANY($1) AND data_type = $2`,
    [Object.keys(COLUMNS), dataType]
  )) as { table_name: string; column_name: string }[];
  const out = new Map<string, string[]>();
  for (const row of rows) {
    if (!COLUMNS[row.table_name]?.includes(row.column_name)) continue;
    out.set(row.table_name, [...(out.get(row.table_name) ?? []), row.column_name]);
  }
  return out;
}

async function convert(queryRunner: QueryRunner, from: string, to: string): Promise<void> {
  for (const [table, columns] of await columnsOfType(queryRunner, from)) {
    // One statement per table, so each table is rewritten once.
    const alters = columns
      .map((column) => `ALTER COLUMN "${column}" TYPE ${to} USING "${column}" AT TIME ZONE 'UTC'`)
      .join(', ');
    await queryRunner.query(`ALTER TABLE "${table}" ${alters}`);
  }
}

export class ConvertMiraklDateColumnsToTimestamptz1968468200000 implements MigrationInterface {
  name = 'ConvertMiraklDateColumnsToTimestamptz1968468200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await convert(queryRunner, 'timestamp without time zone', 'timestamptz');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await convert(queryRunner, 'timestamp with time zone', 'timestamp');
  }
}
