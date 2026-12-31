/**
 * In-memory Von Halsky Price Write Repository (tests)
 *
 * The rules of the Postgres repository without a database. The integration test
 * in `apps/api` proves the real one.
 *
 * @module libs/integrations/inpost-vonhalsky/src/__tests__
 */
import { VonHalskyPriceWrite } from '../domain/entities/vonhalsky-price-write.entity';
import type { VonHalskyPriceWriteRepositoryPort } from '../domain/ports/vonhalsky-price-write-repository.port';
import type {
  VonHalskyExpectedPrice,
  VonHalskyPriceOutcome,
  VonHalskyPriceWriteRef,
  VonHalskySentPrice,
} from '../domain/types/vonhalsky-price-write.types';

export class InMemoryPriceWriteRepository implements VonHalskyPriceWriteRepositoryPort {
  private readonly rows = new Map<string, VonHalskyPriceWrite>();

  row(offerId: string): VonHalskyPriceWrite | undefined {
    return [...this.rows.values()].find((row) => row.offerId === offerId);
  }

  /** Makes every write look older, as if time had passed. */
  age(ms: number): void {
    for (const row of [...this.rows.values()]) {
      this.replace(row, {
        sentAt: row.sentAt === null ? null : new Date(row.sentAt.getTime() - ms),
        updatedAt: new Date(row.updatedAt.getTime() - ms),
      });
    }
  }

  expect(
    connectionId: string,
    expected: readonly VonHalskyExpectedPrice[],
  ): Promise<VonHalskyPriceWrite[]> {
    return Promise.resolve(
      expected.map(({ offerId, amountMinor, amountBeforeMinor }) => {
        const old = this.row(offerId);
        const now = new Date();
        const row = new VonHalskyPriceWrite(
          old?.id ?? `price-write-${offerId}`,
          connectionId,
          offerId,
          amountMinor,
          amountBeforeMinor,
          'pending',
          (old?.version ?? 0) + 1,
          null,
          null,
          null,
          null,
          old?.createdAt ?? now,
          now,
        );
        this.rows.set(row.id, row);
        return row;
      }),
    );
  }

  markSent(sent: readonly VonHalskySentPrice[]): Promise<void> {
    for (const { commandId, ...ref } of sent) {
      const row = this.pending(ref);
      if (row) this.replace(row, { commandId, sentAt: new Date() });
    }
    return Promise.resolve();
  }

  settle(outcomes: readonly VonHalskyPriceOutcome[]): Promise<string[]> {
    const settled = outcomes.flatMap(({ status, amountReadMinor, reason, ...ref }) => {
      const row = this.pending(ref);
      if (!row) return [];
      this.replace(row, { status, amountReadMinor, reason });
      return [row.id];
    });
    return Promise.resolve(settled);
  }

  findPending(connectionId: string, limit: number): Promise<VonHalskyPriceWrite[]> {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((row) => row.connectionId === connectionId && row.status === 'pending')
        .slice(0, limit),
    );
  }

  private pending({ id, version }: VonHalskyPriceWriteRef): VonHalskyPriceWrite | undefined {
    const row = this.rows.get(id);
    return row?.version === version && row.status === 'pending' ? row : undefined;
  }

  private replace(row: VonHalskyPriceWrite, changes: Partial<VonHalskyPriceWrite>): void {
    this.rows.set(
      row.id,
      Object.assign(Object.create(VonHalskyPriceWrite.prototype) as VonHalskyPriceWrite, row, changes),
    );
  }
}
