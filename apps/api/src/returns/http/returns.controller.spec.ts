/**
 * Returns Controller — unit spec (#2334)
 *
 * Mocks `IReturnsService`; what its reads then do to real rows is asserted
 * against Postgres in `apps/api/test/integration/returns-read-api.int-spec.ts`.
 *
 * The load-bearing assertions here are about the PROJECTION, because the
 * projection is the contract #2335 and #2336 are written against: the exact key
 * set (so `rawPayload` cannot start shipping), `bucket` deriving from the
 * entity's own rule, nulls surviving as nulls, and the two totals meaning what
 * they say.
 *
 * @module apps/api/src/returns/http
 */
import { ReturnNotFoundError } from '@openlinker/core/returns';
import type { ReturnRecord } from '@openlinker/core/returns';
import { ReturnsController } from './returns.controller';
import type { ListReturnsQueryDto } from '../dto/list-returns-query.dto';

const CONNECTION = '11111111-1111-1111-1111-111111111111';

const buildLine = (overrides: Record<string, unknown> = {}): unknown => ({
  id: 'line-1',
  returnId: 'ol_return_abc',
  lineIndex: 0,
  externalLineId: 'L-1',
  resolvedOrderLineId: null,
  offerId: null,
  sku: 'SKU-1',
  name: 'Widget',
  reason: 'withdrawal',
  quantityAdvised: 2,
  quantityReceived: 0,
  quantityRestocked: 0,
  quantityScrapped: 0,
  custodyState: 'not_received',
  moneyState: 'none',
  disposition: null,
  receivedAt: null,
  disposedAt: null,
  note: null,
  createdAt: new Date('2026-08-01T10:00:00.000Z'),
  updatedAt: new Date('2026-08-01T10:00:00.000Z'),
  ...overrides,
});

const buildRecord = (overrides: Record<string, unknown> = {}): ReturnRecord => {
  const internalOrderId =
    'internalOrderId' in overrides ? overrides.internalOrderId : 'ol_order_xyz';

  return {
    id: 'ol_return_abc',
    sourceConnectionId: CONNECTION,
    externalReturnId: 'RET-1',
    internalOrderId,
    externalOrderId: 'ORD-9',
    origin: 'source_ingested',
    rawStatus: 'WAITING_FOR_PARCEL',
    // Present on the entity, and deliberately never projected.
    rawPayload: { buyerEmail: 'buyer@example.com' },
    openedAt: new Date('2026-08-01T10:00:00.000Z'),
    authorizedAt: null,
    declinedAt: null,
    closedAt: null,
    createdAt: new Date('2026-08-01T10:00:00.000Z'),
    updatedAt: new Date('2026-08-02T10:00:00.000Z'),
    lines: [buildLine()],
    isOrphan: () => internalOrderId === null,
    ...overrides,
  } as unknown as ReturnRecord;
};

describe('ReturnsController', () => {
  let controller: ReturnsController;
  let custody: {
    getRestockTarget: jest.Mock;
    listOutstandingRestockBlocks: jest.Mock;
    listRestockAttestations: jest.Mock;
  };
  let refunds: { getRefundsForReturn: jest.Mock };
  let orderChanges: { findLatestByTarget: jest.Mock };
  let orderRecords: { getOrderRecord: jest.Mock; findByIds: jest.Mock; findMany: jest.Mock };
  let returnsService: {
    listReturns: jest.Mock;
    countReturnsByBucket: jest.Mock;
    countReturnsByStage: jest.Mock;
    countReturnsBySegment: jest.Mock;
    countReturnsByTab: jest.Mock;
    listLinesForReturns: jest.Mock;
    getReturn: jest.Mock;
    getReturnIngestionAvailability: jest.Mock;
    getDeclineAvailability: jest.Mock;
    getAuthorizeAvailability: jest.Mock;
    isCommissionClaimSupported: jest.Mock;
    isRefundPaymentReadable: jest.Mock;
    findConnectionsWithoutItemReturn: jest.Mock;
  };

  beforeEach(() => {
    returnsService = {
      listReturns: jest.fn().mockResolvedValue([]),
      countReturnsByBucket: jest
        .fn()
        .mockResolvedValue({ total: 10, orphan: 3, attributed: 7 }),
      // #2377 — the derived-stage partition, scoped with `stage` REMOVED.
      countReturnsByStage: jest.fn().mockResolvedValue({
        total: 10,
        byStage: {
          declined: 0,
          not_returned: 0,
          partially_received: 0,
          received_awaiting_disposition: 0,
          disposed: 0,
          awaiting_parcel: 10,
        },
      }),
      // #2378 — the worklist strip. Segments OVERLAP, so these deliberately do
      // not sum to `total`.
      countReturnsBySegment: jest.fn().mockResolvedValue({
        total: 10,
        bySegment: {
          needs_receiving: 4,
          needs_disposition: 3,
          restock_blocked: 1,
          money_pending: 5,
          orphans: 3,
          all_open: 8,
        },
      }),
      countReturnsByTab: jest.fn().mockResolvedValue({ todo: 6, dispute: 0, transit: 2, closed: 2 }),
      listLinesForReturns: jest.fn().mockResolvedValue(new Map()),
      getReturn: jest.fn().mockResolvedValue(null),
      getReturnIngestionAvailability: jest
        .fn()
        .mockResolvedValue({ configured: false, connectionIds: [] }),
      getDeclineAvailability: jest.fn().mockResolvedValue({ supported: true, reason: null }),
      getAuthorizeAvailability: jest.fn().mockResolvedValue({ supported: true, reason: null }),
      isCommissionClaimSupported: jest.fn().mockResolvedValue(false),
      isRefundPaymentReadable: jest.fn().mockResolvedValue(false),
      findConnectionsWithoutItemReturn: jest.fn().mockResolvedValue(new Set()),
    };

    custody = {
      // The read's default posture: one master resolves, and the detail can
      // name it. Arms are overridden per-test.
      getRestockTarget: jest.fn().mockResolvedValue({
        status: 'resolved',
        connectionId: 'conn-1',
        connectionName: 'Warehouse PrestaShop',
      }),
      // #2381 — disjoint by construction: attesting flips an act out of the
      // blocked set, so a line is in at most one of these at a time.
      listOutstandingRestockBlocks: jest.fn().mockResolvedValue([]),
      listRestockAttestations: jest.fn().mockResolvedValue([]),
    };

    refunds = { getRefundsForReturn: jest.fn().mockResolvedValue([]) };
    orderChanges = { findLatestByTarget: jest.fn().mockResolvedValue(null) };
    orderRecords = {
      getOrderRecord: jest.fn().mockResolvedValue({ currency: 'PLN' }),
      findByIds: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    };

    controller = new ReturnsController(
      returnsService as never,
      custody as never,
      refunds as never,
      orderRecords as never,
      { getProductsByIds: jest.fn().mockResolvedValue([]) } as never,
      orderChanges as never
    );
  });

  const query = (overrides: Partial<ListReturnsQueryDto> = {}): ListReturnsQueryDto =>
    ({ limit: 20, offset: 0, ...overrides }) as ListReturnsQueryDto;

  describe('GET /returns', () => {
    it('should summarise a row from its lines and its order (#4624 E7)', async () => {
      returnsService.listReturns.mockResolvedValue([buildRecord()]);
      returnsService.listLinesForReturns.mockResolvedValue(
        new Map([
          [
            'ol_return_abc',
            [
              buildLine({ resolvedOrderLineId: 'i1', name: null, quantityAdvised: 2, receivedAt: new Date('2026-08-03T10:00:00.000Z') }),
              buildLine({ id: 'line-2', resolvedOrderLineId: 'i2', quantityAdvised: 1 }),
            ],
          ],
        ])
      );
      orderRecords.findByIds.mockResolvedValue([{
        internalOrderId: 'ol_order_xyz',
        taxTreatment: null,
        orderSnapshot: { totals: { currency: 'PLN' }, shippingAddress: { firstName: 'Anna', lastName: 'Kowalska' } },
        orderItems: [
          { id: 'i1', name: 'Koszulka', price: 49.5, quantity: 2 },
          { id: 'i2', name: 'Mydło', price: 10, quantity: 1 },
        ],
      }]);

      const result = await controller.listReturns(query({}));

      expect(result.items[0]?.summary).toEqual({
        number: 'RET-1',
        product: 'Koszulka',
        more: 1,
        imageUrl: null,
        amount: 109,
        currency: 'PLN',
        buyer: 'Anna Kowalska',
        refundDueAt: '2026-08-17T10:00:00.000Z',
      });
      expect(result.tabCounts).toEqual({ todo: 6, dispute: 0, transit: 2, closed: 2 });
    });

    it('should match a buyer through the orders the same text finds (#4624 E7)', async () => {
      orderRecords.findMany.mockResolvedValue({ items: [{ internalOrderId: 'ol_order_7' }], total: 1 });

      await controller.listReturns(query({ search: 'Kowalska' }));

      expect(orderRecords.findMany).toHaveBeenCalledWith({ search: 'Kowalska' }, { limit: 100, offset: 0 });
      expect(returnsService.listReturns).toHaveBeenCalledWith(
        expect.objectContaining({ search: 'Kowalska', searchOrderIds: ['ol_order_7'] }),
        20,
        0
      );
    });

    it('should count the chips over the filter scope WITHOUT the requested bucket', async () => {
      await controller.listReturns(query({ sourceConnectionId: CONNECTION, bucket: 'orphan' }));

      // The list is narrowed by the bucket; the counts are not. Counting under
      // the caller's own bucket would make the other chip render either the
      // number already on screen or a zero.
      expect(returnsService.listReturns).toHaveBeenCalledWith(
        expect.objectContaining({ sourceConnectionId: CONNECTION, bucket: 'orphan' }),
        20,
        0
      );
      const [countScope] = returnsService.countReturnsByBucket.mock.calls[0] as [
        Record<string, unknown>,
      ];
      expect(countScope.sourceConnectionId).toBe(CONNECTION);
      // The key is ABSENT, not present-and-undefined — the repository's
      // predicate builder tests `!== undefined`, so either would work, but
      // absence is the stronger statement and the one the port docblock makes.
      expect(countScope).not.toHaveProperty('bucket');
    });

    it.each([
      ['orphan' as const, 3],
      ['attributed' as const, 7],
      [undefined, 10],
    ])(
      'should report the bucket-applied total for bucket=%s without a third query',
      async (bucket, expected) => {
        const result = await controller.listReturns(query({ bucket }));

        expect(result.total).toBe(expected);
        expect(result.counts).toEqual({ total: 10, orphan: 3, attributed: 7 });
        expect(returnsService.countReturnsByBucket).toHaveBeenCalledTimes(1);
      }
    );

    it('should apply the paging defaults when the query carries none', async () => {
      // The DTO documents the defaults for Swagger but does not initialise the
      // fields, so this path is the only place they are applied — and it would
      // otherwise never be executed by a spec that always passes both.
      const result = await controller.listReturns({} as ListReturnsQueryDto);

      expect(returnsService.listReturns).toHaveBeenCalledWith(expect.anything(), 20, 0);
      expect(result.limit).toBe(20);
      expect(result.offset).toBe(0);
    });

    it('should parse the date bounds into Dates and leave absent ones undefined', async () => {
      await controller.listReturns(query({ createdFrom: '2026-08-01T00:00:00.000Z' }));

      const [filter] = returnsService.listReturns.mock.calls[0] as [Record<string, unknown>];
      expect(filter.createdFrom).toEqual(new Date('2026-08-01T00:00:00.000Z'));
      // An absent filter field must not become a bound — see ReturnListFilter.
      expect(filter.createdTo).toBeUndefined();
    });

    it('should project a list row to the exact allowlist, with no rawPayload and no lines', async () => {
      returnsService.listReturns.mockResolvedValue([buildRecord()]);

      const result = await controller.listReturns(query());

      // The whole key set is asserted, not just the absence of one field: a
      // column added to the entity later must fail this test rather than
      // silently start shipping.
      expect(Object.keys(result.items[0]).sort()).toEqual(
        [
          'authorizedAt',
          'bucket',
          'closedAt',
          // #2377 — the counter rollup the browser derives the stage from.
          // Deliberate: it is the ONE field this projection gained, and adding
          // it here is what makes the allowlist a decision rather than a rubber
          // stamp. Carries no PII and no lines.
          'counters',
          'createdAt',
          'declinedAt',
          'externalOrderId',
          'externalReturnId',
          'id',
          'internalOrderId',
          'kind',
          'complaint',
          'exchange',
          'openedAt',
          'origin',
          'rawStatus',
          'restockBlocked',
          'sourceCancelledAt',
          'sourceConnectionId',
          // #4624 E7 - what the list row shows: first product, amount, refund
          // date, and the buyer's name, the same name the receive view already
          // shows the packer at the bench.
          'summary',
          'updatedAt',
        ].sort()
      );
    });

    it('should render rawStatus verbatim and keep a null one null', async () => {
      returnsService.listReturns.mockResolvedValue([
        buildRecord({ rawStatus: 'CANCELLED_BY_BUYER' }),
        buildRecord({ id: 'ol_return_def', rawStatus: null }),
      ]);

      const result = await controller.listReturns(query());

      // Verbatim: never re-labelled, never title-cased, never defaulted — "the
      // source said nothing" is a different fact from "the source said X".
      expect(result.items[0].rawStatus).toBe('CANCELLED_BY_BUYER');
      expect(result.items[1].rawStatus).toBeNull();
    });

    it.each([
      [null, 'orphan'],
      ['ol_order_xyz', 'attributed'],
    ])('should derive bucket from the entity rule for internalOrderId=%s', async (
      internalOrderId,
      expected
    ) => {
      returnsService.listReturns.mockResolvedValue([buildRecord({ internalOrderId })]);

      const result = await controller.listReturns(query());

      expect(result.items[0].bucket).toBe(expected);
    });
  });

  describe('GET /returns/:returnId', () => {
    /**
     * The exact-key allowlist the detail ENVELOPE has never had (#2382).
     *
     * The sibling assertions cover the list ROW and the LINE; nothing covered
     * the envelope, and three fields landed on it unguarded across three
     * consecutive issues — `restockTarget` (#2380), `restockBlocks` and
     * `restockAttestations` (#2381). Nobody noticed, which is the evidence it
     * would keep happening. This read is where money- and buyer-adjacent data
     * lands, and #2382 puts refund amounts on it.
     *
     * **Written from what the response ACTUALLY returned**, discovered by
     * asserting a wrong value and reading the diff — never derived from
     * `ReturnResponseDto`. An allowlist generated from the type it polices
     * cannot catch a field arriving that nobody decided to expose.
     *
     * The most load-bearing entry is the one that is ABSENT: `rawPayload` is on
     * the record and is documented as PII-bearing, and it must never reach this
     * response. A future spread that pulls it in fails here.
     */
    it('should project the detail envelope to the exact allowlist, with no rawPayload', async () => {
      returnsService.getReturn.mockResolvedValue(buildRecord());
      returnsService.getDeclineAvailability.mockResolvedValue({
        supported: true,
        reason: null,
      });

      const result = await controller.getReturn('ol_return_1');

      expect(Object.keys(result).sort()).toEqual([
        'authorizeAvailability',
        'authorizedAt',
        'bucket',
        'closedAt',
        'commissionClaimSupported',
        'complaint',
        'counters',
        'createdAt',
        'decline',
        'declineAvailability',
        'declinedAt',
        'exchange',
        'externalOrderId',
        'externalReturnId',
        'id',
        'internalOrderId',
        'kind',
        'lines',
        'openedAt',
        'orderCurrency',
        'origin',
        'rawStatus',
        'refundPaymentSupported',
        'refunds',
        'restockAttestations',
        'restockBlocked',
        'restockBlocks',
        'restockTargets',
        'sourceCancelledAt',
        'sourceConnectionId',
        'updatedAt',
      ]);
      expect(result).not.toHaveProperty('rawPayload');
    });

    it('should throw the DOMAIN not-found error, not a Nest exception', async () => {
      returnsService.getReturn.mockResolvedValue(null);

      // The global filter owns the 404. Constructing a NotFoundException here
      // would give one state two spellings.
      await expect(controller.getReturn('ol_return_missing')).rejects.toBeInstanceOf(
        ReturnNotFoundError
      );
    });

    it('should hydrate lines and attach the decline availability', async () => {
      returnsService.getReturn.mockResolvedValue(buildRecord());
      returnsService.getDeclineAvailability.mockResolvedValue({
        supported: false,
        reason: 'source-declares-no-decline',
      });

      const result = await controller.getReturn('ol_return_abc');

      expect(result.lines).toHaveLength(1);
      expect(result.declineAvailability).toEqual({
        supported: false,
        reason: 'source-declares-no-decline',
      });
      expect(result).not.toHaveProperty('rawPayload');
    });

    it('should project a line to the exact allowlist and keep an unmatched line null', async () => {
      returnsService.getReturn.mockResolvedValue(buildRecord());

      const result = await controller.getReturn('ol_return_abc');

      expect(Object.keys(result.lines[0]).sort()).toEqual(
        [
          'custodyState',
          'disposedAt',
          'disposition',
          'externalLineId',
          'id',
          'lineIndex',
          'moneyState',
          'name',
          'note',
          'offerId',
          'quantityAdvised',
          'quantityReceived',
          'quantityRestocked',
          'quantityScrapped',
          'reason',
          'receivedAt',
          'resolvedOrderLineId',
          'sku',
          'sourceReasonCode',
          'sourceReasonLabel',
          'condition',
          'setAsideReason',
          'quantitySetAside',
          'commissionClaimId',
          'commissionClaimStatus',
          'commissionClaimedAt',
        ].sort()
      );
      // Null is a real state ("could not be matched to a line"), never a blank.
      expect(result.lines[0].resolvedOrderLineId).toBeNull();
    });
  });

  describe('GET /returns/ingestion-availability', () => {
    it('should report the availability the service resolved', async () => {
      returnsService.getReturnIngestionAvailability.mockResolvedValue({
        configured: true,
        connectionIds: ['conn-a'],
      });

      await expect(controller.getIngestionAvailability()).resolves.toEqual({
        configured: true,
        connectionIds: ['conn-a'],
      });
    });

    it('should propagate a discovery failure rather than reporting not-configured', async () => {
      returnsService.getReturnIngestionAvailability.mockRejectedValue(new Error('registry down'));

      await expect(controller.getIngestionAvailability()).rejects.toThrow('registry down');
    });
  });

  describe('the refusal sent (#4624)', () => {
    it('should carry the reason and the message OpenLinker sent with a confirmed refusal', async () => {
      returnsService.getReturn.mockResolvedValue(buildRecord({ declinedAt: new Date('2026-12-22T10:35:14Z') }));
      orderChanges.findLatestByTarget.mockResolvedValue({
        status: 'confirmed',
        payload: { reasonCode: 'REFUND_REJECTED', reason: 'damaged', comment: 'Kubek wrócił pęknięty.' },
      });

      const result = await controller.getReturn(buildRecord().id);

      expect(orderChanges.findLatestByTarget).toHaveBeenCalledWith(buildRecord().internalOrderId, buildRecord().id, 'return.decline');
      expect(result.decline).toEqual({ reasonCode: 'REFUND_REJECTED', reason: 'damaged', comment: 'Kubek wrócił pęknięty.' });
    });

    it('should report no refusal when the channel turned the request down', async () => {
      returnsService.getReturn.mockResolvedValue(buildRecord({ declinedAt: new Date('2026-12-22T10:35:14Z') }));
      orderChanges.findLatestByTarget.mockResolvedValue({ status: 'declined', payload: { reasonCode: 'X', comment: 'y' } });

      expect((await controller.getReturn(buildRecord().id)).decline).toBeNull();
    });
  });
});
