/**
 * Master Product Sync Service Tests
 *
 * Covers the master-deletion propagation added in #1599: the unconditional
 * variant-prune after a successful pull (emitting `master.variant.stale`), the
 * 404 branch (neutral `MasterProductNotFoundError` → mark all variants stale,
 * emit `master.product.stale`, `masterDeleted: true`, no upsert), and that a
 * transient failure rethrows unchanged. Also covers the connection-ownership
 * guard added in #1904: both prune paths are withheld when a second
 * ProductMaster connection claims the same internal product id.
 *
 * @module libs/core/src/products/application/services/__tests__
 */
import { MasterProductSyncService } from '../master-product-sync.service';
import { MasterProductNotFoundError } from '../../../domain/exceptions/master-product-not-found.error';
import {
  MASTER_DELETION_EVENT_STREAM,
  MASTER_PRODUCT_STALE_EVENT,
  MASTER_VARIANT_STALE_EVENT,
} from '../../../domain/types/master-deletion-events.types';
import type { IProductsService } from '../products.service.interface';
import type { IEntityClaimService, IIntegrationsService } from '@openlinker/core/integrations';
import type { ITaxRateJournalService } from '../tax-rate-journal.service.interface';
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import type { EventPublisherPort } from '@openlinker/core/events';
import type { Product } from '../../../domain/entities/product.entity';
import type { ProductVariant } from '../../../domain/entities/product-variant.entity';
import type { ProductMasterPort } from '../../../domain/ports/product-master.port';
import type { StoredTaxRate, TaxRateResolution } from '../../../domain/types/tax-rate.types';
import { effectiveTaxRate } from '../../../domain/types/tax-rate.types';
import type { PriceChangeObserverPort } from '../../../domain/ports/price-change-observer.port';
import type { IBundleMasterSyncService } from '../bundle-master-sync.service.interface';

const connectionId = 'connection-1';
const externalId = 'ext-9';
const internalProductId = 'ol_product_abc';

function makeProduct(): Product {
  return { id: internalProductId, name: 'P', sku: null } as unknown as Product;
}

function makeVariant(id: string): ProductVariant {
  return { id, productId: internalProductId, sku: null, attributes: null, ean: null, gtin: null };
}

describe('MasterProductSyncService', () => {
  let integrationsService: jest.Mocked<IIntegrationsService>;
  let identifierMapping: jest.Mocked<IIdentifierMappingService>;
  let productsService: jest.Mocked<
    Pick<
      IProductsService,
      | 'upsertProduct'
      | 'upsertVariants'
      | 'markVariantsStaleExcept'
      | 'clearPriceBasisPending'
      | 'recordProductTaxRate'
      | 'recordVariantTaxRate'
      | 'clearVariantTaxRate'
      | 'fillVariantsPhysicalDimensionsIfAbsent'
    >
  >;
  let eventPublisher: jest.Mocked<EventPublisherPort>;
  let entityClaims: jest.Mocked<IEntityClaimService>;
  let taxRateJournal: jest.Mocked<ITaxRateJournalService>;
  let adapter: jest.Mocked<Pick<ProductMasterPort, 'getProduct' | 'getProductVariants'>> & {
    readProductTaxRate?: jest.Mock;
    readsTaxRatePerVariant?: jest.Mock;
  };
  let service: MasterProductSyncService;

  beforeEach(() => {
    adapter = {
      getProduct: jest.fn().mockResolvedValue(makeProduct()),
      getProductVariants: jest.fn().mockResolvedValue([makeVariant('ol_variant_1')]),
    };

    integrationsService = {
      getCapabilityAdapter: jest.fn().mockResolvedValue(adapter),
    } as unknown as jest.Mocked<IIntegrationsService>;

    identifierMapping = {
      getOrCreateInternalId: jest.fn().mockResolvedValue(internalProductId),
    } as unknown as jest.Mocked<IIdentifierMappingService>;

    productsService = {
      upsertProduct: jest.fn().mockResolvedValue(makeProduct()),
      upsertVariants: jest.fn().mockResolvedValue(undefined),
      markVariantsStaleExcept: jest.fn().mockResolvedValue([]),
      clearPriceBasisPending: jest.fn().mockResolvedValue(undefined),
      recordProductTaxRate: jest.fn().mockResolvedValue(undefined),
      recordVariantTaxRate: jest.fn().mockResolvedValue(undefined),
      clearVariantTaxRate: jest.fn().mockResolvedValue(undefined),
      fillVariantsPhysicalDimensionsIfAbsent: jest.fn().mockResolvedValue(0),
    };

    eventPublisher = {
      publish: jest.fn().mockResolvedValue('msg-1'),
    } as unknown as jest.Mocked<EventPublisherPort>;

    // Default: this connection is the only ProductMaster claiming the internal
    // product id, so the ownership guard (#1904) never blocks the prune.
    entityClaims = {
      findRivalClaimants: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<IEntityClaimService>;


    // #2250: the journal is provenance only, so these specs assert the sync's
    // own behaviour with a no-op recorder.
    taxRateJournal = {
      record: jest.fn().mockResolvedValue(null),
      getLatestPerConnection: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<ITaxRateJournalService>;

    service = new MasterProductSyncService(
      integrationsService,
      identifierMapping,
      productsService as unknown as IProductsService,
      eventPublisher,
      entityClaims,
      taxRateJournal
    );
  });

  it('prunes absent variants and emits master.variant.stale on a successful pull', async () => {
    productsService.markVariantsStaleExcept.mockResolvedValueOnce(['ol_variant_gone']);

    const result = await service.syncFromMasterByExternalId(connectionId, externalId);

    expect(productsService.markVariantsStaleExcept).toHaveBeenCalledWith(internalProductId, [
      'ol_variant_1',
    ]);
    expect(eventPublisher.publish).toHaveBeenCalledWith(
      MASTER_DELETION_EVENT_STREAM,
      expect.objectContaining({ eventType: MASTER_VARIANT_STALE_EVENT })
    );
    const [, envelope] = eventPublisher.publish.mock.calls[0];
    const payload = JSON.parse(envelope.payloadJson) as {
      correlationId: string;
      externalId: string;
      variantIds: string[];
    };
    expect(payload.externalId).toBe(externalId);
    expect(typeof payload.correlationId).toBe('string');
    expect(payload.correlationId.length).toBeGreaterThan(0);
    expect(result).toEqual({
      internalProductId,
      variantsUpserted: 1,
      masterDeleted: false,
      pruneSkipped: false,
      pruneSkippedReason: null,
      taxRateChanges: [],
      priceChangeObserverFailures: 0,
    });
  });

  it('sanitizes a hostile master description before persisting it (#2198)', async () => {
    // OpenLinker pulls whatever the master returns, so a compromised or hostile
    // source shop is the realistic vector for stored XSS. Sanitized at this
    // choke point rather than in each adapter's mapper, so every current and
    // future ProductMaster is covered by one call.
    adapter.getProduct.mockResolvedValueOnce({
      ...makeProduct(),
      description: '<p>Real copy</p><script>fetch("https://evil.example")</script>',
    });

    await service.syncFromMasterByExternalId(connectionId, externalId);

    const persisted = productsService.upsertProduct.mock.calls[0][0] as { description: string };
    expect(persisted.description).not.toContain('<script');
    expect(persisted.description).not.toContain('evil.example');
    expect(persisted.description).toContain('<p>Real copy</p>');
  });

  it('keeps a shop description the destinations would reject, since narrowing is the publish path', async () => {
    adapter.getProduct.mockResolvedValueOnce({
      ...makeProduct(),
      description: '<div style="font-family:Verdana"><table><tbody><tr><td>620 g</td></tr></tbody></table></div>',
    });

    await service.syncFromMasterByExternalId(connectionId, externalId);

    const persisted = productsService.upsertProduct.mock.calls[0][0] as { description: string };
    expect(persisted.description).toContain('<table>');
    expect(persisted.description).toContain('Verdana');
  });

  describe('variant images', () => {
    it('should persist the pictures the master dedicates to each variant', async () => {
      adapter.getProductVariants.mockResolvedValueOnce([
        { ...makeVariant('ol_variant_1'), images: ['https://shop/gfx/314.jpg', ' ', 'https://shop/gfx/314.jpg'] },
        { ...makeVariant('ol_variant_2'), images: null },
        makeVariant('ol_variant_3'),
      ]);

      await service.syncFromMasterByExternalId(connectionId, externalId);

      const persisted = productsService.upsertVariants.mock.calls[0][1];
      expect(persisted.map((v) => v.images)).toEqual([['https://shop/gfx/314.jpg'], null, null]);
    });
  });

  describe('gpsr', () => {
    it('should carry the master-stated gpsr into the stored product when the master reports it', async () => {
      const gpsr = {
        producer: { name: 'Acme Sp. z o.o.', email: 'safety@acme.example' },
        safetyInformation: { text: 'Keep away from fire.' },
      };
      adapter.getProduct.mockResolvedValueOnce({ ...makeProduct(), gpsr });

      await service.syncFromMasterByExternalId(connectionId, externalId);

      const persisted = productsService.upsertProduct.mock.calls[0][0];
      expect(persisted.gpsr).toEqual(gpsr);
    });

    it('should pass an explicit null through when the master reports the product has none', async () => {
      adapter.getProduct.mockResolvedValueOnce({ ...makeProduct(), gpsr: null });

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(productsService.upsertProduct.mock.calls[0][0].gpsr).toBeNull();
    });

    it('should leave gpsr undefined when the master did not report it', async () => {
      // Undefined is what makes the repository skip the column, so a stored
      // declaration survives a master that cannot answer on this pass.
      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(productsService.upsertProduct.mock.calls[0][0].gpsr).toBeUndefined();
    });

    it('should carry gpsr on the page-batched path too', async () => {
      const gpsr = { producer: { name: 'Acme' } };
      adapter.getProduct.mockResolvedValue({ ...makeProduct(), gpsr });

      await service.syncFromMasterByExternalIds(connectionId, ['1', '2']);

      expect(productsService.upsertProduct).toHaveBeenCalledTimes(2);
      for (const [persisted] of productsService.upsertProduct.mock.calls) {
        expect(persisted.gpsr).toEqual(gpsr);
      }
    });
  });

  it('does not emit when nothing was newly marked stale', async () => {
    productsService.markVariantsStaleExcept.mockResolvedValueOnce([]);

    await service.syncFromMasterByExternalId(connectionId, externalId);

    expect(eventPublisher.publish).not.toHaveBeenCalled();
  });

  it('skips the prune on a successful pull that returns zero variants (avoids staling all on a flaky empty response)', async () => {
    adapter.getProductVariants.mockResolvedValueOnce([]);

    const result = await service.syncFromMasterByExternalId(connectionId, externalId);

    // A genuine full deletion arrives as MasterProductNotFoundError, not an
    // empty 200 — so an empty variant list must NOT prune (would stale everything).
    expect(productsService.markVariantsStaleExcept).not.toHaveBeenCalled();
    expect(eventPublisher.publish).not.toHaveBeenCalled();
    expect(result).toEqual({
      internalProductId,
      variantsUpserted: 0,
      masterDeleted: false,
      // `pruneSkipped` stays false — it means RIVAL-blocked. The zero-variant
      // skip reports itself through the reason instead, so an operator can tell
      // a #1904 collision from a flaky master response (#2222).
      pruneSkipped: false,
      pruneSkippedReason: 'empty-response',
      taxRateChanges: [],
      priceChangeObserverFailures: 0,
    });
  });

  describe('physical data (#3650)', () => {
    it('should fill weight and dimensions through the fill-when-NULL writer when the adapter supplies them', async () => {
      adapter.getProductVariants.mockResolvedValueOnce([
        { ...makeVariant('ol_variant_1'), weightGrams: 700, lengthMm: 300, widthMm: 200, heightMm: 100 },
      ]);

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(productsService.fillVariantsPhysicalDimensionsIfAbsent).toHaveBeenCalledWith([
        { variantId: 'ol_variant_1', weightGrams: 700, lengthMm: 300, widthMm: 200, heightMm: 100 },
      ]);
    });

    it('should write every variant of the product in a single call when several carry physical data', async () => {
      adapter.getProductVariants.mockResolvedValueOnce([
        { ...makeVariant('ol_variant_1'), weightGrams: 700 },
        makeVariant('ol_variant_2'),
        { ...makeVariant('ol_variant_3'), lengthMm: 300 },
      ]);

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(productsService.fillVariantsPhysicalDimensionsIfAbsent).toHaveBeenCalledTimes(1);
      expect(productsService.fillVariantsPhysicalDimensionsIfAbsent).toHaveBeenCalledWith([
        {
          variantId: 'ol_variant_1',
          weightGrams: 700,
          lengthMm: null,
          widthMm: null,
          heightMm: null,
        },
        {
          variantId: 'ol_variant_3',
          weightGrams: null,
          lengthMm: 300,
          widthMm: null,
          heightMm: null,
        },
      ]);
    });

    it('should not call the writer when the adapter supplies no physical data', async () => {
      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(productsService.fillVariantsPhysicalDimensionsIfAbsent).not.toHaveBeenCalled();
    });

    it('should log the fill count when at least one variant was filled', async () => {
      adapter.getProductVariants.mockResolvedValueOnce([
        { ...makeVariant('ol_variant_1'), weightGrams: 700 },
        { ...makeVariant('ol_variant_2'), weightGrams: 800 },
      ]);
      productsService.fillVariantsPhysicalDimensionsIfAbsent.mockResolvedValueOnce(2);
      const logSpy = jest.spyOn(service['logger'], 'log');

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          `filled physical data on 2 variant(s): internalProductId=${internalProductId}`
        )
      );
    });

    it('should not log a fill line when nothing was filled', async () => {
      adapter.getProductVariants.mockResolvedValueOnce([
        { ...makeVariant('ol_variant_1'), weightGrams: 700 },
      ]);
      productsService.fillVariantsPhysicalDimensionsIfAbsent.mockResolvedValueOnce(0);
      const logSpy = jest.spyOn(service['logger'], 'log');

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining('filled physical data'));
    });

    it('should not fail the product sync when the physical-data write throws', async () => {
      adapter.getProductVariants.mockResolvedValueOnce([
        { ...makeVariant('ol_variant_1'), weightGrams: 500 },
      ]);
      productsService.fillVariantsPhysicalDimensionsIfAbsent.mockRejectedValueOnce(
        new Error('db down')
      );

      const result = await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(result.variantsUpserted).toBe(1);
    });
  });

  it('marks all variants stale, emits master.product.stale and reports masterDeleted on a 404', async () => {
    adapter.getProduct.mockRejectedValueOnce(
      new MasterProductNotFoundError(internalProductId, connectionId)
    );
    productsService.markVariantsStaleExcept.mockResolvedValueOnce(['ol_variant_1', 'ol_variant_2']);

    const result = await service.syncFromMasterByExternalId(connectionId, externalId);

    // Empty keep-set ⇒ mark every variant of the product stale.
    expect(productsService.markVariantsStaleExcept).toHaveBeenCalledWith(internalProductId, []);
    expect(productsService.upsertProduct).not.toHaveBeenCalled();
    expect(productsService.upsertVariants).not.toHaveBeenCalled();
    expect(eventPublisher.publish).toHaveBeenCalledWith(
      MASTER_DELETION_EVENT_STREAM,
      expect.objectContaining({ eventType: MASTER_PRODUCT_STALE_EVENT })
    );
    const [, envelope] = eventPublisher.publish.mock.calls[0];
    const payload = JSON.parse(envelope.payloadJson) as {
      correlationId: string;
      externalId: string;
    };
    expect(payload.externalId).toBe(externalId);
    expect(typeof payload.correlationId).toBe('string');
    expect(result).toEqual({
      internalProductId,
      variantsUpserted: 0,
      masterDeleted: true,
      pruneSkipped: false,
      pruneSkippedReason: null,
      taxRateChanges: [],
      priceChangeObserverFailures: 0,
    });
  });

  it('rethrows a transient (non-not-found) adapter error unchanged', async () => {
    adapter.getProduct.mockRejectedValueOnce(new Error('ECONNRESET'));

    await expect(
      service.syncFromMasterByExternalId(connectionId, externalId)
    ).rejects.toThrow('ECONNRESET');
    expect(productsService.markVariantsStaleExcept).not.toHaveBeenCalled();
    expect(eventPublisher.publish).not.toHaveBeenCalled();
  });

  // Connection-ownership guard (#1904): the prune keys on internalProductId
  // alone, so it is withheld whenever a SECOND connection with ProductMaster
  // enabled also claims that id - otherwise one master's 404 (or a response
  // missing the sibling's variants) would stale variants the sibling still
  // considers live.
  describe('rival-master ownership guard (#1904)', () => {
    const rival = 'connection-rival';

    it('queries the claim service scoped to the product id, the ProductMaster capability and this connection', async () => {
      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(entityClaims.findRivalClaimants).toHaveBeenCalledWith({
        entityType: 'Product',
        internalId: internalProductId,
        capability: 'ProductMaster',
        excludeConnectionId: connectionId,
      });
    });

    it('skips the post-pull prune, emits no event and reports pruneSkipped when a rival ProductMaster claims the same product id', async () => {
      entityClaims.findRivalClaimants.mockResolvedValue([rival]);

      const result = await service.syncFromMasterByExternalId(connectionId, externalId);

      // Upserts still run - only the destructive sweep is withheld.
      expect(productsService.upsertProduct).toHaveBeenCalledTimes(1);
      expect(productsService.upsertVariants).toHaveBeenCalledTimes(1);
      expect(productsService.markVariantsStaleExcept).not.toHaveBeenCalled();
      expect(eventPublisher.publish).not.toHaveBeenCalled();
      expect(result).toEqual({
        internalProductId,
        variantsUpserted: 1,
        masterDeleted: false,
        pruneSkipped: true,
        pruneSkippedReason: 'rival',
        taxRateChanges: [],
        priceChangeObserverFailures: 0,
      });
    });

    it('skips the deletion prune, emits no event and still reports masterDeleted when a rival ProductMaster claims the same product id', async () => {
      adapter.getProduct.mockRejectedValueOnce(
        new MasterProductNotFoundError(internalProductId, connectionId)
      );
      entityClaims.findRivalClaimants.mockResolvedValue([rival]);

      const result = await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(productsService.markVariantsStaleExcept).not.toHaveBeenCalled();
      expect(eventPublisher.publish).not.toHaveBeenCalled();
      expect(result).toEqual({
        internalProductId,
        variantsUpserted: 0,
        masterDeleted: true,
        pruneSkipped: true,
        pruneSkippedReason: 'rival',
        taxRateChanges: [],
        priceChangeObserverFailures: 0,
      });
    });
  });

  // #2054 review — the tax-rate projection pulled in the same pass as price and
  // currency. Three properties, each of which was a live silent-wrong-rate
  // defect before this round: an override that is never cleared, an unreadable
  // answer persisted as *no rate*, and one bad variant costing its siblings.
  describe('tax-rate read (#2054)', () => {
    /** A variant-keyed master, the shape WooCommerce reports. */
    function makeTaxReader(
      answers: (input: { productId: string; variantId?: string }) => TaxRateResolution
    ): void {
      adapter.readsTaxRatePerVariant = jest.fn().mockReturnValue(true);
      adapter.readProductTaxRate = jest
        .fn()
        .mockImplementation((input: { productId: string; variantId?: string }) =>
          Promise.resolve(answers(input))
        );
    }

    it('clears a stale variant override when the shop says the variant now inherits', async () => {
      // The whole scenario, end to end. The variation was published at 5% and
      // stored an override; the operator moved it back to the product's tax
      // class and set the product to 23%. Before this fix the `inherited` read
      // was skipped, `effectiveTaxRate` kept preferring the known variant code,
      // and every later order line settled at 5% - on a 23% sale, with no
      // journal entry to show it.
      let productRow: StoredTaxRate | null = null;
      let variantRow: StoredTaxRate | null = {
        code: '5',
        countryIso2: 'PL',
        readAt: new Date('2026-08-01T00:00:00Z'),
      };
      productsService.recordProductTaxRate.mockImplementation((_id, rate) => {
        productRow = rate;
        return Promise.resolve();
      });
      productsService.recordVariantTaxRate.mockImplementation((_id, rate) => {
        variantRow = rate;
        return Promise.resolve();
      });
      productsService.clearVariantTaxRate.mockImplementation(() => {
        variantRow = null;
        return Promise.resolve();
      });

      makeTaxReader((input) =>
        input.variantId
          ? { kind: 'inherited' }
          : { kind: 'resolved', code: '23', countryIso2: 'PL' }
      );

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(productsService.clearVariantTaxRate).toHaveBeenCalledWith('ol_variant_1');
      expect(productsService.recordVariantTaxRate).not.toHaveBeenCalled();
      // The line now settles at the product's rate, which is what the shop says.
      expect(effectiveTaxRate(productRow, variantRow).code).toBe('23');
    });

    it('journals the transition off an override, so the clear is not silent', async () => {
      makeTaxReader((input) =>
        input.variantId
          ? { kind: 'inherited' }
          : { kind: 'resolved', code: '23', countryIso2: 'PL' }
      );

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(taxRateJournal.record).toHaveBeenCalledWith(
        expect.objectContaining({
          productId: internalProductId,
          variantId: 'ol_variant_1',
          connectionId,
          origin: 'shop',
          taxRate: null,
        })
      );
    });

    it('does NOT persist an unreadable answer, at either level', async () => {
      // `unreadable` means the read established nothing (a failed settings
      // call), and persisting it writes the *no-rate* state - which blocks
      // documents and refuses publishes for a shop that is configured fine.
      makeTaxReader(() => ({ kind: 'unknown', reason: 'unreadable', detail: 'settings 500' }));

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(productsService.recordProductTaxRate).not.toHaveBeenCalled();
      expect(productsService.recordVariantTaxRate).not.toHaveBeenCalled();
      expect(productsService.clearVariantTaxRate).not.toHaveBeenCalled();
      expect(taxRateJournal.record).not.toHaveBeenCalled();
    });

    it('persists the unknowns that mean the master answered', async () => {
      makeTaxReader((input) =>
        input.variantId
          ? { kind: 'unknown', reason: 'ambiguous' }
          : { kind: 'unknown', reason: 'not-configured' }
      );

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(productsService.recordProductTaxRate).toHaveBeenCalledWith(
        internalProductId,
        expect.objectContaining({ code: null, readAt: expect.any(Date) })
      );
      expect(productsService.recordVariantTaxRate).toHaveBeenCalledWith(
        'ol_variant_1',
        expect.objectContaining({ code: null, readAt: expect.any(Date) })
      );
    });

    it('records the rate the master states, at both levels', async () => {
      makeTaxReader((input) =>
        input.variantId
          ? { kind: 'resolved', code: '5', countryIso2: 'PL' }
          : { kind: 'resolved', code: '23', countryIso2: 'PL' }
      );

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(productsService.recordProductTaxRate).toHaveBeenCalledWith(
        internalProductId,
        expect.objectContaining({ code: '23', countryIso2: 'PL' })
      );
      expect(productsService.recordVariantTaxRate).toHaveBeenCalledWith(
        'ol_variant_1',
        expect.objectContaining({ code: '5', countryIso2: 'PL' })
      );
    });

    it('keeps reading the remaining variants when one variant read throws', async () => {
      adapter.getProductVariants.mockResolvedValue([
        makeVariant('ol_variant_1'),
        makeVariant('ol_variant_2'),
      ]);
      adapter.readsTaxRatePerVariant = jest.fn().mockReturnValue(true);
      adapter.readProductTaxRate = jest
        .fn()
        .mockImplementation((input: { productId: string; variantId?: string }) => {
          if (input.variantId === 'ol_variant_1') return Promise.reject(new Error('502'));
          if (input.variantId === 'ol_variant_2')
            return Promise.resolve({ kind: 'resolved', code: '5', countryIso2: 'PL' });
          return Promise.resolve({ kind: 'resolved', code: '23', countryIso2: 'PL' });
        });

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(productsService.recordVariantTaxRate).toHaveBeenCalledTimes(1);
      expect(productsService.recordVariantTaxRate).toHaveBeenCalledWith(
        'ol_variant_2',
        expect.objectContaining({ code: '5' })
      );
    });

    it('never touches a variant row on a product-keyed master', async () => {
      // PrestaShop keys tax on the product, so a per-variant write would turn
      // one shared value into N copies that drift.
      adapter.readsTaxRatePerVariant = jest.fn().mockReturnValue(false);
      adapter.readProductTaxRate = jest
        .fn()
        .mockResolvedValue({ kind: 'resolved', code: '23', countryIso2: 'PL' });

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(productsService.recordProductTaxRate).toHaveBeenCalledTimes(1);
      expect(productsService.recordVariantTaxRate).not.toHaveBeenCalled();
      expect(productsService.clearVariantTaxRate).not.toHaveBeenCalled();
    });
  });

  // #2263: what the sync REPORTS so the worker can push a changed rate onto the
  // offers already selling under the old one. The trigger is the journal's own
  // change-only rule, which is what keeps a twenty-minute sweep over an
  // unchanged catalogue from enqueueing an offer write per product per tick.
  describe('tax-rate change reporting (#2263)', () => {
    /** The journal saying "this observation was a change". */
    function journalRecordsAChange(): void {
      taxRateJournal.record.mockImplementation((observation) =>
        Promise.resolve({
          ...observation,
          id: 'entry-1',
          observedAt: observation.observedAt ?? new Date(),
          createdAt: new Date(),
        })
      );
    }

    function readsPerVariant(
      answers: (input: { productId: string; variantId?: string }) => TaxRateResolution
    ): void {
      adapter.readsTaxRatePerVariant = jest.fn().mockReturnValue(true);
      adapter.readProductTaxRate = jest
        .fn()
        .mockImplementation((input: { productId: string; variantId?: string }) =>
          Promise.resolve(answers(input))
        );
    }

    it('reports nothing when the journal saw no change', async () => {
      // The default `record` mock returns null, i.e. a repeat observation.
      readsPerVariant(() => ({ kind: 'resolved', code: '23', countryIso2: 'PL' }));

      const result = await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(result.taxRateChanges).toEqual([]);
    });

    it("reports the variant's own changed rate", async () => {
      journalRecordsAChange();
      readsPerVariant((input) =>
        input.variantId
          ? { kind: 'resolved', code: '5', countryIso2: 'PL' }
          : { kind: 'resolved', code: '23', countryIso2: 'PL' }
      );

      const result = await service.syncFromMasterByExternalId(connectionId, externalId);

      // The variant's own rate wins and is never listed twice, even though the
      // product's rate also changed in this run.
      expect(result.taxRateChanges).toEqual([{ variantId: 'ol_variant_1', taxRate: '5' }]);
    });

    it("reports the product's changed rate for a variant carrying no override", async () => {
      journalRecordsAChange();
      readsPerVariant((input) =>
        input.variantId
          ? { kind: 'inherited' }
          : { kind: 'resolved', code: '23', countryIso2: 'PL' }
      );

      const result = await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(result.taxRateChanges).toEqual([{ variantId: 'ol_variant_1', taxRate: '23' }]);
    });

    it("reports the product's changed rate on a product-keyed master", async () => {
      // PrestaShop keys tax on the product and runs no variant loop at all, so
      // every variant inherits and every one must be reported.
      journalRecordsAChange();
      adapter.getProductVariants.mockResolvedValue([
        makeVariant('ol_variant_1'),
        makeVariant('ol_variant_2'),
      ]);
      adapter.readsTaxRatePerVariant = jest.fn().mockReturnValue(false);
      adapter.readProductTaxRate = jest
        .fn()
        .mockResolvedValue({ kind: 'resolved', code: '23', countryIso2: 'PL' });

      const result = await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(result.taxRateChanges).toEqual([
        { variantId: 'ol_variant_1', taxRate: '23' },
        { variantId: 'ol_variant_2', taxRate: '23' },
      ]);
    });

    it('never reports a rate the shop cleared or never had', async () => {
      // "The shop does not know" is not a value a channel can be told, so a
      // null code changes the catalogue row and propagates nothing.
      journalRecordsAChange();
      readsPerVariant(() => ({ kind: 'unknown', reason: 'not-configured' }));

      const result = await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(result.taxRateChanges).toEqual([]);
    });

    it('reports nothing when the journal write itself failed', async () => {
      // The trigger is "the journal recorded a change", and this run cannot say
      // that it did - so it must not propagate on the strength of it.
      taxRateJournal.record.mockRejectedValue(new Error('journal down'));
      readsPerVariant(() => ({ kind: 'resolved', code: '23', countryIso2: 'PL' }));

      const result = await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(result.taxRateChanges).toEqual([]);
    });
  });

  describe('syncFromMasterByExternalIds (#2593)', () => {
    beforeEach(() => {
      identifierMapping.getOrCreateInternalId = jest
        .fn()
        .mockImplementation((_type: string, id: string) => Promise.resolve(`ol_product_${id}`));
    });

    it('resolves the adapter ONCE for the whole page', async () => {
      // The whole mechanism: `getCapabilityAdapter` builds a fresh adapter per
      // call, so a per-product resolution throws away whatever it cached.
      await service.syncFromMasterByExternalIds(connectionId, ['1', '2', '3']);

      expect(integrationsService.getCapabilityAdapter).toHaveBeenCalledTimes(1);
      expect(adapter.getProduct).toHaveBeenCalledTimes(3);
    });

    it('prefetches the page when the master declares the bulk-read rung', async () => {
      const prefetchProducts = jest.fn().mockResolvedValue(undefined);
      Object.assign(adapter, { prefetchProducts });

      const result = await service.syncFromMasterByExternalIds(connectionId, ['1', '2']);

      expect(prefetchProducts).toHaveBeenCalledTimes(1);
      expect(prefetchProducts).toHaveBeenCalledWith(['1', '2']);
      expect(result.prefetched).toBe(true);
      expect(result.results).toHaveLength(2);
    });

    it('still syncs every product when the master declares no bulk rung', async () => {
      const result = await service.syncFromMasterByExternalIds(connectionId, ['1', '2']);

      expect(result.prefetched).toBe(false);
      expect(result.results).toHaveLength(2);
      expect(result.failures).toEqual([]);
    });

    it('syncs the rest of the page when the prefetch fails', async () => {
      Object.assign(adapter, {
        prefetchProducts: jest.fn().mockRejectedValue(new Error('shop down')),
      });

      const result = await service.syncFromMasterByExternalIds(connectionId, ['1', '2']);

      expect(result.prefetched).toBe(false);
      expect(result.results).toHaveLength(2);
    });

    it('reports a failed product instead of failing the page', async () => {
      adapter.getProduct.mockImplementation((productId: string) =>
        productId === 'ol_product_2'
          ? Promise.reject(new Error('read timeout'))
          : Promise.resolve(makeProduct())
      );

      const result = await service.syncFromMasterByExternalIds(connectionId, ['1', '2', '3']);

      expect(result.results).toHaveLength(2);
      // `error` carries the original failure so the worker handler can classify it
      // (retry deferral, auth, contention) instead of re-parsing the message.
      expect(result.failures).toEqual([
        { externalId: '2', message: 'read timeout', error: new Error('read timeout') },
      ]);
    });

    it('keeps the deletion signal per product', async () => {
      adapter.getProduct.mockImplementation((productId: string) =>
        productId === 'ol_product_2'
          ? Promise.reject(new MasterProductNotFoundError('ol_product_2', connectionId))
          : Promise.resolve(makeProduct())
      );

      const result = await service.syncFromMasterByExternalIds(connectionId, ['1', '2']);

      expect(result.failures).toEqual([]);
      expect(result.results.filter((one) => one.masterDeleted)).toHaveLength(1);
    });
  });

  describe('bundle import after the sync (#4770)', () => {
    const imported = [
      { variantId: 'ol_variant_pack', productId: 'ol_product_1', version: 3, created: false },
    ];
    let bundleImport: { importAfterProductSync: jest.Mock };

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId = jest
        .fn()
        .mockImplementation((_type: string, id: string) => Promise.resolve(`ol_product_${id}`));
      bundleImport = { importAfterProductSync: jest.fn().mockResolvedValue(imported) };
      service = new MasterProductSyncService(
        integrationsService,
        identifierMapping,
        productsService as unknown as IProductsService,
        eventPublisher,
        entityClaims,
        taxRateJournal,
        undefined,
        bundleImport as unknown as IBundleMasterSyncService
      );
    });

    it('imports once after the whole page, through the same adapter, without the deleted products', async () => {
      adapter.getProduct.mockImplementation((productId: string) =>
        productId === 'ol_product_2'
          ? Promise.reject(new MasterProductNotFoundError('ol_product_2', connectionId))
          : Promise.resolve(makeProduct())
      );

      const result = await service.syncFromMasterByExternalIds(connectionId, ['1', '2', '3']);

      expect(bundleImport.importAfterProductSync).toHaveBeenCalledTimes(1);
      expect(bundleImport.importAfterProductSync).toHaveBeenCalledWith(connectionId, adapter, [
        { externalProductId: '1', productId: 'ol_product_1' },
        { externalProductId: '3', productId: 'ol_product_3' },
      ]);
      expect(result.bundlesImported).toEqual(imported);
    });

    it('imports after a single-product sync', async () => {
      const result = await service.syncFromMasterByExternalId(connectionId, '1');

      expect(bundleImport.importAfterProductSync).toHaveBeenCalledWith(connectionId, adapter, [
        { externalProductId: '1', productId: 'ol_product_1' },
      ]);
      expect(result.bundlesImported).toEqual(imported);
    });

    it('does not import for a product deleted at the master', async () => {
      adapter.getProduct.mockRejectedValue(new MasterProductNotFoundError('ol_product_1', connectionId));

      const result = await service.syncFromMasterByExternalId(connectionId, '1');

      expect(result.masterDeleted).toBe(true);
      expect(bundleImport.importAfterProductSync).not.toHaveBeenCalled();
    });

    it('keeps the product sync when the import fails', async () => {
      bundleImport.importAfterProductSync.mockRejectedValue(new Error('database gone'));

      const result = await service.syncFromMasterByExternalIds(connectionId, ['1', '2']);

      expect(result.results).toHaveLength(2);
      expect(result.failures).toEqual([]);
      expect(result.bundlesImported).toEqual([]);
    });
  });

  // #3143 — the optional price-change observer hook (ADR-072).
  describe('price-change observer', () => {
    let priceChangeObserver: jest.Mocked<PriceChangeObserverPort>;

    beforeEach(() => {
      priceChangeObserver = { onMasterPriceChanged: jest.fn().mockResolvedValue(undefined) };
      service = new MasterProductSyncService(
        integrationsService,
        identifierMapping,
        productsService as unknown as IProductsService,
        eventPublisher,
        entityClaims,
        taxRateJournal,
        priceChangeObserver
      );
      // #3159 review — the previous-price baseline read is now
      // `getVariantsByProductIds` (plural, batched), not one
      // `getVariantsByProductId` call per product.
      (
        productsService as unknown as { getVariantsByProductIds: jest.Mock }
      ).getVariantsByProductIds = jest.fn();
    });

    it('reports a variant whose price changed, with the product currency', async () => {
      (
        productsService as unknown as { getVariantsByProductIds: jest.Mock }
      ).getVariantsByProductIds.mockResolvedValue([{ id: 'ol_variant_1', price: 350 }]);
      adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: 327, currency: 'PLN' });
      adapter.getProductVariants.mockResolvedValue([
        { ...makeVariant('ol_variant_1'), price: 327 },
      ]);

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(
        (productsService as unknown as { getVariantsByProductIds: jest.Mock })
          .getVariantsByProductIds
      ).toHaveBeenCalledWith([internalProductId]);
      expect(priceChangeObserver.onMasterPriceChanged).toHaveBeenCalledWith({
        productVariantId: 'ol_variant_1',
        sourceConnectionId: connectionId,
        sourceOldAmount: 350,
        sourceNewAmount: 327,
        sourceCurrency: 'PLN',
      });
    });

    it('does not report a variant whose price is unchanged', async () => {
      (
        productsService as unknown as { getVariantsByProductIds: jest.Mock }
      ).getVariantsByProductIds.mockResolvedValue([{ id: 'ol_variant_1', price: 350 }]);
      adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: 350, currency: 'PLN' });
      adapter.getProductVariants.mockResolvedValue([
        { ...makeVariant('ol_variant_1'), price: 350 },
      ]);

      await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(priceChangeObserver.onMasterPriceChanged).not.toHaveBeenCalled();
    });

    it('does not fail the sync when the observer throws, logs at error and counts the miss (#3159 review)', async () => {
      priceChangeObserver.onMasterPriceChanged.mockRejectedValue(new Error('boom'));
      (
        productsService as unknown as { getVariantsByProductIds: jest.Mock }
      ).getVariantsByProductIds.mockResolvedValue([{ id: 'ol_variant_1', price: 350 }]);
      adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: 327, currency: 'PLN' });
      adapter.getProductVariants.mockResolvedValue([
        { ...makeVariant('ol_variant_1'), price: 327 },
      ]);
      const errorSpy = jest.spyOn(service['logger'], 'error');

      const result = await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(result.priceChangeObserverFailures).toBe(1);
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('price_change_observer_failed'));
    });

    it('logs a warning and skips the observer entirely when the master product has no currency (#3159 review, IMPORTANT)', async () => {
      (
        productsService as unknown as { getVariantsByProductIds: jest.Mock }
      ).getVariantsByProductIds.mockResolvedValue([{ id: 'ol_variant_1', price: 350 }]);
      // No `currency` on the adapter's product — `Product.currency` is
      // nullable and this IS reachable.
      adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: 327 });
      adapter.getProductVariants.mockResolvedValue([
        { ...makeVariant('ol_variant_1'), price: 327 },
      ]);
      const warnSpy = jest.spyOn(service['logger'], 'warn');

      const result = await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(priceChangeObserver.onMasterPriceChanged).not.toHaveBeenCalled();
      // Never counted as an observer FAILURE — the call was never attempted,
      // a different fact with a different remedy (fix the missing currency,
      // not retry a call that never happened).
      expect(result.priceChangeObserverFailures).toBe(0);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('price_change_observer_skipped_no_currency')
      );
    });

    it('never reads previous prices when no observer is wired (default construction)', async () => {
      service = new MasterProductSyncService(
        integrationsService,
        identifierMapping,
        productsService as unknown as IProductsService,
        eventPublisher,
        entityClaims,
        taxRateJournal
      );

      const result = await service.syncFromMasterByExternalId(connectionId, externalId);

      expect(
        (productsService as unknown as { getVariantsByProductIds: jest.Mock })
          .getVariantsByProductIds
      ).not.toHaveBeenCalled();
      expect(result.priceChangeObserverFailures).toBe(0);
    });

    it('reads previous prices for the WHOLE page in one call, not once per product (#3159 review)', async () => {
      (
        productsService as unknown as { getVariantsByProductIds: jest.Mock }
      ).getVariantsByProductIds.mockResolvedValue([
        { id: 'ol_variant_1', price: 350 },
        { id: 'ol_variant_2', price: 100 },
      ]);
      identifierMapping.getOrCreateInternalId
        .mockResolvedValueOnce('ol_product_1')
        .mockResolvedValueOnce('ol_product_2');
      adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: 327, currency: 'PLN' });
      adapter.getProductVariants.mockImplementation((productId: string) =>
        Promise.resolve([
          productId === 'ol_product_1'
            ? { ...makeVariant('ol_variant_1'), price: 327 }
            : { ...makeVariant('ol_variant_2'), price: 90 },
        ])
      );

      await service.syncFromMasterByExternalIds(connectionId, ['1', '2']);

      // ONE call for the whole page — never once per product.
      expect(
        (productsService as unknown as { getVariantsByProductIds: jest.Mock })
          .getVariantsByProductIds
      ).toHaveBeenCalledTimes(1);
      expect(
        (productsService as unknown as { getVariantsByProductIds: jest.Mock })
          .getVariantsByProductIds
      ).toHaveBeenCalledWith(['ol_product_1', 'ol_product_2']);
      expect(priceChangeObserver.onMasterPriceChanged).toHaveBeenCalledTimes(2);
    });

    // ADR-077 - the price baseline read also carries `priceBasisPending`, so the
    // one-off net-to-gross correction is marked without an extra query.
    describe('tax-basis correction (ADR-077)', () => {
      const baselineRead = (): jest.Mock =>
        (productsService as unknown as { getVariantsByProductIds: jest.Mock })
          .getVariantsByProductIds;

      it('should mark the observation as a tax-basis correction when the variant is still basis-pending', async () => {
        baselineRead().mockResolvedValue([
          { id: 'ol_variant_1', price: 100, priceBasisPending: true },
        ]);
        adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: 123, currency: 'PLN' });
        adapter.getProductVariants.mockResolvedValue([
          { ...makeVariant('ol_variant_1'), price: 123 },
        ]);

        await service.syncFromMasterByExternalId(connectionId, externalId);

        expect(baselineRead()).toHaveBeenCalledTimes(1);
        expect(priceChangeObserver.onMasterPriceChanged).toHaveBeenCalledWith({
          productVariantId: 'ol_variant_1',
          sourceConnectionId: connectionId,
          sourceOldAmount: 100,
          sourceNewAmount: 123,
          sourceCurrency: 'PLN',
          cause: 'tax-basis-correction',
        });
      });

      it('should carry no cause when the variant is not basis-pending', async () => {
        baselineRead().mockResolvedValue([
          { id: 'ol_variant_1', price: 100, priceBasisPending: false },
        ]);
        adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: 123, currency: 'PLN' });
        adapter.getProductVariants.mockResolvedValue([
          { ...makeVariant('ol_variant_1'), price: 123 },
        ]);

        await service.syncFromMasterByExternalId(connectionId, externalId);

        expect(priceChangeObserver.onMasterPriceChanged).toHaveBeenCalledTimes(1);
        const [observation] = priceChangeObserver.onMasterPriceChanged.mock.calls[0];
        expect(observation).not.toHaveProperty('cause');
        expect(observation.sourceNewAmount).toBe(123);
      });

      it('should mark only the basis-pending sibling when a product has both kinds of variant', async () => {
        baselineRead().mockResolvedValue([
          { id: 'ol_variant_1', price: 100, priceBasisPending: true },
          // Absent flag (a repository that never set it) reads as not pending.
          { id: 'ol_variant_2', price: 200 },
        ]);
        adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: 123, currency: 'PLN' });
        adapter.getProductVariants.mockResolvedValue([
          { ...makeVariant('ol_variant_1'), price: 123 },
          { ...makeVariant('ol_variant_2'), price: 210 },
        ]);

        await service.syncFromMasterByExternalId(connectionId, externalId);

        const observations = priceChangeObserver.onMasterPriceChanged.mock.calls.map(
          ([observation]) => observation
        );
        expect(observations).toHaveLength(2);
        const byVariant = new Map(observations.map((o) => [o.productVariantId, o]));
        expect(byVariant.get('ol_variant_1')?.cause).toBe('tax-basis-correction');
        expect(byVariant.get('ol_variant_2')).not.toHaveProperty('cause');
      });

      it('should report nothing for a basis-pending variant whose price did not move', async () => {
        // A 0% product: gross equals the stored net, so there is no correction
        // to review - the next priced upsert simply clears the flag.
        baselineRead().mockResolvedValue([
          { id: 'ol_variant_1', price: 100, priceBasisPending: true },
        ]);
        adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: 100, currency: 'PLN' });
        adapter.getProductVariants.mockResolvedValue([
          { ...makeVariant('ol_variant_1'), price: 100 },
        ]);

        await service.syncFromMasterByExternalId(connectionId, externalId);

        expect(priceChangeObserver.onMasterPriceChanged).not.toHaveBeenCalled();
      });

      it('should mark the correction on the batched page path too', async () => {
        baselineRead().mockResolvedValue([
          { id: 'ol_variant_1', price: 100, priceBasisPending: true },
          { id: 'ol_variant_2', price: 50, priceBasisPending: false },
        ]);
        identifierMapping.getOrCreateInternalId
          .mockResolvedValueOnce('ol_product_1')
          .mockResolvedValueOnce('ol_product_2');
        adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: 123, currency: 'PLN' });
        adapter.getProductVariants.mockImplementation((productId: string) =>
          Promise.resolve([
            productId === 'ol_product_1'
              ? { ...makeVariant('ol_variant_1'), price: 123 }
              : { ...makeVariant('ol_variant_2'), price: 61.5 },
          ])
        );

        await service.syncFromMasterByExternalIds(connectionId, ['1', '2']);

        expect(baselineRead()).toHaveBeenCalledTimes(1);
        const byVariant = new Map(
          priceChangeObserver.onMasterPriceChanged.mock.calls.map(([o]) => [o.productVariantId, o])
        );
        expect(byVariant.get('ol_variant_1')?.cause).toBe('tax-basis-correction');
        expect(byVariant.get('ol_variant_2')).not.toHaveProperty('cause');
      });

      it('should warn master_price_lost and report nothing when a priced variant comes back with no price', async () => {
        // ADR-077: a master that cannot state a gross price reports none - the
        // channel keeps its old price, which an operator needs to see.
        baselineRead().mockResolvedValue([{ id: 'ol_variant_1', price: 350 }]);
        adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: null, currency: 'PLN' });
        adapter.getProductVariants.mockResolvedValue([makeVariant('ol_variant_1')]);
        const warnSpy = jest.spyOn(service['logger'], 'warn');

        const result = await service.syncFromMasterByExternalId(connectionId, externalId);

        expect(priceChangeObserver.onMasterPriceChanged).not.toHaveBeenCalled();
        expect(result.priceChangeObserverFailures).toBe(0);
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('master_price_lost'));
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('ol_variant_1'));
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('350'));
      });

      describe('ending the correction window', () => {
        const clearCalls = (): jest.Mock =>
          (productsService as unknown as { clearPriceBasisPending: jest.Mock })
            .clearPriceBasisPending;

        beforeEach(() => {
          adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: 123, currency: 'PLN' });
        });

        it('should clear the flag once the correction was reported', async () => {
          baselineRead().mockResolvedValue([
            { id: 'ol_variant_1', price: 100, priceBasisPending: true },
          ]);
          adapter.getProductVariants.mockResolvedValue([
            { ...makeVariant('ol_variant_1'), price: 123 },
          ]);

          await service.syncFromMasterByExternalId(connectionId, externalId);

          expect(clearCalls()).toHaveBeenCalledWith(['ol_variant_1']);
        });

        it('should clear the flag when the price did not move', async () => {
          baselineRead().mockResolvedValue([
            { id: 'ol_variant_1', price: 123, priceBasisPending: true },
          ]);
          adapter.getProductVariants.mockResolvedValue([
            { ...makeVariant('ol_variant_1'), price: 123 },
          ]);

          await service.syncFromMasterByExternalId(connectionId, externalId);

          expect(clearCalls()).toHaveBeenCalledWith(['ol_variant_1']);
        });

        it('should keep the flag when reporting the correction failed', async () => {
          // Otherwise the next ordinary move on an automatic pair would apply
          // the whole VAT jump with nobody reviewing it.
          baselineRead().mockResolvedValue([
            { id: 'ol_variant_1', price: 100, priceBasisPending: true },
          ]);
          adapter.getProductVariants.mockResolvedValue([
            { ...makeVariant('ol_variant_1'), price: 123 },
          ]);
          priceChangeObserver.onMasterPriceChanged.mockRejectedValueOnce(new Error('db down'));

          const result = await service.syncFromMasterByExternalId(connectionId, externalId);

          expect(result.priceChangeObserverFailures).toBe(1);
          expect(clearCalls()).not.toHaveBeenCalled();
        });

        it('should keep the flag when the master reports no price', async () => {
          baselineRead().mockResolvedValue([
            { id: 'ol_variant_1', price: 100, priceBasisPending: true },
          ]);
          adapter.getProductVariants.mockResolvedValue([makeVariant('ol_variant_1')]);

          await service.syncFromMasterByExternalId(connectionId, externalId);

          expect(clearCalls()).not.toHaveBeenCalled();
        });

        it('should keep the flag when the product has no currency', async () => {
          baselineRead().mockResolvedValue([
            { id: 'ol_variant_1', price: 100, priceBasisPending: true },
          ]);
          adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: 123, currency: null });
          adapter.getProductVariants.mockResolvedValue([
            { ...makeVariant('ol_variant_1'), price: 123 },
          ]);

          await service.syncFromMasterByExternalId(connectionId, externalId);

          expect(clearCalls()).not.toHaveBeenCalled();
        });

        it('should not clear variants that were never pending', async () => {
          baselineRead().mockResolvedValue([
            { id: 'ol_variant_1', price: 100, priceBasisPending: false },
          ]);
          adapter.getProductVariants.mockResolvedValue([
            { ...makeVariant('ol_variant_1'), price: 123 },
          ]);

          await service.syncFromMasterByExternalId(connectionId, externalId);

          expect(clearCalls()).not.toHaveBeenCalled();
        });
      });

      it('should not warn master_price_lost when the variant never had a price', async () => {
        baselineRead().mockResolvedValue([{ id: 'ol_variant_1', price: null }]);
        adapter.getProduct.mockResolvedValue({ ...makeProduct(), price: null, currency: 'PLN' });
        adapter.getProductVariants.mockResolvedValue([makeVariant('ol_variant_1')]);
        const warnSpy = jest.spyOn(service['logger'], 'warn');

        await service.syncFromMasterByExternalId(connectionId, externalId);

        expect(priceChangeObserver.onMasterPriceChanged).not.toHaveBeenCalled();
        expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('master_price_lost'));
      });
    });
  });
});
