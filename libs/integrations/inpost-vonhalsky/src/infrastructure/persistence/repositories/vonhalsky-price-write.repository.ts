/**
 * InPost Von Halsky Price Write Repository (#4764)
 *
 * TypeORM implementation of `VonHalskyPriceWriteRepositoryPort`, with the same
 * rules as the stock write repository: every change after `expect` is one
 * conditional `UPDATE` on id, version and `pending`, so Postgres decides
 * between two concurrent callers and no caller reads first and writes later.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/persistence/repositories
 * @implements {VonHalskyPriceWriteRepositoryPort}
 */
import type { Repository } from 'typeorm';

import { VonHalskyPriceWrite } from '../../../domain/entities/vonhalsky-price-write.entity';
import type { VonHalskyPriceWriteRepositoryPort } from '../../../domain/ports/vonhalsky-price-write-repository.port';
import type {
  VonHalskyExpectedPrice,
  VonHalskyPriceOutcome,
  VonHalskySentPrice,
} from '../../../domain/types/vonhalsky-price-write.types';
import type { VonHalskyPriceWriteOrmEntity } from '../entities/vonhalsky-price-write.orm-entity';

const MAX_REASON_LENGTH = 1_000;

/** Locks the rows in the order that `expect` uses, so that two callers never wait for each other. */
const lockRows = (ids: string): string =>
  `WITH locked AS MATERIALIZED (
         SELECT "id" FROM "inpost_vonhalsky_price_writes"
          WHERE "id" = ANY(${ids}::uuid[])
          ORDER BY "offerId" COLLATE "C"
            FOR UPDATE)`;

export class VonHalskyPriceWriteRepository implements VonHalskyPriceWriteRepositoryPort {
  constructor(private readonly repository: Repository<VonHalskyPriceWriteOrmEntity>) {}

  async expect(
    connectionId: string,
    expected: readonly VonHalskyExpectedPrice[],
  ): Promise<VonHalskyPriceWrite[]> {
    if (expected.length === 0) {
      return [];
    }
    // Sorted, so that two batches lock shared offers in the same order.
    const rows = [...expected].sort((a, b) => (a.offerId < b.offerId ? -1 : 1));
    const stored = (await this.repository.query(
      `INSERT INTO "inpost_vonhalsky_price_writes" AS w
              ("connectionId", "offerId", "amountMinor", "amountBeforeMinor", "status")
       SELECT $1::uuid, e.offer, e.amount, e.amount_before, 'pending'
         FROM unnest($2::text[], $3::int[], $4::int[]) WITH ORDINALITY AS e(offer, amount, amount_before, row_order)
        ORDER BY e.row_order
       ON CONFLICT ("connectionId", "offerId") DO UPDATE
          SET "amountMinor" = EXCLUDED."amountMinor",
              "amountBeforeMinor" = EXCLUDED."amountBeforeMinor",
              "status" = 'pending',
              "version" = w."version" + 1,
              "commandId" = NULL,
              "sentAt" = NULL,
              "amountReadMinor" = NULL,
              "reason" = NULL,
              "updatedAt" = now()
       RETURNING *`,
      [
        connectionId,
        rows.map(({ offerId }) => offerId),
        rows.map(({ amountMinor }) => amountMinor),
        rows.map(({ amountBeforeMinor }) => amountBeforeMinor),
      ],
    )) as VonHalskyPriceWriteOrmEntity[];
    return stored.map(toDomain);
  }

  async markSent(sent: readonly VonHalskySentPrice[]): Promise<void> {
    if (sent.length === 0) {
      return;
    }
    await this.repository.query(
      `${lockRows('$1')}
       UPDATE "inpost_vonhalsky_price_writes" AS w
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

  async settle(outcomes: readonly VonHalskyPriceOutcome[]): Promise<string[]> {
    if (outcomes.length === 0) {
      return [];
    }
    const result: unknown = await this.repository.query(
      `${lockRows('$1')}
       UPDATE "inpost_vonhalsky_price_writes" AS w
          SET "status" = o.status, "amountReadMinor" = o.amount, "reason" = o.reason, "updatedAt" = now()
         FROM unnest($1::uuid[], $2::int[], $3::text[], $4::int[], $5::text[])
              AS o(id, version, status, amount, reason)
         JOIN locked ON locked."id" = o.id
        WHERE w."id" = o.id AND w."version" = o.version AND w."status" = 'pending'
        RETURNING w."id"`,
      [
        outcomes.map(({ id }) => id),
        outcomes.map(({ version }) => version),
        outcomes.map(({ status }) => status),
        outcomes.map(({ amountReadMinor }) => amountReadMinor),
        outcomes.map(({ reason }) => reason?.slice(0, MAX_REASON_LENGTH) ?? null),
      ],
    );
    // TypeORM answers `UPDATE ... RETURNING` as `[rows, affectedCount]`.
    const [rows] = result as [Array<{ id: string }>, number];
    return rows.map(({ id }) => id);
  }

  async findPending(connectionId: string, limit: number): Promise<VonHalskyPriceWrite[]> {
    const rows = await this.repository.find({
      where: { connectionId, status: 'pending' },
      order: { updatedAt: 'ASC' },
      take: limit,
    });
    return rows.map(toDomain);
  }
}

function toDomain(row: VonHalskyPriceWriteOrmEntity): VonHalskyPriceWrite {
  return new VonHalskyPriceWrite(
    row.id,
    row.connectionId,
    row.offerId,
    row.amountMinor,
    row.amountBeforeMinor,
    row.status,
    row.version,
    row.commandId,
    row.sentAt,
    row.amountReadMinor,
    row.reason,
    row.createdAt,
    row.updatedAt,
  );
}
