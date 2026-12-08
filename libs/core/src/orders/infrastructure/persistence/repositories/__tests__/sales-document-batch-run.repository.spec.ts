/**
 * SalesDocumentBatchRunRepository - the waiting-order reads of the rule
 * re-evaluation (#4488). The query builder is stubbed; the SQL semantics
 * (microsecond keyset, the waiting definition) are pinned by the fragments
 * each read hands it.
 */
import type { Repository } from 'typeorm';
import { SalesDocumentBatchRunRepository } from '../sales-document-batch-run.repository';
import type { OrderRecordOrmEntity } from '../../entities/order-record.orm-entity';
import type {
  SalesDocumentBatchRunItemOrmEntity,
  SalesDocumentBatchRunOrmEntity,
} from '../../entities/sales-document-batch-run.orm-entity';

describe('SalesDocumentBatchRunRepository - waiting-order reads (#4488)', () => {
  let parts: Record<string, jest.Mock>;
  let repository: SalesDocumentBatchRunRepository;

  beforeEach(() => {
    parts = {};
    for (const method of ['select', 'addSelect', 'where', 'andWhere', 'orderBy', 'addOrderBy', 'limit', 'take']) {
      parts[method] = jest.fn().mockReturnValue(parts);
    }
    parts.getRawMany = jest.fn().mockResolvedValue([]);
    parts.getMany = jest.fn().mockResolvedValue([]);
    const orders = { createQueryBuilder: jest.fn().mockReturnValue(parts) };
    repository = new SalesDocumentBatchRunRepository(
      {} as Repository<SalesDocumentBatchRunOrmEntity>,
      {} as Repository<SalesDocumentBatchRunItemOrmEntity>,
      orders as unknown as Repository<OrderRecordOrmEntity>,
    );
  });

  function clauses(): string[] {
    return parts.andWhere.mock.calls.map(([sql]) => sql as string);
  }

  it('should resume after the exact instant so rows sharing one millisecond are not re-read', async () => {
    parts.getRawMany.mockResolvedValue([{ orderId: 'o2', placedAtKey: '2026-12-01T10:00:00.123456Z' }]);

    const rows = await repository.listAwaitingSalesDocument({
      placedFrom: new Date('2026-11-01T00:00:00.000Z'),
      after: { placedAtKey: '2026-12-01T10:00:00.123456Z', orderId: 'o1' },
      limit: 200,
    });

    expect(parts.addSelect).toHaveBeenCalledWith(expect.stringContaining('.US"Z"'), 'placedAtKey');
    expect(parts.andWhere).toHaveBeenCalledWith(
      '(COALESCE(rec."placedAt", rec."createdAt"), rec."internalOrderId") > (CAST(:afterAt AS timestamptz), :afterId)',
      { afterAt: '2026-12-01T10:00:00.123456Z', afterId: 'o1' },
    );
    expect(rows).toEqual([{ orderId: 'o2', placedAtKey: '2026-12-01T10:00:00.123456Z' }]);
  });

  it('should use the order check waiting definition and the snapshot delivery country', async () => {
    await repository.listAwaitingSalesDocument({
      placedFrom: new Date('2026-11-01T00:00:00.000Z'),
      countries: ['PL'],
      limit: 200,
    });

    const waiting = clauses().find((sql) => sql.startsWith('(NOT'));
    expect(waiting).toContain(`ir."failureMode" IS DISTINCT FROM 'rejected'`);
    expect(waiting).toContain('"cancelledAt" IS NULL');
    expect(parts.andWhere).toHaveBeenCalledWith(expect.stringContaining('{shippingAddress,country}'), {
      countries: ['PL'],
    });
    expect(clauses().some((sql) => sql.includes('shippingCountry'))).toBe(false);
  });

  it('should drain only ready records under a retired reason', async () => {
    await repository.listByUnresolvedReason('threshold-currency-mismatch', { limit: 50 });

    expect(parts.andWhere).toHaveBeenCalledWith('rec.recordStatus = :ready', { ready: 'ready' });
  });
});
