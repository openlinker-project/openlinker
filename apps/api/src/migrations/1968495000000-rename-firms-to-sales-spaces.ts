import type { MigrationInterface, QueryRunner } from 'typeorm';

/** [table before, table after] */
const TABLES = [
  ['firms', 'sales_spaces'],
  ['connection_firm_shares', 'connection_sales_space_shares'],
] as const;

/** [table after, constraint before, constraint after] */
const CONSTRAINTS = [
  ['sales_spaces', 'PK_firms', 'PK_sales_spaces'],
  [
    'connection_sales_space_shares',
    'PK_connection_firm_shares',
    'PK_connection_sales_space_shares',
  ],
  [
    'connection_sales_space_shares',
    'FK_connection_firm_shares_connection',
    'FK_connection_sales_space_shares_connection',
  ],
  [
    'connection_sales_space_shares',
    'FK_connection_firm_shares_firm',
    'FK_connection_sales_space_shares_sales_space',
  ],
  ['connections', 'FK_connections_firm', 'FK_connections_sales_space'],
] as const;

const INDEXES = [
  ['UQ_firms_name_key', 'UQ_sales_spaces_name_key'],
  ['UQ_firms_default', 'UQ_sales_spaces_default'],
  ['IDX_connection_firm_shares_firm', 'IDX_connection_sales_space_shares_sales_space'],
  ['IDX_connections_firm', 'IDX_connections_sales_space'],
] as const;

/** Reasons written on orders. [column, before, after] */
const REASONS = [
  ['destinationRoutingBlockReason', 'chosen-shop-other-firm', 'chosen-shop-other-sales-space'],
  ['destinationRoutingBlockReason', 'source-without-firm', 'source-without-sales-space'],
  ['salesDocumentUnresolvedReason', 'issuer-of-another-firm', 'issuer-of-another-sales-space'],
  ['salesDocumentUnresolvedReason', 'source-without-firm', 'source-without-sales-space'],
] as const;

/** A saved view keeps its filters as an address query, so the parameter is renamed there too. */
const renameViewFilter = (before: string, after: string): string => `
  UPDATE "saved_views"
  SET "definition" = jsonb_set(
    "definition", '{query}',
    to_jsonb(regexp_replace("definition" ->> 'query', '(^|[?&])${before}=', '\\1${after}=', 'g'))
  )
  WHERE "definition" ->> 'query' ~ '(^|[?&])${before}='`;

/**
 * ADR-093: what was called a firm is a sales space, because one company can have
 * several and one warehouse can serve several sellers. Names only: every row,
 * link and rule stays.
 */
export class RenameFirmsToSalesSpaces1968495000000 implements MigrationInterface {
  name = 'RenameFirmsToSalesSpaces1968495000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [before, after] of TABLES) {
      await queryRunner.query(`ALTER TABLE "${before}" RENAME TO "${after}"`);
    }
    for (const table of ['connections', 'connection_sales_space_shares']) {
      await queryRunner.query(`ALTER TABLE "${table}" RENAME COLUMN "firmId" TO "salesSpaceId"`);
    }
    for (const [table, before, after] of CONSTRAINTS) {
      await queryRunner.query(`ALTER TABLE "${table}" RENAME CONSTRAINT "${before}" TO "${after}"`);
    }
    for (const [before, after] of INDEXES) {
      await queryRunner.query(`ALTER INDEX "${before}" RENAME TO "${after}"`);
    }
    for (const [column, before, after] of REASONS) {
      await queryRunner.query(
        `UPDATE "order_records" SET "${column}" = $2 WHERE "${column}" = $1`,
        [before, after]
      );
    }
    await queryRunner.query(renameViewFilter('firmId', 'salesSpaceId'));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(renameViewFilter('salesSpaceId', 'firmId'));
    for (const [column, before, after] of REASONS) {
      await queryRunner.query(
        `UPDATE "order_records" SET "${column}" = $1 WHERE "${column}" = $2`,
        [before, after]
      );
    }
    for (const [before, after] of INDEXES) {
      await queryRunner.query(`ALTER INDEX "${after}" RENAME TO "${before}"`);
    }
    for (const [table, before, after] of CONSTRAINTS) {
      await queryRunner.query(`ALTER TABLE "${table}" RENAME CONSTRAINT "${after}" TO "${before}"`);
    }
    for (const table of ['connections', 'connection_sales_space_shares']) {
      await queryRunner.query(`ALTER TABLE "${table}" RENAME COLUMN "salesSpaceId" TO "firmId"`);
    }
    for (const [before, after] of TABLES) {
      await queryRunner.query(`ALTER TABLE "${after}" RENAME TO "${before}"`);
    }
  }
}
