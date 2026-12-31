/**
 * Fulfillment Routing Service unit tests (#832).
 *
 * Mocks the repository port + IIntegrationsService. Covers resolution
 * (rule-hit / default / null-method) and capability+topology compatibility
 * validation on replace (per ADR-012). Method-granular compatibility is #833
 * and not exercised here.
 */

import { SalesSpaceScope } from '@openlinker/core/sales-spaces';
import { singleSalesSpaceScopeService } from '@openlinker/core/sales-spaces/testing';
import type { AdapterMetadata, IIntegrationsService } from '@openlinker/core/integrations';
import type { Connection, ConnectionPort } from '@openlinker/core/identifier-mapping';
import { ConnectionNotFoundException } from '@openlinker/core/identifier-mapping';
import { FulfillmentRoutingService } from './fulfillment-routing.service';
import type { FulfillmentRoutingRepositoryPort } from '../../domain/ports/fulfillment-routing-repository.port';
import { FulfillmentRoutingRule } from '../../domain/entities/fulfillment-routing-rule.entity';
import {
  FULFILLMENT_PROCESSOR_KIND,
  type FulfillmentProcessorKind,
  type FulfillmentRoutingQuery,
  type FulfillmentRoutingResolution,
  type FulfillmentRoutingRuleInput,
} from '../../domain/types/fulfillment-routing.types';
import { IncompatibleProcessorException } from '../../domain/exceptions/incompatible-processor.exception';
import { DuplicateRoutingRuleException } from '../../domain/exceptions/duplicate-routing-rule.exception';
import { InvalidParcelProfileException } from '../../domain/exceptions/invalid-parcel-profile.exception';
import { UnknownProviderServiceException } from '../../domain/exceptions/unknown-provider-service.exception';
import { ProviderServiceCatalogUnavailableException } from '../../domain/exceptions/provider-service-catalog-unavailable.exception';
import { CarrierDoesNotLinkParcelsException } from '../../domain/exceptions/carrier-does-not-link-parcels.exception';

const SOURCE = 'conn-allegro';
const PS = 'conn-prestashop';
const INPOST = 'conn-inpost';

function makeRule(overrides: Partial<FulfillmentRoutingRule> = {}): FulfillmentRoutingRule {
  return new FulfillmentRoutingRule(
    overrides.id ?? 'rule-1',
    overrides.sourceConnectionId ?? SOURCE,
    overrides.sourceDeliveryMethodId ?? 'method-x',
    overrides.processorKind ?? FULFILLMENT_PROCESSOR_KIND.OmpFulfilled,
    overrides.processorConnectionId ?? PS,
    overrides.createdAt ?? new Date(),
    overrides.updatedAt ?? new Date(),
    overrides.parcelProfile ?? null,
    overrides.providerServiceId ?? null,
  );
}

describe('FulfillmentRoutingService', () => {
  let repository: jest.Mocked<FulfillmentRoutingRepositoryPort>;
  let integrations: jest.Mocked<IIntegrationsService>;
  let connectionPort: jest.Mocked<ConnectionPort>;
  let service: FulfillmentRoutingService;

  /** Stub `getAdapter` to return a connection declaring the given capabilities. */
  function declareCapabilities(connectionId: string, capabilities: string[]): void {
    integrations.getAdapter.mockResolvedValue({
      connection: { id: connectionId } as Connection,
      metadata: { supportedCapabilities: capabilities } as AdapterMetadata,
    });
  }

  /** Stub `getAdapter` to return per-connection capabilities (for candidate enumeration). */
  function declareCapabilitiesByConnection(capsByConnection: Record<string, string[]>): void {
    integrations.getAdapter.mockImplementation((connectionId: string) =>
      Promise.resolve({
        connection: { id: connectionId } as Connection,
        metadata: {
          supportedCapabilities: capsByConnection[connectionId] ?? [],
        } as AdapterMetadata,
      }),
    );
  }

  /** Live catalog reads only: a new carrier rule also reads the source's parcel-link declaration. */
  function catalogReads(): number {
    return integrations.getCapabilityAdapter.mock.calls.filter(
      ([, capability]) => capability === 'ShippingProviderManager',
    ).length;
  }

  /** Build a minimal active-connection list for `connectionPort.list`. */
  function activeConnections(...ids: string[]): Connection[] {
    return ids.map((id) => ({ id }) as Connection);
  }

  beforeEach(() => {
    repository = {
      // No saved rules unless a test says otherwise: every named service is "changed".
      findBySourceConnectionId: jest.fn().mockResolvedValue([]),
      findBySourceConnectionIds: jest.fn().mockResolvedValue([]),
      replaceForConnection: jest.fn(),
    };
    integrations = {
      getAdapter: jest.fn(),
      getCapabilityAdapter: jest.fn(),
      resolveAdapterMetadata: jest.fn(),
      listCapabilityAdapters: jest.fn(),
    };
    connectionPort = {
      get: jest.fn(),
      list: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      disable: jest.fn(),
    };
    // Default active set for resolve/resolveBatch processor-availability checks
    // (#1799): both processors a rule may point at are active unless a test
    // narrows this. getCandidateProcessors tests override it explicitly.
    connectionPort.list.mockResolvedValue(activeConnections(SOURCE, PS, INPOST));
    service = new FulfillmentRoutingService(
      repository,
      integrations,
      connectionPort,
      singleSalesSpaceScopeService(),
    );
  });

  describe('resolve', () => {
    it('should return the configured rule decision when a rule matches', async () => {
      repository.findBySourceConnectionIds.mockResolvedValue([
        makeRule({ processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier, processorConnectionId: INPOST }),
      ]);

      const result = await service.resolve({
        sourceConnectionId: SOURCE,
        sourceDeliveryMethodId: 'method-x',
        deliveryKind: null,
      });

      expect(result).toEqual({
        processorKind: 'ol_managed_carrier',
        processorConnectionId: INPOST,
        source: 'rule',
        processorAvailable: true,
        parcelProfile: null,
        providerServiceId: null,
      });
    });

    it('should report processorAvailable=false when the rule points at a non-active processor (#1799)', async () => {
      repository.findBySourceConnectionIds.mockResolvedValue([
        makeRule({ processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier, processorConnectionId: INPOST }),
      ]);
      // INPOST is disabled → absent from the active set.
      connectionPort.list.mockResolvedValue(activeConnections(SOURCE, PS));

      const result = await service.resolve({
        sourceConnectionId: SOURCE,
        sourceDeliveryMethodId: 'method-x',
        deliveryKind: null,
      });

      expect(result).toEqual({
        processorKind: 'ol_managed_carrier',
        processorConnectionId: INPOST,
        source: 'rule',
        processorAvailable: false,
        parcelProfile: null,
        providerServiceId: null,
      });
    });

    it('should fall back to the omp_fulfilled default when no rule matches', async () => {
      repository.findBySourceConnectionIds.mockResolvedValue([]);

      const result = await service.resolve({
        sourceConnectionId: SOURCE,
        sourceDeliveryMethodId: 'method-x',
        deliveryKind: null,
      });

      expect(result).toEqual({
        processorKind: 'omp_fulfilled',
        processorConnectionId: null,
        source: 'default',
        processorAvailable: true,
        parcelProfile: null,
        providerServiceId: null,
      });
    });

    it('should return the default without a rule lookup when the order has no delivery method', async () => {
      const result = await service.resolve({
        sourceConnectionId: SOURCE,
        sourceDeliveryMethodId: null,
        deliveryKind: null,
      });

      expect(result.source).toBe('default');
      expect(result.processorKind).toBe('omp_fulfilled');
      expect(repository.findBySourceConnectionIds).not.toHaveBeenCalled();
    });
  });

  describe('resolveBatch (#1791)', () => {
    it('should resolve rule hits, default fallbacks, and no-method orders positionally', async () => {
      repository.findBySourceConnectionIds.mockResolvedValue([
        makeRule({
          sourceConnectionId: SOURCE,
          sourceDeliveryMethodId: 'method-x',
          processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
          processorConnectionId: INPOST,
        }),
      ]);

      const results = await service.resolveBatch([
        { sourceConnectionId: SOURCE, sourceDeliveryMethodId: 'method-x', deliveryKind: null },
        { sourceConnectionId: SOURCE, sourceDeliveryMethodId: 'method-unmapped', deliveryKind: null },
        { sourceConnectionId: SOURCE, sourceDeliveryMethodId: null, deliveryKind: null },
      ]);

      expect(results).toEqual([
        { processorKind: 'ol_managed_carrier', processorConnectionId: INPOST, source: 'rule', processorAvailable: true, parcelProfile: null, providerServiceId: null },
        { processorKind: 'omp_fulfilled', processorConnectionId: null, source: 'default', processorAvailable: true, parcelProfile: null, providerServiceId: null },
        { processorKind: 'omp_fulfilled', processorConnectionId: null, source: 'default', processorAvailable: true, parcelProfile: null, providerServiceId: null },
      ]);
    });

    it('should report processorAvailable=false for a batch rule hit on a non-active processor (#1799)', async () => {
      repository.findBySourceConnectionIds.mockResolvedValue([
        makeRule({
          sourceConnectionId: SOURCE,
          sourceDeliveryMethodId: 'method-x',
          processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
          processorConnectionId: INPOST,
        }),
      ]);
      connectionPort.list.mockResolvedValue(activeConnections(SOURCE, PS)); // INPOST disabled

      const results = await service.resolveBatch([
        { sourceConnectionId: SOURCE, sourceDeliveryMethodId: 'method-x', deliveryKind: null },
      ]);

      expect(results).toEqual([
        { processorKind: 'ol_managed_carrier', processorConnectionId: INPOST, source: 'rule', processorAvailable: false, parcelProfile: null, providerServiceId: null },
      ]);
      // The active set is loaded once for the whole batch, not per order.
      expect(connectionPort.list).toHaveBeenCalledTimes(1);
    });

    it('should read each distinct source connection at most once (no N+1)', async () => {
      repository.findBySourceConnectionIds.mockResolvedValue([]);

      await service.resolveBatch([
        { sourceConnectionId: SOURCE, sourceDeliveryMethodId: 'method-a', deliveryKind: null },
        { sourceConnectionId: SOURCE, sourceDeliveryMethodId: 'method-b', deliveryKind: null },
        { sourceConnectionId: SOURCE, sourceDeliveryMethodId: 'method-c', deliveryKind: null },
        { sourceConnectionId: PS, sourceDeliveryMethodId: 'method-d', deliveryKind: null },
      ]);

      expect(repository.findBySourceConnectionIds).toHaveBeenCalledTimes(1);
      expect(repository.findBySourceConnectionIds).toHaveBeenCalledWith([SOURCE, PS]);
    });

    it('should skip the repository entirely for an empty batch', async () => {
      const results = await service.resolveBatch([]);

      expect(results).toEqual([]);
      expect(repository.findBySourceConnectionIds).not.toHaveBeenCalled();
    });

    it('should not query connections whose orders all carry no delivery method', async () => {
      const results = await service.resolveBatch([
        { sourceConnectionId: SOURCE, sourceDeliveryMethodId: null, deliveryKind: null },
      ]);

      expect(results).toEqual([{ processorKind: 'omp_fulfilled', processorConnectionId: null, source: 'default', processorAvailable: true, parcelProfile: null, providerServiceId: null }]);
      expect(repository.findBySourceConnectionIds).not.toHaveBeenCalled();
    });
  });

  describe("the account's own carrier (ADR-093)", () => {
    const DPD = 'dpd-conn';
    const resolveWith = async (
      serviceChoices: Record<string, string>,
      query: Partial<FulfillmentRoutingQuery> = {},
    ): Promise<FulfillmentRoutingResolution> => {
      const account = { id: SOURCE, config: { serviceChoices } } as unknown as Connection;
      connectionPort.list.mockResolvedValue(activeConnections(SOURCE, INPOST, DPD));
      service = new FulfillmentRoutingService(repository, integrations, connectionPort, {
        ...singleSalesSpaceScopeService(),
        forConnections: () =>
          Promise.resolve(new Map([[SOURCE, new SalesSpaceScope(account, false, new Set())]])),
      });
      return service.resolve({
        sourceConnectionId: SOURCE,
        sourceDeliveryMethodId: 'new-method',
        deliveryKind: 'locker',
        ...query,
      });
    };

    it.each([
      ['locker', INPOST],
      ['courier', DPD],
    ] as const)('should carry a %s order whose method has no rule', async (deliveryKind, carrier) => {
      const resolution = await resolveWith({ locker: INPOST, courier: DPD }, { deliveryKind });
      expect(resolution).toMatchObject({
        processorKind: 'ol_managed_carrier',
        processorConnectionId: carrier,
        source: 'rule',
        processorAvailable: true,
      });
    });

    it('should lose to the rule for the exact method', async () => {
      repository.findBySourceConnectionIds.mockResolvedValue([
        makeRule({
          sourceDeliveryMethodId: 'new-method',
          processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
          processorConnectionId: DPD,
        }),
      ]);
      expect(await resolveWith({ locker: INPOST })).toMatchObject({ processorConnectionId: DPD });
    });

    it.each([
      ['the kind is not known', { locker: INPOST, courier: DPD }, null],
      ['only the other kind was chosen', { courier: DPD }, 'locker'],
      ['"elsewhere" was chosen', { locker: 'none' }, 'locker'],
      ['nothing was chosen', {}, 'locker'],
    ] as const)('should stay with the shop when %s', async (_when, choices, deliveryKind) => {
      expect(await resolveWith({ ...choices }, { deliveryKind })).toMatchObject({ source: 'default' });
    });

    it('should buy the label from the platform itself', async () => {
      expect(await resolveWith({ locker: 'self' })).toMatchObject({
        processorKind: 'source_brokered',
        processorConnectionId: SOURCE,
      });
    });
  });

  describe('parcel profile (#3651)', () => {
    it('should carry the matched rule parcel profile on the resolution', async () => {
      const parcelProfile = {
        parcelTemplate: null,
        lengthMm: 300,
        widthMm: 200,
        heightMm: 100,
        defaultWeightGrams: 250,
      };
      repository.findBySourceConnectionIds.mockResolvedValue([
        makeRule({ processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier, processorConnectionId: INPOST, parcelProfile }),
      ]);
      connectionPort.list.mockResolvedValue([{ id: INPOST } as Connection]);

      const result = await service.resolve({ sourceConnectionId: SOURCE, sourceDeliveryMethodId: 'method-x', deliveryKind: null });

      expect(result.parcelProfile).toEqual(parcelProfile);
    });

    it('should refuse a rule that sets only part of the box before writing anything', async () => {
      declareCapabilities(PS, ['OrderProcessorManager']);

      await expect(
        service.replaceRules(SOURCE, [
          {
            sourceDeliveryMethodId: 'method-x',
            processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled,
            processorConnectionId: PS,
            parcelProfile: { lengthMm: 300 },
          },
        ]),
      ).rejects.toBeInstanceOf(InvalidParcelProfileException);
      expect(repository.replaceForConnection).not.toHaveBeenCalled();
    });

    it('should accept a rule without a profile and a rule with a complete box', async () => {
      declareCapabilities(PS, ['OrderProcessorManager']);
      repository.replaceForConnection.mockResolvedValue([]);

      await service.replaceRules(SOURCE, [
        { sourceDeliveryMethodId: 'a', processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled, processorConnectionId: PS },
        {
          sourceDeliveryMethodId: 'b',
          processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled,
          processorConnectionId: PS,
          parcelProfile: { lengthMm: 1, widthMm: 2, heightMm: 3 },
        },
      ]);

      expect(repository.replaceForConnection).toHaveBeenCalled();
    });
  });

  describe('provider service (#4497)', () => {
    const BROKER = 'conn-broker';
    const catalog = [
      { id: 'svc-dpd', name: 'DPD Classic', carrier: 'dpd', methods: ['kurier' as const] },
      { id: 'svc-inpost', name: 'InPost Paczkomat', carrier: 'inpost', methods: ['paczkomat' as const] },
    ];
    const brokerRule = (providerServiceId: string | null) => ({
      sourceDeliveryMethodId: 'method-x',
      processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
      processorConnectionId: BROKER,
      providerServiceId,
    });

    it('should carry the matched rule providerServiceId on the resolution', async () => {
      repository.findBySourceConnectionIds.mockResolvedValue([
        makeRule({
          processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
          processorConnectionId: INPOST,
          providerServiceId: 'svc-dpd',
        }),
      ]);

      const result = await service.resolve({ sourceConnectionId: SOURCE, sourceDeliveryMethodId: 'method-x', deliveryKind: null });

      expect(result.providerServiceId).toBe('svc-dpd');
    });

    it('should resolve a null providerServiceId for the default fallback', async () => {
      const result = await service.resolve({ sourceConnectionId: SOURCE, sourceDeliveryMethodId: null, deliveryKind: null });

      expect(result.providerServiceId).toBeNull();
    });

    it('should accept a providerServiceId that is in the processor catalog', async () => {
      declareCapabilities(BROKER, ['ShippingProviderManager']);
      integrations.getCapabilityAdapter.mockResolvedValue({
        listShippingServices: jest.fn().mockResolvedValue(catalog),
      });
      repository.replaceForConnection.mockResolvedValue([]);

      await service.replaceRules(SOURCE, [brokerRule('svc-inpost')]);

      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith(BROKER, 'ShippingProviderManager');
      expect(repository.replaceForConnection).toHaveBeenCalledWith(SOURCE, [brokerRule('svc-inpost')]);
    });

    it('should reject a providerServiceId outside the processor catalog before writing anything', async () => {
      declareCapabilities(BROKER, ['ShippingProviderManager']);
      integrations.getCapabilityAdapter.mockResolvedValue({
        listShippingServices: jest.fn().mockResolvedValue(catalog),
      });

      await expect(service.replaceRules(SOURCE, [brokerRule('svc-ups')])).rejects.toBeInstanceOf(
        UnknownProviderServiceException,
      );
      expect(repository.replaceForConnection).not.toHaveBeenCalled();
    });

    it('should reject a providerServiceId when the processor exposes no catalog', async () => {
      declareCapabilities(BROKER, ['ShippingProviderManager']);
      integrations.getCapabilityAdapter.mockResolvedValue({ generateLabel: jest.fn() });

      await expect(service.replaceRules(SOURCE, [brokerRule('svc-dpd')])).rejects.toBeInstanceOf(
        UnknownProviderServiceException,
      );
      expect(repository.replaceForConnection).not.toHaveBeenCalled();
    });

    it('should reject a providerServiceId on an omp_fulfilled rule without resolving an adapter', async () => {
      declareCapabilities(PS, ['OrderProcessorManager']);

      await expect(
        service.replaceRules(SOURCE, [
          {
            sourceDeliveryMethodId: 'method-x',
            processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled,
            processorConnectionId: PS,
            providerServiceId: 'svc-dpd',
          },
        ]),
      ).rejects.toBeInstanceOf(UnknownProviderServiceException);
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
    });

    it('should raise a retryable catalog-unavailable error, not an unknown-service one, when the catalog read fails', async () => {
      declareCapabilities(BROKER, ['ShippingProviderManager']);
      integrations.getCapabilityAdapter.mockResolvedValue({
        listShippingServices: jest.fn().mockRejectedValue(new Error('token refused')),
      });

      await expect(service.replaceRules(SOURCE, [brokerRule('svc-dpd')])).rejects.toBeInstanceOf(
        ProviderServiceCatalogUnavailableException,
      );
      expect(repository.replaceForConnection).not.toHaveBeenCalled();
    });

    it('should skip the live catalog read for a rule whose service did not change', async () => {
      declareCapabilities(BROKER, ['ShippingProviderManager']);
      repository.findBySourceConnectionId.mockResolvedValue([
        makeRule({
          processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
          processorConnectionId: BROKER,
          providerServiceId: 'svc-dpd',
        }),
      ]);
      repository.replaceForConnection.mockResolvedValue([]);

      await service.replaceRules(SOURCE, [brokerRule('svc-dpd')]);

      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
      expect(repository.replaceForConnection).toHaveBeenCalled();
    });

    it('should read one processor catalog once per replace, however many rules name a service', async () => {
      declareCapabilities(BROKER, ['ShippingProviderManager']);
      const listShippingServices = jest.fn().mockResolvedValue(catalog);
      integrations.getCapabilityAdapter.mockResolvedValue({ listShippingServices });
      repository.replaceForConnection.mockResolvedValue([]);

      await service.replaceRules(SOURCE, [
        brokerRule('svc-dpd'),
        { ...brokerRule('svc-inpost'), sourceDeliveryMethodId: 'method-y' },
      ]);

      expect(catalogReads()).toBe(1);
      expect(listShippingServices).toHaveBeenCalledTimes(1);
    });

    it('should not read the catalog for a rule without a providerServiceId', async () => {
      declareCapabilities(BROKER, ['ShippingProviderManager']);
      repository.replaceForConnection.mockResolvedValue([]);

      await service.replaceRules(SOURCE, [brokerRule(null)]);

      expect(catalogReads()).toBe(0);
      expect(repository.replaceForConnection).toHaveBeenCalled();
    });
  });

  describe('replaceRules', () => {
    it('should persist an omp_fulfilled rule when the processor declares OrderProcessorManager', async () => {
      declareCapabilities(PS, ['OrderProcessorManager']);
      repository.replaceForConnection.mockResolvedValue([]);

      await service.replaceRules(SOURCE, [
        {
          sourceDeliveryMethodId: 'method-x',
          processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled,
          processorConnectionId: PS,
        },
      ]);

      expect(repository.replaceForConnection).toHaveBeenCalledWith(SOURCE, expect.any(Array));
    });

    it('should reject an omp_fulfilled rule when the processor does not declare OrderProcessorManager', async () => {
      declareCapabilities(PS, ['OfferManager']);

      await expect(
        service.replaceRules(SOURCE, [
          {
            sourceDeliveryMethodId: 'method-x',
            processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled,
            processorConnectionId: PS,
          },
        ]),
      ).rejects.toBeInstanceOf(IncompatibleProcessorException);
      expect(repository.replaceForConnection).not.toHaveBeenCalled();
    });

    it('should persist an ol_managed_carrier rule for a ShippingProviderManager connection distinct from the source', async () => {
      declareCapabilities(INPOST, ['ShippingProviderManager']);
      repository.replaceForConnection.mockResolvedValue([]);

      await service.replaceRules(SOURCE, [
        {
          sourceDeliveryMethodId: 'method-inpost',
          processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
          processorConnectionId: INPOST,
        },
      ]);

      expect(repository.replaceForConnection).toHaveBeenCalled();
    });

    it('should reject an ol_managed_carrier rule whose processor is the source connection', async () => {
      declareCapabilities(SOURCE, ['ShippingProviderManager']);

      await expect(
        service.replaceRules(SOURCE, [
          {
            sourceDeliveryMethodId: 'method-inpost',
            processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
            processorConnectionId: SOURCE,
          },
        ]),
      ).rejects.toBeInstanceOf(IncompatibleProcessorException);
    });

    it('should persist a source_brokered rule when the processor is the source and declares ShippingProviderManager', async () => {
      declareCapabilities(SOURCE, ['OrderSource', 'ShippingProviderManager']);
      repository.replaceForConnection.mockResolvedValue([]);

      await service.replaceRules(SOURCE, [
        {
          sourceDeliveryMethodId: 'allegro-one-box',
          processorKind: FULFILLMENT_PROCESSOR_KIND.SourceBrokered,
          processorConnectionId: SOURCE,
        },
      ]);

      expect(repository.replaceForConnection).toHaveBeenCalled();
    });

    it('should reject a source_brokered rule whose processor is not the source connection', async () => {
      declareCapabilities(INPOST, ['ShippingProviderManager']);

      await expect(
        service.replaceRules(SOURCE, [
          {
            sourceDeliveryMethodId: 'allegro-one-box',
            processorKind: FULFILLMENT_PROCESSOR_KIND.SourceBrokered,
            processorConnectionId: INPOST,
          },
        ]),
      ).rejects.toBeInstanceOf(IncompatibleProcessorException);
    });

    it('should reject a batch that maps the same delivery method to more than one processor', async () => {
      await expect(
        service.replaceRules(SOURCE, [
          {
            sourceDeliveryMethodId: 'method-x',
            processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled,
            processorConnectionId: PS,
          },
          {
            sourceDeliveryMethodId: 'method-x',
            processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
            processorConnectionId: INPOST,
          },
        ]),
      ).rejects.toBeInstanceOf(DuplicateRoutingRuleException);

      // Dedup runs before any I/O — no adapter lookup, no write.
      expect(integrations.getAdapter).not.toHaveBeenCalled();
      expect(repository.replaceForConnection).not.toHaveBeenCalled();
    });

    it('should reject an unknown processor kind (exhaustiveness guard)', async () => {
      declareCapabilities(PS, ['OrderProcessorManager']);

      await expect(
        service.replaceRules(SOURCE, [
          {
            sourceDeliveryMethodId: 'method-x',
            processorKind: 'teleporter' as FulfillmentProcessorKind,
            processorConnectionId: PS,
          },
        ]),
      ).rejects.toBeInstanceOf(IncompatibleProcessorException);
      expect(repository.replaceForConnection).not.toHaveBeenCalled();
    });

    it('should reject when the source connection cannot be resolved', async () => {
      integrations.getAdapter.mockRejectedValue(new Error('connection not found'));

      await expect(
        service.replaceRules(SOURCE, [
          {
            sourceDeliveryMethodId: 'method-x',
            processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled,
            processorConnectionId: PS,
          },
        ]),
      ).rejects.toThrow('connection not found');
      expect(repository.replaceForConnection).not.toHaveBeenCalled();
    });
  });

  describe('parcel link (#4739)', () => {
    const BUY = 'conn-inpost-buy';
    const DPD = 'conn-dpd';
    const BROKER = 'conn-furgonetka';
    const OLD = 'conn-unknown-carrier';
    const channel = { labelCarriers: ['inpost'], carrierOnlyDeliveryMethods: ['APM'] };
    const metadataByConnection: Record<string, Partial<AdapterMetadata>> = {
      [BUY]: { supportedCapabilities: ['OrderSource', 'OfferManager'] },
      [INPOST]: { supportedCapabilities: ['ShippingProviderManager'], labelCarrier: 'inpost' },
      [DPD]: { supportedCapabilities: ['ShippingProviderManager'], labelCarrier: 'dpd' },
      [BROKER]: { supportedCapabilities: ['ShippingProviderManager'], shippingBroker: true },
      [OLD]: { supportedCapabilities: ['ShippingProviderManager'] },
      [PS]: { supportedCapabilities: ['OrderProcessorManager', 'ProductMaster'] },
    };
    const carrierRule = (
      method: string,
      processorConnectionId: string,
    ): FulfillmentRoutingRuleInput => ({
      sourceDeliveryMethodId: method,
      processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
      processorConnectionId,
    });

    /** The source adapter, as `getCapabilityAdapter(BUY, 'OrderSource')` builds it. */
    function sourceDeclares(linksParcelsByItself: unknown): void {
      integrations.getCapabilityAdapter.mockResolvedValue({
        readFulfillment: jest.fn(),
        linksParcelsByItself,
      });
    }

    beforeEach(() => {
      integrations.getAdapter.mockImplementation((connectionId: string) =>
        Promise.resolve({
          connection: { id: connectionId } as Connection,
          metadata: metadataByConnection[connectionId] as AdapterMetadata,
        }),
      );
      integrations.resolveAdapterMetadata.mockImplementation(({ platformType }) => {
        const metadata = metadataByConnection[platformType];
        return metadata
          ? Promise.resolve(metadata as AdapterMetadata)
          : Promise.reject(new Error(`no adapter for ${platformType}`));
      });
      connectionPort.get.mockResolvedValue({ id: BUY } as Connection);
      // `platformType` doubles as the connection id so the metadata stub can key on it.
      connectionPort.list.mockResolvedValue(
        [BUY, INPOST, DPD, BROKER, OLD, PS, 'conn-removed-plugin'].map(
          (id) => ({ id, platformType: id, adapterKey: undefined }) as unknown as Connection,
        ),
      );
      repository.replaceForConnection.mockResolvedValue([]);
      sourceDeclares(channel);
    });

    describe('getParcelLink', () => {
      it('should judge every shipping connection from the declarations alone', async () => {
        const result = await service.getParcelLink(BUY);

        expect(result).toEqual({
          linksParcelsByItself: true,
          carrierOnlyDeliveryMethods: ['APM'],
          carriers: [
            { connectionId: INPOST, verdict: 'links' },
            { connectionId: DPD, verdict: 'does-not-link' },
            { connectionId: BROKER, verdict: 'may-not-link' },
            { connectionId: OLD, verdict: 'does-not-link' },
          ],
        });
        expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith(BUY, 'OrderSource');
        // Every connection that is not archived, a disabled carrier included.
        expect(connectionPort.list).toHaveBeenCalledWith();
      });

      it.each([undefined, true, { labelCarriers: 'inpost' }])(
        'should answer nothing for a source without a readable declaration (%s)',
        async (declaration) => {
          sourceDeclares(declaration);

          await expect(service.getParcelLink(BUY)).resolves.toEqual({
            linksParcelsByItself: false,
            carrierOnlyDeliveryMethods: [],
            carriers: [],
          });
          expect(connectionPort.list).not.toHaveBeenCalled();
        },
      );

      it('should answer nothing when the source adapter cannot be built', async () => {
        integrations.getCapabilityAdapter.mockRejectedValue(new Error('missing credentials'));

        await expect(service.getParcelLink(BUY)).resolves.toMatchObject({
          linksParcelsByItself: false,
        });
      });

      it('should answer nothing for a declaration without the read-back', async () => {
        integrations.getCapabilityAdapter.mockResolvedValue({ linksParcelsByItself: channel });

        await expect(service.getParcelLink(BUY)).resolves.toMatchObject({
          linksParcelsByItself: false,
        });
      });

      it('should reject an unknown source', async () => {
        connectionPort.get.mockRejectedValue(new ConnectionNotFoundException(BUY));

        await expect(service.getParcelLink(BUY)).rejects.toBeInstanceOf(
          ConnectionNotFoundException,
        );
      });
    });

    describe('replaceRules', () => {
      it('should refuse a new rule that sends the locker method to another carrier, before writing', async () => {
        const refused = service.replaceRules(BUY, [carrierRule('APM', DPD)]);

        await expect(refused).rejects.toBeInstanceOf(CarrierDoesNotLinkParcelsException);
        await expect(refused).rejects.toMatchObject({
          sourceDeliveryMethodId: 'APM',
          processorConnectionId: DPD,
        });
        expect(repository.replaceForConnection).not.toHaveBeenCalled();
      });

      it('should refuse a carrier that declares no label carrier for the locker method', async () => {
        await expect(service.replaceRules(BUY, [carrierRule('APM', OLD)])).rejects.toBeInstanceOf(
          CarrierDoesNotLinkParcelsException,
        );
      });

      it('should refuse a locker rule changed to another carrier', async () => {
        repository.findBySourceConnectionId.mockResolvedValue([
          makeRule({
            sourceConnectionId: BUY,
            sourceDeliveryMethodId: 'APM',
            processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
            processorConnectionId: INPOST,
          }),
        ]);

        await expect(service.replaceRules(BUY, [carrierRule('APM', DPD)])).rejects.toBeInstanceOf(
          CarrierDoesNotLinkParcelsException,
        );
      });

      it.each([
        ['an InPost carrier for the locker', carrierRule('APM', INPOST)],
        ['a broker for the locker', carrierRule('APM', BROKER)],
        ['another carrier for the courier method', carrierRule('COURIER', DPD)],
      ])('should save %s', async (_label, rule) => {
        await service.replaceRules(BUY, [rule]);

        expect(repository.replaceForConnection).toHaveBeenCalledWith(BUY, [rule]);
      });

      it('should not refuse an existing locker rule that does not change, so other rules still save', async () => {
        repository.findBySourceConnectionId.mockResolvedValue([
          makeRule({
            sourceConnectionId: BUY,
            sourceDeliveryMethodId: 'APM',
            processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
            processorConnectionId: DPD,
          }),
        ]);
        const rules = [carrierRule('APM', DPD), carrierRule('COURIER', INPOST)];

        await service.replaceRules(BUY, rules);

        expect(repository.replaceForConnection).toHaveBeenCalledWith(BUY, rules);
      });

      it('should not read the declaration when no carrier rule is new or changed', async () => {
        declareCapabilities(PS, ['OrderProcessorManager']);

        await service.replaceRules(BUY, [
          {
            sourceDeliveryMethodId: 'APM',
            processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled,
            processorConnectionId: PS,
          },
        ]);

        expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
      });

      it('should read the declaration once however many carrier rules change', async () => {
        await service.replaceRules(BUY, [carrierRule('APM', INPOST), carrierRule('COURIER', DPD)]);

        expect(integrations.getCapabilityAdapter).toHaveBeenCalledTimes(1);
      });

      it('should save the locker rule for any carrier when the source declares nothing', async () => {
        sourceDeclares(undefined);

        await service.replaceRules(BUY, [carrierRule('APM', DPD)]);

        expect(repository.replaceForConnection).toHaveBeenCalled();
        expect(integrations.getCapabilityAdapter).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('getRules', () => {
    it('should delegate to the repository when the connection exists', async () => {
      const rules = [makeRule()];
      connectionPort.get.mockResolvedValue({ id: SOURCE } as Connection);
      repository.findBySourceConnectionId.mockResolvedValue(rules);

      await expect(service.getRules(SOURCE)).resolves.toBe(rules);
      expect(repository.findBySourceConnectionId).toHaveBeenCalledWith(SOURCE);
    });

    it('should reject and not query rules when the connection does not exist', async () => {
      connectionPort.get.mockRejectedValue(new ConnectionNotFoundException(SOURCE));

      await expect(service.getRules(SOURCE)).rejects.toBeInstanceOf(ConnectionNotFoundException);
      expect(repository.findBySourceConnectionId).not.toHaveBeenCalled();
    });
  });

  describe('getCandidateProcessors', () => {
    it('offers each connection only under the kinds its capabilities + topology allow', async () => {
      declareCapabilitiesByConnection({
        [SOURCE]: ['OrderSource'],
        [PS]: ['OrderProcessorManager'],
        [INPOST]: ['ShippingProviderManager'],
      });
      connectionPort.list.mockResolvedValue(activeConnections(SOURCE, PS, INPOST));

      const candidates = await service.getCandidateProcessors(SOURCE);

      expect(candidates).toEqual(
        expect.arrayContaining([
          { processorKind: 'omp_fulfilled', processorConnectionId: PS },
          { processorKind: 'ol_managed_carrier', processorConnectionId: INPOST },
        ]),
      );
      // SOURCE declares only OrderSource → no source_brokered (needs SPM), not an OMP/carrier.
      expect(candidates).not.toContainEqual({
        processorKind: 'source_brokered',
        processorConnectionId: SOURCE,
      });
      // A distinct carrier connection is never an OMP candidate.
      expect(candidates).not.toContainEqual({
        processorKind: 'omp_fulfilled',
        processorConnectionId: INPOST,
      });
      expect(connectionPort.list).toHaveBeenCalledWith({ status: 'active' });
    });

    it('offers source_brokered for the source connection when it declares ShippingProviderManager', async () => {
      declareCapabilitiesByConnection({ [SOURCE]: ['OrderSource', 'ShippingProviderManager'] });
      connectionPort.list.mockResolvedValue(activeConnections(SOURCE));

      const candidates = await service.getCandidateProcessors(SOURCE);

      expect(candidates).toContainEqual({
        processorKind: 'source_brokered',
        processorConnectionId: SOURCE,
      });
      // Topology: an OL-managed carrier must be distinct from the source.
      expect(candidates).not.toContainEqual({
        processorKind: 'ol_managed_carrier',
        processorConnectionId: SOURCE,
      });
    });

    it('never offers a candidate that replaceRules would reject (shared-predicate consistency)', async () => {
      declareCapabilitiesByConnection({
        [SOURCE]: ['OrderSource', 'ShippingProviderManager'],
        [PS]: ['OrderProcessorManager'],
        [INPOST]: ['ShippingProviderManager'],
      });
      connectionPort.list.mockResolvedValue(activeConnections(SOURCE, PS, INPOST));
      repository.replaceForConnection.mockResolvedValue([]);

      const candidates = await service.getCandidateProcessors(SOURCE);
      expect(candidates.length).toBeGreaterThan(0);

      for (const candidate of candidates) {
        await expect(
          service.replaceRules(SOURCE, [
            {
              sourceDeliveryMethodId: `m-${candidate.processorKind}-${candidate.processorConnectionId}`,
              processorKind: candidate.processorKind,
              processorConnectionId: candidate.processorConnectionId,
            },
          ]),
        ).resolves.toBeDefined();
      }
    });

    it('propagates when the source connection cannot be resolved', async () => {
      integrations.getAdapter.mockRejectedValue(new Error('connection not found'));

      await expect(service.getCandidateProcessors(SOURCE)).rejects.toThrow('connection not found');
      expect(connectionPort.list).not.toHaveBeenCalled();
    });

    it('skips an active connection whose adapter metadata cannot be resolved', async () => {
      const BROKEN = 'conn-broken';
      // SOURCE + PS resolve normally; BROKEN (stale adapterKey, plugin removed)
      // rejects during enumeration. It must be skipped, not fail the whole list.
      integrations.getAdapter.mockImplementation((connectionId: string) => {
        if (connectionId === BROKEN) {
          return Promise.reject(new Error('adapter not registered'));
        }
        const caps: Record<string, string[]> = {
          [SOURCE]: ['OrderSource'],
          [PS]: ['OrderProcessorManager'],
        };
        return Promise.resolve({
          connection: { id: connectionId } as Connection,
          metadata: { supportedCapabilities: caps[connectionId] ?? [] } as AdapterMetadata,
        });
      });
      connectionPort.list.mockResolvedValue(activeConnections(SOURCE, PS, BROKEN));

      const candidates = await service.getCandidateProcessors(SOURCE);

      expect(candidates).toContainEqual({ processorKind: 'omp_fulfilled', processorConnectionId: PS });
      expect(candidates.some((c) => c.processorConnectionId === BROKEN)).toBe(false);
    });
  });
});
