/**
 * Bench Parcel Service (#2418, `W3b-5`, spec §§ 2.4–2.5)
 *
 * Opening one box, verifying units into it, and reopening it when it was shut by
 * mistake. Implements {@link IBenchParcelService}.
 *
 * ## Why this lives in `apps/api` rather than in the fulfilment context
 *
 * The same reason #2416's list does. The parcel needs the ORDER's reference and
 * buyer name and the CATALOGUE's product names and barcodes;
 * `libs/core/src/fulfillment` is a registered zero-sibling-edge leaf whose
 * no-injection invariant (ADR-053) forbids it reading either. The join happens
 * here, over published `I*Service` interfaces and never a `*RepositoryPort`.
 * **This adds no core cross-context edge and spends no allow-list entry.**
 *
 * ## Story D2 — one eligibility rule, four shared halves
 *
 * A refusal here reads exactly what the list reads:
 * `BENCH_WORK_STATUSES` / `BENCH_WORK_REQUEST_STATUSES` and
 * `deriveBenchWorkState` (`bench-work-eligibility.ts`), plus
 * `BenchExecutorResolver` for *"assigned to OpenLinker's own packing
 * executor"*, plus — since #3341 — `isClaimableByViewer` for the ADR-074
 * pre-assignment axis. Nothing about eligibility is spelled twice, which is
 * what makes *"the two can never disagree"* structural rather than a promise.
 *
 * A work that is not this bench's at all answers **404** rather than a refusal:
 * a packer has no business reading another executor's parcel contents in order
 * to be told they may not pack them.
 *
 * ## Story D4 — the interrupt cannot fire on an address edit
 *
 * The surface polls this read while a parcel is open and interrupts when
 * `refusal` becomes non-null. The projection carries no address, no email and
 * no phone (see `BenchParcelView` — `totalAmount`/`currency`/`carrierName`/
 * `dispatchByAt` are a deliberate #3409 reversal, not part of this
 * guarantee), so a change to any of the three still-excluded fields is
 * invisible here and cannot produce a diff. That is the guarantee, and it is
 * a property of the field list rather than of a comparison somebody wrote
 * carefully.
 *
 * @module apps/api/src/bench/application/services
 * @implements {IBenchParcelService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  FULFILLMENT_STEP_TICK_SERVICE_TOKEN,
  type IFulfillmentStepTickService,
} from '@openlinker/core/fulfillment';
import { isUnmatchedProductId } from '@openlinker/core/identifier-mapping';
import { PACKING_STEPS_SERVICE_TOKEN, type IPackingStepsService } from '@openlinker/core/products';
import { Logger } from '@openlinker/shared/logging';
import {
  FULFILLMENT_VERIFICATION_SERVICE_TOKEN,
  FULFILLMENT_WORKLIST_SERVICE_TOKEN,
  FULFILLMENT_WORK_QUERY_SERVICE_TOKEN,
  type FulfillmentWorkView,
  type IFulfillmentVerificationService,
  type IFulfillmentWorkQueryService,
  type IFulfillmentWorklistService,
  type ParcelVerificationState,
} from '@openlinker/core/fulfillment';
import {
  ORDER_RECORD_SERVICE_TOKEN,
  OrderRecordNotFoundException,
  IOrderRecordService,
  ORDER_NOTE_SERVICE_TOKEN,
  ORDER_SOURCE_AMENDMENT_EFFECTS_SERVICE_TOKEN,
  type IOrderNoteService,
  type IOrderSourceAmendmentEffectsService,
  type OrderRecord,
} from '@openlinker/core/orders';
import {
  INVENTORY_QUERY_SERVICE_TOKEN,
  type IInventoryQueryService,
} from '@openlinker/core/inventory';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import {
  USER_MANAGEMENT_SERVICE_TOKEN,
  type IUserManagementService,
} from '../../../users/user-management.service.interface';
import {
  SHIPMENT_QUERY_SERVICE_TOKEN,
  ReservationConsumeCandidateStatusValues,
  type IShipmentQueryService,
} from '@openlinker/core/shipping';

import {
  FULFILLMENT_PARCEL_CLOSURE_NOTIFIER_TOKEN,
  type IFulfillmentParcelClosureNotifier,
} from '../../../fulfillment/application/interfaces/fulfillment-parcel-closure-notifier.service.interface';
import {
  deriveBenchWorkState,
  isBenchWorkSelectable,
  isCancelledBenchState,
  isClaimableByViewer,
} from '../bench-work-eligibility';
import { readBuyerName, readOrderReference } from '../bench-order-facts';
import type {
  BenchCompleteInput,
  BenchUndoCompletionInput,
  BenchReopenInput,
  BenchUndoInput,
  BenchVerifyUnitInput,
  IBenchParcelService,
} from '../interfaces/bench-parcel.service.interface';
import type {
  BenchActivityEntryView,
  BenchBuyerNoteAcknowledgementResultView,
  BenchSourceChangeTakenOutRefusal,
  BenchSourceChangeTakenOutResultView,
  BenchClaimResultView,
  BenchCompleteResultView,
  BenchUndoCompletionResultView,
  BenchParcelLineView,
  BenchShippingNoticeEntryView,
  BenchParcelSourceChangeView,
  BenchParcelRefusal,
  BenchParcelView,
  BenchReopenResultView,
  BenchUndoResultView,
  BenchVerificationResultView,
} from '../types/bench-parcel.types';
import {
  productImageProxyPath,
  variantImageProxyPath,
} from '../../../products/http/product-image-path';
import { BenchExecutorResolver } from './bench-executor.resolver';
import { BenchChannelResolver } from './bench-channel.resolver';
import { BenchOrderHoldOverlay } from './bench-order-hold.overlay';
import { BenchPackingPolicyResolver } from './bench-packing-policy.resolver';
import { BenchRouteResolver, type BenchRouteQuery } from './bench-route.resolver';

/**
 * The order facts a route is resolved from, or `null` when there is no order.
 *
 * `?? null` on the two getters: an order record that predates either column
 * reads `undefined` rather than `null`, and the routing query wants a plain
 * "no delivery method", which resolves to the default route.
 */
function toRouteQuery(order: OrderRecord | undefined): BenchRouteQuery | null {
  if (order === undefined) return null;
  return {
    sourceConnectionId: order.sourceConnectionId,
    sourceDeliveryMethodId: order.sourceDeliveryMethodId ?? null,
    deliveryKind: order.deliveryKind ?? null,
    methodLabel: order.sourceDeliveryMethodName ?? null,
  };
}

/** The stored shipping notice as bench entries, source first, without any platform error text. */
function toShippingNoticeEntries(order: OrderRecord | undefined): BenchShippingNoticeEntryView[] {
  if (order === undefined) return [];
  const entries = Object.entries(order.shippingNotice).map(
    ([connectionId, entry]): BenchShippingNoticeEntryView => ({
      connectionId,
      role: connectionId === order.sourceConnectionId ? 'source' : 'mirror',
      state: entry.state,
      at: entry.at,
    })
  );
  return [
    ...entries.filter((entry) => entry.role === 'source'),
    ...entries.filter((entry) => entry.role === 'mirror'),
  ];
}

/**
 * A tick counts for the step at its index only while that step still has the
 * text it was ticked for: steps are read live from the product, so a reorder or
 * rewrite while the parcel is open must not let an old tick stand in for a step
 * nobody did (#4371).
 */
function tickIsCurrent(
  tick: { readonly stepIndex: number; readonly stepText: string | null },
  steps: readonly { readonly text: string }[] | undefined
): boolean {
  return tick.stepText !== null && steps?.[tick.stepIndex]?.text === tick.stepText;
}

/** A packing-step tick was turned down (#4371). */
export class BenchStepRefusedError extends Error {
  constructor(
    public readonly reason: 'not-claimable-by-viewer' | 'not-packable' | 'parcel-closed' | 'no-such-step'
  ) {
    super(`Bench step tick refused: ${reason}`);
    this.name = 'BenchStepRefusedError';
  }
}

/** Raised when the work is not a parcel this bench may see at all. */
export class BenchParcelNotAtThisBenchError extends Error {
  constructor(public readonly workId: string) {
    super(`Work ${workId} is not packing work at this bench`);
    this.name = 'BenchParcelNotAtThisBenchError';
  }
}

/**
 * Component physical line id -> its bundle (#3624). Reads the commercial
 * lines for the bundle's NAME only (what the buyer saw); the grouping itself
 * comes from the order's frozen expansion.
 */
/**
 * Commercial line ids that are a gift by themselves (#3935): a promotion's,
 * the channel's or an operator's gift line, not a component of a bundle. No price
 * or cost is read: the bench shows the marker only.
 */
function standaloneGiftLineIds(order: OrderRecord | undefined): ReadonlySet<string> {
  if (order === undefined) {
    return new Set();
  }
  return new Set(order.orderItems.filter((item) => item.gift !== undefined).map((item) => item.id));
}

function bundleOf(
  order: OrderRecord | undefined
): Map<string, { lineId: string; name: string | null; giftSlot: boolean }> {
  const result = new Map<string, { lineId: string; name: string | null; giftSlot: boolean }>();
  if (order === undefined) {
    return result;
  }
  for (const bundle of order.bundleLines) {
    const name = order.orderItems.find((item) => item.id === bundle.lineId)?.name ?? null;
    for (const component of bundle.components) {
      result.set(component.lineId, {
        lineId: bundle.lineId,
        name,
        giftSlot: component.giftSlot === true,
      });
    }
  }
  return result;
}

@Injectable()
export class BenchParcelService implements IBenchParcelService {
  private readonly logger = new Logger(BenchParcelService.name);

  constructor(
    private readonly executors: BenchExecutorResolver,
    @Inject(FULFILLMENT_WORKLIST_SERVICE_TOKEN)
    private readonly worklist: IFulfillmentWorklistService,
    @Inject(FULFILLMENT_VERIFICATION_SERVICE_TOKEN)
    private readonly verification: IFulfillmentVerificationService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orders: IOrderRecordService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly products: IProductsService,
    @Inject(SHIPMENT_QUERY_SERVICE_TOKEN)
    private readonly shipments: IShipmentQueryService,
    @Inject(INVENTORY_QUERY_SERVICE_TOKEN)
    private readonly inventory: IInventoryQueryService,
    // #3424 - the presence heartbeat. Bumped by the ACTS below and never by a
    // read, so a bench tab left open on the rail does not advertise a staffed
    // station; `recordBenchActivity` is best-effort by contract and never
    // throws, so no pack action can fail because of it.
    @Inject(USER_MANAGEMENT_SERVICE_TOKEN)
    private readonly users: IUserManagementService,
    // D12 (#3531) - the packer-visible notes read. Notes-flagged-only, never
    // a raw note list: the bench reads through `getPackerVisibleForOrders`,
    // the same shape `showToPacker: false` notes and tags are structurally
    // absent from.
    @Inject(ORDER_NOTE_SERVICE_TOKEN)
    private readonly notes: IOrderNoteService,
    // #3525 - the SAME notifier the desktop worklist's manual close uses.
    // Best-effort by contract; never able to fail the scan.
    @Inject(FULFILLMENT_PARCEL_CLOSURE_NOTIFIER_TOKEN)
    private readonly parcelClosureNotifier: IFulfillmentParcelClosureNotifier,
    // #3538 - the per-parcel buyer-note acknowledgements of the ORDER, read once
    // per projection so a split order's other parcels can be shown.
    @Inject(FULFILLMENT_WORK_QUERY_SERVICE_TOKEN)
    private readonly workQuery: IFulfillmentWorkQueryService,
    // #3961 - "Done, I took it out" re-runs the reconcile that held the box.
    @Inject(ORDER_SOURCE_AMENDMENT_EFFECTS_SERVICE_TOKEN)
    private readonly sourceAmendment: IOrderSourceAmendmentEffectsService,
    // #3958 - who ships this box, for the label card.
    private readonly routes: BenchRouteResolver,
    // #4367 - the channel chip on the order header.
    private readonly channels: BenchChannelResolver,
    // #4371 - packing steps from the product card and their ticks at this parcel.
    @Inject(PACKING_STEPS_SERVICE_TOKEN)
    private readonly packingSteps: IPackingStepsService,
    @Inject(FULFILLMENT_STEP_TICK_SERVICE_TOKEN)
    private readonly stepTicks: IFulfillmentStepTickService,
    // #4394 - the company's packing rules, read from the holder connection.
    private readonly policies: BenchPackingPolicyResolver,
    // A packer's hold is an ORDER hold; see the overlay's note.
    private readonly orderHolds: BenchOrderHoldOverlay
  ) {}

  async getParcel(workId: string): Promise<BenchParcelView> {
    const work = await this.loadBenchWork(workId);
    const state = await this.verification.getState(workId);
    return await this.project(work, state);
  }

  /**
   * "Done, I took it out" (#3961). The box was held because the shop lowered a
   * line and the packer had already scanned more units of it. The packer took
   * the extra units back out; this voids exactly those scans on THAT line (the
   * generic undo voids whichever scan was last, often a different item) and
   * re-runs the same reconcile that held the box, which now finds it matching
   * and applies the change: narrower work, released hold, stock given back.
   *
   * Answers the parcel as it now stands. A box no longer held for a source
   * change, a line it does not carry, or a packer locked out of the parcel
   * changes nothing and gets the current parcel back.
   */
  async confirmSourceChangeTakenOut(input: {
    readonly workId: string;
    readonly workLineId: string;
    readonly actorUserId: string;
  }): Promise<BenchSourceChangeTakenOutResultView> {
    await this.noteActivity(input.actorUserId);
    const work = await this.loadBenchWork(input.workId);
    const refused = async (
      reason: BenchSourceChangeTakenOutRefusal
    ): Promise<BenchSourceChangeTakenOutResultView> => ({
      outcome: 'refused',
      reason,
      parcel: await this.project(work, await this.verification.getState(input.workId)),
    });

    // The SAME lock every other bench write checks (ADR-074).
    if (!isClaimableByViewer(work, input.actorUserId)) return refused('not-claimable-by-viewer');
    if (!work.activeHolds.some((hold) => hold.fromSourceChange)) {
      return refused('not-held-for-source-change');
    }
    const workLine = work.lines.find((line) => line.id === input.workLineId);
    if (workLine === undefined) return refused('no-such-line');

    const order = (await this.orders.findByIds([work.orderId]))[0];
    // The PHYSICAL list: a bundle's work lines carry its component ids, which
    // only the expansion knows (ADR-083). For an ordinary order the two lists agree.
    const keep = (order?.physicalItems ?? [])
      .filter((item) => item.id === workLine.orderLineId)
      .reduce((sum, item) => sum + item.quantity, 0);
    await this.verification.voidSurplusOnLine({
      workId: input.workId,
      workLineId: input.workLineId,
      keep,
      actorUserId: input.actorUserId,
    });
    const reconciled = await this.sourceAmendment.reconcile({ internalOrderId: work.orderId });
    this.logger.log(
      `bench_source_change_taken_out work=${input.workId} line=${input.workLineId} keep=${String(keep)} outcome=${reconciled.outcome}`
    );
    // A box the change left exactly full was closed and recorded as shipped by
    // core; tell the order's channel now rather than at the next relay sweep.
    for (const closed of reconciled.closedParcels) {
      await this.parcelClosureNotifier.relayRecordedClose(closed.workId);
    }

    const after = await this.orderHolds.overlayOne(await this.worklist.get(input.workId));
    return {
      outcome: 'taken-out',
      reason: null,
      parcel: await this.project(after, await this.verification.getState(input.workId)),
    };
  }

  /**
   * Record that this packer just acted at a bench (#3424).
   *
   * Fired from the four ACTS below - scan, undo, claim, complete - and never
   * from a read, so a bench tab left open on the rail overnight does not keep
   * advertising a staffed station. It is also fired on the REFUSED paths of
   * those acts, deliberately: a packer who scanned the wrong item, or reached
   * a parcel someone else holds, is unambiguously standing at a bench, and
   * reading them as offline for being turned away would be wrong about the
   * one thing this signal exists to say.
   *
   * Awaited rather than fire-and-forget: the underlying call is contractually
   * incapable of rejecting, so awaiting costs one indexed primary-key UPDATE
   * and buys an ordering guarantee - a floating promise could land after the
   * response and leave a test asserting the board's own reading of it flaky.
   */
  private async noteActivity(userId: string): Promise<void> {
    await this.users.recordBenchActivity(userId);
  }

  async getWorkForDocuments(workId: string): Promise<FulfillmentWorkView> {
    return await this.loadBenchWork(workId);
  }

  async verifyUnit(input: BenchVerifyUnitInput): Promise<BenchVerificationResultView> {
    await this.noteActivity(input.verifiedByUserId);
    const work = await this.loadBenchWork(input.workId);

    // Story D2, at the write. A parcel the list would refuse must be refused
    // here too, so a held or cancelled parcel records nothing whatever the
    // packer scans at it.
    //
    // Read BEFORE the transaction, not inside it: a hold placed in the window
    // between this read and the insert is still recorded. That window is narrow
    // and D4's polling interrupt is the real mitigation — the guarantee here is
    // "a parcel already unpackable when the scan arrives records nothing",
    // which is what the story asks for, rather than a serialisable one.
    const refusal = this.refusalFor(work);
    if (refusal !== null) {
      const state = await this.verification.getState(input.workId);
      return {
        outcome: 'refused',
        reason: 'not-packable',
        parcel: await this.project(work, state),
      };
    }

    // ADR-074 (#3336/#3337): a packer excluded from a locked assignment may
    // not RECORD progress on it, whatever the list or `getParcel` chose to
    // show them. This is the actual server-side guarantee — a frontend
    // affordance that hides the scan control is a convenience on top of this,
    // never a substitute for it.
    //
    // Deliberately NOT folded into `refusalFor` / `BenchParcelRefusal`: that
    // rule is VIEWER-INDEPENDENT (status, holds) and is shared with the list's
    // colouring (story D2's "one rule, two callers"). Assignment eligibility
    // depends on WHO is asking, so it reads `isClaimableByViewer` - the SAME
    // predicate #3341's list now colours a row with, and the same one
    // `reopenParcel` below reads too (#3361 review folded that guard's
    // once-separate `isExcludedFromAssignment` helper into this one, so the
    // two write-side guarantees cannot drift apart).
    if (!isClaimableByViewer(work, input.verifiedByUserId)) {
      const state = await this.verification.getState(input.workId);
      return {
        outcome: 'refused',
        // NOT `'not-packable'`, which is what a held or cancelled parcel
        // answers and which the bench renders as "take it back to the
        // trolley". A parcel a supervisor locked mid-pack is perfectly
        // packable - just not by this packer - so sending it back to the
        // trolley would be an operational error, not a wording one.
        reason: 'not-claimable-by-viewer',
        parcel: await this.project(work, state),
      };
    }

    // #4371: a line with unticked packing steps cannot be scanned in. Checked after the
    // lock and before the write, so a refused scan records nothing.
    const stepsBlock = await this.hasOpenSteps(work, input.workLineId);
    if (stepsBlock) {
      const state = await this.verification.getState(input.workId);
      return {
        outcome: 'refused',
        reason: 'steps-pending',
        parcel: await this.project(work, state),
      };
    }

    const result = await this.verification.verifyUnit({
      workId: input.workId,
      workLineId: input.workLineId,
      gestureId: input.gestureId,
      verifiedByUserId: input.verifiedByUserId,
    });

    // G2 — the order still has one answer (#2890 F2).
    //
    // This is the derivation D4 describes: the per-work attribution is the
    // detail, and the order-grain fact FOLLOWS from it rather than being a
    // rival to it. Until #2890 it followed from nothing — `markPacked`'s only
    // caller was #2287's manual toggle on `/orders`, so packing at the bench
    // left `order_records.packedAt` untouched and the order-grain fact existed
    // only if a human separately ticked a box.
    // The actor is taken from the STATE that records the close, not from the
    // request that caused it. The two are equal here by construction — this
    // call performed the close — and sourcing it from the recorded fact makes
    // that structural rather than a thing to re-derive when reading.
    let responseState = result.state;
    if (result.outcome === 'verified' && result.state.closedAt !== null) {
      const packedBy = result.state.packedByUserId;
      if (packedBy !== null) await this.recordOrderPacked(work.orderId, packedBy);

      // #3525 — the SAME instant this call closed the parcel is the instant
      // reported to the order's channel. `work.assignedConnectionId` is
      // non-null here by construction: `loadBenchWork` above already refused
      // any work not assigned to one of THIS bench's own packing executors.
      if (work.assignedConnectionId !== null) {
        await this.parcelClosureNotifier.notifyParcelClosed({
          workId: work.id,
          connectionId: work.assignedConnectionId,
          closedAt: result.state.closedAt,
        });
        // The notify's own dispatch-relay claim/release bumps the work's
        // `version` AFTER the close returned its state, so that state's token
        // is already stale: the packer's very next reopen — the only
        // correction after a mis-scan shut the box — would bounce as
        // `not-closed`. Re-read so the response carries the current token.
        responseState = await this.verification.getState(work.id);
      }
    }

    return {
      outcome: result.outcome,
      reason: result.outcome === 'refused' ? result.reason : null,
      // Re-projected off the state the write itself returned, never a racing
      // read — except after a close, where this call's own follow-up writes
      // (above) moved the token and only a re-read can return a usable one.
      parcel: await this.project(work, responseState),
    };
  }

  async reopenParcel(input: BenchReopenInput): Promise<BenchReopenResultView> {
    const work = await this.loadBenchWork(input.workId);

    // ADR-074 (#3336/#3337/#3341/#3435 review): the same lock that refuses
    // `verifyUnit` and `undoLastScan` must refuse `reopenParcel` too -
    // otherwise a packer excluded from a locked assignment can reopen a
    // parcel they may not scan into, clearing `packedByUserId` and erasing
    // the record of who packed it. Reads the same `isClaimableByViewer`
    // predicate rather than restating the rule, so the write-side guarantees
    // cannot drift apart. `input.reopenedByUserId` is nullable at this layer
    // (this route's `@CurrentUser()` is optional by design) and the predicate
    // accepts that directly - null never equals a real assignee, so an
    // anonymous reopen against a locked parcel is excluded too.
    if (!isClaimableByViewer(work, input.reopenedByUserId)) {
      const state = await this.verification.getState(input.workId);
      return {
        outcome: 'refused',
        reason: 'not-packable',
        parcel: await this.project(work, state),
      };
    }

    const result = await this.verification.reopenParcel({
      workId: input.workId,
      reopenedByUserId: input.reopenedByUserId,
      expectedVersion: input.expectedVersion,
      // The fact the fulfilment leaf may not read for itself (ADR-053), so the
      // caller that may supplies it. See `hasShipped`.
      hasShipped: await this.hasShipped(input.workId),
    });

    // Ticks reset with the scans: the packer starts the parcel over (#4371).
    if (result.outcome === 'reopened') await this.stepTicks.clearForWork(input.workId);

    return {
      outcome: result.outcome,
      reason: result.outcome === 'refused' ? result.reason : null,
      parcel: await this.project(work, result.state),
    };
  }

  async listActivity(workId: string): Promise<BenchActivityEntryView[]> {
    const work = await this.loadBenchWork(workId);
    const [events, variants] = await Promise.all([
      this.verification.listVerifications(workId),
      work.lines.length === 0
        ? Promise.resolve([])
        : this.products.getVariantsByIds([
            ...new Set(work.lines.map((line) => line.productVariantId)),
          ]),
    ]);

    const variantById = new Map(variants.map((variant) => [variant.id, variant]));
    const productIds = [...new Set(variants.map((variant) => variant.productId))];
    const products =
      productIds.length === 0 ? [] : await this.products.getProductsByIds(productIds);
    const productById = new Map(products.map((product) => [product.id, product]));
    const lineById = new Map(work.lines.map((line) => [line.id, line]));

    const nameForLine = (workLineId: string): string | null => {
      const line = lineById.get(workLineId);
      const variant = line === undefined ? undefined : variantById.get(line.productVariantId);
      const product = variant === undefined ? undefined : productById.get(variant.productId);
      return product?.name ?? null;
    };

    // One ledger row can produce TWO activity entries — the verify always
    // happened, and a voided row means an undo happened LATER, at a
    // different instant. Splitting them is what lets "verified" and "undone"
    // both appear on the timeline in their own chronological place, rather
    // than collapsing a corrected mistake into a single, misleading row.
    const entries: BenchActivityEntryView[] = [];
    for (const event of events) {
      entries.push({
        workLineId: event.workLineId,
        name: nameForLine(event.workLineId),
        kind: 'verified',
        at: event.verifiedAt.toISOString(),
        byUserId: event.verifiedByUserId,
      });
      if (event.voidedAt !== null) {
        entries.push({
          workLineId: event.workLineId,
          name: nameForLine(event.workLineId),
          kind: 'undone',
          at: event.voidedAt.toISOString(),
          byUserId: event.voidedByUserId,
        });
      }
    }

    // #4371: packing-step ticks join the same timeline, each carrying its step's text.
    const ticks = await this.stepTicks.listForWork(workId);
    if (ticks.length > 0) {
      const stepsByVariant = await this.packingSteps.resolveForVariants([
        ...new Set(work.lines.map((line) => line.productVariantId)),
      ]);
      for (const tick of ticks) {
        const line = lineById.get(tick.workLineId);
        const text =
          tick.stepText ??
          (line === undefined ? undefined : stepsByVariant.get(line.productVariantId)?.[tick.stepIndex]?.text);
        entries.push({
          workLineId: tick.workLineId,
          name: nameForLine(tick.workLineId),
          kind: 'step-ticked',
          at: tick.tickedAt.toISOString(),
          byUserId: tick.tickedByUserId,
          detail: text ?? null,
        });
      }
    }

    // `listVerifications` is already newest-first by `verifiedAt`, which the
    // split above can invalidate (a row's own `undone` entry sorts after its
    // `verified` one, but an OLDER row's undo can still be more recent than
    // a newer row's verify) — so the merged list is re-sorted by its own
    // `at`.
    entries.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    return entries;
  }

  /** True when the line has packing steps and at least one is not ticked at this parcel. */
  private async hasOpenSteps(work: FulfillmentWorkView, workLineId: string): Promise<boolean> {
    const line = work.lines.find((candidate) => candidate.id === workLineId);
    if (line === undefined) return false;
    const steps = (await this.packingSteps.resolveForVariants([line.productVariantId])).get(
      line.productVariantId
    );
    if (steps === undefined || steps.length === 0) return false;
    const ticked = new Set(
      (await this.stepTicks.listForWork(work.id))
        .filter((tick) => tick.workLineId === workLineId && tickIsCurrent(tick, steps))
        .map((tick) => tick.stepIndex)
    );
    return steps.some((_, index) => !ticked.has(index));
  }

  async tickPackingStep(input: {
    readonly workId: string;
    readonly workLineId: string;
    readonly stepIndex: number;
    readonly viewerId: string;
  }): Promise<BenchParcelView> {
    await this.noteActivity(input.viewerId);
    const work = await this.loadBenchWork(input.workId);
    const state = await this.verification.getState(input.workId);
    if (!isClaimableByViewer(work, input.viewerId)) {
      throw new BenchStepRefusedError('not-claimable-by-viewer');
    }
    if (this.refusalFor(work) !== null) throw new BenchStepRefusedError('not-packable');
    if (state.closedAt !== null) throw new BenchStepRefusedError('parcel-closed');
    const line = work.lines.find((candidate) => candidate.id === input.workLineId);
    const steps =
      line === undefined
        ? undefined
        : (await this.packingSteps.resolveForVariants([line.productVariantId])).get(
            line.productVariantId
          );
    if (steps === undefined || input.stepIndex < 0 || input.stepIndex >= steps.length) {
      throw new BenchStepRefusedError('no-such-step');
    }
    await this.stepTicks.tick({
      workId: input.workId,
      workLineId: input.workLineId,
      stepIndex: input.stepIndex,
      stepText: steps[input.stepIndex].text,
      userId: input.viewerId,
      at: new Date(),
    });
    return await this.project(work, state);
  }

  async claimParcel(workId: string, viewerId: string): Promise<BenchClaimResultView> {
    await this.noteActivity(viewerId);
    const work = await this.loadBenchWork(workId);

    const refusal = this.refusalFor(work);
    if (refusal !== null) {
      const state = await this.verification.getState(workId);
      return { outcome: 'refused', reason: refusal, parcel: await this.project(work, state) };
    }

    if (!isClaimableByViewer(work, viewerId)) {
      const state = await this.verification.getState(workId);
      return {
        outcome: 'refused',
        reason: 'not-claimable',
        parcel: await this.project(work, state),
      };
    }

    // An UNASSIGNED parcel is claimed through the guarded transition, so two
    // packers tapping it at the same moment cannot both be told they got it.
    // `updateAssignment` is existence-only guarded by design - ADR-074's
    // advisory model needs it that way for a supervisor's reassignment - so
    // under it both writes landed and both answered `'claimed'`, and the loser
    // walked off with a parcel somebody else was already packing.
    if (work.assignedToUserId === null) {
      const { claimed, work: fresh } = await this.worklist.claimAssignment(workId, viewerId);
      const state = await this.verification.getState(workId);
      return {
        // The FRESH row on both arms, never the pre-write one: on a loss it is
        // what names the actual holder, and on a win it carries the bumped
        // token the caller's next guarded action must send.
        outcome: claimed ? 'claimed' : 'refused',
        reason: claimed ? null : 'claimed-by-someone-else',
        parcel: await this.project(fresh, state),
      };
    }

    // Idempotent: claiming a parcel already assigned to THIS viewer (or
    // assigned elsewhere but still self-serve) writes the identical value
    // again rather than being special-cased, so a double-tap or a retried
    // request is harmless. Deliberately NOT routed through the guarded claim
    // above, which would refuse both of those as "somebody else has it" -
    // including the packer reclaiming their own parcel.
    const claimed = await this.worklist.updateAssignment({
      workId,
      assignedToUserId: viewerId,
    });

    const state = await this.verification.getState(workId);
    return { outcome: 'claimed', reason: null, parcel: await this.project(claimed, state) };
  }

  /**
   * Declare a parcel finished and off the bench (pack-bench completion).
   *
   * Story D2 does NOT apply here — a completed parcel is by definition
   * already closed, so `held`/`cancelled` can never be true of it, and
   * `refusalFor` would answer `null` on every reachable row. What DOES
   * transfer is the ADR-074 lock: the same reason `verifyUnit` re-checks
   * `isClaimableByViewer` rather than trusting a stale list row, this write
   * must too, since a parcel locked to a different packer must not be
   * finished by someone else either.
   */
  async acknowledgeBuyerNote(
    workId: string,
    viewerId: string
  ): Promise<BenchBuyerNoteAcknowledgementResultView> {
    await this.noteActivity(viewerId);
    const work = await this.loadBenchWork(workId);

    // The SAME lock every other bench write checks (ADR-074): a packer locked
    // out of a parcel does not get to sign off its buyer note either.
    if (!isClaimableByViewer(work, viewerId)) {
      const state = await this.verification.getState(workId);
      return {
        outcome: 'refused',
        reason: 'not-claimable-by-viewer',
        parcel: await this.project(work, state),
      };
    }

    const refusal = this.refusalFor(work);
    if (refusal !== null && isCancelledBenchState(refusal)) {
      const state = await this.verification.getState(workId);
      return {
        outcome: 'refused',
        reason: 'work-cancelled',
        parcel: await this.project(work, state),
      };
    }

    // `hasBuyerNote`, not the text: under `OL_STORE_PII=false` the text is not
    // stored but a note still exists, and acknowledging it stays meaningful.
    const [order] = await this.orders.findByIds([work.orderId]);
    if (!order?.hasBuyerNote) {
      const state = await this.verification.getState(workId);
      return {
        outcome: 'refused',
        reason: 'no-buyer-note',
        parcel: await this.project(work, state),
      };
    }

    const applied = await this.verification.acknowledgeBuyerNote(workId, new Date(), viewerId);

    // `project` reads the acknowledgements fresh, but the work row it is handed
    // carries `version`-bearing state, so re-fetch like `completeParcel` does.
    const fresh = await this.orderHolds.overlayOne(await this.worklist.get(workId));
    const state = await this.verification.getState(workId);
    return {
      outcome: applied ? 'acknowledged' : 'already-acknowledged',
      reason: null,
      parcel: await this.project(fresh, state),
    };
  }

  async completeParcel(input: BenchCompleteInput): Promise<BenchCompleteResultView> {
    await this.noteActivity(input.completedByUserId);
    const work = await this.loadBenchWork(input.workId);

    if (!isClaimableByViewer(work, input.completedByUserId)) {
      const state = await this.verification.getState(input.workId);
      return {
        outcome: 'refused',
        reason: 'not-claimable-by-viewer',
        parcel: await this.project(work, state),
      };
    }

    const result = await this.verification.complete({
      workId: input.workId,
      completedByUserId: input.completedByUserId,
      expectedVersion: input.expectedVersion,
    });

    if (result.outcome === 'refused') {
      const state = await this.verification.getState(input.workId);
      return { outcome: 'refused', reason: result.reason, parcel: await this.project(work, state) };
    }

    // The claim moved `completedAt` and bumped `version` on the ROW `work`
    // was loaded from before this write — re-fetch, the `claimParcel`
    // precedent, or the projection would report a stale token and a `null`
    // `completedAt` for a completion this very call just recorded.
    const fresh = await this.orderHolds.overlayOne(await this.worklist.get(input.workId));
    const state = await this.verification.getState(input.workId);
    return { outcome: 'completed', reason: null, parcel: await this.project(fresh, state) };
  }

  async undoCompletion(input: BenchUndoCompletionInput): Promise<BenchUndoCompletionResultView> {
    const work = await this.loadBenchWork(input.workId);

    // The SAME lock `completeParcel` checks, checked the same way and first.
    // Undoing a completion writes the very column completing it wrote, so if
    // these two ever disagreed a packer locked out of finishing a box could
    // still un-finish one - which is the worse direction, because it takes a
    // parcel back off a shelf somebody else is about to ship.
    if (!isClaimableByViewer(work, input.undoneByUserId)) {
      const state = await this.verification.getState(input.workId);
      return {
        outcome: 'refused',
        reason: 'not-claimable-by-viewer',
        parcel: await this.project(work, state),
      };
    }

    const result = await this.verification.undoCompletion({
      workId: input.workId,
      expectedVersion: input.expectedVersion,
    });

    if (result.outcome === 'refused') {
      const state = await this.verification.getState(input.workId);
      return { outcome: 'refused', reason: result.reason, parcel: await this.project(work, state) };
    }

    // Re-fetched for the reason `completeParcel` re-fetches: the write cleared
    // `completedAt` and bumped `version` on the row `work` was loaded from, so
    // projecting the stale copy would hand back a token that is already dead
    // and a `completedAt` for a completion this call just took back.
    const fresh = await this.orderHolds.overlayOne(await this.worklist.get(input.workId));
    const state = await this.verification.getState(input.workId);
    return { outcome: 'undone', reason: null, parcel: await this.project(fresh, state) };
  }

  async undoLastScan(input: BenchUndoInput): Promise<BenchUndoResultView> {
    await this.noteActivity(input.actorUserId);
    const work = await this.loadBenchWork(input.workId);

    // ADR-074 (#3336/#3337), same rule as `verifyUnit` above: a packer
    // excluded from a locked assignment may not RECORD progress on this
    // parcel, and undoing another packer's recorded scan is recording
    // progress on it just as much as adding one is. Checked before the void
    // rather than left to the core service, which has no viewer to read
    // (#3435 review).
    if (!isClaimableByViewer(work, input.actorUserId)) {
      const state = await this.verification.getState(input.workId);
      return {
        outcome: 'refused',
        reason: 'not-packable',
        workLineId: null,
        parcel: await this.project(work, state),
      };
    }

    const result = await this.verification.voidLastVerification({
      workId: input.workId,
      actorUserId: input.actorUserId,
    });

    return {
      outcome: result.outcome,
      reason: result.outcome === 'refused' ? result.reason : null,
      workLineId: result.outcome === 'voided' ? result.workLineId : null,
      parcel: await this.project(work, result.state),
    };
  }

  /**
   * The order-grain packed fact, derived from the close (#2890 F2, spec G2/D4).
   *
   * ## Why the condition is exactly `verified` + a non-null `closedAt`
   *
   * It is true of precisely the call that performed the close. The load-bearing
   * reason is not the refusal ordering but the DEFAULTING in
   * `FulfillmentVerificationService.verifyUnit`: `closedWork` starts as the
   * work read under the row lock, whose `parcelClosedAt` the `parcel-closed`
   * early return has already proven null, and is replaced only when
   * `claimParcelClose` actually claimed. So an incomplete parcel, a deduplicated
   * gesture, any refusal, and the lost side of a close race all carry a null
   * `closedAt` here. The race's loser skipping this write is correct rather than
   * a miss: the winner performed the close and owns the order-grain write.
   *
   * ## `isFirstPack` is NOT reimplemented here
   *
   * `markPacked`'s repository write is `WHERE packedAt IS NULL`, which IS D10's
   * first-writer-wins. A split order's second parcel therefore affects no row
   * and leaves the first packer's instant and id intact — the whole reason the
   * detailed grain is per work. Re-deriving that guard at this layer would be a
   * second answer to a question the write already answers atomically.
   *
   * ## It fires the T5 `order.packed` automation trigger, and that is intended
   * as of #2890
   *
   * `markPacked` emits T5 on the first pack (`emitPackedTrigger`). Until now the
   * only thing that could fire it was an operator ticking the manual toggle, so
   * a rule armed against T5 — including the two irreversible actions,
   * `issue-sales-document` and `dispatch-shipment` — now fires from a packer's
   * last scan. That is what T5 means: *the order got packed*, and the bench is
   * the surface on which that physically happens. The alternative, a bench pack
   * that does not fire the trigger a manual tick does, would make the automation
   * an operator armed depend on which surface the pack was recorded from. The
   * firing is once per order, not once per parcel, because `isFirstPack` gates
   * it — and a reopen followed by a repack fires nothing further, since the
   * reopen does not clear `order_records.packedAt`.
   *
   * **It fires INLINE, on the packer's request.** `emitPackedTrigger` is awaited
   * inside `markPacked`, so the last scan of a box can wait on whatever a rule
   * dispatches — including issuing a document or buying a label. It cannot FAIL
   * the scan (that emit swallows its own errors), but it can slow it. Awaited
   * rather than fired-and-forgotten deliberately: the order-grain fact must be
   * durable by the time the response says the parcel closed, or any surface
   * reading the order straight afterwards races the write that caused it. If
   * bench latency ever becomes the complaint, the fix is to make the automation
   * emission asynchronous at ITS layer, where every caller benefits, rather than
   * to detach this one call site.
   *
   * ## Best-effort, and never able to fail the pack
   *
   * The close COMMITTED inside the fulfilment context's own transaction before
   * this runs, and two contexts cannot share one — so there is nothing to roll
   * back and the choice is only whether to fail the response. It must not.
   * This is a synchronous request rather than a job, so unlike #2348's release
   * there is no retry ladder to re-drive it; propagating would report a failed
   * pack for a box the packer physically finished, and their retry carries the
   * same gesture id, refuses `parcel-closed`, and never re-attempts this write.
   *
   * The exact precedent is one layer down, in the method being called:
   * `emitPackedTrigger` swallows for the same reason and in the same words —
   * *"never able to fail the pack"*.
   *
   * **Accepted cost, stated rather than implied**: a crash between the committed
   * close and this write loses the order-grain fact permanently. Nothing
   * reconciles it — there is no sweep over
   * `parcelClosedAt IS NOT NULL AND packedAt IS NULL` — and the remedy is
   * #2287's manual toggle. That is the safe direction; the alternative is a 500
   * on a real pack.
   *
   * ## A missing order row is a STATE, not a failure
   *
   * A work object carries its order id by value, so it can legitimately name an
   * order OL never ingested — and `markPacked` raises
   * `OrderRecordNotFoundException` for it. That is logged at `debug`, not
   * `error`: there is no row to have written, and the remedy the error arm
   * names (the manual toggle on `/orders`) does not exist for such an order, so
   * an alertable line would point at an action nobody can take. An error that
   * fires on a healthy install is how people learn to ignore the log.
   */
  private async recordOrderPacked(orderId: string, packedByUserId: string): Promise<void> {
    try {
      await this.orders.markPacked(orderId, packedByUserId);
    } catch (error) {
      if (error instanceof OrderRecordNotFoundException) {
        this.logger.debug(
          `bench_order_packed_no_order_record order=${orderId}: parcel closed and attributed; ` +
            'the order it names was never ingested, so there is no order-grain fact to write.'
        );
        return;
      }
      this.logger.error(
        `bench_order_packed_write_failed order=${orderId}: the parcel is closed and attributed, ` +
          'but the order-grain packed fact was not written. Remedy: the manual packed toggle on /orders.',
        (error as Error).stack
      );
    }
  }

  /**
   * Have the goods left the building? (story E6, decision D19)
   *
   * Reads the shipment(s) linked to THIS work (#2402's `fulfillmentWorkId`) and
   * asks whether any is at a status meaning departure.
   * `ReservationConsumeCandidateStatusValues` is that set, reused verbatim
   * rather than restated — its own docblock defines it as *"the goods left the
   * building"*, and the repository already trusts it for a decision of the same
   * weight (releasing stock OL is still promising).
   *
   * `generated` is deliberately OUTSIDE that set, and the asymmetry is the
   * point: a printed label stuck on a taped box has not necessarily gone
   * anywhere, and refusing a reopen on a label that was merely bought would
   * strand every parcel whose carrier collection is still hours away — the far
   * commoner case at a bench. E6 refuses a box that is GONE, and a bought label
   * is not that.
   *
   * `'outbound'` is passed explicitly: an unstated cohort on an internal flow is
   * a silent decline (#2373), and a return label says nothing about whether this
   * parcel shipped.
   */
  private async hasShipped(workId: string): Promise<boolean> {
    const byWork = await this.shipments.findByFulfillmentWorkIds([workId], 'outbound');
    const departed = new Set<string>(ReservationConsumeCandidateStatusValues);
    return (byWork.get(workId) ?? []).some((shipment) => departed.has(shipment.status));
  }

  /**
   * The work, if it is a parcel this bench may open at all.
   *
   * Three questions, in the order that keeps each refusal honest: does the work
   * exist, is it in the set the list selects, and is it assigned to OpenLinker's
   * own packing executor. All three are the LIST's own rule.
   */
  private async loadBenchWork(workId: string): Promise<FulfillmentWorkView> {
    // Raises `FulfillmentWorkNotFoundError`, which the controller answers 404.
    const work = await this.orderHolds.overlayOne(await this.worklist.get(workId));

    // Story D2's selection half, through the SHARED predicate rather than
    // restated here — the whole reason `isBenchWorkSelectable` was extracted.
    if (
      !isBenchWorkSelectable({
        status: work.status,
        requestStatus: work.requestStatus,
        activeHoldCount: work.activeHolds.length,
      })
    ) {
      throw new BenchParcelNotAtThisBenchError(workId);
    }

    const executors = await this.executors.listPackingExecutors();
    const isOurs =
      work.assignedConnectionId !== null &&
      executors.some((executor) => executor.id === work.assignedConnectionId);
    if (!isOurs) throw new BenchParcelNotAtThisBenchError(workId);

    return work;
  }

  /** Story D2's shared derivation, read as a refusal rather than as a colour. */
  private refusalFor(work: FulfillmentWorkView): BenchParcelRefusal | null {
    const state = deriveBenchWorkState({
      status: work.status,
      requestStatus: work.requestStatus,
      activeHoldCount: work.activeHolds.length,
    });
    return state === 'packable' ? null : state;
  }

  private async project(
    work: FulfillmentWorkView,
    state: ParcelVerificationState
  ): Promise<BenchParcelView> {
    const orderRead = this.orders.findByIds([work.orderId]).then((records) => records[0]);
    const [order, siblings, lines, packerNotesByOrder, acknowledgements] = await Promise.all([
      orderRead,
      this.worklist.listSiblingWorkIds([work.orderId]),
      this.describeLines(work, state, orderRead),
      this.notes.getPackerVisibleForOrders([work.orderId]),
      this.workQuery.listBuyerNoteAcknowledgements(work.orderId),
    ]);

    // A parcel whose siblings could not be read is "1 of 1" rather than "1 of
    // 0": the work in the packer's hands exists, so the count must include it.
    const parcels = siblings.get(work.orderId) ?? [work.id];
    const index = parcels.indexOf(work.id);
    const hold = work.activeHolds[0];
    // Read from the acknowledgement list rather than from `work`: the list is
    // fetched inside this projection, so it is never staler than the response
    // that carries it, whichever write preceded the call.
    const ownAcknowledgement = acknowledgements.find((entry) => entry.workId === work.id);

    // After the order read rather than inside the `Promise.all` above: the
    // route is resolved FROM the order's source connection and delivery method.
    const packedByNames =
      state.packedByUserId === null
        ? new Map<string, string>()
        : await this.users.getDisplayNames([state.packedByUserId]);
    const [route, packingPolicy, channel] = await Promise.all([
      this.routes.resolve(toRouteQuery(order)),
      this.policies.resolve(work.id, work.assignedConnectionId),
      this.channels.resolveOne(order?.sourceConnectionId ?? null),
    ]);

    // Field-by-field, never a spread — see the view type's module note.
    return {
      workId: work.id,
      // From the STATE, never from `work`: the work was loaded before the write
      // and a close or a reopen bumps `version` in SQL, so projecting the
      // pre-write value would hand back a token that is stale on arrival — and
      // the client's very next act, E6's reopen, is the one that needs it.
      version: state.version,
      orderId: work.orderId,
      orderReference: readOrderReference(order) ?? work.orderId,
      buyerName: readBuyerName(order),
      // #3409 (epic #3401) — see the type docblock for why this is now a
      // deliberate reversal of #2413's exclusion rather than an oversight.
      totalAmount: order?.totalAmount ?? null,
      currency: order?.currency ?? null,
      carrierName: order?.sourceDeliveryMethodName ?? null,
      route,
      channel,
      channels: toShippingNoticeEntries(order),
      isGiftOrder: order?.isGiftOrder ?? false,
      packingPolicy,
      dispatchByAt: order?.dispatchByAt?.toISOString() ?? null,
      parcelIndex: index >= 0 ? index + 1 : 1,
      parcelTotal: parcels.length > 0 ? parcels.length : 1,
      refusal: this.refusalFor(work),
      holdReason: hold?.reason ?? null,
      sourceChange: describeSourceChange(work, lines, order),
      closedAt: state.closedAt?.toISOString() ?? null,
      packedByUserId: state.packedByUserId,
      packedByName:
        state.packedByUserId === null ? null : (packedByNames.get(state.packedByUserId) ?? null),
      // From `work`, unlike `closedAt`/`packedByUserId`/`version` above: none
      // of `verifyUnit` / `reopenParcel` / `undoLastScan` / `claimParcel`
      // writes these three fields, so the work loaded before THIS call's own
      // write (if any) already carries their correct value. The one write
      // that changes `completedAt` — `completeParcel` — re-fetches `work`
      // itself before calling `project`, exactly as `claimParcel` already
      // does for `assignedToUserId`.
      assignedToUserId: work.assignedToUserId,
      invoicePrintedAt: work.invoicePrintedAt?.toISOString() ?? null,
      labelPrintedAt: work.labelPrintedAt?.toISOString() ?? null,
      slipPrintedAt: work.slipPrintedAt?.toISOString() ?? null,
      completedAt: work.completedAt?.toISOString() ?? null,
      lines,
      // D12 (#3531) - flagged notes only, read only, no tags. Absent from the
      // map (an order with none) reads as an empty array here rather than
      // undefined, matching every other array field on this view.
      // #3538 (D12) - the order's buyer note, read only. `buyerNoteState` is a
      // string only when text was stored; asserted-none, unknown and not-stored
      // all read `null` here, because a packer can only act on words.
      buyerNote:
        typeof order?.buyerNoteState === 'string' ? order.buyerNoteState : null,
      buyerNoteAt: order?.buyerNoteChangedAt?.toISOString() ?? null,
      hasBuyerNote: order?.hasBuyerNote === true,
      buyerNoteAcknowledgedAt: ownAcknowledgement?.acknowledgedAt.toISOString() ?? null,
      buyerNoteAcknowledgedByUserId: ownAcknowledgement?.acknowledgedByUserId ?? null,
      otherParcelBuyerNoteAcknowledgements: acknowledgements
        .filter((entry) => entry.workId !== work.id)
        .map((entry) => ({
          workId: entry.workId,
          parcelIndex: parcels.indexOf(entry.workId) + 1,
          acknowledgedAt: entry.acknowledgedAt.toISOString(),
          acknowledgedByUserId: entry.acknowledgedByUserId,
        }))
        // A sibling the parcel list could not place keeps no index to show.
        .filter((entry) => entry.parcelIndex > 0),
      packerNotes: (packerNotesByOrder.get(work.orderId) ?? []).map((note) => ({
        id: note.id,
        body: note.body,
        authorUsername: note.authorUsername,
        createdAt: note.createdAt.toISOString(),
      })),
    };
  }

  /**
   * The lines, with the identity a packer matches against the shelf label.
   *
   * Two batched reads for the whole parcel, never one per line — the #2083
   * rule. `ProductVariant` carries no name (that is on `Product`), so the
   * variants resolve their products in a second batched read.
   */
  private async describeLines(
    work: FulfillmentWorkView,
    state: ParcelVerificationState,
    orderRead: Promise<OrderRecord | undefined>
  ): Promise<BenchParcelLineView[]> {
    const orderForLines = await orderRead;
    const bundleByComponentLine = bundleOf(orderForLines);
    const giftLineIds = standaloneGiftLineIds(orderForLines);
    const variantIds = [...new Set(work.lines.map((line) => line.productVariantId))];
    const variants =
      variantIds.length === 0 ? [] : await this.products.getVariantsByIds(variantIds);
    const productIds = [...new Set(variants.map((variant) => variant.productId))];
    const [products, binCodes] = await Promise.all([
      productIds.length === 0 ? Promise.resolve([]) : this.products.getProductsByIds(productIds),
      // #3402/#3410 — one batched read for the whole parcel, never one per line.
      variantIds.length === 0
        ? Promise.resolve(new Map<string, string>())
        : this.inventory.findBinCodesByVariantIds(variantIds),
    ]);

    const variantById = new Map(variants.map((variant) => [variant.id, variant]));
    const productById = new Map(products.map((product) => [product.id, product]));
    const stateByLine = new Map(state.lines.map((line) => [line.workLineId, line]));

    const [stepsByVariant, ticks] = await Promise.all([
      this.packingSteps.resolveForVariants(variantIds),
      this.stepTicks.listForWork(work.id),
    ]);
    const lineVariant = new Map(work.lines.map((line) => [line.id, line.productVariantId]));
    const tickedAt = new Map(
      ticks
        .filter((tick) => {
          const variantId = lineVariant.get(tick.workLineId);
          return variantId !== undefined && tickIsCurrent(tick, stepsByVariant.get(variantId));
        })
        .map((tick) => [`${tick.workLineId}:${String(tick.stepIndex)}`, tick.tickedAt])
    );
    const orderItemById = new Map((orderForLines?.orderItems ?? []).map((item) => [item.id, item]));
    return work.lines.map((line) => {
      const variant = variantById.get(line.productVariantId);
      const product = variant === undefined ? undefined : productById.get(variant.productId);
      const counts = stateByLine.get(line.id);
      // A line with no catalogue behind it (#4280) has only what the marketplace
      // sent: its own name and SKU are the real facts, not a placeholder.
      const unmatchedItem = isUnmatchedProductId(line.productVariantId)
        ? orderItemById.get(line.orderLineId)
        : undefined;
      return {
        workLineId: line.id,
        packingSteps: (stepsByVariant.get(line.productVariantId) ?? []).map((step, index) => ({
          index,
          text: step.text,
          tickedAt: tickedAt.get(`${line.id}:${String(index)}`)?.toISOString() ?? null,
        })),
        bundle: bundleByComponentLine.get(line.orderLineId) ?? null,
        gift: giftLineIds.has(line.orderLineId),
        productVariantId: line.productVariantId,
        // `null`, never a placeholder that reads like a name: a variant absent
        // from the catalogue is a fact the packer can act on (match the codes),
        // and a fabricated label is not.
        name: product?.name ?? unmatchedItem?.name ?? null,
        sku: variant?.sku ?? unmatchedItem?.sku ?? null,
        ean: variant?.ean ?? null,
        gtin: variant?.gtin ?? null,
        requiredQuantity: counts?.requiredQuantity ?? 0,
        verifiedQuantity: counts?.verifiedQuantity ?? 0,
        // #3410 (epic #3401) — the variant's OWN picture when the master gave
        // it one (#3586), else the parent PRODUCT's.
        //
        // The PROXY path, never the stored url (pack-bench completion follow-up): what the
        // catalogue sync wrote is the address the BACKEND used to reach the
        // shop, which on a compose deployment the browser cannot resolve at
        // all. See `products/application/services/product-image-proxy.service.ts`.
        imageUrl:
          variant !== undefined && (variant.images?.length ?? 0) > 0
            ? variantImageProxyPath(variant, 0)
            : productImageProxyPath(product),
        attributes: variant?.attributes ?? null,
        binCode: binCodes.get(line.productVariantId) ?? null,
        weightGrams: variant?.weightGrams ?? null,
        lengthMm: variant?.lengthMm ?? null,
        widthMm: variant?.widthMm ?? null,
        heightMm: variant?.heightMm ?? null,
      };
    });
  }
}

/**
 * What must come back out of a box held for a source change (#3961): per line,
 * units verified into THIS box beyond what the order now asks for. Read from the
 * order's effective items (operator overlay applied), so it agrees with the
 * reconcile that placed the hold.
 */
function describeSourceChange(
  work: FulfillmentWorkView,
  lines: readonly BenchParcelLineView[],
  order: OrderRecord | undefined
): BenchParcelSourceChangeView | null {
  if (!work.activeHolds.some((hold) => hold.fromSourceChange)) return null;
  const orderQuantity = new Map<string, number>();
  for (const item of order?.orderItems ?? []) {
    orderQuantity.set(item.id, (orderQuantity.get(item.id) ?? 0) + item.quantity);
  }
  const orderLineByWorkLine = new Map(work.lines.map((line) => [line.id, line.orderLineId]));
  const takeOut: Array<{ workLineId: string; units: number }> = [];
  for (const line of lines) {
    const orderLineId = orderLineByWorkLine.get(line.workLineId);
    if (orderLineId === undefined) continue;
    const units = line.verifiedQuantity - (orderQuantity.get(orderLineId) ?? 0);
    if (units > 0) takeOut.push({ workLineId: line.workLineId, units });
  }
  return { takeOut };
}
