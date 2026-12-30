/**
 * InPost Von Halsky Stock Write Repository
 *
 * TypeORM implementation of `VonHalskyStockWriteRepositoryPort`. A plain class:
 * the integration module builds it from the TypeORM repository.
 *
 * Every change after `expect` is one conditional `UPDATE` on id, version and
 * `pending`. Postgres then decides between two concurrent callers, and no
 * caller reads first and writes later.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/persistence/repositories
 * @implements {VonHalskyStockWriteRepositoryPort}
 */
import type { Repository } from 'typeorm';

import { VonHalskyStockWrite } from '../../../domain/entities/vonhalsky-stock-write.entity';
import type { VonHalskyStockWriteRepositoryPort } from '../../../domain/ports/vonhalsky-stock-write-repository.port';
import type {
  VonHalskyExpectedStock,
  VonHalskySentStock,
  VonHalskyStockOutcome,
} from '../../../domain/types/vonhalsky-stock-write.types';
import type { VonHalskyStockWriteOrmEntity } from '../entities/vonhalsky-stock-write.orm-entity';

const MAX_REASON_LENGTH = 1_000;

/** Locks the rows in the order that `expect` uses, so that two callers never wait for each other. */
const lockRows = (ids: string): string =>
  `WITH locked AS MATERIALIZED (
         SELECT "id" FROM "inpost_vonhalsky_stock_writes"
          WHERE "id" = ANY(${ids}::uuid[])
          ORDER BY "offerId" COLLATE "C"
            FOR UPDATE)`;

export class VonHalskyStockWriteRepository implements VonHalskyStockWriteRepositoryPort {
  constructor(private readonly repository: Repository<VonHalskyStockWriteOrmEntity>) {}

  async expect(
    connectionId: string,
    expected: readonly VonHalskyExpectedStock[],
  ): Promise<VonHalskyStockWrite[]> {
    if (expected.length === 0) {
      return [];
    }
    // Sorted, so that two batches lock shared offers in the same order.
    const rows = [...expected].sort((a, b) => (a.offerId < b.offerId ? -1 : 1));
    const stored = (await this.repository.query(
      `INSERT INTO "inpost_vonhalsky_stock_writes" AS w
              ("connectionId", "offerId", "quantity", "quantityBefore", "status")
       SELECT $1::uuid, e.offer, e.quantity, e.quantity_before, 'pending'
         FROM unnest($2::text[], $3::int[], $4::int[]) WITH ORDINALITY AS e(offer, quantity, quantity_before, row_order)
        ORDER BY e.row_order
       ON CONFLICT ("connectionId", "offerId") DO UPDATE
          SET "quantity" = EXCLUDED."quantity",
              "quantityBefore" = EXCLUDED."quantityBefore",
              "status" = 'pending',
              "version" = w."version" + 1,
              "commandId" = NULL,
              "sentAt" = NULL,
              "quantityRead" = NULL,
              "reason" = NULL,
              "updatedAt" = now()
       RETURNING *`,
      [
        connectionId,
        rows.map(({ offerId }) => offerId),
        rows.map(({ quantity }) => quantity),
        rows.map(({ quantityBefore }) => quantityBefore),
      ],
    )) as VonHalskyStockWriteOrmEntity[];
    return stored.map(toDomain);
  }

  async markSent(sent: readonly VonHalskySentStock[]): Promise<void> {
    if (sent.length === 0) {
      return;
    }
    await this.repository.query(
      `${lockRows('$1')}
       UPDATE "inpost_vonhalsky_stock_writes" AS w
          SET "sentAt" = now(), "commandId" = s.command, "updatedAt" = now()
         FROM unnest($1::uuid[], $2::int[], $3::text[]) AS s(id, version, command)
         JOIN locked ON locked."id" = s.id
        WHERE w."id" = s.id AND w."version" = s.version AND w."status" = 'pending'`,
      [
        sent.map(({ id }) => id),
        sent.map(({ version }) => version),
        sent.map(({ commandId }) => commandId),
      ],
    );
  }

  async settle(outcomes: readonly VonHalskyStockOutcome[]): Promise<string[]> {
    if (outcomes.length === 0) {
      return [];
    }
    const result: unknown = await this.repository.query(
      `${lockRows('$1')}
       UPDATE "inpost_vonhalsky_stock_writes" AS w
          SET "status" = o.status, "quantityRead" = o.quantity, "reason" = o.reason, "updatedAt" = now()
         FROM unnest($1::uuid[], $2::int[], $3::text[], $4::int[], $5::text[])
              AS o(id, version, status, quantity, reason)
         JOIN locked ON locked."id" = o.id
        WHERE w."id" = o.id AND w."version" = o.version AND w."status" = 'pending'
        RETURNING w."id"`,
      [
        outcomes.map(({ id }) => id),
        outcomes.map(({ version }) => version),
        outcomes.map(({ status }) => status),
        outcomes.map(({ quantityRead }) => quantityRead),
        outcomes.map(({ reason }) => reason?.slice(0, MAX_REASON_LENGTH) ?? null),
      ],
    );
    // TypeORM answers `UPDATE ... RETURNING` as `[rows, affectedCount]`.
    const [rows] = result as [Array<{ id: string }>, number];
    return rows.map(({ id }) => id);
  }

  async findPending(connectionId: string, limit: number): Promise<VonHalskyStockWrite[]> {
    const rows = await this.repository.find({
      where: { connectionId, status: 'pending' },
      order: { updatedAt: 'ASC' },
      take: limit,
    });
    return rows.map(toDomain);
  }
}

function toDomain(row: VonHalskyStockWriteOrmEntity): VonHalskyStockWrite {
  return new VonHalskyStockWrite(
    row.id,
    row.connectionId,
    row.offerId,
    row.quantity,
    row.quantityBefore,
    row.status,
    row.version,
    row.commandId,
    row.sentAt,
    row.quantityRead,
    row.reason,
    row.createdAt,
    row.updatedAt,
  );
}
