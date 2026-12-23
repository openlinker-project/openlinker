/**
 * Convert core date columns to timestamptz (#4630)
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
 * The buyer-data retention index (1940400000000) read `"createdAt" AT TIME ZONE
 * 'UTC'` to turn the zone-less column into an instant. On a `timestamptz`
 * column that expression turns it back into a zone-less value, so the index is
 * rebuilt on the plain `COALESCE`, which the retention query now uses.
 *
 * Each changed table is rewritten under an ACCESS EXCLUSIVE lock. On a large
 * install `order_records`, `identifier_mappings`, `products` and
 * `product_variants` take the longest: plan the deploy for a quiet window.
 *
 * @module apps/api/src/migrations
 */
import type { MigrationInterface, QueryRunner } from 'typeorm';

const COLUMNS: Record<string, readonly string[]> = {
  attribute_mapping_rules: ['created_at', 'updated_at'],
  attribute_mappings: ['created_at', 'updated_at'],
  attribute_value_mappings: ['created_at', 'updated_at'],
  bulk_batch_advancements: ['advancedAt'],
  bulk_offer_creation_batches: ['createdAt', 'updatedAt'],
  category_mappings: ['created_at', 'updated_at'],
  connection_carrier_mappings: ['created_at', 'updated_at'],
  connection_cursors: ['createdAt', 'updatedAt'],
  connection_order_state_mappings: ['created_at', 'updated_at'],
  connection_payment_mappings: ['created_at', 'updated_at'],
  connection_status_mappings: ['created_at', 'updated_at'],
  connections: ['createdAt', 'updatedAt'],
  customer_address_projections: ['createdAt', 'lastSeenAt', 'updatedAt'],
  customer_projections: ['createdAt', 'lastSeenAt', 'updatedAt'],
  destination_address_mappings: ['createdAt', 'updatedAt'],
  destination_categories: ['createdAt', 'updatedAt'],
  fulfillment_routing_rules: ['created_at', 'updated_at'],
  identifier_mappings: ['createdAt', 'updatedAt'],
  integration_credentials: ['createdAt', 'updatedAt'],
  inventory_items: ['updatedAt'],
  listing_creation_records: ['createdAt', 'updatedAt'],
  offer_creation_records: ['createdAt', 'updatedAt'],
  offer_status_snapshots: ['createdAt', 'updatedAt'],
  order_line_items: ['createdAt'],
  order_records: ['createdAt', 'updatedAt'],
  product_variants: ['createdAt', 'updatedAt'],
  products: ['createdAt', 'updatedAt'],
  shipments: [
    'cancelledAt',
    'createdAt',
    'deliveredAt',
    'deliveredRelayLastFailureAt',
    'deliveredRelayedAt',
    'dispatchedAt',
    'failedAt',
    'reservationConsumedAt',
    'supersededAt',
    'updatedAt',
    'voidInDoubtAt',
    'waybillRelayFirstFailedAt',
    'waybillRelayLastFailedAt',
    'waybillRelayedAt',
  ],
  shop_product_status_snapshots: ['createdAt', 'updatedAt'],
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

const RETENTION_INDEX = 'IDX_order_records_buyer_data_retention';

async function createRetentionIndex(queryRunner: QueryRunner, createdAt: string): Promise<void> {
  await queryRunner.query(
    `CREATE INDEX "${RETENTION_INDEX}" ON "order_records" ` +
      `("sourceConnectionId", (COALESCE("dispatchByAt", "placedAt", ${createdAt}))) ` +
      `WHERE "buyerDataRedactedAt" IS NULL`
  );
}

export class ConvertDateColumnsToTimestamptz1968468000000 implements MigrationInterface {
  name = 'ConvertDateColumnsToTimestamptz1968468000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "${RETENTION_INDEX}"`);
    await convert(queryRunner, 'timestamp without time zone', 'timestamptz');
    await createRetentionIndex(queryRunner, `"createdAt"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "${RETENTION_INDEX}"`);
    await convert(queryRunner, 'timestamp with time zone', 'timestamp');
    await createRetentionIndex(queryRunner, `"createdAt" AT TIME ZONE 'UTC'`);
  }
}
