/**
 * In-memory Von Halsky Stock Write Repository (tests)
 *
 * The rules of the Postgres repository without a database. The integration test
 * in `apps/api` proves the real one.
 *
 * @module libs/integrations/inpost-vonhalsky/src/__tests__
 */
import { VonHalskyStockWrite } from '../domain/entities/vonhalsky-stock-write.entity';
import type { VonHalskyStockWriteRepositoryPort } from '../domain/ports/vonhalsky-stock-write-repository.port';
import type {
  VonHalskyExpectedStock,
  VonHalskySentStock,
  VonHalskyStockOutcome,
  VonHalskyStockWriteRef,
} from '../domain/types/vonhalsky-stock-write.types';

export class InMemoryStockWriteRepository implements VonHalskyStockWriteRepositoryPort {
  private readonly rows = new Map<string, VonHalskyStockWrite>();

  row(offerId: string): VonHalskyStockWrite | undefined {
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
    expected: readonly VonHalskyExpectedStock[],
  ): Promise<VonHalskyStockWrite[]> {
    return Promise.resolve(
      expected.map(({ offerId, quantity, quantityBefore }) => {
        const old = this.row(offerId);
        const now = new Date();
        const row = new VonHalskyStockWrite(
          old?.id ?? `write-${offerId}`,
          connectionId,
          offerId,
          quantity,
          quantityBefore,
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

  markSent(sent: readonly VonHalskySentStock[]): Promise<void> {
    for (const { commandId, ...ref } of sent) {
      const row = this.pending(ref);
      if (row) this.replace(row, { commandId, sentAt: new Date() });
    }
    return Promise.resolve();
  }

  settle(outcomes: readonly VonHalskyStockOutcome[]): Promise<string[]> {
    const settled = outcomes.flatMap(({ status, quantityRead, reason, ...ref }) => {
      const row = this.pending(ref);
      if (!row) return [];
      this.replace(row, { status, quantityRead, reason });
      return [row.id];
    });
    return Promise.resolve(settled);
  }

  findPending(connectionId: string, limit: number): Promise<VonHalskyStockWrite[]> {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((row) => row.connectionId === connectionId && row.status === 'pending')
        .slice(0, limit),
    );
  }

  private pending({ id, version }: VonHalskyStockWriteRef): VonHalskyStockWrite | undefined {
    const row = this.rows.get(id);
    return row?.version === version && row.status === 'pending' ? row : undefined;
  }

  private replace(row: VonHalskyStockWrite, changes: Partial<VonHalskyStockWrite>): void {
    this.rows.set(row.id, Object.assign(Object.create(VonHalskyStockWrite.prototype) as VonHalskyStockWrite, row, changes));
  }
}
