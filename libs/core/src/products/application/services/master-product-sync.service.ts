/**
 * Master Product Sync Service
 *
 * Core-owned orchestration for syncing product data from a master connection
 * to canonical storage.
 *
 * @module libs/core/src/products/application/services
 */

import { randomUUID } from 'node:crypto';
import { Injectable, Inject, Optional } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import { sanitizeStoredHtml } from '@openlinker/shared/html';
import {
  IIntegrationsService,
  INTEGRATIONS_SERVICE_TOKEN,
  IEntityClaimService,
  ENTITY_CLAIM_SERVICE_TOKEN,
} from '@openlinker/core/integrations';
import { IIdentifierMappingService, IDENTIFIER_MAPPING_SERVICE_TOKEN, CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';
import { EventPublisherPort, EVENT_PUBLISHER_TOKEN } from '@openlinker/core/events';
import {
  BUNDLE_MASTER_SYNC_SERVICE_TOKEN,
  PRODUCTS_SERVICE_TOKEN,
  TAX_RATE_JOURNAL_SERVICE_TOKEN,
  PRICE_CHANGE_OBSERVER_TOKEN,
} from '../../products.tokens';
import type {
  ImportedBundleDefinition,
  SyncedMasterProduct,
} from '../../domain/types/bundle-master-import.types';
import { IBundleMasterSyncService } from './bundle-master-sync.service.interface';
import type { PriceBaseline } from '../types/price-baseline.types';
import { PriceChangeObserverPort } from '../../domain/ports/price-change-observer.port';
import { ITaxRateJournalService } from './tax-rate-journal.service.interface';
import { IProductsService } from './products.service.interface';
import type { ProductMasterPort } from '../../domain/ports/product-master.port';
import { isProductTaxRateReader } from '../../domain/ports/capabilities/product-tax-rate-reader.capability';
import { isBulkProductReader } from '../../domain/ports/capabilities/bulk-product-reader.capability';
import type { TaxRateResolution, TaxRateUnknownReason } from '../../domain/types/tax-rate.types';
import { isPersistableTaxRateRead } from '../../domain/types/tax-rate.types';
import type { Product } from '../../domain/entities/product.entity';
import type { ProductVariant } from '../../domain/entities/product-variant.entity';
import { MasterProductNotFoundError } from '../../domain/exceptions/master-product-not-found.error';
import {
  MASTER_DELETION_EVENT_STREAM,
  MASTER_DELETION_EVENT_SCHEMA_VERSION,
  MASTER_PRODUCT_STALE_EVENT,
  MASTER_VARIANT_STALE_EVENT,
  type MasterDeletionEventPayload,
} from '../../domain/types/master-deletion-events.types';
import { normalizeBarcode, normalizeToEan13 } from '../../domain/utils/barcode-normalization';
import { normalizeVariantImages } from '../../domain/utils/variant-images';
import type {
  IMasterProductSyncService,
  MasterProductBatchSyncFailure,
  MasterProductBatchSyncResult,
  MasterProductSyncResult,
  MasterTaxRateChange,
  PruneSkippedReason,
} from './master-product-sync.service.interface';

@Injectable()
export class MasterProductSyncService implements IMasterProductSyncService {
  private readonly logger = new Logger(MasterProductSyncService.name);

  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly productsService: IProductsService,
    @Inject(EVENT_PUBLISHER_TOKEN)
    private readonly eventPublisher: EventPublisherPort,
    @Inject(ENTITY_CLAIM_SERVICE_TOKEN)
    private readonly entityClaims: IEntityClaimService,
    // #2250: provenance for every rate this sync observes. Append-only and
    // change-only, so an unchanged catalogue writes nothing.
    @Inject(TAX_RATE_JOURNAL_SERVICE_TOKEN)
    private readonly taxRateJournal: ITaxRateJournalService,
    // Recurring price propagation (#3143, ADR-072). Optional: a host that
    // never wires an implementation (via a `@Global()` binding module —
    // see the port's docblock) degrades to "no price-change detection",
    // never a boot failure.
    @Optional()
    @Inject(PRICE_CHANGE_OBSERVER_TOKEN)
    private readonly priceChangeObserver?: PriceChangeObserverPort,
    // Automatic import of bundle compositions (#4770). Provided by this module;
    // optional only so a test or host that builds the sync by hand needs no stub.
    @Optional()
    @Inject(BUNDLE_MASTER_SYNC_SERVICE_TOKEN)
    private readonly bundleImport?: IBundleMasterSyncService
  ) {}

  async syncFromMasterByExternalId(
    connectionId: string,
    externalId: string
  ): Promise<MasterProductSyncResult> {
    const productAdapter = await this.integrationsService.getCapabilityAdapter<ProductMasterPort>(
      connectionId,
      'ProductMaster'
    );
    const internalProductId = await this.identifierMapping.getOrCreateInternalId(
      CORE_ENTITY_TYPE.Product,
      externalId,
      connectionId
    );
    const priceBaseline = this.priceChangeObserver
      ? await this.fetchPriceBaseline([internalProductId])
      : null;
    const result = await this.syncOneFromMaster(
      connectionId,
      externalId,
      productAdapter,
      internalProductId,
      priceBaseline
    );
    if (result.masterDeleted || this.bundleImport === undefined) {
      return result;
    }
    const bundlesImported = await this.importBundles(connectionId, productAdapter, [
      { externalProductId: externalId, productId: internalProductId },
    ]);
    return { ...result, bundlesImported };
  }

  /**
   * Sync a page of products through one adapter instance (#2593).
   *
   * The adapter is resolved ONCE and passed into every iteration, which is the
   * whole mechanism: `getCapabilityAdapter` constructs a fresh adapter per call,
   * so a per-product resolution throws away whatever that adapter cached. With
   * one instance, a master declaring `BulkProductReader` can hydrate the page up
   * front and the loop below - unchanged, guards included - reads from that.
   *
   * The prefetch is best-effort in both directions: a master declaring nothing
   * is skipped, and one whose prefetch throws is logged and then treated as if
   * it declared nothing. Neither can change the outcome of a single product,
   * only the number of requests spent on it.
   *
   * The price-change baseline read is batched the same way (#3159 review):
   * `internalProductId`s are resolved for the WHOLE page first, and — when a
   * price-change observer is wired — `IProductsService.getVariantsByProductIds`
   * reads every resolved product's current variant prices in ONE query,
   * rather than the per-product `getVariantsByProductId` a naive per-item loop
   * would pay for (N round trips for N products). That read happens BEFORE
   * any product in the page is upserted, which satisfies the same "read
   * before the upsert overwrites it" requirement `syncOneFromMaster` states
   * for the single-product path — no product in this page has been touched
   * yet at that point.
   */
  async syncFromMasterByExternalIds(
    connectionId: string,
    externalIds: readonly string[]
  ): Promise<MasterProductBatchSyncResult> {
    const productAdapter = await this.integrationsService.getCapabilityAdapter<ProductMasterPort>(
      connectionId,
      'ProductMaster'
    );

    let prefetched = false;
    if (isBulkProductReader(productAdapter) && externalIds.length > 0) {
      try {
        await productAdapter.prefetchProducts(externalIds);
        prefetched = true;
      } catch (error) {
        this.logger.warn(
          `[master-sync] bulk prefetch failed, falling back to per-product reads: ` +
            `connectionId=${connectionId} products=${String(externalIds.length)} ` +
            `error=${(error as Error).message}`
        );
      }
    }

    const results: MasterProductSyncResult[] = [];
    const failures: MasterProductBatchSyncFailure[] = [];

    // Resolve internal ids for the whole page up front — a resolution
    // failure is isolated to its own product exactly as it always was,
    // since it happened inside the per-product try/catch below before this
    // change too.
    const internalIdByExternalId = new Map<string, string>();
    for (const externalId of externalIds) {
      try {
        internalIdByExternalId.set(
          externalId,
          await this.identifierMapping.getOrCreateInternalId(
            CORE_ENTITY_TYPE.Product,
            externalId,
            connectionId
          )
        );
      } catch (error) {
        failures.push({
          externalId,
          message: error instanceof Error ? error.message : String(error),
          error,
        });
      }
    }

    const priceBaseline = this.priceChangeObserver
      ? await this.fetchPriceBaseline([...internalIdByExternalId.values()])
      : null;

    const synced: SyncedMasterProduct[] = [];
    for (const [externalId, internalProductId] of internalIdByExternalId) {
      // Per product, so one failure costs one product rather than the page. The
      // caller re-enqueues what failed as an ordinary per-product job.
      try {
        const result = await this.syncOneFromMaster(
          connectionId,
          externalId,
          productAdapter,
          internalProductId,
          priceBaseline
        );
        results.push(result);
        if (!result.masterDeleted) {
          synced.push({ externalProductId: externalId, productId: internalProductId });
        }
      } catch (error) {
        failures.push({
          externalId,
          message: error instanceof Error ? error.message : String(error),
          error,
        });
      }
    }

    // After the whole page, so a bundle whose components sit later in the same
    // page finds them already in OpenLinker.
    const bundlesImported = await this.importBundles(connectionId, productAdapter, synced);

    return { results, failures, prefetched, bundlesImported };
  }

  /**
   * Import the bundle compositions of the products just synced (#4770), through
   * the same adapter instance. Best-effort: the products are already saved, so a
   * failure here is logged and never fails the sync.
   */
  private async importBundles(
    connectionId: string,
    productAdapter: ProductMasterPort,
    products: readonly SyncedMasterProduct[]
  ): Promise<ImportedBundleDefinition[]> {
    if (this.bundleImport === undefined || products.length === 0) {
      return [];
    }
    try {
      return await this.bundleImport.importAfterProductSync(connectionId, productAdapter, products);
    } catch (error) {
      this.logger.warn(
        `bundle_master_import_failed connectionId=${connectionId} products=${String(products.length)}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
      return [];
    }
  }

  /**
   * The batched "current variant prices" read a price-change baseline needs
   * (#3159 review): one query for however many product ids are given, rather
   * than `getVariantsByProductId` called once per product. Used identically
   * by the single-product and the page-batched sync paths — the single path
   * simply passes an array of one. The same read carries the ADR-077
   * `priceBasisPending` flag, so marking a correction costs no extra query.
   */
  private async fetchPriceBaseline(internalProductIds: readonly string[]): Promise<PriceBaseline> {
    const variants = await this.productsService.getVariantsByProductIds(internalProductIds);
    return {
      prices: new Map(variants.map((v) => [v.id, v.price ?? null])),
      basisPending: new Set(variants.filter((v) => v.priceBasisPending === true).map((v) => v.id)),
    };
  }

  private async syncOneFromMaster(
    connectionId: string,
    externalId: string,
    productAdapter: ProductMasterPort,
    internalProductId: string,
    priceBaseline: PriceBaseline | null
  ): Promise<MasterProductSyncResult> {
    // One correlation id per sync run — ties log lines, the deletion event,
    // and (downstream, #1689) the stale-offer-pause job together.
    const correlationId = randomUUID();

    // `internalProductId` is resolved by the caller now (#3159 review), so a
    // page-batched sync resolves it once per product rather than twice.

    // Pull product and variants from adapter. A master-side deletion surfaces
    // as the neutral MasterProductNotFoundError (adapters translate their 404 at
    // the port boundary, #1599) — distinct from a transient failure, which
    // rethrows unchanged so the job stays retryable.
    let productFromAdapter: Product;
    let variantsFromAdapter: ProductVariant[];
    try {
      productFromAdapter = await productAdapter.getProduct(internalProductId);
      variantsFromAdapter = await productAdapter.getProductVariants(internalProductId);
    } catch (error) {
      if (error instanceof MasterProductNotFoundError) {
        return this.markProductDeletedAtMaster({
          connectionId,
          externalId,
          internalProductId,
          correlationId,
        });
      }
      throw error;
    }

    // Convert port -> domain entities
    const product = this.toDomainProduct(productFromAdapter);
    if (
      (productFromAdapter.description ?? null) !== null &&
      product.description !== productFromAdapter.description
    ) {
      // Logged, because the alternative is a silent rewrite of the operator's own
      // catalogue copy: `ContentDraftService` warns on all three of its branches
      // for the same reason. One line per altered product, with the ids needed to
      // find it - this runs inside a catalogue loop, so it says what changed
      // rather than dumping either value.
      this.logger.warn(
        `[master-sync] description sanitized on pull: connectionId=${connectionId} ` +
          `externalId=${externalId} internalId=${internalProductId} correlationId=${correlationId} ` +
          `before=${(productFromAdapter.description ?? '').length}B after=${(product.description ?? '').length}B`,
      );
    }
    const variants = variantsFromAdapter.map((v) => this.toDomainVariant(v, internalProductId));

    // The caller already read prices BEFORE any product in the page was
    // upserted (#3159 review — batched via `fetchPriceBaseline`, one query
    // for the whole page rather than one per product) — the only way to
    // know whether the master's price actually CHANGED (#3143, ADR-072).
    // `priceBaseline` is `null` when no observer is wired (the
    // common case today), so this never cost a query on a host that hasn't
    // opted into recurring price propagation.

    // Upsert into canonical storage (upsert clears any prior staleness on the
    // reappearing variants — see repository toOrmEntity).
    await this.productsService.upsertProduct(product);
    if (variants.length > 0) {
      await this.productsService.upsertVariants(internalProductId, variants);
      await this.fillPhysicalData(variants, internalProductId, connectionId, correlationId);
    }

    let priceChangeObserverFailures = 0;
    if (priceBaseline) {
      if (product.currency) {
        priceChangeObserverFailures = await this.notifyPriceChanges(
          connectionId,
          product.currency,
          variants,
          priceBaseline
        );
      } else {
        // An observer IS wired (`priceBaseline` non-null) but this
        // master product carries no currency (`Product.currency` is nullable),
        // so every price change on it goes unreported with no trace — logged
        // here rather than silently swallowed (#3159 review): counting it
        // into `priceChangeObserverFailures` would conflate "the observer call
        // itself failed" with "we never attempted it", a different fact with
        // a different remedy (fix the master's currency, not retry a call).
        this.logger.warn(
          `price_change_observer_skipped_no_currency - internalProductId=${internalProductId} ` +
            `connectionId=${connectionId} has no currency recorded, so ${variants.length} ` +
            `variant(s)' price changes could not be checked against the price-change observer this pass`
        );
      }
    }

    // Pull the tax rate onto the catalogue projection (#2054, ADR-063 § 4), in
    // the same pass that already refreshes price and currency. Best-effort and
    // strictly after the upserts: a rate read that fails must not cost the
    // catalogue its product body, and leaving the row untouched keeps it in the
    // honest `never checked` state rather than recording a false `no rate`.
    const taxRateChanges = await this.syncTaxRate(
      productAdapter,
      internalProductId,
      variants,
      connectionId,
      correlationId
    );

    // Soft-mark any previously-known variant absent from this master response as
    // stale (#1599 — the products-context counterpart of the inventory prune).
    // Guarded against a false positive: a successful pull returning ZERO variants
    // is ambiguous (a genuinely emptied product vs. a flaky master response), and
    // pruning against an empty keep-set would stale every variant. A real full
    // deletion arrives as MasterProductNotFoundError (markProductDeletedAtMaster) — the
    // authoritative signal — so here we only prune when the master actually
    // enumerated variants, and skip (with a warning) on an empty response.
    let markedStale: string[] = [];
    let pruneSkipped = false;
    let pruneSkippedReason: PruneSkippedReason = null;
    if (variants.length > 0) {
      // The prune is connection-blind (it keys on internalProductId alone), so
      // it is only safe while this connection is the sole ProductMaster claiming
      // that id (#1904).
      pruneSkipped = await this.isPruneBlockedByRivalMaster(
        connectionId,
        externalId,
        internalProductId
      );
      if (pruneSkipped) {
        pruneSkippedReason = 'rival';
      } else {
        markedStale = await this.productsService.markVariantsStaleExcept(
          internalProductId,
          variants.map((v) => v.id)
        );
        if (markedStale.length > 0) {
          this.logger.warn(
            `Master product sync marked variants stale (connection: ${connectionId}, externalId: ${externalId}, internalProductId: ${internalProductId}, correlationId: ${correlationId}, markedStale=${markedStale.length})`
          );
          await this.publishDeletionEvent(false, {
            connectionId,
            internalProductId,
            variantIds: markedStale,
            externalId,
            correlationId,
          });
        }
      }
    } else {
      // Reported, not just logged: before #2222 a skipped prune was invisible to
      // the caller, because `pruneSkipped` means rival-blocked only.
      pruneSkippedReason = 'empty-response';
      this.logger.warn(
        `Master product sync returned 0 variants for an existing product — skipping prune to avoid staling all variants on a possibly-transient empty response (connection: ${connectionId}, externalId: ${externalId}, internalProductId: ${internalProductId}, correlationId: ${correlationId})`
      );
    }

    this.logger.debug(
      `Master product sync complete (connection: ${connectionId}, externalId: ${externalId}, internalProductId: ${internalProductId}, correlationId: ${correlationId}, variants: ${variants.length}, markedStale=${markedStale.length}, pruneSkipped=${pruneSkipped})`
    );

    return {
      internalProductId,
      variantsUpserted: variants.length,
      masterDeleted: false,
      pruneSkipped,
      pruneSkippedReason,
      // #2263: a variant marked stale by the prune above is deliberately NOT
      // filtered out here. Its offers are being paused by the #1689 chain, and
      // dropping the rate would leave a paused offer carrying a rate the shop
      // no longer states - the propagation is idempotent and harmless, whereas
      // a silently-skipped rate is invisible.
      taxRateChanges,
      priceChangeObserverFailures,
    };
  }

  /**
   * Ask the master what tax the product carries and store the answer (#2054).
   *
   * Three properties are deliberate.
   *
   * **A master with no answer is not asked.** `isProductTaxRateReader` narrows
   * the already-dispatched adapter; a master that does not implement the
   * capability leaves the row untouched, so it stays *never checked* rather
   * than being recorded as *checked, no rate*. The two drive different operator
   * copy and only one of them holds documents.
   *
   * **An `unknown` answer IS recorded - unless it is `unreadable`.** A null code
   * with a real timestamp says "the master answered, and what it said was 'I
   * have no rate for this'", which is why the timestamp column exists;
   * `not-configured` and `ambiguous` are exactly that, and skipping them would
   * make a configured-but-rate-less catalogue indistinguishable from one nobody
   * has synced. `unreadable` is the opposite: the read did not establish
   * anything, so persisting it would turn one flaky settings call into a whole
   * catalogue recorded as *no rate* - a state that blocks documents and refuses
   * publishes. It leaves the row untouched, exactly like a throw does
   * (`product-tax-rate-reader.capability.ts` states the same rule).
   *
   * **A throw is swallowed, and leaves the row untouched.** A transport failure
   * says nothing about the shop's configuration, so recording anything would be
   * a claim the read does not support; the next sync asks again. Swallowed per
   * product, and per variant inside the loop, so one unreadable row cannot cost
   * the rest of the sweep its rates.
   *
   * **An `inherited` variant read CLEARS any stored override.** It is the
   * variant saying it has no rate of its own, so the honest row is the absent
   * one - and until this cleared, a variation moved back to the product's tax
   * class kept settling every order line at the override it used to carry.
   */
  private async syncTaxRate(
    adapter: ProductMasterPort,
    internalProductId: string,
    variants: readonly ProductVariant[],
    connectionId: string,
    correlationId: string
  ): Promise<MasterTaxRateChange[]> {
    if (!isProductTaxRateReader(adapter)) return [];

    const readAt = new Date();
    // #2263: what the shop's own override was BEFORE this read, per variant, so
    // a product-level change can be resolved to the variants it actually
    // reaches. Seeded from the upserted entities and updated as the loop below
    // stores or clears each override.
    const ownVariantRate = new Map<string, string | null>(
      variants.map((variant) => [variant.id, variant.taxRate ?? null])
    );
    let productRateChangedTo: string | null = null;
    const variantChanges: MasterTaxRateChange[] = [];
    try {
      const productRate = await adapter.readProductTaxRate({ productId: internalProductId });
      if (isPersistableTaxRateRead(productRate)) {
        const storedProductRate = this.toStoredTaxRate(productRate, readAt);
        await this.productsService.recordProductTaxRate(internalProductId, storedProductRate);
        const productRateChanged = await this.journalObservation(
          internalProductId,
          null,
          connectionId,
          storedProductRate.code,
          readAt
        );
        if (productRateChanged && storedProductRate.code !== null) {
          productRateChangedTo = storedProductRate.code;
        }
      } else {
        this.logUnpersistedRead(productRate, connectionId, internalProductId, null, correlationId);
      }

      // Only a variant-keyed master gets per-variant reads. On a product-keyed
      // one (PrestaShop) every variant would echo the product's rate, and
      // storing that as an override would turn a shared value into N copies
      // that drift the moment the product's changes.
      if (adapter.readsTaxRatePerVariant?.() !== true) {
        return this.resolveTaxRateChanges(productRateChangedTo, ownVariantRate, variantChanges);
      }

      for (const variant of variants) {
        // Per variant, so an unreadable or failing variant leaves its own row
        // untouched without costing its siblings their reads.
        try {
          const variantRate = await adapter.readProductTaxRate({
            productId: internalProductId,
            variantId: variant.id,
          });

          // `inherited` means the variant defers to the product, which is not an
          // override at all - so any override the shop used to carry is REMOVED
          // rather than left standing. Skipping the row (the pre-review
          // behaviour) meant a variation moved back to `tax_class: 'parent'`
          // kept its old code forever, and `effectiveTaxRate` prefers a known
          // variant code over the product's - so every later order line settled
          // at the stale rate, with no journal entry to show it had happened.
          if (variantRate.kind === 'inherited') {
            await this.productsService.clearVariantTaxRate(variant.id);
            // The variant now defers to the product, so the product's rate is
            // what reaches its offers - which `resolveTaxRateChanges` derives
            // from this map rather than from the value the variant used to hold.
            ownVariantRate.set(variant.id, null);
            // Journalled like the other two states: the transition off an
            // override is precisely the change an operator needs to see, and
            // the journal is change-only, so a variant that never had one
            // writes nothing.
            await this.journalObservation(
              internalProductId,
              variant.id,
              connectionId,
              null,
              readAt
            );
            continue;
          }

          if (!isPersistableTaxRateRead(variantRate)) {
            this.logUnpersistedRead(
              variantRate,
              connectionId,
              internalProductId,
              variant.id,
              correlationId
            );
            continue;
          }

          const storedVariantRate = this.toStoredTaxRate(variantRate, readAt);
          await this.productsService.recordVariantTaxRate(variant.id, storedVariantRate);
          const variantRateChanged = await this.journalObservation(
            internalProductId,
            variant.id,
            connectionId,
            storedVariantRate.code,
            readAt
          );
          ownVariantRate.set(variant.id, storedVariantRate.code);
          if (variantRateChanged && storedVariantRate.code !== null) {
            variantChanges.push({ variantId: variant.id, taxRate: storedVariantRate.code });
          }
        } catch (error) {
          this.logger.warn(
            `[master-sync] variant tax-rate read failed, leaving the override unchanged: ` +
              `connectionId=${connectionId} internalProductId=${internalProductId} ` +
              `variantId=${variant.id} correlationId=${correlationId} ` +
              `error=${(error as Error).message}`
          );
        }
      }
    } catch (error) {
      this.logger.warn(
        `[master-sync] tax-rate read failed, leaving the catalogue row unchanged: ` +
          `connectionId=${connectionId} internalProductId=${internalProductId} ` +
          `correlationId=${correlationId} error=${(error as Error).message}`
      );
    }
    return this.resolveTaxRateChanges(productRateChangedTo, ownVariantRate, variantChanges);
  }

  /**
   * Turn what changed at the shop into the per-variant rates that reach offers
   * (#2263).
   *
   * A product-level change reaches every variant with no override of its own -
   * the `effectiveTaxRate` rule, applied here rather than restated at the
   * consumer, so the propagation and an invoice line can never disagree about
   * which value a variant carries. A variant that changed on its own account
   * wins over the product's, and is never listed twice.
   */
  private resolveTaxRateChanges(
    productRateChangedTo: string | null,
    ownVariantRate: ReadonlyMap<string, string | null>,
    variantChanges: readonly MasterTaxRateChange[]
  ): MasterTaxRateChange[] {
    const changes = [...variantChanges];
    if (productRateChangedTo === null) return changes;

    const alreadyNamed = new Set(changes.map((change) => change.variantId));
    for (const [variantId, ownRate] of ownVariantRate) {
      // An own rate the shop actually states masks the product's; an absent or
      // blank one is "no opinion", matching `taxRateState`'s own reading.
      const hasOwnRate = ownRate !== null && ownRate.trim() !== '';
      if (hasOwnRate || alreadyNamed.has(variantId)) continue;
      changes.push({ variantId, taxRate: productRateChangedTo });
    }
    return changes;
  }

  /**
   * An answer that establishes nothing is worth a line, because it leaves the
   * catalogue row as it was and would otherwise be invisible.
   */
  private logUnpersistedRead(
    resolution: TaxRateResolution,
    connectionId: string,
    internalProductId: string,
    variantId: string | null,
    correlationId: string
  ): void {
    const detail =
      resolution.kind === 'unknown'
        ? `reason=${resolution.reason} detail=${resolution.detail ?? 'none'}`
        : `kind=${resolution.kind}`;
    this.logger.warn(
      `[master-sync] tax-rate read established nothing, leaving the row unchanged: ` +
        `connectionId=${connectionId} internalProductId=${internalProductId} ` +
        `variantId=${variantId ?? 'none'} correlationId=${correlationId} ${detail}`
    );
  }

  /**
   * Journal what the shop said (#2250).
   *
   * Best-effort and separate from the catalogue write: the journal is
   * provenance, so losing an entry costs an audit trail rather than a rate, and
   * failing the sync over it would trade the thing that matters for the thing
   * that explains it.
   */
  private async journalObservation(
    productId: string,
    variantId: string | null,
    connectionId: string,
    taxRate: string | null,
    observedAt: Date
  ): Promise<boolean> {
    try {
      // #2263: the journal's change-only rule is also the propagation trigger.
      // An entry means the shop's answer MOVED, so reusing it is what keeps a
      // twenty-minute sweep over an unchanged catalogue from enqueueing an
      // offer write per product per tick.
      return (await this.taxRateJournal.record({
        productId,
        variantId,
        connectionId,
        origin: 'shop',
        taxRate,
        observedAt,
      })) !== null;
    } catch (error) {
      this.logger.warn(
        `[master-sync] tax-rate journal write failed (provenance only, catalogue is unaffected): ` +
          `productId=${productId} variantId=${variantId ?? 'none'} error=${(error as Error).message}`
      );
      // A lost provenance row must not become a propagated rate: the trigger is
      // "the journal recorded a change", and this run cannot say that it did.
      return false;
    }
  }

  /** A resolution becomes a stored row; `unknown` stores a null code, not a zero. */
  private toStoredTaxRate(
    resolution: TaxRateResolution,
    readAt: Date
  ): { code: string | null; countryIso2: string | null; readAt: Date; unknownReason: TaxRateUnknownReason | null } {
    return resolution.kind === 'resolved'
      ? { code: resolution.code, countryIso2: resolution.countryIso2, readAt, unknownReason: null }
      // #2264: `resolution.kind === 'unknown'` is the only other persistable
      // arm here (`inherited` clears the row through a different path), so
      // `resolution.reason` is always in scope.
      : {
          code: null,
          countryIso2: null,
          readAt,
          unknownReason: resolution.kind === 'unknown' ? resolution.reason : null,
        };
  }

  /**
   * Product deleted at the master: mark every one of its variants stale (empty
   * keep-set), emit `master.product.stale`, and signal a business failure so
   * the handler does NOT retry a permanent condition (#1599, ADR-007).
   */
  async markProductDeletedAtMaster(input: {
    connectionId: string;
    externalId: string;
    internalProductId: string;
    correlationId: string;
  }): Promise<MasterProductSyncResult> {
    const { connectionId, externalId, internalProductId, correlationId } = input;
    // Same guard as the partial-prune path: a 404 from ONE master must not stale
    // rows a sibling ProductMaster still considers live (#1904).
    if (await this.isPruneBlockedByRivalMaster(connectionId, externalId, internalProductId)) {
      return {
        internalProductId,
        variantsUpserted: 0,
        masterDeleted: true,
        pruneSkipped: true,
        pruneSkippedReason: 'rival',
        // A deletion read no rate, so it changed none. Never an empty array
        // standing in for "we did not look" - this path did not look.
        taxRateChanges: [],
        // A deletion never reads a price either — nothing to fail.
        priceChangeObserverFailures: 0,
      };
    }

    const markedStale = await this.productsService.markVariantsStaleExcept(internalProductId, []);
    if (markedStale.length > 0) {
      await this.publishDeletionEvent(true, {
        connectionId,
        internalProductId,
        variantIds: markedStale,
        externalId,
        correlationId,
      });
    }
    this.logger.warn(
      `Master product deleted — marked variants stale (connection: ${connectionId}, externalId: ${externalId}, internalProductId: ${internalProductId}, correlationId: ${correlationId}, markedStale=${markedStale.length})`
    );
    return {
      internalProductId,
      variantsUpserted: 0,
      masterDeleted: true,
      pruneSkipped: false,
      pruneSkippedReason: null,
      taxRateChanges: [],
      priceChangeObserverFailures: 0,
    };
  }

  /**
   * Connection-ownership guard for the staleness prune (#1904).
   *
   * `product_variants` carries no connection provenance, so a prune keyed on the
   * internal product id sweeps every variant of that id regardless of which
   * connection wrote it. That is safe only while ONE connection with
   * `ProductMaster` enabled claims the id - the normal case, since
   * `getOrCreateInternalId` namespaces per `(entityType, externalId,
   * connectionId)`. If a second capable claimant exists, the prune cannot be
   * attributed, so it is withheld (never staling a sibling's live rows) and the
   * condition is logged for operator intervention.
   */
  private async isPruneBlockedByRivalMaster(
    connectionId: string,
    externalId: string,
    internalProductId: string
  ): Promise<boolean> {
    const rivals = await this.entityClaims.findRivalClaimants({
      entityType: CORE_ENTITY_TYPE.Product,
      internalId: internalProductId,
      capability: 'ProductMaster',
      excludeConnectionId: connectionId,
    });
    if (rivals.length === 0) {
      return false;
    }
    this.logger.error(
      `products_prune_skipped_rival_master_connections - internal product id is claimed by more than one ProductMaster connection, so the staleness prune cannot be attributed and was withheld (connection: ${connectionId}, externalId: ${externalId}, internalProductId: ${internalProductId}, rivals=${rivals.join(',')})`
    );
    return true;
  }

  /**
   * Reports every variant whose price CHANGED in this pass to the optional
   * observer (#3143, ADR-072). Best-effort — a failure here must never fail
   * the catalogue sync it rides along, so every call is individually caught
   * and logged.
   *
   * "Changed" excludes ONLY a variant whose price is unset AFTER
   * (`newAmount === null` — nothing to publish) and a variant with a
   * previously-recorded price that is UNCHANGED (`hadPriorRow &&
   * oldAmount === newAmount`). A variant seen for the first time
   * (`previousAmount` absent from the map — no row existed to have a price at
   * all) and a variant whose previously-recorded price was itself `null` are
   * NOT excluded: both report through, with `sourceOldAmount: null` — a value
   * appearing where none existed before is a real change, and the observer
   * must report the missing baseline honestly rather than have this pass hide
   * it (#3159 review, BLOCKING: the caller must never fabricate `old = new`
   * from that `null`).
   *
   * A failure is logged at ERROR (never `warn`) with a greppable token, and
   * COUNTED in the returned total (#3159 review): there is no reconcile pass
   * for a missed price-change notification anywhere in the tree, and the
   * upsert this call rides along with has already overwritten the "changed"
   * signal by the time this runs — a `TypeError` (a programming error) is
   * therefore just as permanently lost as a transient failure, and swallowing
   * it at `warn` with nothing counted made a permanently-failing detector
   * indistinguishable from a healthy one with no price changes to report.
   */
  private async notifyPriceChanges(
    sourceConnectionId: string,
    sourceCurrency: string,
    variants: ProductVariant[],
    priceBaseline: PriceBaseline
  ): Promise<number> {
    let failures = 0;
    // ADR-077 correction window: a pending variant is settled once its price
    // was reported, or turned out unchanged. One whose report failed stays
    // pending, so its next move is still held for manual review.
    const settledBasis: string[] = [];
    for (const variant of variants) {
      const newAmount = variant.price ?? null;
      const hadPriorRow = priceBaseline.prices.has(variant.id);
      const oldAmount = priceBaseline.prices.get(variant.id) ?? null;
      if (newAmount === null) {
        if (oldAmount !== null) {
          // Nothing is published for a missing price, so the channel keeps the
          // last one it was given. Since ADR-077 a master states "no price"
          // when it cannot produce a gross figure (a tax setup it cannot
          // resolve), which is a fact an operator needs to see rather than a
          // silent skip.
          this.logger.warn(
            `master_price_lost - variant=${variant.id} connectionId=${sourceConnectionId} had a ` +
              `price of ${oldAmount} and the master now reports none; live offers keep the old ` +
              `price until the master can state a gross price again`
          );
        }
        continue;
      }
      const basisPending = priceBaseline.basisPending.has(variant.id);
      if (hadPriorRow && oldAmount === newAmount) {
        if (basisPending) settledBasis.push(variant.id);
        continue; // unchanged — nothing to report
      }
      try {
        await this.priceChangeObserver?.onMasterPriceChanged({
          productVariantId: variant.id,
          sourceConnectionId,
          sourceOldAmount: hadPriorRow ? oldAmount : null,
          sourceNewAmount: newAmount,
          sourceCurrency,
          ...(basisPending ? { cause: 'tax-basis-correction' as const } : {}),
        });
        if (basisPending) settledBasis.push(variant.id);
      } catch (error) {
        failures++;
        this.logger.error(
          `price_change_observer_failed - a detected price change for variant=${variant.id} ` +
            `connectionId=${sourceConnectionId} was NOT reported to the price-change observer and ` +
            `is now unrecoverable (no reconcile pass exists for this yet, and the catalogue upsert ` +
            `already overwrote the prior price this pass compared against): ${(error as Error).message}`
        );
      }
    }
    if (settledBasis.length > 0) {
      try {
        await this.productsService.clearPriceBasisPending(settledBasis);
      } catch (error) {
        // Harmless to leave set: the next move re-reports as a correction,
        // which only means one more manual review.
        this.logger.warn(
          `price_basis_clear_failed - connectionId=${sourceConnectionId} variants=${settledBasis.length}: ` +
            `${(error as Error).message}`
        );
      }
    }
    return failures;
  }

  /**
   * Derives the event type from whether the whole product was pruned (empty
   * keep-set, `markProductDeletedAtMaster`) versus a partial variant-level prune —
   * a single derivation point so the two call sites can't drift out of sync.
   */
  private async publishDeletionEvent(
    wholeProduct: boolean,
    payload: MasterDeletionEventPayload
  ): Promise<void> {
    const eventType = wholeProduct ? MASTER_PRODUCT_STALE_EVENT : MASTER_VARIANT_STALE_EVENT;
    const now = new Date().toISOString();
    await this.eventPublisher.publish(MASTER_DELETION_EVENT_STREAM, {
      eventId: randomUUID(),
      eventType,
      payloadJson: JSON.stringify(payload),
      metadataJson: JSON.stringify({ schemaVersion: MASTER_DELETION_EVENT_SCHEMA_VERSION }),
      occurredAt: now,
      publishedAt: now,
    });
  }

  /**
   * Normalize adapter-produced product: coerce nullable fields to null.
   *
   * Adapters may omit createdAt/updatedAt — the repository populates them on
   * save via TypeORM's @CreateDateColumn/@UpdateDateColumn. Master-derived
   * fields spread through untouched; `currency` and `categories` (#1034) are
   * persisted by the repository, while `weight` remains intentionally transient
   * (no column — master-derived only).
   */
  private toDomainProduct(product: Product): Product {
    return {
      ...product,
      sku: product.sku ?? null,
      price: product.price ?? null,
      // #2198: shop-supplied HTML is untrusted - OpenLinker pulls whatever the
      // master returns, so a compromised or hostile source shop could otherwise
      // store a script vector that `RichTextView` would later render. Sanitized
      // HERE rather than in each adapter's mapper so every current and future
      // ProductMaster is covered by one call.
      description: sanitizeStoredHtml(product.description ?? null),
      images: product.images ?? null,
    };
  }

  /**
   * Persist the master's weight/dimensions onto variants that have none (#3650).
   *
   * Fill-when-NULL through a dedicated writer rather than the upsert, so a value
   * already present - typed by an operator or filled by an earlier pass - is
   * never overwritten (#3403's single-writer rule). Best-effort: the catalogue
   * body is already durable, and physical data is an enrichment, so a failure
   * here is logged and never fails the product sync.
   *
   * One statement for all of the product's variants: the catalogue sweep runs
   * this for every product on every tick, so a statement per variant would be
   * a standing per-tick cost on the path #2593/#2648 keep cheap. A non-zero
   * fill count is logged so adoption is observable - otherwise a shop whose
   * units resolved looks identical to one whose units did not.
   */
  private async fillPhysicalData(
    variants: ProductVariant[],
    internalProductId: string,
    connectionId: string,
    correlationId: string
  ): Promise<void> {
    const fills = variants
      .filter((v) =>
        [v.weightGrams, v.lengthMm, v.widthMm, v.heightMm].some((d) => typeof d === 'number')
      )
      .map((v) => ({
        variantId: v.id,
        weightGrams: v.weightGrams ?? null,
        lengthMm: v.lengthMm ?? null,
        widthMm: v.widthMm ?? null,
        heightMm: v.heightMm ?? null,
      }));
    if (fills.length === 0) {
      return;
    }
    try {
      const filled = await this.productsService.fillVariantsPhysicalDimensionsIfAbsent(fills);
      if (filled > 0) {
        this.logger.log(
          `[master-sync] filled physical data on ${filled} variant(s): ` +
            `internalProductId=${internalProductId} connectionId=${connectionId} correlationId=${correlationId}`
        );
      }
    } catch (error) {
      this.logger.warn(
        `[master-sync] could not fill physical data: internalProductId=${internalProductId} ` +
          `variants=${fills.length} connectionId=${connectionId} correlationId=${correlationId}: ` +
          `${(error as Error).message}`
      );
    }
  }

  /**
   * Normalize adapter-produced variant: coerce barcode fields and pin productId.
   *
   * Adapters may omit createdAt/updatedAt — the repository populates them on
   * save via TypeORM's @CreateDateColumn/@UpdateDateColumn.
   */
  private toDomainVariant(variant: ProductVariant, productId: string): ProductVariant {
    return {
      ...variant,
      productId,
      sku: variant.sku ?? null,
      attributes: variant.attributes ?? null,
      ean: normalizeToEan13(variant.ean ?? null),
      gtin: normalizeBarcode(variant.gtin ?? null),
      images: normalizeVariantImages(variant.images),
    };
  }
}
