/**
 * Return Custody Service — unit tests (#2370)
 *
 * The cases that matter here are the ones where getting it wrong moves, or
 * fails to move, real stock:
 *
 *  - a blocked restock does NOT increment `quantityRestocked` (spec § 5.4);
 *  - the act is persisted BEFORE the adapter call, so a throw mid-call leaves
 *    `in_doubt` rather than silence (the ADR-056 attempted-predicate ordering);
 *  - the counter check runs BEFORE the boundary crossing, so an over-disposition
 *    never reaches the master;
 *  - an orphan return restocks nothing;
 *  - nothing here ever writes a marketplace.
 *
 * @module application/services
 */
import { singleSalesSpaceScopeService } from '@openlinker/core/sales-spaces/testing';
import { ReturnLine } from '../../../domain/entities/return-line.entity';
import { ReturnLineEvent } from '../../../domain/entities/return-line-event.entity';
import { ReturnRecord } from '../../../domain/entities/return-record.entity';
import { ReturnCustodyTransitionError } from '../../../domain/exceptions/return-custody-transition.error';
import { ReturnCustodyContendedError } from '../../../domain/exceptions/return-custody-contended.error';
import { ReturnRestockAttestationInvalidError } from '../../../domain/exceptions/return-restock-attestation-invalid.error';
import { ReturnRestockAlreadyBlockedError } from '../../../domain/exceptions/return-restock-already-blocked.error';
import { ReturnCustodyService } from '../return-custody.service';

const RETURN_ID = 'ol_return_1';
const LINE_ID = 'line-1';

function makeLine(overrides: Partial<ReturnLine> = {}): ReturnLine {
  return new ReturnLine(
    LINE_ID,
    RETURN_ID,
    0,
    null,
    null,
    overrides.resolvedProductId ?? null,
    overrides.resolvedVariantId ?? null,
    null,
    overrides.sku === undefined ? 'SKU-1' : overrides.sku,
    'Widget',
    'other',
    overrides.quantityAdvised ?? 5,
    overrides.quantityReceived ?? 0,
    overrides.quantityRestocked ?? 0,
    overrides.quantityScrapped ?? 0,
    overrides.custodyState ?? 'advised',
    'not_refundable',
    null,
    overrides.receivedAt ?? null,
    overrides.disposedAt ?? null,
    null,
    new Date('2026-08-01T00:00:00Z'),
    new Date('2026-08-01T00:00:00Z')
  );
}

function makeRecord(): ReturnRecord {
  return new ReturnRecord(
    RETURN_ID,
    'conn-1',
    'ext-1',
    'ol_order_1',
    'ext-order-1',
    'source_ingested',
    null,
    null,
    null,
    null,
    null,
    null,
    new Date('2026-08-01T00:00:00Z'),
    new Date('2026-08-01T00:00:00Z'),
    []
  );
}

function makeEvent(seq = 1, overrides: Partial<ReturnLineEvent> = {}): ReturnLineEvent {
  return new ReturnLineEvent(
    overrides.id ?? 'event-1',
    RETURN_ID,
    LINE_ID,
    seq,
    overrides.kind ?? 'dispose',
    overrides.quantity ?? 2,
    overrides.disposition ?? 'restock',
    overrides.restockState ?? 'in_doubt',
    overrides.restockBlockedReason ?? null,
    overrides.restockBlockedDetail ?? null,
    overrides.restockedBy ?? null,
    overrides.masterConnectionId ?? null,
    overrides.note ?? null,
    // Honoured rather than hardcoded (#2381): an attestation's whole content is
    // WHO said so and when, so a fixture that pinned this to null could not
    // express the case at all.
    overrides.actorUserId ?? null,
    new Date('2026-08-02T00:00:00Z'),
    overrides.attestedByEventId ?? null,
    new Date('2026-08-02T00:00:00Z')
  );
}

describe('ReturnCustodyService', () => {
  let repository: {
    findLine: jest.Mock;
    runLineWrite: jest.Mock;
    settleLineRestock: jest.Mock;
    findOutstandingRestockEvents: jest.Mock;
    findOutstandingRestockEventsForReturn: jest.Mock;
    findAttestationsForReturn: jest.Mock;
    listLineEvents: jest.Mock;
  };
  let returns: { assertAttributedForTrigger: jest.Mock; getReturn: jest.Mock };
  let integrations: { listCapabilityAdapters: jest.Mock; getAdapter?: jest.Mock };
  let products: { getVariantsBySkus: jest.Mock };
  let inventory: { resolveStockOwner: jest.Mock };
  let inventoryService: { setInventory: jest.Mock };
  let lock: { acquire: jest.Mock; release: jest.Mock; extend: jest.Mock };
  let adjustInventory: jest.Mock;
  let service: ReturnCustodyService;

  /** The most recent decision the service handed the repository. */
  let lastWrite: {
    event: Record<string, unknown>;
    outcome: Record<string, unknown> | null;
    disposition: string | null;
    linePatch?: Record<string, unknown>;
    supersedeBlockedRestocks?: boolean;
  } | null;
  let lineState: ReturnLine;
  /** What the settle callback computed against the locked row. */
  let settledOutcome: unknown;

  beforeEach(() => {
    lastWrite = null;
    settledOutcome = undefined;
    lineState = makeLine();

    repository = {
      findLine: jest.fn(() => Promise.resolve({ line: lineState, record: makeRecord() })),
      runLineWrite: jest.fn(async (_lineId: string, write: (locked: unknown) => unknown) => {
        const decision = (await write({ line: lineState, record: makeRecord() })) as {
          event: Record<string, unknown>;
          outcome: Record<string, unknown> | null;
          disposition: string | null;
          result: unknown;
        };
        lastWrite = decision;
        return { event: makeEvent(1, decision.event as never), result: decision.result };
      }),
      // Mirrors the real repository: the outcome callback is invoked with the
      // row as it stands under the lock, INSIDE the settle.
      settleLineRestock: jest.fn(
        (
          _eventId: string,
          _lineId: string,
          patch: Record<string, unknown>,
          computeOutcome: (line: ReturnLine) => unknown
        ) => {
          settledOutcome = computeOutcome(lineState);
          return Promise.resolve(makeEvent(1, patch as never));
        }
      ),
      findOutstandingRestockEvents: jest.fn(() => Promise.resolve([])),
      findOutstandingRestockEventsForReturn: jest.fn(() => Promise.resolve([])),
      findAttestationsForReturn: jest.fn(() => Promise.resolve([])),
      listLineEvents: jest.fn(() => Promise.resolve([])),
    };

    returns = {
      assertAttributedForTrigger: jest.fn(() => Promise.resolve(makeRecord())),
      getReturn: jest.fn(() => Promise.resolve(makeRecord())),
    };

    adjustInventory = jest.fn(() =>
      Promise.resolve({
        id: 'inv-1',
        productId: 'ol_product_1',
        quantity: 7,
        reserved: 0,
        available: 7,
        adjustmentOutcome: {
          disposition: 'applied' as const,
          idempotency: 'honoured' as const,
          appliedAt: null,
        },
      })
    );

    integrations = {
      listCapabilityAdapters: jest.fn(() =>
        Promise.resolve([
          {
            connectionId: 'conn-master',
            connection: { id: 'conn-master', name: 'Main shop' },
            adapter: { adjustInventory },
            metadata: {},
          },
        ])
      ),
    };

    products = {
      getVariantsBySkus: jest.fn(() =>
        Promise.resolve([{ id: 'ol_variant_1', productId: 'ol_product_1', sku: 'SKU-1' }])
      ),
    };

    // #3486: only consulted with SEVERAL masters; a default that would pass
    // unnoticed if the single-master path started reading it is `owner: none`.
    inventory = {
      resolveStockOwner: jest.fn(() =>
        Promise.resolve({ kind: 'blocked', reason: 'no-position', ownerCount: 0 })
      ),
    };

    inventoryService = { setInventory: jest.fn(() => Promise.resolve(undefined)) };

    lock = {
      acquire: jest.fn(() => Promise.resolve('token-1')),
      release: jest.fn(() => Promise.resolve(true)),
      extend: jest.fn(() => Promise.resolve(true)),
    };

    service = new ReturnCustodyService(
      repository as never,
      returns as never,
      integrations as never,
      products as never,
      lock as never,
      inventory as never,
      inventoryService as never,
      singleSalesSpaceScopeService()
    );
  });

  describe('lookupParcel (#4624 E3)', () => {
    it('should add the returns still expecting a variant a scanned barcode names', async () => {
      const findIdsByScanCode = jest.fn(() =>
        Promise.resolve([{ returnId: 'ol_return_a', matchedBy: 'sku' as const }])
      );
      const findIdsAwaitingVariants = jest.fn(() =>
        Promise.resolve(['ol_return_a', 'ol_return_b'])
      );
      Object.assign(repository, { findIdsByScanCode, findIdsAwaitingVariants });
      Object.assign(products, {
        getVariantsByBarcodes: jest.fn((_c: string, _v: string[], field: string) =>
          Promise.resolve(field === 'ean' ? [{ id: 'ol_variant_9' }] : [])
        ),
      });

      const matches = await service.lookupParcel(' 5901234000011 ');

      expect(findIdsAwaitingVariants).toHaveBeenCalledWith(['ol_variant_9'], 20);
      expect(matches).toEqual([
        { returnId: 'ol_return_a', matchedBy: 'sku' },
        { returnId: 'ol_return_b', matchedBy: 'ean' },
      ]);
    });

    it('should not treat a code that is not a barcode as one', async () => {
      const findIdsAwaitingVariants = jest.fn();
      Object.assign(repository, {
        findIdsByScanCode: jest.fn(() => Promise.resolve([])),
        findIdsAwaitingVariants,
      });

      await expect(service.lookupParcel('A-4471-Z1')).resolves.toEqual([]);
      expect(findIdsAwaitingVariants).not.toHaveBeenCalled();
    });
  });

  describe('setAsideLine (#4624 E3)', () => {
    it('should park received units with a set_aside act and move no counter', async () => {
      lineState = makeLine({ quantityReceived: 2, custodyState: 'received' });

      await service.setAsideLine(LINE_ID, { quantity: 1, reason: 'repair' });

      expect(lastWrite?.event).toMatchObject({ kind: 'set_aside', quantity: 1, disposition: null });
      expect(lastWrite?.outcome).toBeNull();
      expect(lastWrite?.linePatch).toEqual({ setAsideReason: 'repair', quantitySetAside: 1 });
    });

    it('should refuse to park more than the received, undisposed units', async () => {
      lineState = makeLine({ quantityReceived: 2, quantityRestocked: 1, custodyState: 'received' });

      await expect(
        service.setAsideLine(LINE_ID, { quantity: 2, reason: 'hold' })
      ).rejects.toMatchObject({
        reason: 'over-set-aside',
      });
    });

    function parked(received: number, setAside: number): ReturnLine {
      return {
        ...makeLine({ quantityReceived: received, custodyState: 'received' }),
        quantitySetAside: setAside,
      } as ReturnLine;
    }

    it('should add to the units already parked when more are set aside', async () => {
      lineState = parked(3, 2);

      await service.setAsideLine(LINE_ID, { quantity: 1, reason: 'hold' });

      expect(lastWrite?.event).toMatchObject({ kind: 'set_aside', quantity: 1 });
      expect(lastWrite?.linePatch).toEqual({ setAsideReason: 'hold', quantitySetAside: 3 });
    });

    it('should refuse to park units that are already parked when the rest is too few', async () => {
      lineState = parked(3, 2);

      await expect(
        service.setAsideLine(LINE_ID, { quantity: 2, reason: 'hold' })
      ).rejects.toMatchObject({
        reason: 'over-set-aside',
      });
      expect(repository.runLineWrite).toHaveBeenCalledTimes(1);
      expect(lastWrite).toBeNull();
    });

    it('should move parked units to a new reason without changing the count when relabelled', async () => {
      lineState = parked(2, 2);

      await service.setAsideLine(LINE_ID, { quantity: 2, reason: 'send_back', relabel: true });

      expect(lastWrite?.linePatch).toEqual({ setAsideReason: 'send_back', quantitySetAside: 2 });
    });

    it('should refuse a relabel of more units than are parked', async () => {
      lineState = parked(3, 1);

      await expect(
        service.setAsideLine(LINE_ID, { quantity: 2, reason: 'send_back', relabel: true })
      ).rejects.toMatchObject({ reason: 'over-set-aside' });
    });
  });

  describe('the over-return cap on adviseExtra and addLine (#4624)', () => {
    const ORDER_LINE = {
      id: 'ol_line_1',
      quantity: 2,
      price: 10,
      sku: 'SKU-1',
      name: 'Widget',
      productId: 'ol_product_1',
      variantId: 'ol_variant_1',
    };
    let sumAdvisedByOrderLine: jest.Mock;
    let appendOperatorLine: jest.Mock;
    let claimOrderLineResolution: jest.Mock;

    beforeEach(() => {
      sumAdvisedByOrderLine = jest.fn(() => Promise.resolve(new Map([['ol_line_1', 2]])));
      appendOperatorLine = jest.fn(() => Promise.resolve(makeLine({ sku: 'SKU-1' })));
      claimOrderLineResolution = jest.fn(() => Promise.resolve(true));
      Object.assign(repository, {
        sumAdvisedByOrderLine,
        appendOperatorLine,
        claimOrderLineResolution,
      });
    });

    function resolvedLine(): ReturnLine {
      return { ...makeLine(), resolvedOrderLineId: 'ol_line_1' } as ReturnLine;
    }

    it('should refuse advising extra units past the units sold, under the per-order lock, when not acknowledged', async () => {
      lineState = resolvedLine();

      await expect(
        service.adviseExtra(LINE_ID, { quantity: 1, orderLines: [ORDER_LINE] })
      ).rejects.toMatchObject({ reason: 'over-returned' });

      expect(repository.runLineWrite).not.toHaveBeenCalled();
      expect(lock.acquire).toHaveBeenCalledWith(
        'return:create:order:ol_order_1',
        expect.any(Number)
      );
      expect(lock.release).toHaveBeenCalledWith('return:create:order:ol_order_1', 'token-1');
    });

    it('should advise the extra units when the operator acknowledges the over-return', async () => {
      lineState = resolvedLine();

      await service.adviseExtra(LINE_ID, {
        quantity: 1,
        orderLines: [ORDER_LINE],
        acknowledgeOverReturn: true,
      });

      expect(sumAdvisedByOrderLine).not.toHaveBeenCalled();
      expect(lastWrite?.linePatch).toMatchObject({ quantityAdvised: 6 });
    });

    it('should refuse with contended when another write holds the order lock', async () => {
      lineState = resolvedLine();
      lock.acquire.mockResolvedValueOnce(null);

      await expect(
        service.adviseExtra(LINE_ID, { quantity: 1, orderLines: [ORDER_LINE] })
      ).rejects.toMatchObject({ reason: 'contended' });
      expect(repository.runLineWrite).not.toHaveBeenCalled();
    });

    it('should advise extra units without the cap when the line is not tied to an order line', async () => {
      await service.adviseExtra(LINE_ID, { quantity: 1, orderLines: [ORDER_LINE] });

      expect(lock.acquire).not.toHaveBeenCalled();
      expect(lastWrite?.event).toMatchObject({ kind: 'advise_extra', quantity: 1 });
    });

    it('should refuse an added line whose order line is not a line of the return order', async () => {
      await expect(
        service.addLine(RETURN_ID, {
          quantity: 1,
          orderLineId: 'ol_line_other',
          orderLines: [ORDER_LINE],
        })
      ).rejects.toMatchObject({ reason: 'unknown-order-line' });
      expect(appendOperatorLine).not.toHaveBeenCalled();
    });

    it('should tie an added line through the order-line claim and land its catalogue identity when it fits', async () => {
      sumAdvisedByOrderLine.mockResolvedValue(new Map([['ol_line_1', 1]]));

      await service.addLine(RETURN_ID, {
        quantity: 1,
        orderLineId: 'ol_line_1',
        orderLines: [ORDER_LINE],
      });

      expect(appendOperatorLine).toHaveBeenCalledWith(
        RETURN_ID,
        expect.objectContaining({ resolvedOrderLineId: null, name: 'Widget', quantityAdvised: 1 }),
        null
      );
      expect(claimOrderLineResolution).toHaveBeenCalledWith(LINE_ID, 'ol_line_1', {
        productId: 'ol_product_1',
        variantId: 'ol_variant_1',
      });
      expect(lock.release).toHaveBeenCalledWith('return:create:order:ol_order_1', 'token-1');
    });

    it('should refuse an added line that would return more units than were sold when not acknowledged', async () => {
      await expect(
        service.addLine(RETURN_ID, {
          quantity: 1,
          orderLineId: 'ol_line_1',
          orderLines: [ORDER_LINE],
        })
      ).rejects.toMatchObject({ reason: 'over-returned' });
      expect(appendOperatorLine).not.toHaveBeenCalled();
    });

    it('should add a line with no order line without the lock', async () => {
      await service.addLine(RETURN_ID, { quantity: 1, sku: 'X' });

      expect(lock.acquire).not.toHaveBeenCalled();
      expect(claimOrderLineResolution).not.toHaveBeenCalled();
    });
  });

  describe('receiveLine', () => {
    it('should record the condition on the act and the line (#4624 E3)', async () => {
      await service.receiveLine(LINE_ID, { quantity: 1, condition: 'opened' });

      expect(lastWrite?.event.condition).toBe('opened');
      expect(lastWrite?.linePatch).toEqual({ condition: 'opened' });
    });

    it('should record a receipt act and move the counters', async () => {
      await service.receiveLine(LINE_ID, { quantity: 3 });

      expect(lastWrite?.event.kind).toBe('receive');
      // A receipt never had a book write to make.
      expect(lastWrite?.event.restockState).toBe('not_applicable');
      expect(lastWrite?.outcome).toMatchObject({ custodyState: 'received', quantityReceived: 3 });
    });

    it('should fire return.received for the receipt, once per arrival (#3554)', async () => {
      const emit = jest.fn(() =>
        Promise.resolve({ firedRuleIds: [], alreadyFiredRuleIds: [], evaluatedRuleCount: 0 })
      );
      const withAutomation = new ReturnCustodyService(
        repository as never,
        returns as never,
        integrations as never,
        products as never,
        lock as never,
        inventory as never,
        inventoryService as never,
        singleSalesSpaceScopeService(),
        { emit } as never
      );

      await withAutomation.receiveLine(LINE_ID, { quantity: 1 });

      expect(emit).toHaveBeenCalledWith(
        expect.objectContaining({
          trigger: 'return.received',
          facts: expect.objectContaining({ subjectKind: 'return' }),
        })
      );
    });

    it('should not fail the receipt when the emission fails (#3554)', async () => {
      const withAutomation = new ReturnCustodyService(
        repository as never,
        returns as never,
        integrations as never,
        products as never,
        lock as never,
        inventory as never,
        inventoryService as never,
        singleSalesSpaceScopeService(),
        { emit: jest.fn(() => Promise.reject(new Error('down'))) } as never
      );

      await expect(withAutomation.receiveLine(LINE_ID, { quantity: 1 })).resolves.toBeDefined();
    });

    it('should refuse an over-receipt with the actionable reason rather than a message', async () => {
      lineState = makeLine({ quantityReceived: 4 });

      await expect(service.receiveLine(LINE_ID, { quantity: 3 })).rejects.toMatchObject({
        reason: 'over-receipt',
      });
      expect(repository.settleLineRestock).not.toHaveBeenCalled();
    });

    it('should not gate a receipt on attribution, because a parcel arrived regardless', async () => {
      await service.receiveLine(LINE_ID, { quantity: 1 });

      expect(returns.assertAttributedForTrigger).not.toHaveBeenCalled();
    });

    it('should never take the per-line lock, because it crosses no boundary', async () => {
      await service.receiveLine(LINE_ID, { quantity: 1 });

      expect(lock.acquire).not.toHaveBeenCalled();
    });
  });

  describe('disposeLine — scrap', () => {
    it('should write no stock anywhere and record the act as not applicable', async () => {
      lineState = makeLine({ quantityReceived: 3, custodyState: 'received' });

      const result = await service.disposeLine(LINE_ID, { quantity: 3, disposition: 'scrap' });

      expect(adjustInventory).not.toHaveBeenCalled();
      expect(result.restockBlocked).toBeNull();
      expect(lastWrite?.event.restockState).toBe('not_applicable');
      expect(lastWrite?.outcome).toMatchObject({ quantityScrapped: 3 });
      // Scrap never asks the master, so it never asks for the lock either.
      expect(lock.acquire).not.toHaveBeenCalled();
    });

    it('should succeed even while the line has an outstanding restock block (#3466)', async () => {
      // Scrap makes no master write and can never produce a block itself, so an
      // outstanding block from a PRIOR restock attempt on the same line must not
      // gate it.
      lineState = makeLine({ quantityReceived: 3, custodyState: 'received' });
      repository.findOutstandingRestockEvents.mockResolvedValueOnce([
        makeEvent(1, { id: 'blocked-1', restockState: 'blocked', quantity: 2 }),
      ]);

      const result = await service.disposeLine(LINE_ID, { quantity: 3, disposition: 'scrap' });

      expect(result.restockBlocked).toBeNull();
      expect(lastWrite?.outcome).toMatchObject({ quantityScrapped: 3 });
      // The scrap branch never consults the block — it returns before the
      // restock branch's guard is ever reached, which is what makes the two
      // dispositions structurally independent rather than "checked, but happens
      // to pass".
      expect(repository.findOutstandingRestockEvents).not.toHaveBeenCalled();
    });
  });

  describe('disposeLine — automation (#4414)', () => {
    function withEmit(emit: jest.Mock): ReturnCustodyService {
      return new ReturnCustodyService(
        repository as never,
        returns as never,
        integrations as never,
        products as never,
        lock as never,
        inventory as never,
        inventoryService as never,
        singleSalesSpaceScopeService(),
        { emit } as never
      );
    }

    it('should fire return.disposed per disposition act', async () => {
      lineState = makeLine({ quantityReceived: 3, custodyState: 'received' });
      const emit = jest.fn(() => Promise.resolve({ firedRuleIds: [] }));

      await withEmit(emit).disposeLine(LINE_ID, { quantity: 3, disposition: 'scrap' });

      expect(emit).toHaveBeenCalledWith(
        expect.objectContaining({
          trigger: 'return.disposed',
          facts: expect.objectContaining({ subjectKind: 'return' }),
        })
      );
    });

    it('should not fail the disposition when the emission fails', async () => {
      lineState = makeLine({ quantityReceived: 3, custodyState: 'received' });
      const emit = jest.fn(() => Promise.reject(new Error('down')));

      await expect(
        withEmit(emit).disposeLine(LINE_ID, { quantity: 3, disposition: 'scrap' })
      ).resolves.toBeDefined();
    });
  });

  describe('disposeLine — restock', () => {
    beforeEach(() => {
      lineState = makeLine({ quantityReceived: 3, custodyState: 'received' });
    });

    it('should assert attribution before writing anything', async () => {
      await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

      expect(returns.assertAttributedForTrigger).toHaveBeenCalledWith(RETURN_ID, 'restock');
    });

    it('should refuse an orphan return without touching the master', async () => {
      returns.assertAttributedForTrigger.mockRejectedValueOnce(new Error('orphan'));

      await expect(
        service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' })
      ).rejects.toThrow('orphan');
      expect(adjustInventory).not.toHaveBeenCalled();
      expect(lock.acquire).not.toHaveBeenCalled();
    });

    it('should persist the act as in_doubt BEFORE calling the master', async () => {
      // The ADR-056 attempted-predicate ordering: a process dying mid-call must
      // leave a record that stock MAY have moved.
      let stateAtCallTime: unknown;
      adjustInventory.mockImplementationOnce(() => {
        stateAtCallTime = lastWrite?.event.restockState;
        return Promise.reject(new Error('master exploded'));
      });

      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      expect(stateAtCallTime).toBe('in_doubt');
      expect(result.restockBlocked).not.toBeNull();
    });

    it('should not move the counters at act time, only after the master answers', async () => {
      let outcomeAtCallTime: unknown = 'unset';
      adjustInventory.mockImplementationOnce(() => {
        outcomeAtCallTime = lastWrite?.outcome;
        return Promise.reject(new Error('refused'));
      });

      await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

      // The act row exists, but no counter has moved yet.
      expect(outcomeAtCallTime).toBeNull();
    });

    it('should refuse an over-disposition BEFORE crossing the boundary', async () => {
      lineState = makeLine({ quantityReceived: 1, custodyState: 'received' });

      await expect(
        service.disposeLine(LINE_ID, { quantity: 5, disposition: 'restock' })
      ).rejects.toBeInstanceOf(ReturnCustodyTransitionError);
      expect(adjustInventory).not.toHaveBeenCalled();
    });

    it('should move quantityRestocked only when the master took the units', async () => {
      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      expect(result.restockBlocked).toBeNull();
      expect(settledOutcome).toMatchObject({ quantityRestocked: 2 });
    });

    it('should NOT move quantityRestocked when the master refused', async () => {
      // Spec § 5.4: blocked units stay in `quantityReceived`, never in
      // `quantityRestocked`, and #2381 asserts no surface renders them restocked.
      adjustInventory.mockRejectedValueOnce(new Error('PrestaShop refuses stock writes'));

      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      const [, , patch] = repository.settleLineRestock.mock.calls[0] as [
        string,
        string,
        { restockState: string },
      ];
      expect(patch.restockState).toBe('blocked');
      // No counter moves on the blocked branch (spec § 5.4).
      expect(settledOutcome).toBeNull();
      expect(result.restockBlocked).toMatchObject({
        quantity: 2,
        sku: 'SKU-1',
        reason: 'master-refused',
        connectionName: 'Main shop',
      });
    });

    describe('a second restock attempt while one is already outstanding (#3466)', () => {
      it('should refuse rather than mint a duplicate blocked act', async () => {
        repository.findOutstandingRestockEvents.mockResolvedValueOnce([
          makeEvent(1, { id: 'blocked-1', restockState: 'blocked', quantity: 2 }),
        ]);

        await expect(
          service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' })
        ).rejects.toBeInstanceOf(ReturnRestockAlreadyBlockedError);

        // Refused before the master is ever reached, and before a second act
        // row is written — the whole point is that no duplicate is created.
        expect(adjustInventory).not.toHaveBeenCalled();
        expect(repository.settleLineRestock).not.toHaveBeenCalled();
      });

      it('should check the block INSIDE the lock, not before it', async () => {
        repository.findOutstandingRestockEvents.mockResolvedValueOnce([
          makeEvent(1, { id: 'blocked-1', restockState: 'blocked', quantity: 2 }),
        ]);

        await expect(
          service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' })
        ).rejects.toBeInstanceOf(ReturnRestockAlreadyBlockedError);

        // A refusal reached AFTER acquiring the lock still releases it — a
        // leaked lock would wedge every future dispose on this line, including
        // a legitimate one submitted after attestation.
        expect(lock.acquire).toHaveBeenCalledTimes(1);
        expect(lock.release).toHaveBeenCalledTimes(1);
      });

      it('should scope the outstanding-block read to THIS line', async () => {
        repository.findOutstandingRestockEvents.mockResolvedValueOnce([]);

        await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

        expect(repository.findOutstandingRestockEvents).toHaveBeenCalledWith(LINE_ID);
      });

      it('should succeed again once the prior block has been resolved (nothing outstanding)', async () => {
        // The realistic sequence: attestation resolves the block, so the next
        // read reports nothing outstanding and a fresh dispose is not refused.
        repository.findOutstandingRestockEvents.mockResolvedValueOnce([]);

        const result = await service.disposeLine(LINE_ID, {
          quantity: 2,
          disposition: 'restock',
        });

        expect(result.restockBlocked).toBeNull();
        expect(settledOutcome).toMatchObject({ quantityRestocked: 2 });
      });

      it('should retry a definitely refused restock when asked, superseding the block (#4624)', async () => {
        repository.findOutstandingRestockEvents.mockResolvedValueOnce([
          makeEvent(1, { id: 'blocked-1', restockState: 'blocked', quantity: 2 }),
        ]);

        const result = await service.disposeLine(LINE_ID, {
          quantity: 2,
          disposition: 'restock',
          retryBlocked: true,
        });

        // Superseded by the SAME locked write that appends the new act.
        expect(lastWrite?.supersedeBlockedRestocks).toBe(true);
        expect(adjustInventory).toHaveBeenCalledTimes(1);
        expect(result.restockBlocked).toBeNull();
      });

      it('should not supersede the block when the retry quantity is over the undisposed units', async () => {
        lineState = makeLine({ quantityReceived: 2, custodyState: 'received' });
        repository.findOutstandingRestockEvents.mockResolvedValueOnce([
          makeEvent(1, { id: 'blocked-1', restockState: 'blocked', quantity: 2 }),
        ]);

        await expect(
          service.disposeLine(LINE_ID, { quantity: 3, disposition: 'restock', retryBlocked: true })
        ).rejects.toBeInstanceOf(ReturnCustodyTransitionError);
        // No write ran, so nothing superseded the block: it stays outstanding.
        expect(repository.runLineWrite).not.toHaveBeenCalled();
        expect(adjustInventory).not.toHaveBeenCalled();
      });

      it('should not supersede the block when the restock target lookup throws', async () => {
        repository.findOutstandingRestockEvents.mockResolvedValueOnce([
          makeEvent(1, { id: 'blocked-1', restockState: 'blocked', quantity: 2 }),
        ]);
        products.getVariantsBySkus.mockRejectedValueOnce(new Error('catalogue down'));

        await expect(
          service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock', retryBlocked: true })
        ).rejects.toThrow('catalogue down');
        expect(repository.runLineWrite).not.toHaveBeenCalled();
      });

      it('should not ask to supersede on a first restock with nothing outstanding', async () => {
        await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

        expect(lastWrite?.supersedeBlockedRestocks).toBe(false);
      });

      it('should refuse a retry while an earlier attempt is in doubt (#4624)', async () => {
        repository.findOutstandingRestockEvents.mockResolvedValueOnce([
          makeEvent(1, { id: 'doubt-1', restockState: 'in_doubt', quantity: 2 }),
        ]);

        await expect(
          service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock', retryBlocked: true })
        ).rejects.toBeInstanceOf(ReturnRestockAlreadyBlockedError);
        expect(repository.runLineWrite).not.toHaveBeenCalled();
        expect(adjustInventory).not.toHaveBeenCalled();
      });
    });

    it('should compute the counter move from the row as it stands at SETTLE time', async () => {
      // A concurrent `receiveLine` lands during the master call. The outcome
      // must be derived from the row THEN, not from the read taken before it —
      // otherwise the receipt is silently clobbered by a stale absolute count.
      adjustInventory.mockImplementationOnce(() => {
        lineState = makeLine({ quantityReceived: 5, custodyState: 'received' });
        return Promise.resolve({
          id: 'inv-1',
          productId: 'ol_product_1',
          quantity: 7,
          reserved: 0,
          available: 7,
          adjustmentOutcome: {
            disposition: 'applied' as const,
            idempotency: 'honoured' as const,
            appliedAt: null,
          },
        });
      });

      await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

      expect(settledOutcome).toMatchObject({ quantityReceived: 5, quantityRestocked: 2 });
    });

    it('should build a deterministic idempotency key from the act sequence', async () => {
      await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

      expect(adjustInventory).toHaveBeenCalledWith(
        expect.objectContaining({
          idempotencyKey: `return:${RETURN_ID}:${LINE_ID}:1`,
          reason: 'return_restock',
          quantity: 2,
        })
      );
    });

    it('should serialize the disposal under the per-line lock and always release it', async () => {
      await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

      expect(lock.acquire).toHaveBeenCalledWith(`return:line:${LINE_ID}`, expect.any(Number));
      expect(lock.release).toHaveBeenCalledWith(`return:line:${LINE_ID}`, 'token-1');
    });

    it('should refuse a contended disposal without reaching the adapter', async () => {
      lock.acquire.mockResolvedValueOnce(null);

      await expect(
        service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' })
      ).rejects.toBeInstanceOf(ReturnCustodyContendedError);
      expect(adjustInventory).not.toHaveBeenCalled();
    });

    // #3486 — with one master the restock goes there exactly as before; the
    // owner read is for several masters only, so a single-master install whose
    // positions predate provenance keeps working.
    it('should not read stock ownership to PICK the master when exactly one is connected', async () => {
      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      // The only read is the post-write mirror (#3565), never the planning step:
      // a blocked answer here must not have refused the restock.
      expect(inventory.resolveStockOwner).toHaveBeenCalledTimes(1);
      expect(adjustInventory).toHaveBeenCalledTimes(1);
      expect(result.restockBlocked).toBeNull();
      expect(lastWrite?.event.masterConnectionId).toBe('conn-master');
    });

    describe('mirroring an applied restock into the stock ledger (#3565)', () => {
      const ownedByMaster = {
        kind: 'owner',
        ownerConnectionId: 'conn-master',
        position: {
          inventoryItemId: 'inv-1',
          productId: 'ol_product_1',
          productVariantId: 'ol_variant_1',
          locationId: null,
          sourceConnectionId: 'conn-master',
          availableQuantity: 5,
          reservedQuantity: 1,
        },
        availableQuantity: 5,
      };

      it('should mirror the adapter result with a return_restock attribution', async () => {
        inventory.resolveStockOwner.mockResolvedValue(ownedByMaster);

        await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

        expect(inventoryService.setInventory).toHaveBeenCalledTimes(1);
        const [item, owner, movement] = inventoryService.setInventory.mock.calls[0] as [
          { availableQuantity: number; reservedQuantity: number; sourceConnectionId: string },
          string,
          unknown,
        ];
        expect(item.availableQuantity).toBe(7);
        expect(item.reservedQuantity).toBe(1);
        expect(item.sourceConnectionId).toBe('conn-master');
        expect(owner).toBe('conn-master');
        expect(movement).toEqual({
          reason: 'return_restock',
          sourceKind: 'return',
          sourceRef: lineState.returnId,
        });
      });

      it('should mirror under the sale decrement position lock and release it afterwards', async () => {
        inventory.resolveStockOwner.mockResolvedValue(ownedByMaster);

        await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

        const key = 'sale-decrement:conn-master:ol_product_1:ol_variant_1';
        expect(lock.acquire).toHaveBeenCalledWith(key, 30_000);
        expect(lock.release).toHaveBeenCalledWith(key, 'token-1');
      });

      it('should release the position lock even when the mirror write throws', async () => {
        inventory.resolveStockOwner.mockResolvedValue(ownedByMaster);
        inventoryService.setInventory.mockRejectedValueOnce(new Error('db down'));

        await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

        expect(lock.release).toHaveBeenCalledWith(
          'sale-decrement:conn-master:ol_product_1:ol_variant_1',
          'token-1'
        );
      });

      it('should skip the mirror, without failing the restock, when the position lock is contended', async () => {
        inventory.resolveStockOwner.mockResolvedValue(ownedByMaster);
        // First acquire is the per-line disposal lock; the second the position lock.
        lock.acquire.mockResolvedValueOnce('token-1').mockResolvedValueOnce(null);

        const result = await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

        expect(inventoryService.setInventory).not.toHaveBeenCalled();
        expect(result.restockBlocked).toBeNull();
      });

      it('should skip the mirror when the position owner is not the connection written to', async () => {
        inventory.resolveStockOwner.mockResolvedValue({
          ...ownedByMaster,
          ownerConnectionId: 'someone-else',
        });

        await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

        expect(inventoryService.setInventory).not.toHaveBeenCalled();
      });

      it('should not change the restock outcome when the mirror fails', async () => {
        inventory.resolveStockOwner.mockResolvedValue(ownedByMaster);
        inventoryService.setInventory.mockRejectedValueOnce(new Error('db down'));

        const result = await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

        expect(result.restockBlocked).toBeNull();
      });

      it('should not mirror a restock the master refused', async () => {
        inventory.resolveStockOwner.mockResolvedValue(ownedByMaster);
        adjustInventory.mockRejectedValueOnce(new Error('refused'));

        await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

        expect(inventoryService.setInventory).not.toHaveBeenCalled();
      });
    });

    describe('with several product masters (#3486)', () => {
      let adjustA: jest.Mock;
      let adjustB: jest.Mock;

      const ownedBy = (ownerConnectionId: string) => ({
        kind: 'owner',
        ownerConnectionId,
        position: {
          inventoryItemId: 'inv-1',
          productId: 'ol_product_1',
          productVariantId: 'ol_variant_1',
          locationId: null,
          sourceConnectionId: ownerConnectionId,
          availableQuantity: 3,
          reservedQuantity: 0,
        },
        availableQuantity: 3,
      });

      beforeEach(() => {
        const applied = {
          productId: 'ol_product_1',
          available: 5,
          adjustmentOutcome: {
            disposition: 'applied' as const,
            idempotency: 'honoured' as const,
            appliedAt: null,
          },
        };
        adjustA = jest.fn(() => Promise.resolve(applied));
        adjustB = jest.fn(() => Promise.resolve(applied));
        integrations.listCapabilityAdapters.mockResolvedValue([
          {
            connectionId: 'master-a',
            connection: { id: 'master-a', name: 'Shop A' },
            adapter: { adjustInventory: adjustA },
            metadata: {},
          },
          {
            connectionId: 'master-b',
            connection: { id: 'master-b', name: 'Shop B' },
            adapter: { adjustInventory: adjustB },
            metadata: {},
          },
        ]);
      });

      it('should restock the line in the master that owns its variant, and only there', async () => {
        inventory.resolveStockOwner.mockResolvedValueOnce(ownedBy('master-b'));

        const result = await service.disposeLine(LINE_ID, {
          quantity: 2,
          disposition: 'restock',
        });

        expect(inventory.resolveStockOwner).toHaveBeenCalledWith({
          productId: 'ol_product_1',
          productVariantId: 'ol_variant_1',
          locationId: null,
        });
        expect(adjustB).toHaveBeenCalledWith(
          expect.objectContaining({
            productId: 'ol_product_1',
            variantId: 'ol_variant_1',
            quantity: 2,
            reason: 'return_restock',
          })
        );
        expect(adjustA).not.toHaveBeenCalled();
        expect(result.restockBlocked).toBeNull();
        expect(lastWrite?.event.masterConnectionId).toBe('master-b');
      });

      // A mixed basket: each line's units go back to its own owner.
      it('should route each line to its own owner when two lines belong to different masters', async () => {
        // Two reads per disposal: the restock plan, then the mirror (#3565).
        inventory.resolveStockOwner
          .mockResolvedValueOnce(ownedBy('master-a'))
          .mockResolvedValueOnce(ownedBy('master-a'))
          .mockResolvedValueOnce(ownedBy('master-b'))
          .mockResolvedValueOnce(ownedBy('master-b'));

        await service.disposeLine(LINE_ID, { quantity: 1, disposition: 'restock' });
        await service.disposeLine(LINE_ID, { quantity: 1, disposition: 'restock' });

        expect(adjustA).toHaveBeenCalledTimes(1);
        expect(adjustB).toHaveBeenCalledTimes(1);
      });

      it('should block with ambiguous-owner when both masters hold stock for the variant', async () => {
        inventory.resolveStockOwner.mockResolvedValueOnce({
          kind: 'blocked',
          reason: 'ambiguous-owner',
          ownerCount: 2,
        });

        const result = await service.disposeLine(LINE_ID, {
          quantity: 2,
          disposition: 'restock',
        });

        expect(result.restockBlocked?.reason).toBe('ambiguous-owner');
        expect(result.restockBlocked?.connectionId).toBeNull();
        expect(adjustA).not.toHaveBeenCalled();
        expect(adjustB).not.toHaveBeenCalled();
      });

      it('should block with unattributed-owner when the stock has no known owner', async () => {
        inventory.resolveStockOwner.mockResolvedValueOnce({
          kind: 'blocked',
          reason: 'unattributed-owner',
          ownerCount: 0,
        });

        const result = await service.disposeLine(LINE_ID, {
          quantity: 2,
          disposition: 'restock',
        });

        expect(result.restockBlocked?.reason).toBe('unattributed-owner');
        expect(adjustA).not.toHaveBeenCalled();
        expect(adjustB).not.toHaveBeenCalled();
      });

      it('should block with no-position when OpenLinker holds no stock for the product', async () => {
        const result = await service.disposeLine(LINE_ID, {
          quantity: 2,
          disposition: 'restock',
        });

        expect(result.restockBlocked?.reason).toBe('no-position');
        expect(adjustA).not.toHaveBeenCalled();
        expect(adjustB).not.toHaveBeenCalled();
      });

      // The owner is named, but it is not an active InventoryMaster: writing to
      // the other master instead would be the silent pick this rule forbids.
      it('should block as adapter-unresolved when the owner is not an active inventory master', async () => {
        inventory.resolveStockOwner.mockResolvedValueOnce(ownedBy('master-disabled'));

        const result = await service.disposeLine(LINE_ID, {
          quantity: 2,
          disposition: 'restock',
        });

        expect(result.restockBlocked?.reason).toBe('adapter-unresolved');
        expect(lastWrite?.event.masterConnectionId).toBe('master-disabled');
        expect(adjustA).not.toHaveBeenCalled();
        expect(adjustB).not.toHaveBeenCalled();
      });

      it('should block as unknown, not throw, when the ownership read fails', async () => {
        inventory.resolveStockOwner.mockRejectedValueOnce(new Error('db down'));

        const result = await service.disposeLine(LINE_ID, {
          quantity: 2,
          disposition: 'restock',
        });

        expect(result.restockBlocked?.reason).toBe('unknown');
        expect(adjustA).not.toHaveBeenCalled();
        expect(adjustB).not.toHaveBeenCalled();
      });

      // The product must be known before its owner can be.
      it('should block as unresolved-product without reading ownership when the sku is unknown', async () => {
        products.getVariantsBySkus.mockResolvedValueOnce([]);

        const result = await service.disposeLine(LINE_ID, {
          quantity: 2,
          disposition: 'restock',
        });

        expect(result.restockBlocked?.reason).toBe('unresolved-product');
        expect(inventory.resolveStockOwner).not.toHaveBeenCalled();
      });
    });

    it('should report a build failure as adapter-unresolved, never as nothing configured', async () => {
      // Telling an operator they have configured no master, when they have and
      // its credentials merely expired, sends them to fix something that is not
      // broken.
      integrations.listCapabilityAdapters.mockRejectedValueOnce(new Error('credentials expired'));

      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      expect(result.restockBlocked?.reason).toBe('adapter-unresolved');
    });

    it('should stamp which master refused, so the remediation copy can name it', async () => {
      adjustInventory.mockRejectedValueOnce(new Error('refused'));

      await service.disposeLine(LINE_ID, { quantity: 2, disposition: 'restock' });

      expect(lastWrite?.event.masterConnectionId).toBe('conn-master');
    });

    it('should block when no inventory master is configured at all', async () => {
      integrations.listCapabilityAdapters.mockResolvedValueOnce([]);

      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      expect(result.restockBlocked?.reason).toBe('no-inventory-master');
    });

    it('should block rather than guess when the sku matches several variants', async () => {
      products.getVariantsBySkus.mockResolvedValueOnce([
        { id: 'v1', productId: 'p1', sku: 'SKU-1' },
        { id: 'v2', productId: 'p2', sku: 'SKU-1' },
      ]);

      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      expect(result.restockBlocked?.reason).toBe('ambiguous-product');
      expect(adjustInventory).not.toHaveBeenCalled();
    });

    it('should block when the line names a sku OpenLinker has never catalogued', async () => {
      products.getVariantsBySkus.mockResolvedValueOnce([]);

      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      expect(result.restockBlocked?.reason).toBe('unresolved-product');
    });

    it('should resolve the restock target from the resolved order line, without a sku lookup (#3450)', async () => {
      lineState = makeLine({
        quantityReceived: 3,
        custodyState: 'received',
        sku: null,
        resolvedProductId: 'ol_product_9',
        resolvedVariantId: 'ol_variant_9',
      });

      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      expect(result.restockBlocked).toBeNull();
      expect(products.getVariantsBySkus).not.toHaveBeenCalled();
      expect(adjustInventory).toHaveBeenCalledWith(
        expect.objectContaining({ productId: 'ol_product_9', variantId: 'ol_variant_9' })
      );
    });

    it('should fall back to sku when the resolved order line carries no variant id (#3450)', async () => {
      lineState = makeLine({
        quantityReceived: 3,
        custodyState: 'received',
        resolvedProductId: 'ol_product_9',
        resolvedVariantId: null,
      });

      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      expect(result.restockBlocked).toBeNull();
      expect(products.getVariantsBySkus).toHaveBeenCalledWith(['SKU-1']);
      expect(adjustInventory).toHaveBeenCalledWith(
        expect.objectContaining({ productId: 'ol_product_1', variantId: 'ol_variant_1' })
      );
    });

    it('should block naming both absences when there is neither a sku nor a resolved order-line identity (#3450)', async () => {
      lineState = makeLine({ quantityReceived: 3, custodyState: 'received', sku: null });

      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      expect(result.restockBlocked?.reason).toBe('unresolved-product');
      expect(products.getVariantsBySkus).not.toHaveBeenCalled();
    });

    it('should block when the resolved order line carries no variant id and there is no sku either (#3450)', async () => {
      lineState = makeLine({
        quantityReceived: 3,
        custodyState: 'received',
        sku: null,
        resolvedProductId: 'ol_product_9',
        resolvedVariantId: null,
      });

      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      expect(result.restockBlocked?.reason).toBe('unresolved-product');
      expect(products.getVariantsBySkus).not.toHaveBeenCalled();
    });

    it('should treat a deduplicated master response as a success', async () => {
      adjustInventory.mockResolvedValueOnce({
        id: 'inv-1',
        productId: 'ol_product_1',
        quantity: 7,
        reserved: 0,
        available: 7,
        adjustmentOutcome: {
          disposition: 'deduplicated',
          idempotency: 'honoured',
          appliedAt: null,
        },
      });

      const result = await service.disposeLine(LINE_ID, {
        quantity: 2,
        disposition: 'restock',
      });

      expect(result.restockBlocked).toBeNull();
    });
  });

  describe('markStockHandledManually', () => {
    it('should refuse when there is nothing outstanding to attest to', async () => {
      repository.findOutstandingRestockEvents.mockResolvedValueOnce([]);

      await expect(service.markStockHandledManually(LINE_ID, {})).rejects.toBeInstanceOf(
        ReturnRestockAttestationInvalidError
      );
    });

    it('should move the units into quantityRestocked without ever writing stock', async () => {
      lineState = makeLine({ quantityReceived: 3, custodyState: 'received' });
      repository.findOutstandingRestockEvents.mockResolvedValueOnce([
        makeEvent(1, { id: 'blocked-1', restockState: 'blocked', quantity: 2 }),
      ]);

      const result = await service.markStockHandledManually(LINE_ID, { actorUserId: 'user-9' });

      expect(adjustInventory).not.toHaveBeenCalled();
      expect(result.events).toHaveLength(1);
      expect(lastWrite?.event).toMatchObject({
        kind: 'stock_attestation',
        restockState: 'handled_manually',
        restockedBy: 'operator_out_of_band',
        attestedByEventId: 'blocked-1',
        actorUserId: 'user-9',
      });
      expect(lastWrite?.outcome).toMatchObject({ quantityRestocked: 2 });
    });

    it('should settle the blocked act so it stops being outstanding', async () => {
      lineState = makeLine({ quantityReceived: 3, custodyState: 'received' });
      repository.findOutstandingRestockEvents.mockResolvedValueOnce([
        makeEvent(1, { id: 'blocked-1', restockState: 'blocked', quantity: 2 }),
      ]);

      await service.markStockHandledManually(LINE_ID, {});

      const [eventId, , patch] = repository.settleLineRestock.mock.calls[0] as [
        string,
        string,
        { restockState: string; restockedBy: string },
      ];
      expect(eventId).toBe('blocked-1');
      expect(patch.restockState).toBe('handled_manually');
      expect(patch.restockedBy).toBe('operator_out_of_band');
    });

    it('should also resolve an in_doubt act, whose remediation is the same', async () => {
      lineState = makeLine({ quantityReceived: 3, custodyState: 'received' });
      repository.findOutstandingRestockEvents.mockResolvedValueOnce([
        makeEvent(1, { id: 'doubt-1', restockState: 'in_doubt', quantity: 1 }),
      ]);

      const result = await service.markStockHandledManually(LINE_ID, {});

      expect(result.events).toHaveLength(1);
      expect(adjustInventory).not.toHaveBeenCalled();
    });
  });

  describe('listOutstandingRestockBlocks', () => {
    it('should name the connection that refused rather than reporting null', async () => {
      repository.findOutstandingRestockEventsForReturn.mockResolvedValueOnce([
        makeEvent(1, {
          id: 'blocked-1',
          restockState: 'blocked',
          quantity: 2,
          masterConnectionId: 'conn-master',
        }),
      ]);
      returns.getReturn.mockResolvedValueOnce(makeRecord());
      integrations.getAdapter = jest.fn(() =>
        Promise.resolve({ connection: { id: 'conn-master', name: 'Main shop' }, metadata: {} })
      );

      const [block] = await service.listOutstandingRestockBlocks(RETURN_ID);

      expect(block.connectionId).toBe('conn-master');
      expect(block.connectionName).toBe('Main shop');
    });

    it('should fall back to the connection id when the connection no longer resolves', async () => {
      // An operator can still act on an id; an empty label tells them nothing.
      repository.findOutstandingRestockEventsForReturn.mockResolvedValueOnce([
        makeEvent(1, {
          id: 'blocked-1',
          restockState: 'blocked',
          masterConnectionId: 'conn-gone',
        }),
      ]);
      returns.getReturn.mockResolvedValueOnce(makeRecord());
      integrations.getAdapter = jest.fn(() => Promise.reject(new Error('deleted')));

      const [block] = await service.listOutstandingRestockBlocks(RETURN_ID);

      expect(block.connectionName).toBe('conn-gone');
    });
  });

  describe('markLineNotReturned', () => {
    it('should record the write-off as an act carrying the whole advised quantity', async () => {
      await service.markLineNotReturned(LINE_ID, { actorUserId: 'user-1', note: 'buyer kept it' });

      expect(lastWrite?.event).toMatchObject({
        kind: 'not_returned',
        quantity: 5,
        // Writing a line off changes no stock, so there was never a book write
        // to make — never `blocked`, which would raise a false alarm.
        restockState: 'not_applicable',
        disposition: null,
        actorUserId: 'user-1',
        note: 'buyer kept it',
      });
      expect(lastWrite?.outcome).toMatchObject({ custodyState: 'not_returned' });
    });

    it('should compute the act from the LOCKED row, not from an earlier read', async () => {
      // A receipt landing between an unlocked read and this write is exactly
      // what the rule refuses; the refusal is only reliable if the decision
      // reads the locked state.
      repository.runLineWrite.mockImplementation(
        async (_lineId: string, write: (locked: unknown) => unknown) => {
          const locked = makeLine({ quantityReceived: 2, custodyState: 'received' });
          // Awaited rather than returned, mirroring the real repository: the
          // callback may be async by contract, and the decision is resolved
          // inside the transaction.
          return await write({ line: locked, record: makeRecord() });
        }
      );

      await expect(service.markLineNotReturned(LINE_ID, {})).rejects.toBeInstanceOf(
        ReturnCustodyTransitionError
      );
    });

    it('should refuse a line the source advised no units of', async () => {
      lineState = makeLine({ quantityAdvised: 0 });

      await expect(service.markLineNotReturned(LINE_ID, {})).rejects.toMatchObject({
        reason: 'nothing-advised',
      });
    });

    it('should never cross the inventory-master boundary', async () => {
      await service.markLineNotReturned(LINE_ID, {});

      expect(adjustInventory).not.toHaveBeenCalled();
      expect(integrations.listCapabilityAdapters).not.toHaveBeenCalled();
    });

    it('should not gate on attribution — an orphan parcel still fails to arrive', async () => {
      await service.markLineNotReturned(LINE_ID, {});

      expect(returns.assertAttributedForTrigger).not.toHaveBeenCalled();
    });
  });

  describe('listRestockAttestations (#2381)', () => {
    it('should report the attesting operator and instant, so the terminal state has a source', async () => {
      repository.findAttestationsForReturn = jest.fn(() =>
        Promise.resolve([
          makeEvent(4, {
            id: 'evt-attest',
            kind: 'stock_attestation',
            quantity: 2,
            actorUserId: 'user-7',
            note: 'added by hand',
          }),
        ])
      );

      const [attestation] = await service.listRestockAttestations(RETURN_ID);

      expect(attestation).toMatchObject({
        eventId: 'evt-attest',
        returnLineId: LINE_ID,
        quantity: 2,
        actorUserId: 'user-7',
        note: 'added by hand',
      });
      expect(attestation.occurredAt).toBeInstanceOf(Date);
    });

    it('should be DISJOINT from the outstanding read, which is why both exist', async () => {
      // Attesting FLIPS the act out of ('blocked','in_doubt'), so an attested
      // act leaves the outstanding set entirely. Deriving the terminal state
      // from `listOutstandingRestockBlocks` is therefore impossible, and reading
      // it off the mutation's own result would vanish on reload — #2380's
      // session-state defect one surface down.
      repository.findOutstandingRestockEventsForReturn = jest.fn(() => Promise.resolve([]));
      repository.findAttestationsForReturn = jest.fn(() =>
        Promise.resolve([makeEvent(4, { id: 'evt-attest', kind: 'stock_attestation' })])
      );

      await expect(service.listOutstandingRestockBlocks(RETURN_ID)).resolves.toEqual([]);
      await expect(service.listRestockAttestations(RETURN_ID)).resolves.toHaveLength(1);
    });

    it('should name no connection — the block it answers is gone', async () => {
      repository.findAttestationsForReturn = jest.fn(() =>
        Promise.resolve([makeEvent(4, { id: 'e', kind: 'stock_attestation' })])
      );

      const [attestation] = await service.listRestockAttestations(RETURN_ID);

      // Restating the refusing connection would re-raise an alarm the operator
      // has already answered.
      expect(attestation).not.toHaveProperty('connectionName');
      expect(integrations.listCapabilityAdapters).not.toHaveBeenCalled();
    });
  });

  describe('restock block identity (#2381)', () => {
    it('should carry the LINE, not just the sku — two lines can share one', async () => {
      repository.findOutstandingRestockEventsForReturn = jest.fn(() =>
        Promise.resolve([makeEvent(1, { id: 'evt-b', restockState: 'blocked' })])
      );

      const [block] = await service.listOutstandingRestockBlocks(RETURN_ID);

      expect(block.returnLineId).toBe(LINE_ID);
    });
  });

  describe('getRestockTarget', () => {
    it('should name the connection the dispose write would actually reach', async () => {
      await expect(service.getRestockTarget(LINE_ID)).resolves.toEqual({
        status: 'resolved',
        connectionId: 'conn-master',
        connectionName: 'Main shop',
        sourceRestocksOnReturn: false,
      });
    });

    it("should warn when the master is the return's own source and restocks returns itself (#4624)", async () => {
      integrations.listCapabilityAdapters.mockResolvedValue([
        {
          connectionId: 'conn-1',
          connection: { id: 'conn-1', name: 'Shopify' },
          adapter: { adjustInventory },
          metadata: { restocksOnSourceReturn: true },
        },
      ]);

      await expect(service.getRestockTarget(LINE_ID)).resolves.toMatchObject({
        status: 'resolved',
        sourceRestocksOnReturn: true,
      });
    });

    it('should not warn when the restocking master is not where the return came from (#4624)', async () => {
      integrations.listCapabilityAdapters.mockResolvedValue([
        {
          connectionId: 'conn-master',
          connection: { id: 'conn-master', name: 'PrestaShop' },
          adapter: { adjustInventory },
          metadata: { restocksOnSourceReturn: true },
        },
      ]);

      await expect(service.getRestockTarget(LINE_ID)).resolves.toMatchObject({
        sourceRestocksOnReturn: false,
      });
    });

    it('should NOT construct an adapter — a page read must not resolve credentials', async () => {
      await service.getRestockTarget(LINE_ID);

      // Building a capability adapter resolves its credentials (#2229), and
      // this read never calls a method on the master. Listing eagerly would
      // build every InventoryMaster connection on every detail page load.
      expect(integrations.listCapabilityAdapters).toHaveBeenCalledWith(
        expect.objectContaining({ capability: 'InventoryMaster', lazy: true })
      );
      // With several masters this still resolves the owner (see below), but
      // that resolution reads positions only — never an adapter either.
    });

    it("should report ambiguity when the line's owner cannot be resolved, matching the write (#3498 review)", async () => {
      integrations.listCapabilityAdapters.mockResolvedValue([
        { connectionId: 'a', connection: { id: 'a', name: 'One' }, adapter: {}, metadata: {} },
        { connectionId: 'b', connection: { id: 'b', name: 'Two' }, adapter: {}, metadata: {} },
      ]);
      // The default `inventory.resolveStockOwner` mock answers `blocked` —
      // exactly the case where several connections claim the capability AND
      // this line's owner cannot be named.

      const target = await service.getRestockTarget(LINE_ID);

      // Naming "One" here would promise a write `writeMasterStock` is going to
      // refuse — the disclosure has to predict the block, not paper over it.
      // The disclosure carries the write's own reason (#3498 review) rather than
      // a connection-level "several claim it" that names nothing about the line.
      expect(target.status).not.toBe('resolved');
      expect(['no-position', 'unattributed-owner', 'ambiguous-owner']).toContain(target.status);
    });

    // #3498 review — the whole point of the fix: several connections claim the
    // capability, but THIS line's owner resolves cleanly, so the control must
    // be enabled exactly as the write would succeed.
    it('should resolve the LINE\'s owner rather than stopping at "several masters" (#3486, #3498 review)', async () => {
      integrations.listCapabilityAdapters.mockResolvedValue([
        { connectionId: 'a', connection: { id: 'a', name: 'One' }, adapter: {}, metadata: {} },
        { connectionId: 'b', connection: { id: 'b', name: 'Two' }, adapter: {}, metadata: {} },
      ]);
      inventory.resolveStockOwner.mockResolvedValueOnce({
        kind: 'owner',
        ownerConnectionId: 'b',
      });

      const target = await service.getRestockTarget(LINE_ID);

      expect(target).toEqual({
        status: 'resolved',
        connectionId: 'b',
        connectionName: 'Two',
        sourceRestocksOnReturn: false,
      });
    });

    it('should report adapter-unresolved when the owner is not an active candidate', async () => {
      integrations.listCapabilityAdapters.mockResolvedValue([
        { connectionId: 'a', connection: { id: 'a', name: 'One' }, adapter: {}, metadata: {} },
        { connectionId: 'b', connection: { id: 'b', name: 'Two' }, adapter: {}, metadata: {} },
      ]);
      inventory.resolveStockOwner.mockResolvedValueOnce({
        kind: 'owner',
        ownerConnectionId: 'conn-disabled',
      });

      await expect(service.getRestockTarget(LINE_ID)).resolves.toEqual({
        status: 'adapter-unresolved',
      });
    });

    it('should distinguish no master at all from one that would not build', async () => {
      integrations.listCapabilityAdapters.mockResolvedValue([]);
      await expect(service.getRestockTarget(LINE_ID)).resolves.toEqual({
        status: 'no-inventory-master',
      });

      integrations.listCapabilityAdapters.mockRejectedValue(new Error('credentials'));
      await expect(service.getRestockTarget(LINE_ID)).resolves.toEqual({
        status: 'adapter-unresolved',
      });
    });
  });

  describe('no marketplace write originates here', () => {
    it('should only ever resolve the InventoryMaster capability', async () => {
      lineState = makeLine({ quantityReceived: 3, custodyState: 'received' });

      await service.receiveLine(LINE_ID, { quantity: 1 });
      await service.disposeLine(LINE_ID, { quantity: 1, disposition: 'restock' });
      await service.disposeLine(LINE_ID, { quantity: 1, disposition: 'scrap' });

      const capabilities = integrations.listCapabilityAdapters.mock.calls.map(
        ([filters]) => (filters as { capability: string }).capability
      );
      expect(capabilities.every((c) => c === 'InventoryMaster')).toBe(true);
      // The propagation fan-out carries the master adjustment onward; nothing
      // here reaches an OfferManager or a ShopProductManager.
      expect(capabilities).not.toContain('OfferManager');
      expect(capabilities).not.toContain('ProductPublisher');
    });
  });

  describe('bundle line restock (#3933)', () => {
    const bundle = (returnedVariantIds?: string[]) => ({
      paidPerUnitGross: 100,
      components: [
        { productId: 'p-a', variantId: 'v-a', perUnit: 2, sku: 'A' },
        { productId: 'p-b', variantId: 'v-b', perUnit: 1, sku: 'B' },
      ],
      ...(returnedVariantIds === undefined ? {} : { returnedVariantIds }),
    });

    beforeEach(() => {
      lineState = makeLine({ quantityReceived: 3, custodyState: 'received' });
      (products as unknown as { getVariantsByIds: jest.Mock }).getVariantsByIds = jest.fn(() =>
        Promise.resolve([
          { id: 'v-a', price: 30 },
          { id: 'v-b', price: 40 },
        ])
      );
    });

    it('should restock every component with its own key when the whole set came back', async () => {
      await service.disposeLine(LINE_ID, {
        quantity: 1,
        disposition: 'restock',
        bundle: bundle(),
      });

      expect(adjustInventory).toHaveBeenCalledTimes(2);
      const calls = adjustInventory.mock.calls.map(([arg]) => arg as Record<string, unknown>);
      expect(calls[0]).toMatchObject({ variantId: 'v-a', quantity: 2 });
      expect(calls[1]).toMatchObject({ variantId: 'v-b', quantity: 1 });
      expect(calls[0].idempotencyKey).toBe(`return:${RETURN_ID}:${LINE_ID}~c:v-a:1`);
      expect(calls[1].idempotencyKey).toBe(`return:${RETURN_ID}:${LINE_ID}~c:v-b:1`);
      // The counters moved once, on the last act, in LINE units.
      expect(settledOutcome).toMatchObject({ quantityRestocked: 1 });
    });

    it('should persist every component act as in_doubt before the first master call (#3520)', async () => {
      await service.disposeLine(LINE_ID, { quantity: 1, disposition: 'restock', bundle: bundle() });

      const writes = repository.runLineWrite.mock.invocationCallOrder;
      const firstCall = adjustInventory.mock.invocationCallOrder[0];
      expect(writes).toHaveLength(2);
      expect(Math.max(...writes)).toBeLessThan(firstCall);
    });

    it('should restock only the returned component and price its share', async () => {
      await service.disposeLine(LINE_ID, {
        quantity: 1,
        disposition: 'restock',
        bundle: bundle(['v-b']),
      });

      expect(adjustInventory).toHaveBeenCalledTimes(1);
      expect((adjustInventory.mock.calls[0] as unknown[])[0]).toMatchObject({
        variantId: 'v-b',
        quantity: 1,
      });
      const share = lastWrite?.event.componentShareGross as number;
      // 2 x 30 = 60 vs 1 x 40 = 40 of 100: the returned component carries 40.
      expect(share).toBe(40);
      expect(lastWrite?.event.componentVariantId).toBe('v-b');
    });

    it('should not move the counters when one component was refused', async () => {
      adjustInventory
        .mockResolvedValueOnce({
          id: 'i',
          productId: 'p',
          quantity: 1,
          reserved: 0,
          available: 1,
          adjustmentOutcome: { disposition: 'applied', idempotency: 'honoured', appliedAt: null },
        })
        .mockRejectedValueOnce(new Error('master down'));

      const result = await service.disposeLine(LINE_ID, {
        quantity: 1,
        disposition: 'restock',
        bundle: bundle(),
      });

      expect(settledOutcome).toBeNull();
      expect(result.restockBlockedComponents).toHaveLength(1);
      expect(result.restockBlocked?.sku).toBe('B');
    });

    it('should refuse a partial return when a component has neither price nor cost', async () => {
      (products as unknown as { getVariantsByIds: jest.Mock }).getVariantsByIds.mockResolvedValue([
        { id: 'v-a', price: 30 },
        { id: 'v-b' },
      ]);

      await expect(
        service.disposeLine(LINE_ID, {
          quantity: 1,
          disposition: 'restock',
          bundle: bundle(['v-a']),
        })
      ).rejects.toMatchObject({ reason: 'no-split-basis', variantIds: ['v-b'] });
      expect(adjustInventory).not.toHaveBeenCalled();
    });

    it('should offer the Allegro-formula hint without applying anything', async () => {
      // Paid 100 per set; the buyer keeps v-a (2 x 30 = 60), so the hint is 40.
      const preview = await service.previewBundleReturn(bundle(['v-b']), 1);

      expect(preview.keptAtStandaloneRefundHintGross).toBe(40);
      expect(preview.returnedShareGross).toBe(40);
      expect(adjustInventory).not.toHaveBeenCalled();
    });

    it('should floor the hint at zero and withhold it when a kept component has no price', async () => {
      (products as unknown as { getVariantsByIds: jest.Mock }).getVariantsByIds.mockResolvedValue([
        { id: 'v-a', price: 90 },
        { id: 'v-b', price: 40 },
      ]);
      expect(
        (await service.previewBundleReturn(bundle(['v-b']), 1)).keptAtStandaloneRefundHintGross
      ).toBe(0);

      (products as unknown as { getVariantsByIds: jest.Mock }).getVariantsByIds.mockResolvedValue([
        { id: 'v-b', price: 40 },
      ]);
      const preview = await service.previewBundleReturn(bundle(['v-b']), 1);
      expect(preview.keptAtStandaloneRefundHintGross).toBeNull();
      expect(preview.splitRefusal).toBe('no-split-basis');
    });

    it('should refuse a selection that names a component the line does not have', async () => {
      await expect(
        service.disposeLine(LINE_ID, {
          quantity: 1,
          disposition: 'restock',
          bundle: bundle(['zzz']),
        })
      ).rejects.toMatchObject({ reason: 'bad-selection' });
    });
  });
});
