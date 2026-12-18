/**
 * Opening one parcel (#2418, spec § 2.4)
 *
 * Stories D2 (a parcel that must not be packed is refused, by the LIST's own
 * rule), D3 (a split order is unambiguous) and D4 (the projection carries
 * nothing an interruption could fire on but unpackability).
 *
 * The end-to-end PII assertion lives in `bench-parcel.int-spec.ts`, over the
 * serialised response — a stronger claim than any of these, and the one that
 * would catch a field added under a nested object. What is proved HERE is the
 * shape of the decisions: which rule the refusal reads, and what the field list
 * is.
 *
 * @module apps/api/src/bench/application/__tests__
 */
import type { IFulfillmentStepTickService } from '@openlinker/core/fulfillment';
import type { IPackingStepsService } from '@openlinker/core/products';
import type {
  FulfillmentWorkView,
  IFulfillmentVerificationService,
  IFulfillmentWorkQueryService,
  IFulfillmentWorklistService,
  ParcelVerificationState,
} from '@openlinker/core/fulfillment';
import type { IInventoryQueryService } from '@openlinker/core/inventory';
import type { IOrderNoteService, IOrderRecordService, OrderRecord } from '@openlinker/core/orders';
import type { IProductsService } from '@openlinker/core/products';
import type { IShipmentQueryService } from '@openlinker/core/shipping';

import type { IUserManagementService } from '../../../users/user-management.service.interface';
import type { IFulfillmentParcelClosureNotifier } from '../../../fulfillment/application/interfaces/fulfillment-parcel-closure-notifier.service.interface';
import { BenchExecutorResolver } from '../services/bench-executor.resolver';
import type { BenchChannelResolver } from '../services/bench-channel.resolver';
import { BenchOrderHoldOverlay } from '../services/bench-order-hold.overlay';
import type { BenchPackingPolicyResolver } from '../services/bench-packing-policy.resolver';
import type { BenchRouteResolver } from '../services/bench-route.resolver';
import {
  BenchParcelNotAtThisBenchError,
  BenchStepRefusedError,
  BenchParcelService,
} from '../services/bench-parcel.service';
import { BENCH_ELIGIBILITY_FIXTURES, expectedRefusalFor } from './bench-eligibility.fixture';

const EXECUTOR_ID = '11111111-1111-1111-1111-111111111111';

const workView = (over: Partial<FulfillmentWorkView> = {}): FulfillmentWorkView =>
  ({
    id: 'work-1',
    orderId: 'ol_order_1',
    locationId: null,
    deliveryMethod: null,
    assignedConnectionId: EXECUTOR_ID,
    assignedToUserId: null,
    selfServeEligible: true,
    status: 'open',
    requestStatus: 'accepted',
    assignmentAttempt: 0,
    cancellationReason: null,
    externalWorkId: null,
    acceptedAt: null,
    cancelledAt: null,
    expeditedAt: null,
    parcelClosedAt: null,
    packedByUserId: null,
    invoicePrintedAt: null,
    labelPrintedAt: null,
    completedAt: null,
    completedByUserId: null,
    buyerNoteAcknowledgedAt: null,
    buyerNoteAcknowledgedByUserId: null,
    createdAt: new Date('2026-09-01T09:00:00Z'),
    updatedAt: new Date('2026-09-01T09:00:00Z'),
    lines: [
      {
        id: 'line-1',
        orderLineId: 'ol_line_1',
        productVariantId: 'ol_variant_1',
        totalQuantity: 2,
        fulfilledQuantity: 0,
        cancelledQuantity: 0,
      },
    ],
    activeHolds: [],
    supportedActions: [],
    version: 4,
    ...over,
  }) as FulfillmentWorkView;

const state = (over: Partial<ParcelVerificationState> = {}): ParcelVerificationState => ({
  workId: 'work-1',
  // The POST-write token — what a client's next guarded action must carry.
  version: 4,
  lines: [{ workLineId: 'line-1', requiredQuantity: 2, verifiedQuantity: 1 }],
  closedAt: null,
  packedByUserId: null,
  ...over,
});

function harness(options: {
  work?: FulfillmentWorkView;
  siblings?: Map<string, string[]>;
  executorActive?: boolean;
  markPacked?: jest.Mock;
  /** pack-bench completion */
  complete?: jest.Mock;
  undoCompletion?: jest.Mock;
  claimAssignment?: jest.Mock;
  /** #3525 */
  notifyParcelClosed?: jest.Mock;
  /** #3538 - the order's note as `OrderRecord.buyerNoteState` reads it. */
  buyerNoteState?: string | null;
  hasBuyerNote?: boolean;
  /** When OpenLinker last saw the note change (`OrderRecord.buyerNoteChangedAt`). */
  buyerNoteChangedAt?: Date | null;
  /** #3624 - the order's bundle lines as `OrderRecord.bundleLines` derives them. */
  bundleLines?: Array<{ lineId: string; components: Array<{ lineId: string; giftSlot?: boolean }> }>;
  /** #4531 - the order's own lines, as the marketplace sent them. */
  orderItems?: Array<{ id: string; name: string; sku?: string }>;
  acknowledgements?: Array<{
    workId: string;
    acknowledgedAt: Date;
    acknowledgedByUserId: string | null;
  }>;
  acknowledgeBuyerNote?: jest.Mock;
  /** #3961 - the shop-change reconcile the bench re-runs after a take-out. */
  reconcile?: jest.Mock;
  /** Open ORDER holds (`order_holds`) read through the overlay. */
  orderHolds?: Array<{ id: string; internalOrderId: string; reason: string; note: string | null; placedAt: Date }>;
  /** #3586 — pictures of the variant / its product. */
  variantImages?: string[] | null;
  productImages?: string[] | null;
  /** #4371 - packing steps per variant id, and the ticks already recorded. */
  steps?: Map<string, Array<{ text: string }>>;
  ticks?: Array<{ workLineId: string; stepIndex: number; stepText: string | null }>;
}) {
  const work = options.work ?? workView();

  const executors = new BenchExecutorResolver(
    {
      list: jest.fn().mockResolvedValue([
        {
          id: EXECUTOR_ID,
          name: 'Warehouse packing',
          status: options.executorActive === false ? 'disabled' : 'active',
          platformType: 'openlinker',
          adapterKey: null,
          enabledCapabilities: ['FulfillmentExecutor'],
        },
      ]),
    } as never,
    {
      resolveAdapterMetadata: jest.fn().mockResolvedValue({ adapterKey: 'openlinker.oms.v1' }),
    } as never,
    { getStatus: jest.fn().mockResolvedValue({ rows: [{ question: 'sourcing', state: 'resolved' }] }) } as never
  );

  const worklist = {
    get: jest.fn().mockResolvedValue(work),
    listSiblingWorkIds: jest.fn().mockResolvedValue(options.siblings ?? new Map()),
    list: jest.fn(),
    applyAction: jest.fn(),
    updateAssignment: jest.fn().mockResolvedValue(work),
    claimAssignment:
      options.claimAssignment ?? jest.fn().mockResolvedValue({ claimed: true, work }),
  } as unknown as IFulfillmentWorklistService;

  const verification = {
    getState: jest.fn().mockResolvedValue(state()),
    verifyUnit: jest.fn(),
    reopenParcel: jest.fn(),
    voidLastVerification: jest.fn(),
    listVerifications: jest.fn().mockResolvedValue([]),
    markInvoicePrinted: jest.fn().mockResolvedValue(true),
    markLabelPrinted: jest.fn().mockResolvedValue(true),
    markSlipPrinted: jest.fn().mockResolvedValue(true),
    acknowledgeBuyerNote: options.acknowledgeBuyerNote ?? jest.fn().mockResolvedValue(true),
    complete: options.complete ?? jest.fn().mockResolvedValue({ outcome: 'completed' }),
    undoCompletion:
      options.undoCompletion ?? jest.fn().mockResolvedValue({ outcome: 'undone' }),
    voidSurplusOnLine: jest.fn().mockResolvedValue({ outcome: 'voided', voided: 1 }),
  } as unknown as IFulfillmentVerificationService;

  const orders = {
    // `markPacked` is NOT optional to stub, and the cast below is why: it makes
    // a missing method a runtime `is not a function` rather than a type error,
    // and `recordOrderPacked` swallows every throw — so an unstubbed method
    // would leave a test green while asserting nothing (#2890 review). Every
    // test that reaches a close therefore asserts this mock was CALLED.
    markPacked: options.markPacked ?? jest.fn().mockResolvedValue({} as OrderRecord),
    findByIds: jest.fn().mockResolvedValue([
      {
        internalOrderId: 'ol_order_1',
        shippingNotice: {},
        buyerNoteState: options.buyerNoteState,
        hasBuyerNote: options.hasBuyerNote ?? options.buyerNoteState !== undefined,
        buyerNoteChangedAt: options.buyerNoteChangedAt ?? null,
        bundleLines: options.bundleLines ?? [],
        orderItems:
          options.orderItems ??
          (options.bundleLines === undefined ? [] : [{ id: 'L1', name: 'Zestaw poranny' }]),
        orderSnapshot: {
          orderNumber: 'OL-4471',
          shippingAddress: {
            firstName: 'Anna',
            lastName: 'Nowak',
            address1: 'ul. Testowa 1',
            postcode: '00-001',
          },
          customerEmail: 'anna@example.test',
        },
      } as unknown as OrderRecord,
    ]),
  } as unknown as IOrderRecordService;

  const products = {
    getVariantsByIds: jest
      .fn()
      .mockResolvedValue([
        {
          id: 'ol_variant_1',
          productId: 'ol_product_1',
          sku: 'MUG-WHT-350',
          ean: '5901234123457',
          gtin: null,
          images: options.variantImages ?? null,
        },
      ]),
    getProductsByIds: jest
      .fn()
      .mockResolvedValue([
        {
          id: 'ol_product_1',
          name: 'Ceramic mug, matte white, 350 ml',
          images: options.productImages ?? null,
        },
      ]),
  } as unknown as IProductsService;

  const shipments = {
    findByFulfillmentWorkIds: jest.fn().mockResolvedValue(new Map()),
  } as unknown as IShipmentQueryService;

  const inventory = {
    findBinCodesByVariantIds: jest.fn().mockResolvedValue(new Map()),
  } as unknown as IInventoryQueryService;

  const users = {
    recordBenchActivity: jest.fn().mockResolvedValue(undefined),
    getDisplayNames: jest.fn().mockResolvedValue(new Map()),
  } as unknown as IUserManagementService;

  const notes = {
    getPackerVisibleForOrders: jest.fn().mockResolvedValue(new Map()),
  } as unknown as IOrderNoteService;

  const workQuery = {
    listBuyerNoteAcknowledgements: jest
      .fn()
      .mockResolvedValue(options.acknowledgements ?? []),
  } as unknown as IFulfillmentWorkQueryService;

  // #3958 - resolved from the order's source connection and delivery method.
  const routes = {
    resolve: jest.fn().mockResolvedValue(null),
  } as unknown as BenchRouteResolver;

  const channels = {
    resolveOne: jest.fn().mockResolvedValue(null),
  } as unknown as BenchChannelResolver;

  // #4394 - the company's packing rules.
  const policies = {
    resolve: jest
      .fn()
      .mockResolvedValue({ doneCheck: 'printed', afterDone: 'stay', shelf: 'hold', labelAtAcceptance: false }),
  } as unknown as BenchPackingPolicyResolver;

  const parcelClosureNotifier = {
    notifyParcelClosed: options.notifyParcelClosed ?? jest.fn().mockResolvedValue(undefined),
    relayRecordedClose: jest.fn().mockResolvedValue(undefined),
  } as unknown as IFulfillmentParcelClosureNotifier;

  const sourceAmendment = {
    reconcile:
      options.reconcile ??
      jest.fn().mockResolvedValue({ outcome: 'nothing-to-do', lines: [], cause: null, closedParcels: [] }),
    accept: jest.fn(),
  };

  const stepTicks = {
    listForWork: jest.fn().mockResolvedValue(options.ticks ?? []),
    clearForWork: jest.fn().mockResolvedValue(0),
    tick: jest.fn().mockResolvedValue(undefined),
  } as unknown as IFulfillmentStepTickService;

  return {
    stepTicks,
    service: new BenchParcelService(
      executors,
      worklist,
      verification,
      orders,
      products,
      shipments,
      inventory,
      users,
      notes,
      parcelClosureNotifier,
      workQuery,
      sourceAmendment as never,
      routes,
      channels,
      {
        resolveForVariants: jest.fn().mockResolvedValue(options.steps ?? new Map()),
      } as unknown as IPackingStepsService,
      stepTicks,
      policies,
      new BenchOrderHoldOverlay({
        getOpenHoldsForOrders: jest.fn().mockResolvedValue(options.orderHolds ?? []),
      } as never)
    ),
    sourceAmendment,
    verification,
    orders,
    worklist,
    parcelClosureNotifier,
    workQuery,
    routes,
    channels,
    policies,
  };
}

describe('BenchParcelService buyer-note acknowledgement (#3538)', () => {
  it('records the first acknowledgement as the viewer', async () => {
    const { service, verification } = harness({ buyerNoteState: 'Ring twice' });

    const result = await service.acknowledgeBuyerNote('work-1', 'packer-1');

    expect(result.outcome).toBe('acknowledged');
    expect(verification.acknowledgeBuyerNote).toHaveBeenCalledWith(
      'work-1',
      expect.any(Date),
      'packer-1'
    );
  });

  it('answers already-acknowledged on a replay, never an error', async () => {
    const { service } = harness({
      buyerNoteState: 'Ring twice',
      acknowledgeBuyerNote: jest.fn().mockResolvedValue(false),
    });

    const result = await service.acknowledgeBuyerNote('work-1', 'packer-2');

    expect(result).toMatchObject({ outcome: 'already-acknowledged', reason: null });
  });

  it('refuses when the order has no buyer note, and writes nothing', async () => {
    const { service, verification } = harness({ hasBuyerNote: false });

    const result = await service.acknowledgeBuyerNote('work-1', 'packer-1');

    expect(result).toMatchObject({ outcome: 'refused', reason: 'no-buyer-note' });
    expect(verification.acknowledgeBuyerNote).not.toHaveBeenCalled();
  });

  it('refuses to acknowledge the note of a cancelled parcel, and writes nothing (N-41)', async () => {
    const { service, verification } = harness({
      work: workView({ status: 'cancelled' }),
      buyerNoteState: 'Ring twice',
    });

    const result = await service.acknowledgeBuyerNote('work-1', 'packer-1');

    expect(result).toMatchObject({ outcome: 'refused', reason: 'work-cancelled' });
    expect(verification.acknowledgeBuyerNote).not.toHaveBeenCalled();
  });

  it('still acknowledges a note whose text is not stored', async () => {
    // `OL_STORE_PII=false`: the flag survives, the text does not.
    const { service } = harness({ hasBuyerNote: true });

    const result = await service.acknowledgeBuyerNote('work-1', 'packer-1');

    expect(result.outcome).toBe('acknowledged');
  });

  it('refuses a packer the parcel is locked against', async () => {
    const { service, verification } = harness({
      work: workView({ assignedToUserId: 'someone-else', selfServeEligible: false }),
      hasBuyerNote: true,
    });

    const result = await service.acknowledgeBuyerNote('work-1', 'packer-1');

    expect(result).toMatchObject({ outcome: 'refused', reason: 'not-claimable-by-viewer' });
    expect(verification.acknowledgeBuyerNote).not.toHaveBeenCalled();
  });
});

describe('BenchParcelService (#2418)', () => {
  describe('story D2 — a parcel that must not be packed', () => {
    it('reports a held parcel as refused, with the hold reason', async () => {
      const { service } = harness({
        work: workView({
          activeHolds: [
            { id: 'h1', reason: 'awaiting_stock', note: null, placedAt: new Date() },
          ] as never,
        }),
      });

      const parcel = await service.getParcel('work-1');

      // Heldness comes from the hold ROWS, never from `status` — nothing in the
      // tree writes `status = 'on_hold'`.
      expect(parcel.refusal).toBe('held');
      expect(parcel.holdReason).toBe('awaiting_stock');
    });

    it('reports a parcel of an order with an open ORDER hold as held, and refuses a scan', async () => {
      const { service, verification } = harness({
        orderHolds: [
          {
            id: 'oh-1',
            internalOrderId: 'ol_order_1',
            reason: 'stock-shortfall',
            note: null,
            placedAt: new Date('2026-09-04T09:20:00Z'),
          },
        ],
      });

      const parcel = await service.getParcel('work-1');
      const scan = await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1',
      });

      expect(parcel.refusal).toBe('held');
      expect(parcel.holdReason).toBe('stock-shortfall');
      expect(scan).toMatchObject({ outcome: 'refused', reason: 'not-packable' });
      expect(verification.verifyUnit).not.toHaveBeenCalled();
    });

    it('reports a cancelled parcel as refused', async () => {
      const { service } = harness({ work: workView({ status: 'cancelled' }) });
      expect((await service.getParcel('work-1')).refusal).toBe('cancelled');
    });

    /**
     * Story G4 — *"the bench and the worklist never disagree"* (#2420, `W3b-7`).
     *
     * The refusal's half of the shared table. `bench-work.service.spec.ts` reads
     * the SAME rows and asserts the colour, so the two surfaces are pinned
     * against one set of cases rather than against each other's current
     * behaviour — a row added to `bench-eligibility.fixture.ts` is asserted on
     * both sides at once.
     *
     * `expectedRefusalFor` is where the correspondence between the two answers
     * is written down, exactly once. Restating it in either spec would let the
     * two drift while both stayed green, which is the failure D2 and G4 both
     * exist to prevent.
     */
    it.each(BENCH_ELIGIBILITY_FIXTURES)(
      'story G4 — $name, read as a refusal',
      async ({ status, requestStatus, activeHoldCount, expected }) => {
        const { service } = harness({
          work: workView({
            status,
            requestStatus,
            // A REAL `HoldReason` (the union is kebab-case), so this array needs
            // no `as never` — the compiler checks the fixture rather than being
            // told to stop looking.
            activeHolds: Array.from({ length: activeHoldCount }, (_unused, index) => ({
              id: `h-${String(index)}`,
              reason: 'address-invalid' as const,
              note: null,
              placedAt: new Date('2026-09-04T09:00:00Z'),
              fromSourceChange: false,
            })),
          }),
        });

        expect((await service.getParcel('work-1')).refusal).toBe(expectedRefusalFor(expected));
      }
    );

    it('records NOTHING when a verification is attempted at a refused parcel', async () => {
      const { service, verification } = harness({ work: workView({ status: 'cancelled' }) });

      const result = await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1',
      });

      expect(result).toMatchObject({ outcome: 'refused', reason: 'not-packable' });
      expect(verification.verifyUnit).not.toHaveBeenCalled();
    });

    it('should refuse a scan from a packer excluded by a locked assignment (#3337, ADR-074)', async () => {
      const { service, verification } = harness({
        work: workView({ assignedToUserId: 'user-9', selfServeEligible: false }),
      });

      const result = await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1', // not user-9
      });

      // NOT `not-packable` - that is the held/cancelled reason, which the
      // bench renders as "take it back to the trolley". This parcel is fine;
      // it is just not this packer's any more.
      expect(result).toMatchObject({ outcome: 'refused', reason: 'not-claimable-by-viewer' });
      expect(verification.verifyUnit).not.toHaveBeenCalled();
    });

    it('should allow the ASSIGNED packer to scan a locked parcel', async () => {
      const { service, verification } = harness({
        work: workView({ assignedToUserId: 'user-1', selfServeEligible: false }),
      });
      (verification.verifyUnit as jest.Mock).mockResolvedValue({
        outcome: 'verified',
        state: state({ closedAt: null }),
      });

      const result = await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1', // is user-1
      });

      expect(result.outcome).not.toBe('refused');
      expect(verification.verifyUnit).toHaveBeenCalled();
    });

    it('should allow ANY packer when the parcel is assigned but self-serve remains eligible', async () => {
      const { service, verification } = harness({
        work: workView({ assignedToUserId: 'user-9', selfServeEligible: true }),
      });
      (verification.verifyUnit as jest.Mock).mockResolvedValue({
        outcome: 'verified',
        state: state({ closedAt: null }),
      });

      const result = await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1', // not user-9, but advisory-only
      });

      expect(result.outcome).not.toBe('refused');
      expect(verification.verifyUnit).toHaveBeenCalled();
    });

    it('should allow any packer on an unassigned parcel even with self-serve disabled', async () => {
      // selfServeEligible:false with NO assignedToUserId names no one to
      // exclude — there is nobody left to be "other than".
      const { service, verification } = harness({
        work: workView({ assignedToUserId: null, selfServeEligible: false }),
      });
      (verification.verifyUnit as jest.Mock).mockResolvedValue({
        outcome: 'verified',
        state: state({ closedAt: null }),
      });

      const result = await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1',
      });

      expect(result.outcome).not.toBe('refused');
      expect(verification.verifyUnit).toHaveBeenCalled();
    });

    it('refuses a parcel routed to a DIFFERENT executor outright, not as a refusal body', async () => {
      // A packer has no business reading another executor's parcel contents in
      // order to be told they may not pack them — so this is an error the
      // controller answers 404, not a projection with `refusal` set.
      const { service } = harness({
        work: workView({ assignedConnectionId: '99999999-9999-9999-9999-999999999999' }),
      });
      await expect(service.getParcel('work-1')).rejects.toBeInstanceOf(
        BenchParcelNotAtThisBenchError
      );
    });

    it('refuses a work the LIST would not have selected', async () => {
      const { service } = harness({ work: workView({ status: 'closed' }) });
      await expect(service.getParcel('work-1')).rejects.toBeInstanceOf(
        BenchParcelNotAtThisBenchError
      );
    });
  });

  /**
   * ADR-074 (#3336/#3337/#3341, #3361 review) — the SAME guard `verifyUnit`
   * applies, on the write `reopenParcel` performs. An excluded packer
   * reopening a locked, closed parcel would erase `packedByUserId`, the
   * record of who actually packed it — a hard assignment another packer can
   * reopen and de-attribute is not one.
   */
  describe('story D2 — reopenParcel honours the same assignment lock', () => {
    it('should refuse a reopen from a packer excluded by a locked assignment', async () => {
      const { service, verification } = harness({
        work: workView({ assignedToUserId: 'user-9', selfServeEligible: false }),
      });

      const result = await service.reopenParcel({
        workId: 'work-1',
        reopenedByUserId: 'user-1', // not user-9
      });

      expect(result).toMatchObject({ outcome: 'refused', reason: 'not-packable' });
      expect(verification.reopenParcel).not.toHaveBeenCalled();
    });

    it('should refuse an anonymous reopen of a locked parcel', async () => {
      // `reopenedByUserId: null` — `@CurrentUser()` is optional on this
      // route by design. `null` is never equal to a real assignee, so an
      // unattributed caller is excluded too (fail-closed).
      const { service, verification } = harness({
        work: workView({ assignedToUserId: 'user-9', selfServeEligible: false }),
      });

      const result = await service.reopenParcel({
        workId: 'work-1',
        reopenedByUserId: null,
      });

      expect(result).toMatchObject({ outcome: 'refused', reason: 'not-packable' });
      expect(verification.reopenParcel).not.toHaveBeenCalled();
    });

    it('should allow the ASSIGNED packer to reopen a locked parcel', async () => {
      const { service, verification } = harness({
        work: workView({ assignedToUserId: 'user-1', selfServeEligible: false }),
      });
      (verification.reopenParcel as jest.Mock).mockResolvedValue({
        outcome: 'reopened',
        state: state({ closedAt: null }),
      });

      const result = await service.reopenParcel({
        workId: 'work-1',
        reopenedByUserId: 'user-1', // is user-1
      });

      expect(result.outcome).not.toBe('refused');
      expect(verification.reopenParcel).toHaveBeenCalled();
    });

    it('should allow ANY packer to reopen when self-serve remains eligible', async () => {
      const { service, verification } = harness({
        work: workView({ assignedToUserId: 'user-9', selfServeEligible: true }),
      });
      (verification.reopenParcel as jest.Mock).mockResolvedValue({
        outcome: 'reopened',
        state: state({ closedAt: null }),
      });

      const result = await service.reopenParcel({
        workId: 'work-1',
        reopenedByUserId: 'user-1', // not user-9, but advisory-only
      });

      expect(result.outcome).not.toBe('refused');
      expect(verification.reopenParcel).toHaveBeenCalled();
    });

    it('should allow any packer to reopen an unassigned parcel even with self-serve disabled', async () => {
      const { service, verification } = harness({
        work: workView({ assignedToUserId: null, selfServeEligible: false }),
      });
      (verification.reopenParcel as jest.Mock).mockResolvedValue({
        outcome: 'reopened',
        state: state({ closedAt: null }),
      });

      const result = await service.reopenParcel({
        workId: 'work-1',
        reopenedByUserId: 'user-1',
      });

      expect(result.outcome).not.toBe('refused');
      expect(verification.reopenParcel).toHaveBeenCalled();
    });
  });

  describe('story D3 — a split order is unambiguous', () => {
    it('reports which parcel of the order this is', async () => {
      const { service } = harness({
        siblings: new Map([['ol_order_1', ['work-0', 'work-1']]]),
      });
      const parcel = await service.getParcel('work-1');
      expect(parcel.parcelIndex).toBe(2);
      expect(parcel.parcelTotal).toBe(2);
    });

    it('reads 1 of 1 rather than 1 of 0 when the siblings could not be read', async () => {
      // The work in the packer's hands exists, so the count must include it.
      const { service } = harness({ siblings: new Map() });
      const parcel = await service.getParcel('work-1');
      expect(parcel.parcelIndex).toBe(1);
      expect(parcel.parcelTotal).toBe(1);
    });
  });

  describe('bundle components (#3624)', () => {
    it('should name the bundle a component line belongs to, and leave ordinary lines unmarked', async () => {
      const { service } = harness({
        work: workView({
          lines: [
            { id: 'line-1', orderLineId: 'L1~c:ol_variant_1', productVariantId: 'ol_variant_1', totalQuantity: 1, fulfilledQuantity: 0, cancelledQuantity: 0 },
            { id: 'line-2', orderLineId: 'L2', productVariantId: 'ol_variant_2', totalQuantity: 1, fulfilledQuantity: 0, cancelledQuantity: 0 },
          ],
        } as Partial<FulfillmentWorkView>),
        bundleLines: [{ lineId: 'L1', components: [{ lineId: 'L1~c:ol_variant_1' }] }],
      });
      const parcel = await service.getParcel('work-1');
      expect(parcel.lines[0].bundle).toEqual({ lineId: 'L1', name: 'Zestaw poranny', giftSlot: false });
      expect(parcel.lines[1].bundle).toBeNull();
    });

    it('should mark the gift slot component from the frozen expansion (#3934)', async () => {
      const { service } = harness({
        work: workView({
          lines: [
            { id: 'line-1', orderLineId: 'L1~c:ol_variant_1', productVariantId: 'ol_variant_1', totalQuantity: 1, fulfilledQuantity: 0, cancelledQuantity: 0 },
          ],
        } as Partial<FulfillmentWorkView>),
        bundleLines: [
          { lineId: 'L1', components: [{ lineId: 'L1~c:ol_variant_1', giftSlot: true }] },
        ],
      });
      const parcel = await service.getParcel('work-1');
      expect(parcel.lines[0].bundle?.giftSlot).toBe(true);
    });
  });

  describe('story D4 — the projection an interruption watches', () => {
    it('carries exactly the fields it is supposed to and no others', async () => {
      // This list IS the D4 guarantee: an interruption fires when this
      // projection changes, and there is no address, email or phone anywhere
      // in it — so a buyer's address edit still cannot move any field here.
      // `totalAmount`/`currency`/`carrierName`/`dispatchByAt` are a
      // DELIBERATE reversal of #2413's original "no total, no price"
      // exclusion (#3409, epic #3401) — see the type docblock.
      // `invoicePrintedAt`/`labelPrintedAt`/`completedAt` (pack-bench completion)
      // are likewise on this allowlist deliberately — they carry no PII and
      // an interruption firing on one is exactly the guarantee this list
      // states, not a leak. `assignedToUserId` (#3415) joins them on the same
      // terms: a raw OL user id is not buyer data, and it is what lets a
      // packer who loses a claim race be told who holds the parcel now rather
      // than being refused by nobody in particular.
      const { service } = harness({});
      const parcel = await service.getParcel('work-1');

      expect(Object.keys(parcel).sort()).toEqual(
        [
          'assignedToUserId',
          'buyerName',
          // D12 (#3538) - the buyer's checkout note, read only, plus WHO read
          // it at the bench for this parcel and for its siblings. The note is a
          // deliberate new disclosure to the packer role; the three
          // acknowledgement fields carry a user id and an instant, no PII.
          'buyerNote',
          'hasBuyerNote',
          'buyerNoteAcknowledgedAt',
          'buyerNoteAcknowledgedByUserId',
          // #4340 - when OpenLinker saw the note: an instant, no PII.
          'buyerNoteAt',
          'otherParcelBuyerNoteAcknowledgements',
          'carrierName',
          // #4367, #4368, #4372, #4366: channel chips, the gift flag, who packed, the slip stamp.
          'channel',
          'channels',
          'isGiftOrder',
          'packedByName',
          'slipPrintedAt',
          'closedAt',
          'currency',
          'dispatchByAt',
          'completedAt',
          'holdReason',
          'invoicePrintedAt',
          'labelPrintedAt',
          'lines',
          // #4340 - OpenLinker's own order id, so staff can open the order from the
          // header. An internal id, not buyer data.
          'orderId',
          'orderReference',
          'packedByUserId',
          // D12 (#3531) — notes flagged "Show to packer" only, read only.
          // Never a tag, and never an unflagged note's body.
          'packerNotes',
          // #4394 - the company's packing rules: three enum values and one
          // boolean, no PII and no connection id. D4 is about buyer data, and
          // an interruption fires on `refusal`, so this joins the allowlist.
          'packingPolicy',
          'parcelIndex',
          'parcelTotal',
          'refusal',
          // #3958 - who ships the box: a processor kind, an operator-given
          // connection name and the delivery method's label. No buyer data.
          'route',
          // #3961 - what to take out of a box the shop changed; null otherwise.
          'sourceChange',
          'totalAmount',
          'version',
          'workId',
        ].sort()
      );
      expect(Object.keys(parcel.lines[0]).sort()).toEqual(
        [
          'attributes',
          'binCode',
          'bundle',
          'ean',
          'gift',
          'gtin',
          'heightMm',
          'imageUrl',
          'lengthMm',
          'name',
          // #4371: the product's packing steps with this parcel's ticks.
          'packingSteps',
          'productVariantId',
          'requiredQuantity',
          'sku',
          'verifiedQuantity',
          'weightGrams',
          'widthMm',
          'workLineId',
        ].sort()
      );
    });

    it('projects the buyer note verbatim, and null for every state without text (#3538)', async () => {
      const withText = await harness({ buyerNoteState: 'No receipt in the box' }).service.getParcel('work-1');
      const assertedNone = await harness({ buyerNoteState: null }).service.getParcel('work-1');
      const unknown = await harness({}).service.getParcel('work-1');

      expect(withText.buyerNote).toBe('No receipt in the box');
      expect(assertedNone.buyerNote).toBeNull();
      expect(unknown.buyerNote).toBeNull();
    });

    it('projects when the buyer note last changed as an ISO instant, and null when never recorded', async () => {
      const recorded = await harness({
        buyerNoteState: 'Ring twice',
        buyerNoteChangedAt: new Date('2026-12-01T12:52:00Z'),
      }).service.getParcel('work-1');
      const never = await harness({ buyerNoteState: 'Ring twice' }).service.getParcel('work-1');

      expect(recorded.buyerNoteAt).toBe('2026-12-01T12:52:00.000Z');
      expect(never.buyerNoteAt).toBeNull();
    });

    it('tells the parcel a note exists even when its text is not stored (B-12)', async () => {
      const notStored = await harness({ hasBuyerNote: true }).service.getParcel('work-1');
      const none = await harness({ buyerNoteState: null, hasBuyerNote: false }).service.getParcel('work-1');

      expect(notStored.buyerNote).toBeNull();
      expect(notStored.hasBuyerNote).toBe(true);
      expect(none.hasBuyerNote).toBe(false);
    });

    it('reports this parcel and its siblings acknowledgements separately (#3538)', async () => {
      const { service } = harness({
        work: workView({ id: 'work-2' }),
        siblings: new Map([['ol_order_1', ['work-1', 'work-2']]]),
        buyerNoteState: 'Ring twice',
        acknowledgements: [
          { workId: 'work-1', acknowledgedAt: new Date('2026-10-01T09:00:00Z'), acknowledgedByUserId: 'packer-1' },
          { workId: 'work-2', acknowledgedAt: new Date('2026-10-01T10:00:00Z'), acknowledgedByUserId: 'packer-2' },
        ],
      });

      const parcel = await service.getParcel('work-2');

      expect(parcel.buyerNoteAcknowledgedAt).toBe('2026-10-01T10:00:00.000Z');
      expect(parcel.buyerNoteAcknowledgedByUserId).toBe('packer-2');
      expect(parcel.otherParcelBuyerNoteAcknowledgements).toEqual([
        {
          workId: 'work-1',
          parcelIndex: 1,
          acknowledgedAt: '2026-10-01T09:00:00.000Z',
          acknowledgedByUserId: 'packer-1',
        },
      ]);
    });

    it('reports an unacknowledged parcel with null markers (#3538)', async () => {
      const parcel = await harness({}).service.getParcel('work-1');

      expect(parcel.buyerNoteAcknowledgedAt).toBeNull();
      expect(parcel.buyerNoteAcknowledgedByUserId).toBeNull();
      expect(parcel.otherParcelBuyerNoteAcknowledgements).toEqual([]);
    });

    it('takes the buyer NAME from the snapshot and nothing else from it', async () => {
      const { service } = harness({});
      const parcel = await service.getParcel('work-1');
      expect(parcel.buyerName).toBe('Anna Nowak');
      expect(parcel.orderReference).toBe('OL-4471');
      expect(JSON.stringify(parcel)).not.toContain('Testowa');
      expect(JSON.stringify(parcel)).not.toContain('anna@example.test');
    });

    it("uses the variant's own picture when it has one (#3586)", async () => {
      const { service } = harness({
        variantImages: ['https://shop.test/red.jpg'],
        productImages: ['https://shop.test/p.jpg'],
      });
      const line = (await service.getParcel('work-1')).lines[0];
      expect(line.imageUrl).toBe('/products/variants/ol_variant_1/images/0');
    });

    it("falls back to the product's picture when the variant has none (#3586)", async () => {
      const { service } = harness({ productImages: ['https://shop.test/p.jpg'] });
      const line = (await service.getParcel('work-1')).lines[0];
      expect(line.imageUrl).toBe('/products/ol_product_1/images/0');
    });

    it('describes the line from the catalogue so a packer can match the shelf label', async () => {
      const { service } = harness({});
      const line = (await service.getParcel('work-1')).lines[0];
      expect(line).toMatchObject({
        name: 'Ceramic mug, matte white, 350 ml',
        sku: 'MUG-WHT-350',
        ean: '5901234123457',
        requiredQuantity: 2,
        verifiedQuantity: 1,
      });
    });

    // #4531 - a no-catalogue line has only what the marketplace sent.
    const lineOn = (productVariantId: string): FulfillmentWorkView =>
      workView({
        lines: [
          {
            id: 'line-1',
            orderLineId: 'ol_line_1',
            productVariantId,
            totalQuantity: 2,
            fulfilledQuantity: 0,
            cancelledQuantity: 0,
          },
        ] as FulfillmentWorkView['lines'],
      });
    const marketplaceItem = [{ id: 'ol_line_1', name: 'Marketplace mug', sku: 'OFFER-SKU-9' }];

    it('describes an unmatched line from the order item the marketplace sent', async () => {
      const { service } = harness({
        work: lineOn('unmatched:conn-1:offer-9'),
        orderItems: marketplaceItem,
      });
      const line = (await service.getParcel('work-1')).lines[0];
      expect(line).toMatchObject({ name: 'Marketplace mug', sku: 'OFFER-SKU-9' });
    });

    it('still answers null for a matched variant missing from the catalogue', async () => {
      const { service } = harness({ work: lineOn('ol_variant_gone'), orderItems: marketplaceItem });
      const line = (await service.getParcel('work-1')).lines[0];
      expect(line).toMatchObject({ name: null, sku: null });
    });
  });

  /**
   * Story G2 — the order still has one answer (#2890 F2).
   *
   * The per-order behaviour (first-writer-wins across a split, the real
   * `order_records` row) is proved end to end in `bench-surface-g.int-spec.ts`,
   * against real Postgres and through the HTTP route. What is proved HERE is the
   * decision this service makes: WHICH verification outcomes trigger the write,
   * and that its failure cannot cost the packer a pack that happened.
   */
  describe('story G2 — the order-grain packed fact follows from the close', () => {
    /** A verification that closes the parcel — the state carries `closedAt`. */
    const closingVerification = (over: Partial<ParcelVerificationState> = {}) =>
      jest.fn().mockResolvedValue({
        outcome: 'verified',
        state: state({
          closedAt: new Date('2026-09-04T10:00:00Z'),
          packedByUserId: 'user-1',
          ...over,
        }),
      });

    it('writes the order-grain fact when this verification closed the parcel', async () => {
      const { service, verification, orders } = harness({});
      (verification.verifyUnit as jest.Mock).mockImplementation(closingVerification());

      await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1',
      });

      // The ORDER id, never the work id — the fact is the order's.
      expect(orders.markPacked).toHaveBeenCalledWith('ol_order_1', 'user-1');
    });

    it('writes NOTHING when the verification did not close the parcel', async () => {
      // The common case: a unit into a two-unit line. An order marked packed on
      // the first scan of a five-item box is worse than one never marked.
      //
      // This ALSO covers the loser of a close race, which is the same shape
      // rather than a second one: `claimParcelClose` is guarded
      // `WHERE parcelClosedAt IS NULL`, so the loser's `closedWork` stays the
      // pre-close row and its `closedAt` is null exactly as here. It is not
      // given its own `it` — the production condition reads only `closedAt`, so
      // no implementation could pass one and fail the other, and a second name
      // over one assertion reads as coverage that does not exist.
      const { service, verification, orders } = harness({});
      (verification.verifyUnit as jest.Mock).mockResolvedValue({
        outcome: 'verified',
        state: state({ closedAt: null }),
      });

      await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1',
      });

      expect(orders.markPacked).not.toHaveBeenCalled();
    });

    it('writes NOTHING for a closed parcel that records no packer', async () => {
      // The state `CHK_fulfillment_works_closed_parcel_actor` forbids. The
      // actor is sourced from the recorded close, so if a row ever reads closed
      // with no packer this writes nothing rather than inventing an attribution
      // from the request — the order-grain fact must never name someone the
      // per-work fact does not.
      const { service, verification, orders } = harness({});
      (verification.verifyUnit as jest.Mock).mockResolvedValue({
        outcome: 'verified',
        state: state({ closedAt: new Date('2026-09-04T10:00:00Z'), packedByUserId: null }),
      });

      await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1',
      });

      expect(orders.markPacked).not.toHaveBeenCalled();
    });

    it('writes NOTHING for a deduplicated gesture', async () => {
      const { service, verification, orders } = harness({});
      (verification.verifyUnit as jest.Mock).mockResolvedValue({
        outcome: 'deduplicated',
        state: state({ closedAt: new Date('2026-09-04T10:00:00Z') }),
      });

      await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1',
      });

      expect(orders.markPacked).not.toHaveBeenCalled();
    });

    it('still reports the pack when the order-grain write fails', async () => {
      // Best-effort, and never able to fail the pack. The close already
      // COMMITTED in the fulfilment context's own transaction, there is no
      // retry ladder on a synchronous request, and the packer's retry carries
      // the same gesture id and would refuse `parcel-closed` — so propagating
      // would report a failed pack for a box that is physically finished and
      // re-drive nothing.
      const markPacked = jest.fn().mockRejectedValue(new Error('order record vanished'));
      const { service, verification } = harness({ markPacked });
      (verification.verifyUnit as jest.Mock).mockImplementation(closingVerification());
      // A close re-reads the state after notifying the channel (#3525), so the
      // re-read must see the box closed too.
      (verification.getState as jest.Mock).mockResolvedValue(
        state({ closedAt: new Date('2026-09-04T10:00:00Z'), packedByUserId: 'user-1' })
      );

      const result = await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1',
      });

      expect(markPacked).toHaveBeenCalled();
      expect(result.outcome).toBe('verified');
      expect(result.parcel.closedAt).not.toBeNull();
    });
  });

  /**
   * #3525 — the bench's automatic close is one of the two paths that never
   * reported fulfilment progress or notified the order's channel. This block
   * covers the OTHER path — the desktop worklist's manual `close` action —
   * against `FulfillmentWorkController`'s own spec.
   */
  describe('#3525 — closing the parcel notifies the channel', () => {
    it('notifies the channel with the CLOSING instant when this verification closed the parcel', async () => {
      const closedAt = new Date('2026-09-04T10:00:00Z');
      const { service, verification, parcelClosureNotifier } = harness({});
      (verification.verifyUnit as jest.Mock).mockResolvedValue({
        outcome: 'verified',
        state: state({ closedAt, packedByUserId: 'user-1' }),
      });

      await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1',
      });

      // The default fixture's `assignedConnectionId` is `EXECUTOR_ID` —
      // `loadBenchWork` refuses any work not assigned to one of this
      // bench's own packing executors, so it is always non-null here.
      expect(parcelClosureNotifier.notifyParcelClosed).toHaveBeenCalledWith({
        workId: 'work-1',
        connectionId: EXECUTOR_ID,
        closedAt,
      });
    });

    it('should answer with the post-notify token when the notify moved the version after the close', async () => {
      // The notify's dispatch-relay claim bumps `version` after the close
      // returned its state. Answering with the close's own token would make
      // the packer's very next reopen bounce as stale.
      const closedAt = new Date('2026-09-04T10:00:00Z');
      const { service, verification } = harness({});
      (verification.verifyUnit as jest.Mock).mockResolvedValue({
        outcome: 'verified',
        state: state({ closedAt, packedByUserId: 'user-1', version: 5 }),
      });
      (verification.getState as jest.Mock).mockResolvedValue(
        state({ closedAt, packedByUserId: 'user-1', version: 6 })
      );

      const result = await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1',
      });

      expect(verification.getState).toHaveBeenCalledWith('work-1');
      expect(result.parcel.version).toBe(6);
      expect(result.parcel.closedAt).not.toBeNull();
    });

    it('notifies NOTHING when the verification did not close the parcel', async () => {
      const { service, verification, parcelClosureNotifier } = harness({});
      (verification.verifyUnit as jest.Mock).mockResolvedValue({
        outcome: 'verified',
        state: state({ closedAt: null }),
      });

      await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1',
      });

      expect(parcelClosureNotifier.notifyParcelClosed).not.toHaveBeenCalled();
    });

    it('notifies NOTHING for a deduplicated gesture', async () => {
      const { service, verification, parcelClosureNotifier } = harness({});
      (verification.verifyUnit as jest.Mock).mockResolvedValue({
        outcome: 'deduplicated',
        state: state({ closedAt: new Date('2026-09-04T10:00:00Z') }),
      });

      await service.verifyUnit({
        workId: 'work-1',
        workLineId: 'line-1',
        gestureId: 'g1',
        verifiedByUserId: 'user-1',
      });

      expect(parcelClosureNotifier.notifyParcelClosed).not.toHaveBeenCalled();
    });
  });

  describe('#3411 — recent activity', () => {
    it('projects a plain verification into one "verified" entry with the product name', async () => {
      const { service, verification } = harness({});
      (verification.listVerifications as jest.Mock).mockResolvedValue([
        {
          workLineId: 'line-1',
          verifiedByUserId: 'user-1',
          verifiedAt: new Date('2026-09-01T14:36:00Z'),
          voidedAt: null,
          voidedByUserId: null,
        },
      ]);

      const entries = await service.listActivity('work-1');

      expect(entries).toEqual([
        {
          workLineId: 'line-1',
          name: 'Ceramic mug, matte white, 350 ml',
          kind: 'verified',
          at: '2026-09-01T14:36:00.000Z',
          byUserId: 'user-1',
        },
      ]);
    });

    it('splits a voided row into two entries, newest first', async () => {
      const { service, verification } = harness({});
      (verification.listVerifications as jest.Mock).mockResolvedValue([
        {
          workLineId: 'line-1',
          verifiedByUserId: 'user-1',
          verifiedAt: new Date('2026-09-01T14:36:00Z'),
          voidedAt: new Date('2026-09-01T14:37:00Z'),
          voidedByUserId: 'user-1',
        },
      ]);

      const entries = await service.listActivity('work-1');

      expect(entries.map((e) => e.kind)).toEqual(['undone', 'verified']);
      expect(entries[0].at).toBe('2026-09-01T14:37:00.000Z');
      expect(entries[1].at).toBe('2026-09-01T14:36:00.000Z');
    });
  });

  describe('#3412 — claim this parcel', () => {
    it('claims an UNASSIGNED parcel through the guarded transition, not the open write', async () => {
      const { service, worklist } = harness({});

      const result = await service.claimParcel('work-1', 'user-1');

      expect(result.outcome).toBe('claimed');
      expect(worklist.claimAssignment).toHaveBeenCalledWith('work-1', 'user-1');
      // The open write is what let two packers both be told they got it.
      expect(worklist.updateAssignment).not.toHaveBeenCalled();
    });

    it('refuses the LOSER of a race, and names who actually holds it now', async () => {
      // Both packers tapped a parcel neither had. Before this, both writes
      // landed and both answered "claimed", and the loser walked off with a
      // box somebody else was already packing.
      const winner = workView({ assignedToUserId: 'user-2', version: 5 });
      const { service } = harness({
        claimAssignment: jest.fn().mockResolvedValue({ claimed: false, work: winner }),
      });

      const result = await service.claimParcel('work-1', 'user-1');

      expect(result).toMatchObject({
        outcome: 'refused',
        reason: 'claimed-by-someone-else',
      });
      // The FRESH row, so the refusal can say who holds it - a refusal naming
      // nobody sends the packer to a supervisor for a race they can retry past.
      expect(result.parcel.assignedToUserId).toBe('user-2');
    });

    it('still takes the OPEN write for an already-assigned parcel, so a reclaim is not refused', async () => {
      // ADR-074 is advisory: reclaiming your own parcel, and a supervisor's
      // reassignment, both live here. Routing them through the guarded claim
      // would refuse both as "somebody else has it".
      const { service, worklist } = harness({
        work: workView({ assignedToUserId: 'user-1', selfServeEligible: true }),
      });

      const result = await service.claimParcel('work-1', 'user-1');

      expect(result.outcome).toBe('claimed');
      expect(worklist.updateAssignment).toHaveBeenCalledWith({
        workId: 'work-1',
        assignedToUserId: 'user-1',
      });
      expect(worklist.claimAssignment).not.toHaveBeenCalled();
    });

    it('refuses `not-claimable` when the parcel is locked to a different packer', async () => {
      const { service, worklist } = harness({
        work: workView({ assignedToUserId: 'user-2', selfServeEligible: false }),
      });

      const result = await service.claimParcel('work-1', 'user-1');

      expect(result).toMatchObject({ outcome: 'refused', reason: 'not-claimable' });
      expect(worklist.updateAssignment).not.toHaveBeenCalled();
      // `not-claimable` and `claimed-by-someone-else` must not blur: this one
      // is a standing fact about who the parcel is for, the other a race.
      expect(worklist.claimAssignment).not.toHaveBeenCalled();
    });

    it('refuses a held parcel with the SAME reason the list would colour it', async () => {
      const { service, worklist } = harness({
        work: workView({
          activeHolds: [
            { id: 'h1', reason: 'awaiting_stock', note: null, placedAt: new Date() },
          ] as never,
        }),
      });

      const result = await service.claimParcel('work-1', 'user-1');

      expect(result).toMatchObject({ outcome: 'refused', reason: 'held' });
      expect(worklist.updateAssignment).not.toHaveBeenCalled();
    });
  });

  describe('pack-bench completion — complete this parcel', () => {
    it('claims the completion and re-projects the FRESH work, never the stale one', async () => {
      const closedWork = workView({ parcelClosedAt: new Date(), version: 4 });
      const freshWork = workView({
        parcelClosedAt: closedWork.parcelClosedAt,
        version: 5,
        completedAt: new Date(),
        completedByUserId: 'user-1',
      });
      const { service, verification, worklist } = harness({
        work: closedWork,
        complete: jest.fn().mockResolvedValue({ outcome: 'completed' }),
      });
      // `loadBenchWork` reads `worklist.get` once for the initial load and
      // AGAIN after a successful claim — the second call must answer with the
      // freshly-written row, matching `claimParcel`'s own re-fetch discipline.
      (worklist.get as jest.Mock).mockResolvedValueOnce(closedWork).mockResolvedValueOnce(freshWork);

      const result = await service.completeParcel({
        workId: 'work-1',
        completedByUserId: 'user-1',
        expectedVersion: 4,
      });

      expect(result.outcome).toBe('completed');
      expect(result.reason).toBeNull();
      expect(result.parcel.completedAt).toBe(freshWork.completedAt?.toISOString());
      expect(verification.complete).toHaveBeenCalledWith({
        workId: 'work-1',
        completedByUserId: 'user-1',
        expectedVersion: 4,
      });
    });

    it('refuses `not-claimable-by-viewer` under the SAME ADR-074 lock a scan enforces', async () => {
      const { service, verification } = harness({
        work: workView({
          parcelClosedAt: new Date(),
          assignedToUserId: 'user-2',
          selfServeEligible: false,
        }),
      });

      const result = await service.completeParcel({
        workId: 'work-1',
        completedByUserId: 'user-1',
        expectedVersion: 4,
      });

      expect(result).toMatchObject({ outcome: 'refused', reason: 'not-claimable-by-viewer' });
      expect(verification.complete).not.toHaveBeenCalled();
    });

    it('surfaces a core refusal verbatim, re-projecting the ORIGINAL work (nothing was written)', async () => {
      const { service } = harness({
        work: workView({ parcelClosedAt: null, version: 4 }),
        complete: jest.fn().mockResolvedValue({ outcome: 'refused', reason: 'not-closed' }),
      });

      const result = await service.completeParcel({
        workId: 'work-1',
        completedByUserId: 'user-1',
        expectedVersion: 4,
      });

      expect(result).toMatchObject({ outcome: 'refused', reason: 'not-closed' });
      expect(result.parcel.completedAt).toBeNull();
    });
  });

  describe('#3415 — take a completion back without unpacking the box', () => {
    it('clears the completion, keeps the box closed, and re-projects the FRESH work', async () => {
      // The whole point: `parcelClosedAt` survives, so no scan is re-done.
      const closedAt = new Date();
      const completedWork = workView({
        parcelClosedAt: closedAt,
        version: 5,
        completedAt: new Date(),
        completedByUserId: 'user-1',
      });
      const freshWork = workView({
        parcelClosedAt: closedAt,
        version: 6,
        completedAt: null,
        completedByUserId: null,
      });
      const { service, verification, worklist } = harness({ work: completedWork });
      (worklist.get as jest.Mock)
        .mockResolvedValueOnce(completedWork)
        .mockResolvedValueOnce(freshWork);
      (verification.getState as jest.Mock).mockResolvedValue(state({ closedAt }));

      const result = await service.undoCompletion({
        workId: 'work-1',
        undoneByUserId: 'user-1',
        expectedVersion: 5,
      });

      expect(result.outcome).toBe('undone');
      expect(result.reason).toBeNull();
      expect(result.parcel.completedAt).toBeNull();
      // The box stays closed and no scan is re-done. Asserted two ways
      // because this is the whole difference from a reopen: the projected
      // state still carries the close, and nothing reopened it.
      expect(result.parcel.closedAt).toBe(closedAt.toISOString());
      expect(verification.reopenParcel).not.toHaveBeenCalled();
      expect(verification.undoCompletion).toHaveBeenCalledWith({
        workId: 'work-1',
        expectedVersion: 5,
      });
    });

    it('refuses under the SAME ADR-074 lock completing it enforces', async () => {
      // If these two ever disagreed, a packer locked out of FINISHING a box
      // could still un-finish one, which takes a parcel back off a shelf
      // somebody else is about to ship.
      const { service, verification } = harness({
        work: workView({
          parcelClosedAt: new Date(),
          completedAt: new Date(),
          assignedToUserId: 'user-2',
          selfServeEligible: false,
        }),
      });

      const result = await service.undoCompletion({
        workId: 'work-1',
        undoneByUserId: 'user-1',
        expectedVersion: 5,
      });

      expect(result).toMatchObject({ outcome: 'refused', reason: 'not-claimable-by-viewer' });
      expect(verification.undoCompletion).not.toHaveBeenCalled();
    });

    it('surfaces a core refusal verbatim, re-projecting the ORIGINAL work', async () => {
      const completedAt = new Date();
      const { service } = harness({
        work: workView({ parcelClosedAt: new Date(), completedAt, version: 5 }),
        undoCompletion: jest
          .fn()
          .mockResolvedValue({ outcome: 'refused', reason: 'version-conflict' }),
      });

      const result = await service.undoCompletion({
        workId: 'work-1',
        undoneByUserId: 'user-1',
        expectedVersion: 4,
      });

      expect(result).toMatchObject({ outcome: 'refused', reason: 'version-conflict' });
      // Nothing was written, so the completion the caller tried to take back
      // is still there - the projection must not pretend otherwise.
      expect(result.parcel.completedAt).toBe(completedAt.toISOString());
    });
  });

  describe('#3405 — undo the most recent scan', () => {
    it('passes the actor through and re-projects the returned state', async () => {
      const { service, verification } = harness({});
      (verification.voidLastVerification as jest.Mock).mockResolvedValue({
        outcome: 'voided',
        workLineId: 'line-1',
        state: state({ closedAt: null }),
      });

      const result = await service.undoLastScan({ workId: 'work-1', actorUserId: 'user-1' });

      expect(verification.voidLastVerification).toHaveBeenCalledWith({
        workId: 'work-1',
        actorUserId: 'user-1',
      });
      expect(result).toMatchObject({ outcome: 'voided', workLineId: 'line-1' });
    });

    it('carries a refusal through with a null workLineId', async () => {
      const { service, verification } = harness({});
      (verification.voidLastVerification as jest.Mock).mockResolvedValue({
        outcome: 'refused',
        reason: 'nothing-to-undo',
        state: state(),
      });

      const result = await service.undoLastScan({ workId: 'work-1', actorUserId: 'user-1' });

      expect(result).toMatchObject({
        outcome: 'refused',
        reason: 'nothing-to-undo',
        workLineId: null,
      });
    });

    it('should refuse an undo from a packer excluded by a locked assignment (#3435 review)', async () => {
      const { service, verification } = harness({
        work: workView({ assignedToUserId: 'user-9', selfServeEligible: false }),
      });

      const result = await service.undoLastScan({ workId: 'work-1', actorUserId: 'user-1' }); // not user-9

      expect(result).toMatchObject({
        outcome: 'refused',
        reason: 'not-packable',
        workLineId: null,
      });
      expect(verification.voidLastVerification).not.toHaveBeenCalled();
    });

    it('should allow the ASSIGNED packer to undo a scan on a locked parcel', async () => {
      const { service, verification } = harness({
        work: workView({ assignedToUserId: 'user-1', selfServeEligible: false }),
      });
      (verification.voidLastVerification as jest.Mock).mockResolvedValue({
        outcome: 'voided',
        workLineId: 'line-1',
        state: state({ closedAt: null }),
      });

      const result = await service.undoLastScan({ workId: 'work-1', actorUserId: 'user-1' }); // is user-1

      expect(result.outcome).not.toBe('refused');
      expect(verification.voidLastVerification).toHaveBeenCalled();
    });
  });

  describe('#3961 - the packer took the surplus out', () => {
    const heldWork = (): FulfillmentWorkView =>
      workView({
        activeHolds: [{ fromSourceChange: true } as FulfillmentWorkView['activeHolds'][number]],
      });
    const orderAsking = (quantity: number): OrderRecord =>
      ({
        internalOrderId: 'ol_order_1',
        orderItems: [{ id: 'ol_line_1', quantity }],
        physicalItems: [{ id: 'ol_line_1', quantity }],
        bundleLines: [],
        shippingNotice: {},
        orderSnapshot: {},
      }) as unknown as OrderRecord;

    it('should void the line down to what the order now asks for, re-check, and relay a box that closed', async () => {
      const closedAt = new Date('2026-11-09T10:00:00Z');
      const reconcile = jest.fn().mockResolvedValue({
        outcome: 'applied',
        lines: [],
        cause: null,
        closedParcels: [{ workId: 'work-1', closedAt }],
      });
      const { service, verification, orders, parcelClosureNotifier } = harness({ work: heldWork(), reconcile });
      (orders.findByIds as jest.Mock).mockResolvedValue([orderAsking(1)]);

      const result = await service.confirmSourceChangeTakenOut({
        workId: 'work-1',
        workLineId: 'line-1',
        actorUserId: 'user-1',
      });

      expect(result.outcome).toBe('taken-out');
      expect(verification.voidSurplusOnLine).toHaveBeenCalledWith({
        workId: 'work-1',
        workLineId: 'line-1',
        keep: 1,
        actorUserId: 'user-1',
      });
      expect(reconcile).toHaveBeenCalledWith({ internalOrderId: 'ol_order_1' });
      expect(parcelClosureNotifier.relayRecordedClose).toHaveBeenCalledWith('work-1');
    });

    it('should refuse a box that is no longer held for a shop change, and write nothing', async () => {
      const { service, verification, sourceAmendment } = harness({});

      const result = await service.confirmSourceChangeTakenOut({
        workId: 'work-1',
        workLineId: 'line-1',
        actorUserId: 'user-1',
      });

      expect(result).toMatchObject({ outcome: 'refused', reason: 'not-held-for-source-change' });
      expect(verification.voidSurplusOnLine).not.toHaveBeenCalled();
      expect(sourceAmendment.reconcile).not.toHaveBeenCalled();
    });

    it('should refuse a line that is not in this box', async () => {
      const { service, verification } = harness({ work: heldWork() });

      const result = await service.confirmSourceChangeTakenOut({
        workId: 'work-1',
        workLineId: 'line-elsewhere',
        actorUserId: 'user-1',
      });

      expect(result).toMatchObject({ outcome: 'refused', reason: 'no-such-line' });
      expect(verification.voidSurplusOnLine).not.toHaveBeenCalled();
    });
  });
});

describe('BenchParcelService route (#3958)', () => {
  it('should carry the resolver answer when the parcel is opened', async () => {
    const { service, routes } = harness({});
    const route = {
      processorKind: 'ol_managed_carrier' as const,
      processorName: 'InPost',
      fromRule: true,
      processorAvailable: true,
      methodLabel: 'InPost Paczkomat',
    };
    (routes.resolve as jest.Mock).mockResolvedValueOnce(route);

    const parcel = await service.getParcel('work-1');

    expect(parcel.route).toEqual(route);
  });

  it('should ask for the route from the order record when one exists', async () => {
    const { service, routes } = harness({});

    await service.getParcel('work-1');

    // The harness order is a plain object, so both getters read `undefined`
    // and must arrive as a plain "no delivery method", never `undefined`.
    expect(routes.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ sourceDeliveryMethodId: null, methodLabel: null })
    );
  });

  it('should report no route when the resolver cannot answer', async () => {
    const { service } = harness({});

    const parcel = await service.getParcel('work-1');

    expect(parcel.route).toBeNull();
  });
});

describe('BenchParcelService packing policy (#4394)', () => {
  it('should carry the resolver answer when the parcel is opened', async () => {
    const { service, policies } = harness({});
    const policy = { doneCheck: 'none', afterDone: 'nextFree', shelf: 'report', labelAtAcceptance: true };
    (policies.resolve as jest.Mock).mockResolvedValueOnce(policy);

    const parcel = await service.getParcel('work-1');

    expect(parcel.packingPolicy).toEqual(policy);
  });

  it('should ask for the policy by work id and holder connection', async () => {
    const { service, policies } = harness({});

    await service.getParcel('work-1');

    expect(policies.resolve).toHaveBeenCalledWith('work-1', expect.anything());
  });
});

describe('BenchParcelService packing steps (#4371)', () => {
  const steps = new Map([['ol_variant_1', [{ text: 'Wrap in foil' }, { text: 'Fragile sticker' }]]]);
  const scan = {
    workId: 'work-1',
    workLineId: 'line-1',
    gestureId: 'g-1',
    verifiedByUserId: 'packer-1',
  };

  it('should refuse a scan with steps-pending when a step is not ticked', async () => {
    const { service, verification } = harness({
      steps,
      ticks: [{ workLineId: 'line-1', stepIndex: 0, stepText: 'Wrap in foil' }],
    });

    const result = await service.verifyUnit(scan);

    expect(result.outcome).toBe('refused');
    expect(result.reason).toBe('steps-pending');
    expect(verification.verifyUnit).not.toHaveBeenCalled();
  });

  it('should not block a scan when the line carries no steps', async () => {
    const { service, verification } = harness({});
    (verification.verifyUnit as jest.Mock).mockResolvedValue({ outcome: 'verified', state: state() });

    await service.verifyUnit(scan).catch(() => undefined);

    expect(verification.verifyUnit).toHaveBeenCalled();
  });

  it('should not block a scan when every step is ticked', async () => {
    const { service, verification } = harness({
      steps,
      ticks: [
        { workLineId: 'line-1', stepIndex: 0, stepText: 'Wrap in foil' },
        { workLineId: 'line-1', stepIndex: 1, stepText: 'Fragile sticker' },
      ],
    });
    (verification.verifyUnit as jest.Mock).mockResolvedValue({ outcome: 'verified', state: state() });

    await service.verifyUnit(scan).catch(() => undefined);

    expect(verification.verifyUnit).toHaveBeenCalled();
  });

  it('should refuse a scan with steps-pending when the office rewrote a ticked step', async () => {
    const { service, verification } = harness({
      steps: new Map([['ol_variant_1', [{ text: 'Fragile sticker' }, { text: 'Gift wrap' }]]]),
      ticks: [
        { workLineId: 'line-1', stepIndex: 0, stepText: 'Wrap in foil' },
        { workLineId: 'line-1', stepIndex: 1, stepText: 'Fragile sticker' },
      ],
    });

    const result = await service.verifyUnit(scan);

    expect(result.reason).toBe('steps-pending');
    expect(verification.verifyUnit).not.toHaveBeenCalled();
  });

  it('should record a tick as the viewer when the step exists', async () => {
    const { service, stepTicks } = harness({ steps });

    await service.tickPackingStep({ workId: 'work-1', workLineId: 'line-1', stepIndex: 1, viewerId: 'packer-1' });

    expect(stepTicks.tick).toHaveBeenCalledWith(
      expect.objectContaining({
        workId: 'work-1',
        workLineId: 'line-1',
        stepIndex: 1,
        stepText: 'Fragile sticker',
        userId: 'packer-1',
      })
    );
  });

  it('should refuse a tick for a step that does not exist', async () => {
    const { service, stepTicks } = harness({ steps });

    await expect(
      service.tickPackingStep({ workId: 'work-1', workLineId: 'line-1', stepIndex: 2, viewerId: 'packer-1' })
    ).rejects.toMatchObject({ reason: 'no-such-step' });
    expect(stepTicks.tick).not.toHaveBeenCalled();
  });

  it('should refuse a tick on a closed parcel', async () => {
    const { service, verification } = harness({ steps });
    (verification.getState as jest.Mock).mockResolvedValue(state({ closedAt: new Date() }));

    await expect(
      service.tickPackingStep({ workId: 'work-1', workLineId: 'line-1', stepIndex: 0, viewerId: 'packer-1' })
    ).rejects.toBeInstanceOf(BenchStepRefusedError);
  });
});
