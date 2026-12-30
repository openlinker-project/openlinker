/**
 * Offer Mapping Sync Service
 *
 * Orchestrates marketplace offer discovery and deterministic linking to internal variants.
 * An offer that cannot be linked is stored with the reason, and `relink` tries the
 * stored offers again after the catalogue changed (#4749).
 *
 * @module libs/core/src/listings/application/services
 * @see {@link IProductsService} for cross-context variant reads (#718)
 */
import { Injectable, Inject } from '@nestjs/common';
import type { OfferManagerPort } from '@openlinker/core/listings';
import { isOfferEventReader, isOfferLister } from '@openlinker/core/listings';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import type { OfferFeedItem } from '@openlinker/core/listings';
import { IIdentifierMappingService, IDENTIFIER_MAPPING_SERVICE_TOKEN, IdentifierMappingConflictException, CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';
import {
  IProductsService,
  PRODUCTS_SERVICE_TOKEN,
  normalizeBarcode,
} from '@openlinker/core/products';
import {
  ISyncCursorsService,
  ISyncJobsService,
  SYNC_CURSORS_SERVICE_TOKEN,
  SYNC_JOBS_SERVICE_TOKEN,
  masterFirstImportCursorKey,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';
import type { UnlinkedOffer } from '../../domain/entities/unlinked-offer.entity';
import { UnlinkedOfferRepositoryPort } from '../../domain/ports/unlinked-offer-repository.port';
import type { UnlinkedOfferReason } from '../../domain/types/unlinked-offer.types';
import { UNLINKED_OFFER_REPOSITORY_TOKEN } from '../../listings.tokens';
import type {
  IOfferMappingSyncService,
  OfferMappingSyncOptions,
  OfferMappingSyncResult,
  OfferRelinkResult,
} from './offer-mapping-sync.service.interface';
import { OfferLinkingService } from './offer-linking.service';
import { explainUnlinkedOffer, isOfferDetailMissing } from '../types/offer-linking.types';
import type { OfferLinkingLookups } from '../types/offer-linking.types';

const RELINK_PAGE_SIZE = 500;

/**
 * The last products of an import are written after its last page was queued. After
 * this long a batch that is still open is a failing one, and waiting ends.
 */
const CATALOGUE_SETTLE_MS = 15 * 60 * 1000;

/** Pages of one scan can run in worker processes whose clocks differ. */
const SCAN_CLOCK_MARGIN_MS = 60 * 60 * 1000;

@Injectable()
export class OfferMappingSyncService implements IOfferMappingSyncService {
  private readonly logger = new Logger(OfferMappingSyncService.name);

  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly productsService: IProductsService,
    private readonly offerLinking: OfferLinkingService,
    @Inject(UNLINKED_OFFER_REPOSITORY_TOKEN)
    private readonly unlinkedOffers: UnlinkedOfferRepositoryPort,
    @Inject(SYNC_CURSORS_SERVICE_TOKEN)
    private readonly cursors: ISyncCursorsService,
    @Inject(SYNC_JOBS_SERVICE_TOKEN)
    private readonly syncJobs: ISyncJobsService
  ) {}

  async sync(
    connectionId: string,
    options: OfferMappingSyncOptions
  ): Promise<OfferMappingSyncResult> {
    const { connection } = await this.integrationsService.getAdapter(connectionId);
    const masterConnectionId = this.getMasterCatalogConnectionId(connection.config);

    const marketplace = await this.integrationsService.getCapabilityAdapter<OfferManagerPort>(
      connectionId,
      'OfferManager'
    );

    const feedType = options.feedType ?? 'offers';
    // A reconciliation-first adapter (e.g. Erli, ADR-025) exposes neither
    // listOffers nor listOfferEvents — its offer mappings are created at
    // offer-creation time, not by scanning a marketplace feed. Skip as a no-op
    // rather than failing a scheduled/triggered job that can never progress (#1096).
    const canList =
      feedType === 'events'
        ? isOfferEventReader(marketplace) || isOfferLister(marketplace)
        : isOfferLister(marketplace);
    if (!canList) {
      this.logger.debug(
        `Connection ${connectionId} supports no offer feed (${feedType}); skipping offers-sync ` +
          `(offer mappings for this marketplace are created at offer-creation time).`
      );
      return { scanned: 0, linked: 0, skipped: 0, nextCursor: null };
    }

    const feed = await this.loadOfferFeed(marketplace, {
      cursor: options.cursor ?? null,
      limit: options.limit,
      feedType,
    });

    const items = feed.items ?? [];
    this.logger.debug(
      `Offer feed loaded (items: ${items.length}, nextCursor: ${feed.nextCursor ?? 'none'})`
    );
    const resolvedMasterConnectionId =
      masterConnectionId ?? (await this.autoResolveMasterConnectionId(connectionId));
    const lookups = await this.buildLookups(items, resolvedMasterConnectionId);

    const seenAt = new Date();
    const outcome = await this.linkItems(connectionId, items, lookups, {
      source: 'marketplace.offers.sync',
      barcodesCompared: resolvedMasterConnectionId !== null,
      catalogueImported: await this.isCatalogueImported(),
    });
    await this.unlinkedOffers.record(
      connectionId,
      outcome.unlinked.map(({ item, reason }) => ({
        externalOfferId: item.offerId,
        name: item.name ?? null,
        externalRef: item.externalRef ?? null,
        sku: item.sku ?? null,
        ean: item.ean ?? null,
        gtin: item.gtin ?? null,
        publicationStatus: item.publicationStatus ?? null,
        reason,
      })),
      seenAt
    );
    await this.unlinkedOffers.remove(connectionId, [
      ...outcome.linkedOfferIds,
      ...outcome.conflictingOfferIds,
    ]);

    const nextCursor = feed.nextCursor ?? null;
    if (options.scanStartedAt && nextCursor === null) {
      const removed = await this.unlinkedOffers.removeNotSeenSince(
        connectionId,
        new Date(options.scanStartedAt.getTime() - SCAN_CLOCK_MARGIN_MS)
      );
      this.logger.debug(
        `Full offer scan of ${connectionId} is complete; ${removed} stored offer(s) are no longer on the channel`
      );
    }

    return {
      scanned: items.length,
      linked: outcome.linkedOfferIds.length,
      skipped: outcome.unlinked.length + outcome.conflictingOfferIds.length,
      nextCursor,
    };
  }

  async relink(connectionId: string): Promise<OfferRelinkResult> {
    const linkedOfferIds: string[] = [];
    let checked = 0;
    let afterId: string | null = null;
    let masterConnectionId: string | null | undefined;
    let catalogueImported = false;

    for (;;) {
      const page: UnlinkedOffer[] = await this.unlinkedOffers.findPage(
        connectionId,
        afterId,
        RELINK_PAGE_SIZE
      );
      if (page.length === 0) break;
      if (masterConnectionId === undefined) {
        const { connection } = await this.integrationsService.getAdapter(connectionId);
        masterConnectionId =
          this.getMasterCatalogConnectionId(connection.config) ??
          (await this.autoResolveMasterConnectionId(connectionId));
        catalogueImported = await this.isCatalogueImported();
      }

      const items = page.map((offer) => ({
        offerId: offer.externalOfferId,
        externalRef: offer.externalRef,
        ...(offer.reason === 'details_not_read'
          ? {}
          : { sku: offer.sku, ean: offer.ean, gtin: offer.gtin }),
      }));
      const outcome = await this.linkItems(
        connectionId,
        items,
        await this.buildLookups(items, masterConnectionId),
        {
          source: 'marketplace.offers.relink',
          barcodesCompared: masterConnectionId !== null,
          catalogueImported,
        }
      );
      await this.unlinkedOffers.remove(connectionId, [
        ...outcome.linkedOfferIds,
        ...outcome.conflictingOfferIds,
      ]);
      await this.refreshReasons(page, outcome.unlinked);

      linkedOfferIds.push(...outcome.linkedOfferIds);
      checked += page.length;
      if (page.length < RELINK_PAGE_SIZE) break;
      afterId = page[page.length - 1].id;
    }

    return { checked, linkedOfferIds };
  }

  /** Links what the rules can link and says why the rest has no product. */
  private async linkItems(
    connectionId: string,
    items: OfferFeedItem[],
    lookups: OfferLinkingLookups,
    context: { source: string; barcodesCompared: boolean; catalogueImported: boolean }
  ): Promise<{
    linkedOfferIds: string[];
    /** Offers that already belong to another product, so they are not without one. */
    conflictingOfferIds: string[];
    unlinked: Array<{ item: OfferFeedItem; reason: UnlinkedOfferReason }>;
  }> {
    const linkedOfferIds: string[] = [];
    const conflictingOfferIds: string[] = [];
    const unlinked: Array<{ item: OfferFeedItem; reason: UnlinkedOfferReason }> = [];

    if (!context.catalogueImported) {
      return {
        linkedOfferIds,
        conflictingOfferIds,
        // An offer that could not be read keeps that reason: it protects the SKU
        // and barcodes an earlier scan stored.
        unlinked: items.map((item) => ({
          item,
          reason: isOfferDetailMissing(item) ? 'details_not_read' : 'import_running',
        })),
      };
    }

    for (const item of items) {
      const result = this.offerLinking.linkOffer(item, lookups);
      if (result.status !== 'linked' || !result.internalVariantId) {
        unlinked.push({
          item,
          reason: explainUnlinkedOffer(item, result.reason, context.barcodesCompared),
        });
        continue;
      }
      try {
        await this.identifierMapping.getOrCreateExactMapping(
          CORE_ENTITY_TYPE.Offer,
          item.offerId,
          result.internalVariantId,
          connectionId,
          { metadata: { linkMethod: result.linkMethod, source: context.source } }
        );
        linkedOfferIds.push(item.offerId);
      } catch (error) {
        if (!(error instanceof IdentifierMappingConflictException)) {
          throw error;
        }
        this.logger.warn(
          `Offer mapping conflict for offerId=${item.offerId} (connection=${connectionId}): ${error.message}`
        );
        conflictingOfferIds.push(item.offerId);
      }
    }

    return { linkedOfferIds, conflictingOfferIds, unlinked };
  }

  /**
   * Every product master, not only this connection's: a SKU is looked up across
   * all of them, so a half-imported second catalogue hides an ambiguous one.
   */
  private async isCatalogueImported(): Promise<boolean> {
    const masters =
      (await this.integrationsService.listCapabilityAdapters({
        capability: 'ProductMaster',
        lazy: true,
      })) ?? [];
    for (const { connection } of masters) {
      if (!(await this.isImported(connection.id))) {
        this.logger.log(
          `Offers are not linked yet: the first product import of connection ${connection.id} is not finished`
        );
        return false;
      }
    }
    return true;
  }

  private async isImported(masterConnectionId: string): Promise<boolean> {
    const importedAt = await this.cursors.getCursor(
      masterConnectionId,
      masterFirstImportCursorKey(masterConnectionId)
    );
    if (importedAt === null) return false;
    if (Date.now() - Date.parse(importedAt) >= CATALOGUE_SETTLE_MS) return true;
    for (const status of ['queued', 'running'] as const) {
      const open = await this.syncJobs.findJobs(
        { connectionId: masterConnectionId, jobType: 'master.product.syncBatch', status },
        { limit: 1, offset: 0 }
      );
      if (open.items.length > 0) return false;
    }
    return true;
  }

  /** A second try can fail for a new reason, for example two products where there was none. */
  private async refreshReasons(
    page: readonly UnlinkedOffer[],
    unlinked: ReadonlyArray<{ item: OfferFeedItem; reason: UnlinkedOfferReason }>
  ): Promise<void> {
    const stored = new Map(page.map((offer) => [offer.externalOfferId, offer]));
    const changed = new Map<UnlinkedOfferReason, string[]>();
    for (const { item, reason } of unlinked) {
      const offer = stored.get(item.offerId);
      if (offer && offer.reason !== reason) {
        changed.set(reason, [...(changed.get(reason) ?? []), offer.id]);
      }
    }
    for (const [reason, ids] of changed) {
      await this.unlinkedOffers.updateReason(ids, reason);
    }
  }

  private async loadOfferFeed(
    marketplace: OfferManagerPort,
    input: { cursor: string | null; limit: number; feedType: 'offers' | 'events' }
  ): Promise<{ items: OfferFeedItem[]; nextCursor: string | null }> {
    if (input.feedType === 'events') {
      if (!isOfferEventReader(marketplace)) {
        this.logger.warn(
          'Marketplace adapter does not support listOfferEvents; falling back to listOffers'
        );
      } else {
        return marketplace.listOfferEvents({ cursor: input.cursor, limit: input.limit });
      }
    }

    if (!isOfferLister(marketplace)) {
      throw new Error('Marketplace adapter does not support listOffers');
    }

    return marketplace.listOffers({ cursor: input.cursor, limit: input.limit });
  }

  private async buildLookups(
    items: OfferFeedItem[],
    masterConnectionId: string | null
  ): Promise<OfferLinkingLookups> {
    const externalRefs = this.uniqueValues(items.map((i) => i.externalRef));
    const skus = this.uniqueValues(items.map((i) => i.sku));
    const eans = this.uniqueBarcodeValues(items.map((i) => i.ean));
    const gtins = this.uniqueBarcodeValues(items.map((i) => i.gtin));
    this.logger.debug(
      `Offer lookup inputs (externalRefs: ${externalRefs.length}, skus: ${skus.length}, eans: ${eans.length}, gtins: ${gtins.length})`
    );

    const skuCandidates = this.uniqueValues([...externalRefs, ...skus]);
    // IProductsService.getVariantsBySkus short-circuits on []; consumer drops
    // the length guard.
    const skuVariants = await this.productsService.getVariantsBySkus(skuCandidates);

    const skuMap = this.buildUniqueMap(skuVariants, (variant) => variant.sku ?? null);
    const externalRefMap = this.selectLookup(externalRefs, skuMap);
    const directSkuMap = this.selectLookup(skus, skuMap);

    // masterConnectionId guard remains because the service requires it; the
    // values-length guard is internal to getVariantsByBarcodes.
    const eanVariants = masterConnectionId
      ? await this.productsService.getVariantsByBarcodes(masterConnectionId, eans, 'ean')
      : [];
    const gtinVariants = masterConnectionId
      ? await this.productsService.getVariantsByBarcodes(masterConnectionId, gtins, 'gtin')
      : [];
    this.logger.debug(
      `Barcode lookup results (eans: [${eans.join(',')}] → ${eanVariants.length} hit(s), gtins: [${gtins.join(',')}] → ${gtinVariants.length} hit(s))`
    );

    const eanMap = this.buildUniqueMap(eanVariants, (variant) =>
      this.normalizeBarcodeValue(variant.ean ?? this.getAttributeValue(variant.attributes, 'ean'))
    );
    const gtinMap = this.buildUniqueMap(gtinVariants, (variant) =>
      this.normalizeBarcodeValue(variant.gtin ?? this.getAttributeValue(variant.attributes, 'gtin'))
    );

    return {
      externalRefToVariantId: externalRefMap,
      skuToVariantId: directSkuMap,
      eanToVariantId: eanMap,
      gtinToVariantId: gtinMap,
    };
  }

  private uniqueValues(values: Array<string | null | undefined>): string[] {
    return [
      ...new Set(
        values.filter((v): v is string => !!v && v.trim().length > 0).map((v) => v.trim())
      ),
    ];
  }

  private uniqueBarcodeValues(values: Array<string | null | undefined>): string[] {
    return [
      ...new Set(
        values
          .map((value) => this.normalizeBarcodeValue(value ?? null))
          .filter((value): value is string => !!value)
      ),
    ];
  }

  private buildUniqueMap(
    variants: Array<{
      id: string;
      attributes?: Record<string, string> | null;
      sku?: string | null;
      ean?: string | null;
      gtin?: string | null;
    }>,
    keySelector: (variant: {
      id: string;
      attributes?: Record<string, string> | null;
      sku?: string | null;
      ean?: string | null;
      gtin?: string | null;
    }) => string | null
  ): Map<string, string | null> {
    const map = new Map<string, string | null>();
    for (const variant of variants) {
      const key = keySelector(variant);
      if (!key) {
        continue;
      }
      const existing = map.get(key);
      if (existing === undefined) {
        map.set(key, variant.id);
        continue;
      }
      if (existing !== variant.id) {
        map.set(key, null);
      }
    }
    return map;
  }

  private selectLookup(
    values: string[],
    source: Map<string, string | null>
  ): Map<string, string | null> {
    const map = new Map<string, string | null>();
    for (const value of values) {
      if (source.has(value)) {
        map.set(value, source.get(value) ?? null);
      }
    }
    return map;
  }

  private getAttributeValue(
    attributes: Record<string, string> | null | undefined,
    key: string
  ): string | null {
    if (!attributes) {
      return null;
    }
    const value = attributes[key];
    if (!value) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private normalizeBarcodeValue(value: string | null): string | null {
    return normalizeBarcode(value ?? null);
  }

  /**
   * Auto-resolve the master catalog connection when not explicitly configured.
   *
   * Policy: if exactly one ProductMaster connection exists (excluding the caller),
   * use it automatically. If zero or multiple exist, barcode linking is disabled.
   *
   * To opt out of barcode linking intentionally, set `masterCatalogConnectionId: ""`
   * in the connection config — getMasterCatalogConnectionId() will return null and
   * skip this path entirely.
   */
  private async autoResolveMasterConnectionId(excludeConnectionId: string): Promise<string | null> {
    // Lazy: only the connection is read, so a master with broken credentials
    // must not stop the linking.
    const adapters = await this.integrationsService.listCapabilityAdapters({
      capability: 'ProductMaster',
      lazy: true,
    });
    const candidates = (adapters ?? []).filter((a) => a.connection.id !== excludeConnectionId);
    if (candidates.length === 1) {
      this.logger.debug(
        `masterCatalogConnectionId not set on connection ${excludeConnectionId}; auto-resolved to ${candidates[0].connection.id}`
      );
      return candidates[0].connection.id;
    }
    if (candidates.length === 0) {
      this.logger.warn(
        `masterCatalogConnectionId not set and no ProductMaster connection found; barcode linking disabled`
      );
    } else {
      this.logger.warn(
        `masterCatalogConnectionId not set and ${candidates.length} ProductMaster connections found (ambiguous); barcode linking disabled — set masterCatalogConnectionId on the connection config`
      );
    }
    return null;
  }

  private getMasterCatalogConnectionId(config: Record<string, unknown>): string | null {
    const masterConnectionId = config.masterCatalogConnectionId;
    return typeof masterConnectionId === 'string' ? masterConnectionId : null;
  }
}
