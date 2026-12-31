/**
 * Offer Stock Restore Service
 *
 * The order-cancellation sequence (#1146 / ADR-028, repointed onto the
 * reservation ledger by #2348). The `OrderIngestionService` observe hook
 * enqueues one `marketplace.offer.stockRestore` job per `→ cancelled`
 * transition — for EVERY marketplace, not just restorer-capable ones — and the
 * worker handler delegates here. This service:
 *   1. loads the order record (`IOrderRecordService`) → resolved variant ids;
 *   2. resolves the distinct external offer ids for those variants on the source
 *      connection (`OfferMappingRepositoryPort.findMany`);
 *   3. reads the absolute available-to-promise per variant
 *      (`IInventoryQueryService.getAvailabilityByVariantIds`, #823) — master is
 *      authoritative, including 0 - together with the stock observation it was
 *      derived from;
 *   3b. (#4193) resolves the variants' `ShopProduct` mappings on every eligible
 *      shop connection (WooCommerce, Shopify - the same eligibility rule the
 *      inventory propagation's shop branch uses) and restores them in the same
 *      pass, whatever the order's source is; each skipped shop target is logged
 *      with its reason;
 *   4. when the connection declares the `OfferStockRestorer` capability (no-op
 *      when honestly absent), writes those quantities through
 *      `IInventorySyncService.updateOfferQuantities` - the ordered write every
 *      propagation uses (#2617), which also applies the connection's publish
 *      Controls (reserve #1844, zero threshold #2610), so a cancellation
 *      restores the buffered quantity rather than wiping the reserve.
 *
 * ORDERING IS THE POINT, and it is enforced three ways:
 *
 *   1. `releaseHolds()` runs FIRST and UNCONDITIONALLY — before the
 *      `OfferStockRestorer` lookup, not after. Many connections expose no
 *      restorer (their marketplace restores its own stock), so a release placed
 *      behind that short-circuit would leak a hold on every such cancellation.
 *   2. `publishRestoredAtp()` takes the release's own `CloseForOrderResult` as
 *      its first parameter, so the ordering is expressed in the SIGNATURE
 *      rather than in a comment. Note the honest limit of that (#2628 review):
 *      it is a structural type, so an object literal of the same shape
 *      type-checks — this makes the dependency obvious and hard to reorder by
 *      accident, but it does NOT make reordering a compile error.
 *   3. **The shared-recorder spec is what actually pins the order.** It asserts
 *      the two effects in sequence, so a refactor that preserved the types but
 *      inverted the effects — exactly what (2) cannot catch — still fails.
 *
 * Why it matters: the ATP read filters `status = 'held'`, so releasing is what
 * makes the units reappear. Restoring first publishes a quantity still net of
 * the hold being cancelled — short by exactly the cancelled amount, on a live
 * offer, silently and forever.
 *
 * **#3479 adds a fourth step, run between the dispatch check and the restore:**
 * `reverseSaleDecrements()` raises every one of the order's applied `order_sale`
 * decrements (#3453) back into the product master that owns each line, and its
 * result is threaded into `publishRestoredAtp()` as a SECOND parameter — the
 * same signature-carries-the-dependency shape (2) already uses for `release` —
 * because that read must see the raised quantity, not the pre-cancellation one.
 * It shares the dispatch-check short-circuit above it: a cancellation after the
 * parcel left the bench restores neither the offer nor the master.
 *
 * CRASH-KILL, not merely throw. This sequence deliberately has NO claim marker
 * of its own. The release's terminal status IS its record, and it is the same
 * fact the ATP read consults; the restore is an ABSOLUTE set, never a delta. So
 * a kill anywhere leaves the job un-succeeded, the retry re-runs the whole
 * sequence, the release closes nothing (guarded on `held`) and the restore
 * republishes the same number. The only state a kill can leave is a MISSING
 * restore — the safe direction (under-published, never over-published).
 *
 * The restore is an ABSOLUTE set from available-to-promise — re-runnable by
 * construction, so a job retry never double-counts. The adapter never reads
 * inventory; core resolves it here and passes plain targets, keeping the plugin
 * contract free of any core inventory service.
 *
 * Log hygiene (no PII): never logs buyer data, and never logs an order id at
 * `log`/info — this fires on every cancellation platform-wide. The internal
 * `ol_order_*` id appears at `debug`, and at `error`, where it is the only thing
 * that makes the failure actionable. (The rule is stated in both directions on
 * purpose: this docblock previously claimed "only at debug" while `releaseHolds`
 * logged the id at `error`, which is the same defect class this wave keeps
 * closing — a comment that was true when written and lies once the code moves.)
 *
 * @module libs/core/src/listings/application/services
 * @implements {IOfferStockRestoreService}
 */
import { Injectable, Inject } from '@nestjs/common';
import {
  BUNDLE_DEFINITION_SERVICE_TOKEN,
  PRODUCTS_SERVICE_TOKEN,
  type IBundleDefinitionService,
  type IProductsService,
} from '@openlinker/core/products';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  CapabilityNotSupportedException,
  IIntegrationsService,
  INTEGRATIONS_SERVICE_TOKEN,
} from '@openlinker/core/integrations';
import {
  IInventoryQueryService,
  IInventorySaleReversalService,
  IInventorySyncService,
  INVENTORY_QUERY_SERVICE_TOKEN,
  INVENTORY_SALE_REVERSAL_SERVICE_TOKEN,
  INVENTORY_SYNC_SERVICE_TOKEN,
  IReservationService,
  RESERVATION_SERVICE_TOKEN,
  type CloseForOrderResult,
  type ReverseSaleForOrderResult,
} from '@openlinker/core/inventory';
import {
  IShipmentQueryService,
  SHIPMENT_QUERY_SERVICE_TOKEN,
} from '@openlinker/core/shipping';
import { IOrderRecordService, ORDER_RECORD_SERVICE_TOKEN } from '@openlinker/core/orders';
import type {
  OfferManagerPort,
  UpdateOfferQuantitiesBatchResult,
  UpdateOfferQuantityCommand,
} from '@openlinker/core/listings';
import { isOfferStockRestorer, OfferMappingRepositoryPort } from '@openlinker/core/listings';
import { ContendedWriteError } from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';
import {
  LISTING_SALE_STATUS_SERVICE_TOKEN,
  OFFER_MAPPING_REPOSITORY_TOKEN,
} from '../../listings.tokens';
import { IListingSaleStatusService } from '../interfaces/listing-sale-status.service.interface';
import type { IOfferStockRestoreService } from '../interfaces/offer-stock-restore.service.interface';
import type { OfferStockRestoreResult } from '../types/offer-stock-restore.types';
import { OfferStockRestoreReleaseIncompleteError } from '../../domain/exceptions/offer-stock-restore-release-incomplete.error';
import { OfferStockRestoreReversalIncompleteError } from '../../domain/exceptions/offer-stock-restore-reversal-incomplete.error';
import { OfferStockRestoreWriteIncompleteError } from '../../domain/exceptions/offer-stock-restore-write-incomplete.error';

/**
 * Offer-mapping lookups are scoped per-variant (`internalId` filter), so a
 * variant maps to at most a handful of offer rows; a small page suffices.
 */
const OFFER_MAPPING_PAGE_LIMIT = 10;

/**
 * The restore's idempotency key, which a command-keyed destination (Allegro)
 * turns into its command id.
 *
 * Carries the QUANTITY and the OBSERVATION, not only `(order, offer)`: a retry
 * after stock moved must be a different command, or the destination answers it
 * with the first command and the new figure never lands. Carries the ORDER so
 * the restore never shares a command with a propagation of the same figure,
 * which a destination that already sold the unit would swallow as a replay
 * (#2285). The connection's Controls are applied after this key is built, so a
 * Control edited between two retries reuses the command; the next propagation
 * corrects that rare case.
 */
function stockRestoreIdempotencyKey(
  internalOrderId: string,
  externalOfferId: string,
  quantity: number,
  observedAt: string | undefined
): string {
  return `stock-restore:${internalOrderId}:${externalOfferId}:${quantity}:${observedAt ?? 'unobserved'}`;
}

/** ISO form of a stock observation, or `undefined` when there is none to quote. */
function toObservation(stamp: Date | null | undefined): string | undefined {
  if (!(stamp instanceof Date) || Number.isNaN(stamp.getTime())) return undefined;
  return stamp.toISOString();
}

interface ShopRestoreTarget {
  variantId: string;
  connectionId: string;
  externalId: string;
  externalParentId?: string;
}

@Injectable()
export class OfferStockRestoreService implements IOfferStockRestoreService {
  private readonly logger = new Logger(OfferStockRestoreService.name);

  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecordService: IOrderRecordService,
    @Inject(OFFER_MAPPING_REPOSITORY_TOKEN)
    private readonly offerMappings: OfferMappingRepositoryPort,
    @Inject(INVENTORY_QUERY_SERVICE_TOKEN)
    private readonly inventoryQuery: IInventoryQueryService,
    @Inject(INVENTORY_SYNC_SERVICE_TOKEN)
    private readonly inventorySync: IInventorySyncService,
    @Inject(RESERVATION_SERVICE_TOKEN)
    private readonly reservations: IReservationService,
    @Inject(SHIPMENT_QUERY_SERVICE_TOKEN)
    private readonly shipments: IShipmentQueryService,
    @Inject(INVENTORY_SALE_REVERSAL_SERVICE_TOKEN)
    private readonly saleReversal: IInventorySaleReversalService,
    @Inject(BUNDLE_DEFINITION_SERVICE_TOKEN)
    private readonly bundleDefinitions: IBundleDefinitionService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(LISTING_SALE_STATUS_SERVICE_TOKEN)
    private readonly listingSaleStatus: IListingSaleStatusService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly products: IProductsService,
  ) {}

  async restoreStockForCancelledOrder(
    connectionId: string,
    internalOrderId: string,
  ): Promise<OfferStockRestoreResult> {
    // STEP 1 — RELEASE, first and unconditionally. Deliberately ABOVE the
    // `OfferStockRestorer` short-circuit: many connections have no restorer, and
    // a release behind that guard would leak this order's hold forever on every
    // one of them.
    const release = await this.releaseHolds(internalOrderId);

    // STEP 2 — the goods already left the building. `Shipment.reservationConsumedAt`
    // is a DURABLE claim, never an inference from reservation status; #2348's
    // stated assumption is that the cancelled-after-dispatch contradiction is
    // displayed (story L6), not reconciled by republishing here. Logged at
    // `log`, not `debug` — rare, and an operator reading "why did my offer not
    // go back up" must be able to find it.
    if (await this.shipments.hasConsumedReservations(internalOrderId)) {
      // Two lines by design: the info-level one is the searchable signal an
      // operator asking "why did my offer not go back up" will find, and the
      // debug one carries the id that identifies WHICH order — which may not sit
      // at info (see the log-hygiene note in the file header).
      this.logger.log(
        `Stock-restore skipped: the order's goods already shipped (reservations consumed) ` +
          `[connectionId=${connectionId}]`,
      );
      this.logger.debug(
        `Stock-restore skipped (already shipped) [connectionId=${connectionId}, orderId=${internalOrderId}]`,
      );
      return this.skipped(release, 'skipped-consumed');
    }

    // STEP 3 (#3479) — give back what #3453 took. Runs BEFORE the offer
    // restore below, deliberately: `publishRestoredAtp` reads the master's
    // available-to-promise, and that read must see the raised quantity, not
    // the pre-cancellation one. Its result is threaded into `publishRestoredAtp`
    // as a parameter — the ordering lives in the SIGNATURE, not only in this
    // call sequence (#3491 review; the (2)/(3) shape above applied a second
    // time). Skipped entirely for an order with no applied `order_sale`
    // decrement — the routine case (storefront orders, or any order the OMS
    // never routed) — where `reverseForOrder` is a no-op.
    const reversal = await this.reverseSaleDecrements(connectionId, internalOrderId);

    return this.publishRestoredAtp(release, reversal, connectionId, internalOrderId);
  }

  /**
   * Raise every one of the order's `order_sale` decrements back into their
   * owning product master.
   *
   * A failure a retry can change FAILS THE JOB (#3491 review), the way an
   * incomplete release does: a `retryable` line (adapter not built, position
   * lock held) or a thrown reversal raises
   * {@link OfferStockRestoreReversalIncompleteError}, because returning `ok`
   * would retire the work for good with the master's stock still lowered for a
   * cancelled sale and no reconcile sweep to heal it. The sequence is
   * idempotent, so the retry ladder is safe.
   *
   * An `in_doubt` or `blocked` line does NOT throw: no retry can change it, and
   * a blind retry could move stock twice. It is ERROR-LOGGED here and is not on
   * the order's `stock-decrement-blocked` attention state, because
   * `InventorySaleDecrementService`'s attention fold deliberately excludes every
   * `sale-reversal:`-prefixed row — so for that residual case the error log is
   * the only signal (an attention reason of its own is a follow-up).
   */
  private async reverseSaleDecrements(
    connectionId: string,
    internalOrderId: string,
  ): Promise<ReverseSaleForOrderResult> {
    let result: ReverseSaleForOrderResult;
    try {
      result = await this.saleReversal.reverseForOrder(internalOrderId);
    } catch (error) {
      this.logger.error(
        `Stock-reversal threw while cancelling the order [connectionId=${connectionId}, ` +
          `orderId=${internalOrderId}]: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new OfferStockRestoreReversalIncompleteError(internalOrderId, 1);
    }

    const unreversed = result.lines.filter(
      (line) => line.status !== 'applied' && line.status !== 'deduplicated',
    );
    if (unreversed.length > 0) {
      this.logger.error(
        `Stock-reversal did not raise the product master for ${unreversed.length} line(s) ` +
          `[connectionId=${connectionId}, orderId=${internalOrderId}]`,
      );
    }
    const retryable = unreversed.filter((line) => line.status === 'retryable');
    if (retryable.length > 0) {
      throw new OfferStockRestoreReversalIncompleteError(internalOrderId, retryable.length);
    }
    return result;
  }

  /**
   * Close every hold this cancelled order still carries, `held → released`.
   *
   * A non-zero `failed` THROWS rather than degrading. `closeForOrder` tolerates
   * per-row failure by counting it — correctly, one bad row must not abort the
   * rest of the order — but that tolerance belongs inside the ledger close, not
   * at this seam: "some holds are still live" is exactly the state that must not
   * be recorded as done. Publishing an ATP still net of those holds would
   * under-restore a live offer, and returning normally would end the job for
   * good (`SyncJobRunner` retries only a job that FAILED, and there is no
   * `stockRestoreSweep` reconcile task to heal it the way #1689's pause has
   * one). The whole sequence is idempotent, so the retry ladder is safe.
   */
  private async releaseHolds(internalOrderId: string): Promise<CloseForOrderResult> {
    const release = await this.reservations.closeForOrder({
      orderRecordId: internalOrderId,
      terminalStatus: 'released',
    });

    if (release.failed > 0) {
      this.logger.error(
        `cancellation_release_incomplete order=${internalOrderId} ` +
          `released=${String(release.closed)} failed=${String(release.failed)} — ` +
          `refusing to publish a restore while holds are still live; failing the job so the ` +
          `ordinary retry ladder re-runs the whole sequence`,
      );
      throw new OfferStockRestoreReleaseIncompleteError(internalOrderId, release.failed);
    }

    return release;
  }

  /**
   * Publish the recomputed available-to-promise to the marketplace.
   *
   * `release` and `reversal` are both threaded in as PARAMETERS, ahead of the
   * two plain ids, and neither is optional: the natural way to obtain either
   * is to call {@link releaseHolds} / `reverseSaleDecrements` first, so both
   * dependencies are visible in the signature rather than only in a comment
   * (#3491 review — `reversal` mirrors the shape `release` already had).
   *
   * Its honest limit (#2628 review): both are STRUCTURAL types, so an object
   * literal of the same shape type-checks and a determined reordering still
   * compiles. This makes the order obvious and hard to invert by accident; it
   * is not a compile-time proof. The shared-recorder spec is what actually
   * pins the effects in sequence — see the class docblock.
   */
  private async publishRestoredAtp(
    release: CloseForOrderResult,
    reversal: ReverseSaleForOrderResult,
    connectionId: string,
    internalOrderId: string,
  ): Promise<OfferStockRestoreResult> {
    if (reversal.lines.length > 0) {
      // Visibility that the ATP read below is reading a master the reversal
      // just raised, not merely one #3453 previously lowered — the reversal's
      // own per-line failures are logged where they happen
      // (`reverseSaleDecrements`); this is the ordering fact, not a retry of
      // that logging.
      this.logger.debug(
        `Restoring ATP after reversing ${reversal.lines.length} sale decrement(s) ` +
          `[connectionId=${connectionId}, orderId=${internalOrderId}]`,
      );
    }
    // The source marketplace participates only when its `OfferManager` adapter
    // declares `OfferStockRestorer` (its own marketplace does not restore stock).
    // That decides ONLY the marketplace half: products published to a shop
    // (`ShopProduct` mappings, #4193) are written back whatever the cancelled
    // order's source is, exactly as `inventory.propagateToMarketplaces` does.
    const participates = await this.participatesInRestore(connectionId, internalOrderId);
    const emptyOutcome = participates ? 'skipped-no-targets' : 'skipped-no-restorer';

    const record = await this.orderRecordService.getOrderRecord(internalOrderId);
    if (!record) {
      this.logger.debug(
        `Stock-restore skipped: no order record found [connectionId=${connectionId}, orderId=${internalOrderId}]`,
      );
      return this.skipped(release, emptyOutcome);
    }

    // #3607: a bundle line's stock lives on its components, so a cancellation
    // restores the components' offers too. The commercial variants stay in the
    // list - republishing a BUNDLE offer from component stock is #3931's.
    const orderVariantIds = [
      ...new Set([
        ...this.collectVariantIds(record.orderSnapshot),
        ...record.physicalItems
          .map((item) => item.variantId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ]),
    ];
    // #3931: the restored component also feeds OTHER bundles that were not on
    // this order, and their offers advertise a number derived from it. The
    // availability read below is bundle-aware, so adding their variants here is
    // all it takes to republish them.
    const containingBundles =
      orderVariantIds.length === 0
        ? []
        : await this.bundleDefinitions.findCurrentContainingComponents(orderVariantIds);
    const variantIds = [
      ...new Set([...orderVariantIds, ...containingBundles.map((bundle) => bundle.variantId)]),
    ];
    if (variantIds.length === 0) {
      this.logger.debug(
        `Stock-restore skipped: order has no resolved variants [connectionId=${connectionId}, orderId=${internalOrderId}]`,
      );
      return this.skipped(release, emptyOutcome);
    }

    // Resolve every external offer id for these variants on the source
    // connection (marketplace half), and every shop-published target (#4193).
    const externalOfferIdsByVariant = participates
      ? await this.resolveExternalOfferIds(connectionId, variantIds)
      : new Map<string, string[]>();
    const shopTargets = await this.resolveShopTargets(connectionId, internalOrderId, variantIds);
    if (externalOfferIdsByVariant.size === 0 && shopTargets.length === 0) {
      this.logger.debug(
        `Stock-restore skipped: no offer or shop-product mapping for the order's variants [connectionId=${connectionId}, orderId=${internalOrderId}]`,
      );
      return this.skipped(release, emptyOutcome);
    }

    const mappedVariantIds = [
      ...new Set([
        ...externalOfferIdsByVariant.keys(),
        ...shopTargets.map((target) => target.variantId),
      ]),
    ];
    // `forPublish` (#4775): a variant nobody reports stock for reads `null`
    // here, so the restore writes nothing for it rather than a zero that
    // would take a live offer off sale.
    const availability = await this.inventoryQuery.getAvailabilityByVariantIds(mappedVariantIds, {
      forPublish: true,
    });
    // #2323 - restore to available-to-promise, not raw master stock: this writes
    // a live marketplace quantity, so it must be net of OL's own outstanding
    // holds. #2348 - and this read happens strictly AFTER `releaseHolds`, which
    // is why the cancelled order's own hold is no longer among them. On an empty
    // ledger the two numbers are identical, so no restore changes today.
    const availabilityByVariant = new Map(availability.map((row) => [row.productVariantId, row]));

    // `stockUpdatedAt` is the observation the #2617 freshness guard compares,
    // read from the SAME database clock `inventory.propagateToMarketplaces`
    // quotes. A zero-filled variant with no positions carries none, and its
    // known-zero write then goes out unguarded, as a legacy propagation does.
    const items: UpdateOfferQuantityCommand[] = [];
    for (const [variantId, externalOfferIds] of externalOfferIdsByVariant) {
      for (const externalOfferId of externalOfferIds) {
        const built = this.restoreCommand(
          internalOrderId,
          externalOfferId,
          availabilityByVariant.get(variantId),
        );
        if (built) items.push(built);
      }
    }

    const shopItemsByConnection = new Map<string, UpdateOfferQuantityCommand[]>();
    for (const target of shopTargets) {
      const built = this.restoreCommand(
        internalOrderId,
        target.externalId,
        availabilityByVariant.get(target.variantId),
        {
          productVariantId: target.variantId,
          ...(target.externalParentId ? { externalParentId: target.externalParentId } : {}),
        },
      );
      if (!built) {
        // Visible, not debug: an operator asking why a shop listing did not go
        // back up must be able to find the reason.
        this.logger.warn(
          `Stock-restore skipped a shop product: availability unknown, nothing written rather than 0 ` +
            `[shopConnectionId=${target.connectionId}, externalId=${target.externalId}, orderId=${internalOrderId}]`,
        );
        continue;
      }
      const list = shopItemsByConnection.get(target.connectionId) ?? [];
      list.push(built);
      shopItemsByConnection.set(target.connectionId, list);
    }

    if (items.length === 0 && shopItemsByConnection.size === 0) {
      this.logger.debug(
        `Stock-restore skipped: availability unknown for every mapped variant [connectionId=${connectionId}, orderId=${internalOrderId}]`,
      );
      return this.skipped(release, 'skipped-no-targets');
    }

    // The restore is an ABSOLUTE set, so it goes through the same ordered write
    // every propagation uses (#2617, ADR-067), never straight to the adapter: a
    // propagation for the same offer can carry a newer observation, and an
    // unguarded restore landing after it would roll the listing back to an
    // older figure - overselling when that figure is the higher one. The seam
    // also applies the connection's publish Controls (#1844 reserve, #2610 zero
    // threshold), which is why the raw ATP is passed here and not a buffered
    // number: buffering it here too would hold the reserve back twice. One call
    // per connection: the seam scopes the Controls and the freshness marks to it.
    const writes: Array<[string, UpdateOfferQuantityCommand[]]> = [
      ...(items.length > 0 ? [[connectionId, items] as [string, UpdateOfferQuantityCommand[]]] : []),
      ...shopItemsByConnection,
    ];
    const merged: UpdateOfferQuantitiesBatchResult = { succeeded: [], failed: [] };
    for (const [targetConnectionId, targetItems] of writes) {
      this.logger.debug(
        `Restoring stock for ${targetItems.length} offer(s) [connectionId=${targetConnectionId}, orderId=${internalOrderId}]`,
      );
      const result = await this.inventorySync.updateOfferQuantities(targetConnectionId, {
        items: targetItems,
      });
      merged.succeeded.push(...result.succeeded);
      merged.failed.push(...result.failed);
    }
    this.throwIfIncomplete(merged, internalOrderId);

    return {
      released: release.closed,
      alreadyTerminal: release.alreadyTerminal,
      offersRestored: merged.succeeded.length,
      outcome: 'restored',
    };
  }

  /**
   * One restore write, or `null` when availability is unknown.
   *
   * OMITTED, not zeroed: `getAvailabilityByVariantIds` zero-fills every id it
   * can answer for, so an absent entry or a `null` ATP means OL does not know -
   * and writing 0 there would DEACTIVATE a live offer (#1689 uses exactly that
   * primitive to pause one) on the strength of a failed read.
   */
  private restoreCommand(
    internalOrderId: string,
    externalOfferId: string,
    row: { availableToPromise: number | null; stockUpdatedAt?: Date | null } | undefined,
    extra: Pick<UpdateOfferQuantityCommand, 'productVariantId' | 'externalParentId'> = {},
  ): UpdateOfferQuantityCommand | null {
    if (row === undefined || row.availableToPromise === null) return null;
    const observedAt = toObservation(row.stockUpdatedAt);
    return {
      offerId: externalOfferId,
      quantity: row.availableToPromise,
      idempotencyKey: stockRestoreIdempotencyKey(
        internalOrderId,
        externalOfferId,
        row.availableToPromise,
        observedAt,
      ),
      ...(observedAt ? { observedAt } : {}),
      ...extra,
    };
  }

  /**
   * Shop-published targets for the order's variants (#4193): every
   * `ShopProduct` mapping on a connection that is an eligible write-back target
   * - the same rule `inventory.propagateToMarketplaces` applies to its shop
   * branch. Eligible means `OfferManager` enabled on an active connection that
   * is NOT the inventory master (the master is never a write-back target), and
   * a listing OpenLinker took off sale (#3962) stays off sale.
   *
   * Every skipped target is logged at `log` with its reason: before #4193 this
   * path did not look at shop products at all, so a shop listing that stayed
   * short after a cancellation left no trace.
   */
  private async resolveShopTargets(
    sourceConnectionId: string,
    internalOrderId: string,
    variantIds: string[],
  ): Promise<ShopRestoreTarget[]> {
    const mappings: Array<{ variantId: string; connectionId: string; externalId: string }> = [];
    for (const variantId of variantIds) {
      const found = await this.identifierMapping.getExternalIds(
        CORE_ENTITY_TYPE.ShopProduct,
        variantId,
      );
      for (const mapping of found) {
        mappings.push({ variantId, connectionId: mapping.connectionId, externalId: mapping.externalId });
      }
    }
    if (mappings.length === 0) return [];

    const candidates = await this.integrationsService.listCapabilityAdapters({
      capability: 'OfferManager',
      lazy: true,
    });
    const eligibleConnectionIds = new Set(
      candidates
        .filter((entry) => !entry.connection.enabledCapabilities.includes('InventoryMaster'))
        .map((entry) => entry.connectionId),
    );
    const eligible = mappings.filter((mapping) => {
      if (eligibleConnectionIds.has(mapping.connectionId)) return true;
      this.logger.log(
        `Stock-restore skipped a shop product: connection is not an eligible write-back target ` +
          `(OfferManager disabled, connection inactive, or the inventory master) ` +
          `[shopConnectionId=${mapping.connectionId}, externalId=${mapping.externalId}, ` +
          `triggeringConnectionId=${sourceConnectionId}]`,
      );
      return false;
    });
    if (eligible.length === 0) return [];

    const held = await this.listingSaleStatus.findActiveHolds(
      eligible.map((m) => ({
        connectionId: m.connectionId,
        entityType: 'ShopProduct' as const,
        externalId: m.externalId,
      })),
    );
    const heldKeys = new Set(held.map((h) => `${h.connectionId}|${h.externalId}`));
    const live = eligible.filter((m) => {
      if (!heldKeys.has(`${m.connectionId}|${m.externalId}`)) return true;
      this.logger.log(
        `Stock-restore skipped a shop product: taken off sale after a master deletion (#3962) ` +
          `[shopConnectionId=${m.connectionId}, externalId=${m.externalId}]`,
      );
      return false;
    });

    // A variation of a grouped shop product is written under its parent (#3962):
    // addressed as a product, a WooCommerce write misses and unlinks the variation.
    const parentsByProduct = new Map<string, Map<string, string>>();
    const targets: ShopRestoreTarget[] = [];
    for (const mapping of live) {
      const variant = await this.products.getVariant(mapping.variantId);
      let externalParentId: string | undefined;
      if (variant) {
        let byConnection = parentsByProduct.get(variant.productId);
        if (!byConnection) {
          byConnection = new Map(
            (
              await this.identifierMapping.getExternalIds(
                CORE_ENTITY_TYPE.ShopProduct,
                variant.productId,
              )
            ).map((m) => [m.connectionId, m.externalId]),
          );
          parentsByProduct.set(variant.productId, byConnection);
        }
        externalParentId = byConnection.get(mapping.connectionId);
      }
      targets.push({ ...mapping, ...(externalParentId ? { externalParentId } : {}) });
    }
    this.logger.debug(
      `Stock-restore resolved ${targets.length} shop target(s) [orderId=${internalOrderId}]`,
    );
    return targets;
  }

  /**
   * Fail the job when any offer was not written, after every offer was tried.
   *
   * The write seam reports per-offer failures instead of stopping at the first,
   * so one rejected offer never leaves its siblings unwritten; throwing here
   * then puts the whole idempotent sequence back on the retry ladder, where the
   * offers that did land are re-sent under the same keys and observation (a
   * no-op for a command-keyed destination) and the failed ones get another go.
   *
   * When EVERY failure is contention - a peer holds the offer's write lock - the
   * guard is working, not the job failing, so it surfaces as the core
   * `ContendedWriteError` the runner defers without spending an attempt (the
   * `marketplace.offerQuantity.update` handler's rule, #2617 review).
   */
  private throwIfIncomplete(
    result: UpdateOfferQuantitiesBatchResult,
    internalOrderId: string
  ): void {
    if (result.failed.length === 0) return;
    const codes = [...new Set(result.failed.map((failure) => failure.errorCode))];
    this.logger.error(
      `cancellation_restore_write_incomplete order=${internalOrderId} ` +
        `written=${String(result.succeeded.length)} failed=${String(result.failed.length)} ` +
        `codes=${codes.join(',')}`,
    );
    if (result.failed.every((failure) => failure.errorCode === 'write_contended')) {
      throw new ContendedWriteError(
        `Stock restore for order ${internalOrderId} contended on ${result.failed.length} offer(s)`,
        result.failed[0].offerId,
      );
    }
    throw new OfferStockRestoreWriteIncompleteError(internalOrderId, result.failed.length, codes);
  }

  /** A non-restoring exit that still reports what the release did. */
  private skipped(
    release: CloseForOrderResult,
    outcome: Exclude<OfferStockRestoreResult['outcome'], 'restored'>,
  ): OfferStockRestoreResult {
    return {
      released: release.closed,
      alreadyTerminal: release.alreadyTerminal,
      offersRestored: 0,
      outcome,
    };
  }


  /**
   * Whether the source marketplace participates in core-driven stock restore:
   * its `OfferManager` adapter declares `OfferStockRestorer`. All three
   * "doesn't participate" paths are routine no-ops, logged at debug - never
   * `warn` (this fires on every cancellation platform-wide) and never thrown (a
   * thrown capability error would fail the job and dead-letter it):
   *   - `OfferManager` not supported by the adapter, or not enabled on the
   *     connection → `CapabilityNotSupportedException` (and its
   *     `CapabilityNotEnabledException` subclass);
   *   - adapter present but does not implement `OfferStockRestorer` (its
   *     marketplace restores its own stock on cancellation).
   */
  private async participatesInRestore(
    connectionId: string,
    internalOrderId: string,
  ): Promise<boolean> {
    let adapter: OfferManagerPort;
    try {
      adapter = await this.integrationsService.getCapabilityAdapter<OfferManagerPort>(
        connectionId,
        'OfferManager',
      );
    } catch (error) {
      if (error instanceof CapabilityNotSupportedException) {
        this.logger.debug(
          `Stock-restore skipped: connection does not support/enable OfferManager [connectionId=${connectionId}, orderId=${internalOrderId}]`,
        );
        return false;
      }
      throw error;
    }

    if (!isOfferStockRestorer(adapter)) {
      this.logger.debug(
        `Stock-restore skipped: adapter does not implement OfferStockRestorer (marketplace restores its own stock) [connectionId=${connectionId}, orderId=${internalOrderId}]`,
      );
      return false;
    }

    return true;
  }

  /**
   * Pull the resolved internal variant ids from the persisted order snapshot.
   * `recordStatus='ready'` snapshots store the unified `Order` whose items carry
   * `variantId`; an `awaiting_mapping` snapshot (raw IncomingOrder) carries no
   * variant ids and yields an empty list (no-op). Reads defensively without
   * binding to the snapshot's full JSON layout. Deduped, order-preserving.
   */
  private collectVariantIds(snapshot: Record<string, unknown>): string[] {
    const items = snapshot.items;
    if (!Array.isArray(items)) {
      return [];
    }
    const seen = new Set<string>();
    for (const item of items) {
      if (item && typeof item === 'object') {
        const variantId = (item as { variantId?: unknown }).variantId;
        if (typeof variantId === 'string' && variantId.length > 0) {
          seen.add(variantId);
        }
      }
    }
    return [...seen];
  }

  /**
   * Map each variant id to its distinct external offer id on the connection.
   * Queries the `Offer` mappings per variant (`internalId` filter;
   * `externalId`=offer id, `internalId`=variant id). Variants with no offer
   * mapping are omitted; the first mapping wins when a variant has several.
   */
  /**
   * EVERY offer mapped to each variant, not the first one. A variant that was
   * relisted carries its old ended offer beside the live one, and the page has
   * no order that puts the live one first: restoring "the first mapping" wrote
   * the cancelled unit back to an ended offer and left the live one short
   * (E2E-26). The value written is absolute, so writing it to the ended offer
   * too is harmless - the same rule `inventory.propagateToMarketplaces` follows.
   */
  private async resolveExternalOfferIds(
    connectionId: string,
    variantIds: string[],
  ): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    for (const variantId of variantIds) {
      const page = await this.offerMappings.findMappingPage(
        { connectionId, internalId: variantId },
        { limit: OFFER_MAPPING_PAGE_LIMIT, offset: 0 },
      );
      const externalIds = page.items.map((mapping) => mapping.externalId);
      if (externalIds.length > 0) {
        result.set(variantId, externalIds);
      }
    }
    return result;
  }

}
