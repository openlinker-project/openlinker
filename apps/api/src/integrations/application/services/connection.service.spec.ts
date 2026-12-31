/**
 * Connection Service Unit Tests
 *
 * Unit tests for ConnectionService, verifying API layer service
 * wrapper functionality and error handling.
 *
 * @module apps/api/src/integrations/application/services
 */
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import type { PricingRule } from '@openlinker/core/identifier-mapping';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import {
  ConnectionService,
  ROUTING_REQUIRES_ACTIVE_LOCATION_ERROR_CODE,
  STOCK_LOCATION_OVERRIDE_INVALID_ERROR_CODE,
} from './connection.service';
import type {
  ConnectionPort,
  ConnectionUpdate,
  ConnectionFilters,
  ConnectionRateLimit,
} from '@openlinker/core/identifier-mapping';
import {
  CONNECTION_PORT_TOKEN,
  Connection,
  ConnectionInUseException,
  ConnectionNotFoundException,
} from '@openlinker/core/identifier-mapping';
import type {
  IIntegrationsService,
  ICredentialsService,
  CredentialsResolverPort,
  ConnectionTesterPort,
  WebhookProvisioningPort,
} from '@openlinker/core/integrations';
import {
  INTEGRATIONS_SERVICE_TOKEN,
  CREDENTIALS_SERVICE_TOKEN,
  ConnectionTesterRegistryService,
  CONNECTION_TESTER_REGISTRY_TOKEN,
  CREDENTIALS_RESOLVER_TOKEN,
  WebhookProvisioningRegistryService,
  WEBHOOK_PROVISIONING_REGISTRY_TOKEN,
  ConnectionConfigShapeValidatorRegistryService,
  CONNECTION_CONFIG_SHAPE_VALIDATOR_REGISTRY_TOKEN,
  ConnectionCredentialsShapeValidatorRegistryService,
  CONNECTION_CREDENTIALS_SHAPE_VALIDATOR_REGISTRY_TOKEN,
  ConnectionCredentialsRewriterRegistryService,
  CONNECTION_CREDENTIALS_REWRITER_REGISTRY_TOKEN,
  ConnectionArchiveHookRegistryService,
  CONNECTION_ARCHIVE_HOOK_REGISTRY_TOKEN,
  ConnectionCredentialsRewriteException,
} from '@openlinker/core/integrations';
import type { ConnectionCredentialsRewriterPort } from '@openlinker/core/integrations';
import { SALES_SPACES_SERVICE_TOKEN } from '@openlinker/core/sales-spaces';
import { SERVICE_CHOICES_SERVICE_TOKEN } from '../interfaces/service-choices.service.interface';
import { HTTP_TRANSPORT_FACTORY_TOKEN } from '@openlinker/plugin-sdk';
import { SYNC_CURSORS_SERVICE_TOKEN, SYNC_JOBS_SERVICE_TOKEN, SYNC_LOCK_TOKEN } from '@openlinker/core/sync';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';
import { AllegroConnectionConfigShapeValidatorAdapter } from '@openlinker/integrations-allegro';
import {
  PrestashopConnectionConfigShapeValidatorAdapter,
  PrestashopConnectionCredentialsShapeValidatorAdapter,
} from '@openlinker/integrations-prestashop';
import type { JobEnqueuePort } from '@openlinker/core/sync';
import { JOB_ENQUEUE_TOKEN } from '@openlinker/core/sync';
import { DESTINATION_TAXONOMY_SERVICE_TOKEN } from '@openlinker/core/listings';
import { LOCATION_SERVICE_TOKEN, type ILocationService } from '@openlinker/core/inventory';
import type { IDestinationTaxonomyService } from '@openlinker/core/listings';
import type { ConnectionCreateInput } from '../interfaces/connection.service.types';

describe('ConnectionService', () => {
  let service: ConnectionService;
  let connectionPort: jest.Mocked<ConnectionPort>;
  let integrationsService: jest.Mocked<IIntegrationsService>;
  let jobEnqueue: jest.Mocked<JobEnqueuePort>;
  let destinationTaxonomy: jest.Mocked<IDestinationTaxonomyService>;
  let locations: jest.Mocked<ILocationService>;
  let lock: { acquire: jest.Mock; release: jest.Mock };
  let syncJobs: { discardQueuedJobs: jest.Mock };
  let syncCursors: {
    getCursor: jest.Mock;
    advanceCursor: jest.Mock;
    deleteOrderFeedCursors: jest.Mock;
    hasOrderFeedCursor: jest.Mock;
  };
  let credentials: jest.Mocked<ICredentialsService>;
  let testerRegistry: ConnectionTesterRegistryService;
  let mockTester: jest.Mocked<ConnectionTesterPort>;
  let webhookProvisioningRegistry: WebhookProvisioningRegistryService;
  let mockWebhookProvisioner: jest.Mocked<WebhookProvisioningPort>;
  let configValidatorRegistry: ConnectionConfigShapeValidatorRegistryService;
  let credentialsValidatorRegistry: ConnectionCredentialsShapeValidatorRegistryService;
  let credentialsRewriterRegistry: ConnectionCredentialsRewriterRegistryService;
  let archiveHookRegistry: ConnectionArchiveHookRegistryService;
  let mockHttpTransportFactory: jest.Mocked<HttpTransportFactoryPort>;

  const mockConnection = new Connection(
    'connection-123',
    'prestashop',
    'Test Connection',
    'active',
    { baseUrl: 'https://example.com' },
    'cred_123',
    new Date(),
    new Date(),

    undefined,
    ['ProductMaster', 'InventoryMaster', 'OrderSource', 'OrderProcessorManager', 'OfferManager']
  );

  beforeEach(async () => {
    const mockConnectionPort = {
      get: jest.fn(),
      list: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      disable: jest.fn(),
    } as unknown as jest.Mocked<ConnectionPort>;

    const mockIntegrationsService = {
      getAdapter: jest.fn().mockResolvedValue({
        connection: mockConnection,
        adapter: {},
        metadata: { supportedCapabilities: [] },
      }),
      getCapabilityAdapter: jest.fn(),
      listCapabilityAdapters: jest.fn(),
      resolveAdapterMetadata: jest.fn().mockResolvedValue({
        adapterKey: 'prestashop.webservice.v1',
        platformType: 'prestashop',
        supportedCapabilities: [
          'ProductMaster',
          'InventoryMaster',
          'OrderSource',
          'OrderProcessorManager',
        ],
      }),
    } as unknown as jest.Mocked<IIntegrationsService>;

    const mockJobEnqueue = {
      enqueueJob: jest.fn().mockResolvedValue({ jobId: 'job-1', isExisting: false }),
    } as unknown as jest.Mocked<JobEnqueuePort>;

    // #2084 — defaults to "this connection has no taxonomy source", so every
    // pre-existing test keeps its original single-enqueue expectations and only
    // the taxonomy-bootstrap tests opt in.
    const mockDestinationTaxonomy = {
      resolveScope: jest.fn().mockRejectedValue(new Error('TaxonomySourceUnavailableException')),
      browse: jest.fn().mockResolvedValue([]),
      search: jest.fn(),
      syncTaxonomy: jest.fn(),
      path: jest.fn(),
    } as unknown as jest.Mocked<IDestinationTaxonomyService>;

    const mockCredentials = {
      create: jest
        .fn()
        .mockImplementation(
          (payload: {
            ref: string;
            platformType: string;
            credentialsJson: Record<string, unknown>;
          }) =>
            Promise.resolve({
              id: 'cred-row-1',
              ref: payload.ref,
              platformType: payload.platformType,
              credentialsJson: payload.credentialsJson,
              createdAt: new Date(),
              updatedAt: new Date(),
            })
        ),
      update: jest.fn(),
      getByRef: jest.fn().mockResolvedValue({
        id: 'cred-row-1',
        ref: 'cred-ref-1',
        platformType: 'prestashop',
        credentialsJson: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      delete: jest.fn().mockResolvedValue(true),
    } as unknown as jest.Mocked<ICredentialsService>;

    testerRegistry = new ConnectionTesterRegistryService();
    mockTester = { test: jest.fn() } as jest.Mocked<ConnectionTesterPort>;
    testerRegistry.register('prestashop.webservice.v1', mockTester);

    webhookProvisioningRegistry = new WebhookProvisioningRegistryService();
    mockWebhookProvisioner = { install: jest.fn() } as jest.Mocked<WebhookProvisioningPort>;
    webhookProvisioningRegistry.register('prestashop.webservice.v1', mockWebhookProvisioner);

    // Shape-validator registries (#586 / #587). Register the REAL plugin
    // adapters so the spec keeps testing the actual DTO shape rules
    // (pre-#587 the same coverage lived inside ConnectionService against the
    // hard-coded `CONNECTION_CONFIG_VALIDATORS` Record). The unit-level
    // boundaries are intact: the registry seam is mocked-friendly (a per-test
    // `validatorOverride = { validate: jest.fn() }` can replace the real
    // validator), but the default config keeps the same end-to-end
    // create/update validation contract these tests pin.
    configValidatorRegistry = new ConnectionConfigShapeValidatorRegistryService();
    configValidatorRegistry.register(
      'prestashop.webservice.v1',
      new PrestashopConnectionConfigShapeValidatorAdapter()
    );
    configValidatorRegistry.register(
      'allegro.publicapi.v1',
      new AllegroConnectionConfigShapeValidatorAdapter()
    );

    credentialsValidatorRegistry = new ConnectionCredentialsShapeValidatorRegistryService();
    credentialsValidatorRegistry.register(
      'prestashop.webservice.v1',
      new PrestashopConnectionCredentialsShapeValidatorAdapter()
    );

    // Credentials-rewriter registry (#1387, ADR-031). Empty by default so
    // `updateCredentials` exercises the no-op passthrough for every existing
    // test; individual tests register a stub rewriter to exercise the
    // delegation path.
    credentialsRewriterRegistry = new ConnectionCredentialsRewriterRegistryService();
    archiveHookRegistry = new ConnectionArchiveHookRegistryService();

    const mockCredentialsResolver: CredentialsResolverPort = {
      get: jest.fn(),
    } as unknown as CredentialsResolverPort;

    mockHttpTransportFactory = {
      forConnection: jest.fn(),
      evict: jest.fn(),
    } as jest.Mocked<HttpTransportFactoryPort>;

    // #2407 — one active location by default, so the routing enablement guard
    // is satisfied and no pre-existing test changes colour. Tests that exercise
    // the refusal override this to 0 explicitly.
    const mockLocations = {
      countActiveLocations: jest.fn().mockResolvedValue(1),
      bootstrapDefaultLocations: jest.fn(),
      // #3206 — `validateStockLocationOverride` only calls this when the
      // config key is present, so a `null` default costs nothing for every
      // existing test that never sets `stockLocationOverride`.
      getLocation: jest.fn().mockResolvedValue(null),
    } as unknown as jest.Mocked<ILocationService>;

    const mockLock = {
      acquire: jest.fn().mockResolvedValue('lock-token'),
      release: jest.fn().mockResolvedValue(true),
    };

    const mockSyncCursors = {
      getCursor: jest.fn().mockResolvedValue(null),
      advanceCursor: jest.fn().mockResolvedValue(undefined),
      deleteOrderFeedCursors: jest.fn().mockResolvedValue(['prestashop.orders.dateUpd']),
      hasOrderFeedCursor: jest.fn().mockResolvedValue(true),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ConnectionService,
        { provide: SYNC_CURSORS_SERVICE_TOKEN, useValue: mockSyncCursors },
        { provide: SYNC_LOCK_TOKEN, useValue: mockLock },
        {
          provide: SYNC_JOBS_SERVICE_TOKEN,
          useValue: { discardQueuedJobs: jest.fn().mockResolvedValue(0) },
        },
        { provide: CONNECTION_PORT_TOKEN, useValue: mockConnectionPort },
        { provide: INTEGRATIONS_SERVICE_TOKEN, useValue: mockIntegrationsService },
        { provide: JOB_ENQUEUE_TOKEN, useValue: mockJobEnqueue },
        { provide: DESTINATION_TAXONOMY_SERVICE_TOKEN, useValue: mockDestinationTaxonomy },
        { provide: CREDENTIALS_SERVICE_TOKEN, useValue: mockCredentials },
        { provide: CONNECTION_TESTER_REGISTRY_TOKEN, useValue: testerRegistry },
        { provide: WEBHOOK_PROVISIONING_REGISTRY_TOKEN, useValue: webhookProvisioningRegistry },
        {
          provide: CONNECTION_CONFIG_SHAPE_VALIDATOR_REGISTRY_TOKEN,
          useValue: configValidatorRegistry,
        },
        {
          provide: CONNECTION_CREDENTIALS_SHAPE_VALIDATOR_REGISTRY_TOKEN,
          useValue: credentialsValidatorRegistry,
        },
        {
          provide: CONNECTION_CREDENTIALS_REWRITER_REGISTRY_TOKEN,
          useValue: credentialsRewriterRegistry,
        },
        { provide: CONNECTION_ARCHIVE_HOOK_REGISTRY_TOKEN, useValue: archiveHookRegistry },
        { provide: CREDENTIALS_RESOLVER_TOKEN, useValue: mockCredentialsResolver },
        { provide: HTTP_TRANSPORT_FACTORY_TOKEN, useValue: mockHttpTransportFactory },
        { provide: LOCATION_SERVICE_TOKEN, useValue: mockLocations },
        {
          provide: SERVICE_CHOICES_SERVICE_TOKEN,
          useValue: { choose: jest.fn(), settleOnlyCandidates: jest.fn() },
        },
        {
          provide: SALES_SPACES_SERVICE_TOKEN,
          useValue: {
            resolveSalesSpaceForNewConnection: jest.fn().mockResolvedValue('sales-space-1'),
            list: jest.fn().mockResolvedValue([{ id: 'sales-space-1' }]),
          },
        },
      ],
    }).compile();

    service = module.get<ConnectionService>(ConnectionService);
    connectionPort = module.get(CONNECTION_PORT_TOKEN);
    integrationsService = module.get(INTEGRATIONS_SERVICE_TOKEN);
    jobEnqueue = module.get(JOB_ENQUEUE_TOKEN);
    destinationTaxonomy = module.get(DESTINATION_TAXONOMY_SERVICE_TOKEN);
    credentials = module.get(CREDENTIALS_SERVICE_TOKEN);
    locations = module.get(LOCATION_SERVICE_TOKEN);
    syncCursors = module.get(SYNC_CURSORS_SERVICE_TOKEN);
    lock = module.get(SYNC_LOCK_TOKEN);
    syncJobs = module.get(SYNC_JOBS_SERVICE_TOKEN);
  });

  describe('create', () => {
    const payload: ConnectionCreateInput = {
      name: 'New Connection',
      platformType: 'prestashop',
      config: { baseUrl: 'https://new.com' },
      credentialsRef: 'db:existing-ref',
    };

    it('should create and return connection', async () => {
      connectionPort.create.mockResolvedValue(mockConnection);

      const result = await service.create(payload);

      expect(result).toEqual(mockConnection);
      expect(connectionPort.create).toHaveBeenCalledWith(
        expect.objectContaining({
          ...payload,
          enabledCapabilities: expect.any(Array),
        })
      );
      expect(credentials.create).not.toHaveBeenCalled();
    });

    it('should leave a new shop unmarked, so its own orders still reach Subiekt GT', async () => {
      connectionPort.create.mockResolvedValue(mockConnection);
      integrationsService.resolveAdapterMetadata.mockResolvedValue({
        ...(await integrationsService.resolveAdapterMetadata({ platformType: 'prestashop' })),
        supportedCapabilities: ['ProductMaster', 'OrderSource', 'OrderProcessorManager'],
      });

      await service.create(payload);

      expect(connectionPort.create).toHaveBeenCalledWith(
        expect.objectContaining({ config: payload.config })
      );
    });

    describe('master catalogue default (#4457)', () => {
      const allegro: ConnectionCreateInput = {
        name: 'Allegro',
        platformType: 'allegro',
        config: { environment: 'sandbox' },
        credentialsRef: 'db:allegro-ref',
      };
      const shop = (id: string): Connection =>
        new Connection(id, 'prestashop', id, 'active', {}, 'db:x', new Date(), new Date(), undefined, [
          'ProductMaster',
        ]);

      beforeEach(() => {
        integrationsService.resolveAdapterMetadata.mockResolvedValue({
          adapterKey: 'allegro.publicapi.v1',
          platformType: 'allegro',
          supportedCapabilities: ['OrderSource', 'OfferManager'],
        } as never);
        connectionPort.create.mockResolvedValue(mockConnection);
      });

      it('should link the only active catalogue when the key is absent', async () => {
        connectionPort.list.mockResolvedValue([shop('11111111-1111-4111-8111-111111111111')]);

        await service.create(allegro);

        expect(connectionPort.list).toHaveBeenCalledWith({ status: 'active' });
        expect(connectionPort.create).toHaveBeenCalledWith(
          expect.objectContaining({
            config: { environment: 'sandbox', masterCatalogConnectionId: '11111111-1111-4111-8111-111111111111', orderDestination: 'one-shop' },
          })
        );
      });

      it('should leave the key unset when two catalogues compete', async () => {
        connectionPort.list.mockResolvedValue([shop('11111111-1111-4111-8111-111111111111'), shop('22222222-2222-4222-8222-222222222222')]);

        await service.create(allegro);

        expect(connectionPort.create).toHaveBeenCalledWith(
          expect.objectContaining({ config: { environment: 'sandbox', orderDestination: 'one-shop' } })
        );
      });

      it('should keep a catalogue the caller already chose', async () => {
        connectionPort.list.mockResolvedValue([shop('11111111-1111-4111-8111-111111111111')]);

        await service.create({
          ...allegro,
          config: { environment: 'sandbox', masterCatalogConnectionId: '22222222-2222-4222-8222-222222222222' },
        });

        expect(connectionPort.list).not.toHaveBeenCalledWith({ status: 'active' });
        expect(connectionPort.create).toHaveBeenCalledWith(
          expect.objectContaining({
            config: { environment: 'sandbox', masterCatalogConnectionId: '22222222-2222-4222-8222-222222222222', orderDestination: 'one-shop' },
          })
        );
      });

      it('should not link a connection that declares it has no catalogue', async () => {
        connectionPort.list.mockResolvedValue([shop('11111111-1111-4111-8111-111111111111')]);

        await service.create({
          ...allegro,
          config: { environment: 'sandbox', catalogueMode: 'none' },
        });

        expect(connectionPort.list).not.toHaveBeenCalledWith({ status: 'active' });
        expect(connectionPort.create).toHaveBeenCalledWith(
          expect.objectContaining({ config: { environment: 'sandbox', catalogueMode: 'none', orderDestination: 'one-shop' } })
        );
      });

      it('should create the connection unlinked when the catalogue lookup fails', async () => {
        connectionPort.list.mockRejectedValue(new Error('db down'));

        await service.create(allegro);

        expect(connectionPort.create).toHaveBeenCalledWith(
          expect.objectContaining({ config: { environment: 'sandbox', orderDestination: 'one-shop' } })
        );
      });

      it('should not link a connection that does not publish', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValue({
          adapterKey: 'allegro.publicapi.v1',
          platformType: 'allegro',
          supportedCapabilities: ['OrderSource'],
        } as never);
        connectionPort.list.mockResolvedValue([shop('11111111-1111-4111-8111-111111111111')]);

        await service.create(allegro);

        expect(connectionPort.list).not.toHaveBeenCalled();
      });
    });

    it('should reject raw-key credentialsRef without db: prefix', async () => {
      await expect(service.create({ ...payload, credentialsRef: 'RAW_KEY_XYZ' })).rejects.toThrow(
        /must start with "db:"/
      );
      expect(connectionPort.create).not.toHaveBeenCalled();
    });

    it('should reject when both credentials and credentialsRef are provided', async () => {
      await expect(
        service.create({
          ...payload,
          credentials: { webserviceApiKey: 'X' },
        })
      ).rejects.toThrow(/Exactly one of/);
    });

    it('should reject when neither is provided and the adapter REQUIRES credentials', async () => {
      // The default mock declares no `requiresCredentials`, so
      // `resolveRequiresCredentials` resolves the safe default `true` and the
      // guard is unchanged for every shipped adapter (#2405).
      const rest: ConnectionCreateInput = { ...payload };
      delete rest.credentialsRef;
      await expect(service.create(rest)).rejects.toThrow(/Exactly one of/);
    });

    describe('order sync start (#4228)', () => {
      const dateModes = {
        adapterKey: 'prestashop.webservice.v1',
        platformType: 'prestashop',
        supportedCapabilities: ['ProductMaster', 'OrderSource'],
        orderSyncStartModes: ['now', 'from', 'all'],
      };
      const recent = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);

      it('should store a valid choice as an intent cursor and never touch config', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await service.create({ ...payload, orderSyncStart: { mode: 'all' } });

        expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
          mockConnection.id,
          'orders.syncStart',
          '{"mode":"all"}'
        );
        const created = connectionPort.create.mock.calls[0][0] as unknown as Record<
          string,
          unknown
        >;
        expect(created).not.toHaveProperty('orderSyncStart');
        expect(created.config).toEqual(payload.config);
      });

      it('should store a now intent when an order-importing connection made no choice', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await service.create(payload);

        expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
          mockConnection.id,
          'orders.syncStart',
          '{"mode":"now"}'
        );
      });

      it('should store nothing when the connection does not import orders', async () => {
        connectionPort.create.mockResolvedValue(
          new Connection(
            'connection-456',
            'prestashop',
            'No orders',
            'active',
            { baseUrl: 'https://example.com' },
            'cred_123',
            new Date(),
            new Date(),
            undefined,
            ['ProductMaster']
          )
        );

        await service.create(payload);

        expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
      });

      it('should store a from date when the adapter declares the mode', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(dateModes as never);
        connectionPort.create.mockResolvedValue(mockConnection);

        await service.create({ ...payload, orderSyncStart: { mode: 'from', from: recent } });

        expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
          mockConnection.id,
          'orders.syncStart',
          JSON.stringify({ mode: 'from', from: recent })
        );
      });

      it('should refuse a choice when OrderSource is not enabled', async () => {
        await expect(
          service.create({
            ...payload,
            enabledCapabilities: ['ProductMaster'],
            orderSyncStart: { mode: 'now' },
          })
        ).rejects.toThrow(/OrderSource/);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should refuse from when the adapter does not declare it', async () => {
        await expect(
          service.create({ ...payload, orderSyncStart: { mode: 'from', from: recent } })
        ).rejects.toThrow(/not supported by this adapter/);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should refuse a mode that does not exist', async () => {
        await expect(
          service.create({ ...payload, orderSyncStart: { mode: 'later' } as never })
        ).rejects.toThrow(/must be one of/);
      });

      it.each([
        ['a future date', '2999-01-01', /future/],
        ['a date older than five years', '2001-01-01', /5 years/],
        ['an unparseable date', 'soon', /ISO date/],
      ])('should refuse from with %s', async (_label, from, message) => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(dateModes as never);

        await expect(
          service.create({ ...payload, orderSyncStart: { mode: 'from', from } })
        ).rejects.toThrow(message);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should refuse from without a date', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(dateModes as never);

        await expect(
          service.create({ ...payload, orderSyncStart: { mode: 'from' } as never })
        ).rejects.toThrow(/ISO date/);
      });

      it('should tell the operator when the choice could not be saved', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);
        syncCursors.advanceCursor.mockRejectedValueOnce(new Error('db down'));

        await expect(
          service.create({ ...payload, orderSyncStart: { mode: 'now' } })
        ).rejects.toThrow(/could not be saved/);
      });
    });

    describe('unique config keys (#3391)', () => {
      const subiektMetadata = {
        adapterKey: 'subiekt.invoicing.v1',
        platformType: 'subiekt',
        supportedCapabilities: ['Invoicing'],
        uniqueConfigKeys: ['bridgeBaseUrl'],
      };
      const subiektPayload: ConnectionCreateInput = {
        name: 'New Subiekt',
        platformType: 'subiekt',
        config: { bridgeBaseUrl: 'http://127.0.0.1:5056' },
        credentialsRef: 'db:existing-ref',
      };

      it('should refuse a second active connection sharing the same bridgeBaseUrl', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(subiektMetadata as never);
        connectionPort.list.mockResolvedValueOnce([
          new Connection(
            'subiekt-existing',
            'subiekt',
            'Existing Subiekt',
            'active',
            { bridgeBaseUrl: 'http://127.0.0.1:5056' },
            'db:cred-existing',
            new Date(),
            new Date(),
            'subiekt.invoicing.v1',
            ['Invoicing']
          ),
        ]);

        await expect(service.create(subiektPayload)).rejects.toThrow(/must be unique/);
        expect(connectionPort.create).not.toHaveBeenCalled();
        expect(connectionPort.list).toHaveBeenCalledWith({
          platformType: 'subiekt',
          status: 'active',
        });
      });

      it('should allow the create when no active sibling shares the bridgeBaseUrl', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(subiektMetadata as never);
        connectionPort.list.mockResolvedValueOnce([
          new Connection(
            'subiekt-other',
            'subiekt',
            'Other bridge',
            'active',
            { bridgeBaseUrl: 'http://10.0.0.5:5056' },
            'db:cred-other',
            new Date(),
            new Date(),
            'subiekt.invoicing.v1',
            ['Invoicing']
          ),
        ]);
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(service.create(subiektPayload)).resolves.toEqual(mockConnection);
      });

      it('should ignore a DISABLED sibling sharing the same bridgeBaseUrl', async () => {
        // `list({ status: 'active' })` already excludes it server-side; this
        // pins that the filter is actually threaded through, not just documented.
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(subiektMetadata as never);
        connectionPort.list.mockResolvedValueOnce([]);
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(service.create(subiektPayload)).resolves.toEqual(mockConnection);
        expect(connectionPort.list).toHaveBeenCalledWith({
          platformType: 'subiekt',
          status: 'active',
        });
      });

      it('should skip the collision check entirely when the adapter declares no uniqueConfigKeys', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce({
          adapterKey: 'prestashop.webservice.v1',
          platformType: 'prestashop',
          supportedCapabilities: [],
        } as never);
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(service.create(payload)).resolves.toEqual(mockConnection);
        expect(connectionPort.list).not.toHaveBeenCalled();
      });
    });

    describe('credential-less adapter (requiresCredentials: false, #2405 / ADR-055)', () => {
      const credentialLessMetadata = {
        adapterKey: 'openlinker.oms.v1',
        platformType: 'openlinker',
        supportedCapabilities: [],
        isDefault: true,
        requiresCredentials: false,
      };

      it('should ACCEPT a create with neither credentials nor credentialsRef', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(
          credentialLessMetadata as never
        );
        connectionPort.create.mockResolvedValue(mockConnection);

        const rest: ConnectionCreateInput = { ...payload, platformType: 'openlinker' };
        delete rest.credentialsRef;

        await expect(service.create(rest)).resolves.toEqual(mockConnection);
        expect(credentials.create).not.toHaveBeenCalled();
      });

      it('should persist an EMPTY STRING credentialsRef, never undefined', async () => {
        // The column is `character varying NOT NULL`, and `''` is the shipped
        // Subiekt precedent: falsy exactly where `null` is, and safe at the two
        // unguarded `.startsWith('db:')` sites where `null` would throw.
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(
          credentialLessMetadata as never
        );
        connectionPort.create.mockResolvedValue(mockConnection);

        const rest: ConnectionCreateInput = { ...payload, platformType: 'openlinker' };
        delete rest.credentialsRef;
        await service.create(rest);

        expect(connectionPort.create).toHaveBeenCalledWith(
          expect.objectContaining({ credentialsRef: '' })
        );
      });

      it('should STILL reject when BOTH credentials and credentialsRef are provided', async () => {
        // Relaxation applies to the "neither" arm only. "Both" is contradictory
        // input at every setting: letting it through would encrypt and persist
        // a credential row nothing ever reads, silently discard the caller's
        // own ref, and hand `updateCredentials` its db-backed branch.
        //
        // Deliberately NO metadata mock: this guard runs ABOVE the adapter
        // lookup, so the manifest is never consulted and queueing one would
        // suggest this case exercises the credential-less path when it cannot.
        await expect(
          service.create({
            ...payload,
            platformType: 'openlinker',
            credentials: { anything: 'X' },
          })
        ).rejects.toThrow(/Exactly one of/);
        expect(connectionPort.create).not.toHaveBeenCalled();
        expect(credentials.create).not.toHaveBeenCalled();
      });

      it('should STILL reject a raw-key credentialsRef', async () => {
        // Also pre-lookup, and for the same reason — see above.
        await expect(
          service.create({ ...payload, platformType: 'openlinker', credentialsRef: 'RAW_KEY_XYZ' })
        ).rejects.toThrow(/must start with "db:"/);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });
    });

    it('should persist credentials and store db: ref when credentials payload is provided', async () => {
      connectionPort.create.mockResolvedValue(mockConnection);

      await service.create({
        name: 'Wizard Connection',
        platformType: 'prestashop',
        config: { baseUrl: 'https://new.com' },
        credentials: { webserviceApiKey: 'SECRET123' },
      });

      expect(credentials.create).toHaveBeenCalledWith(
        expect.objectContaining({
          platformType: 'prestashop',
          credentialsJson: { webserviceApiKey: 'SECRET123' },
          ref: expect.any(String),
        })
      );
      const credentialCall = credentials.create.mock.calls[0][0];
      expect(connectionPort.create).toHaveBeenCalledWith(
        expect.objectContaining({
          credentialsRef: `db:${credentialCall.ref}`,
        })
      );
    });

    it('should run the registered rewriter on the create path before persisting credentials (#1405 review)', async () => {
      connectionPort.create.mockResolvedValue(mockConnection);
      const stubRewriter: jest.Mocked<ConnectionCredentialsRewriterPort> = {
        rewrite: jest
          .fn()
          .mockResolvedValue({ webserviceApiKey: 'REWRITTEN', extraField: 'added-by-rewriter' }),
      };
      credentialsRewriterRegistry.register('prestashop.webservice.v1', stubRewriter);

      await service.create({
        name: 'Wizard Connection',
        platformType: 'prestashop',
        config: { baseUrl: 'https://new.com' },
        credentials: { webserviceApiKey: 'RAW' },
      });

      expect(stubRewriter.rewrite).toHaveBeenCalledWith({ webserviceApiKey: 'RAW' });
      expect(credentials.create).toHaveBeenCalledWith(
        expect.objectContaining({
          credentialsJson: { webserviceApiKey: 'REWRITTEN', extraField: 'added-by-rewriter' },
        })
      );
    });

    it('should map a ConnectionCredentialsRewriteException from the rewriter to BadRequestException on create (#1405 review)', async () => {
      const stubRewriter: jest.Mocked<ConnectionCredentialsRewriterPort> = {
        rewrite: jest
          .fn()
          .mockRejectedValue(
            new ConnectionCredentialsRewriteException('Stub', 'source connection is invalid')
          ),
      };
      credentialsRewriterRegistry.register('prestashop.webservice.v1', stubRewriter);

      await expect(
        service.create({
          name: 'Wizard Connection',
          platformType: 'prestashop',
          config: { baseUrl: 'https://new.com' },
          credentials: { webserviceApiKey: 'RAW' },
        })
      ).rejects.toThrow(BadRequestException);
      expect(credentials.create).not.toHaveBeenCalled();
    });

    describe('giftOnDocuments config (#3930)', () => {
      const base = {
        name: 'Shop',
        platformType: 'prestashop',
        credentials: { webserviceApiKey: 'RAW' },
      };

      it('should refuse an unknown gift form, since plugin validators ignore unknown keys', async () => {
        await expect(
          service.create({
            ...base,
            config: { baseUrl: 'https://new.com', giftOnDocuments: { form: 'hold' } },
          })
        ).rejects.toThrow(/giftOnDocuments/);
        expect(credentials.create).not.toHaveBeenCalled();
      });
    });

    describe('deliveryOnDocuments config (#3905)', () => {
      const base = {
        name: 'Shop',
        platformType: 'prestashop',
        credentials: { webserviceApiKey: 'RAW' },
      };

      it('should list each refused field under VALIDATION_FAILED (#3864)', async () => {
        const error = await service
          .create({
            ...base,
            config: {
              baseUrl: 'https://new.com',
              deliveryOnDocuments: { default: { name: 'Dostawa', rate: 'fixed' } },
            },
          })
          .catch((caught: unknown) => caught);

        const body = (error as BadRequestException).getResponse() as Record<string, unknown>;
        expect(body['code']).toBe('VALIDATION_FAILED');
        expect(body['fields']).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              path: expect.stringMatching(/^config\.deliveryOnDocuments\.default/),
              code: 'invalid',
            }),
          ])
        );
        expect(body['errors']).toBeDefined();
      });

      it('should refuse a delivery name that already carries a percentage', async () => {
        await expect(
          service.create({
            ...base,
            config: {
              baseUrl: 'https://new.com',
              deliveryOnDocuments: { default: { name: 'Dostawa 23%' } },
            },
          })
        ).rejects.toThrow(BadRequestException);
        expect(credentials.create).not.toHaveBeenCalled();
      });

      it('should refuse a fixed rate with no fixedRate', async () => {
        await expect(
          service.create({
            ...base,
            config: {
              baseUrl: 'https://new.com',
              deliveryOnDocuments: { default: { name: 'Dostawa', rate: 'fixed' } },
            },
          })
        ).rejects.toThrow(/fixedRate/);
      });

      it('should measure the name against the budget a fiscalization adapter declares', async () => {
        integrationsService.listCapabilityAdapters.mockResolvedValueOnce([
          {
            connectionId: 'fiscal-1',
            connection: mockConnection,
            adapter: Promise.resolve({
              registerTransaction: jest.fn(),
              getReceiptLineNameMaxLength: () => 20,
            }),
            metadata: { supportedCapabilities: ['Fiscalization'] },
          },
        ] as never);
        await expect(
          service.create({
            ...base,
            config: {
              baseUrl: 'https://new.com',
              // 17 characters: inside the 36 the fallback allows, past the 16
              // a declared 20 leaves once the ` 23%` suffix is reserved.
              deliveryOnDocuments: { default: { name: 'Koszt dostawy kur' } },
            },
          })
        ).rejects.toThrow(/at most 16 characters/);
        expect(credentials.create).not.toHaveBeenCalled();
      });

      it('should accept a well-formed value', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);
        await expect(
          service.create({
            ...base,
            config: {
              baseUrl: 'https://new.com',
              deliveryOnDocuments: {
                default: { name: 'Dostawa' },
                countries: {
                  pl: { name: 'Koszt dostawy', rateFormat: 'labelled', rateLabel: 'VAT' },
                },
              },
            },
          })
        ).resolves.toEqual(mockConnection);
      });
    });

    it('should reject PrestaShop credentials missing webserviceApiKey', async () => {
      await expect(
        service.create({
          name: 'Wizard Connection',
          platformType: 'prestashop',
          config: { baseUrl: 'https://new.com' },
          credentials: { someOtherField: 'X' },
        })
      ).rejects.toThrow(/webserviceApiKey/);
      expect(credentials.create).not.toHaveBeenCalled();
    });

    it('should roll back the credential row if connection creation fails', async () => {
      connectionPort.create.mockRejectedValue(new Error('boom'));

      await expect(
        service.create({
          name: 'Wizard Connection',
          platformType: 'prestashop',
          config: { baseUrl: 'https://new.com' },
          credentials: { webserviceApiKey: 'SECRET123' },
        })
      ).rejects.toThrow(/boom/);

      expect(credentials.create).toHaveBeenCalledTimes(1);
      const createdRef = credentials.create.mock.calls[0][0].ref;
      expect(credentials.delete).toHaveBeenCalledWith(createdRef);
    });

    it('should enqueue master.product.syncAll when adapter supports ProductMaster', async () => {
      connectionPort.create.mockResolvedValue(mockConnection);
      integrationsService.getAdapter.mockResolvedValue({
        connection: mockConnection,
        adapter: {},
        metadata: { supportedCapabilities: ['ProductMaster', 'InventoryMaster'] },
      } as unknown as Awaited<ReturnType<IIntegrationsService['getAdapter']>>);

      await service.create(payload);

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          jobType: 'master.product.syncAll',
          connectionId: mockConnection.id,
          idempotencyKey: `bootstrap:${mockConnection.id}:product:syncAll`,
        })
      );
    });

    it('should skip enqueue when adapter does not support ProductMaster', async () => {
      connectionPort.create.mockResolvedValue(mockConnection);
      integrationsService.getAdapter.mockResolvedValue({
        connection: mockConnection,
        adapter: {},
        metadata: { supportedCapabilities: ['OfferManager'] },
      } as unknown as Awaited<ReturnType<IIntegrationsService['getAdapter']>>);

      await service.create(payload);

      // Narrowed to the product job (#2084): create now also runs a taxonomy
      // bootstrap, so a bare `not.toHaveBeenCalled()` would fail here even
      // though this test's subject — the ProductMaster gate — still holds.
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalledWith(
        expect.objectContaining({ jobType: 'master.product.syncAll' })
      );
    });

    // The adapter supporting ProductMaster is not the operator choosing it: a
    // connection created as a publish destination only must not have its shop
    // catalogue pulled in as master data. Same gate as the recurring scheduler.
    it('should skip the catalogue bootstrap when ProductMaster is supported but not enabled', async () => {
      const publishOnly = new Connection(
        'connection-123',
        'shoper',
        'Publish destination',
        'active',
        {},
        'cred_123',
        new Date(),
        new Date(),
        undefined,
        ['ProductPublisher']
      );
      connectionPort.create.mockResolvedValue(publishOnly);
      integrationsService.getAdapter.mockResolvedValue({
        connection: publishOnly,
        adapter: {},
        metadata: { supportedCapabilities: ['ProductMaster', 'ProductPublisher'] },
      } as unknown as Awaited<ReturnType<IIntegrationsService['getAdapter']>>);

      await service.create(payload);

      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalledWith(
        expect.objectContaining({ jobType: 'master.product.syncAll' })
      );
    });

    it('should not fail connection creation when bootstrap enqueue throws', async () => {
      connectionPort.create.mockResolvedValue(mockConnection);
      integrationsService.getAdapter.mockRejectedValue(new Error('adapter resolution failed'));

      await expect(service.create(payload)).resolves.toEqual(mockConnection);
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalledWith(
        expect.objectContaining({ jobType: 'master.product.syncAll' })
      );
    });

    describe('taxonomy bootstrap (#2084)', () => {
      const shopScope = { taxonomyOwner: null, connectionId: mockConnection.id };

      it('should enqueue destination.taxonomy.sync for a scope with no rows yet', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);
        destinationTaxonomy.resolveScope.mockResolvedValue(shopScope);
        destinationTaxonomy.browse.mockResolvedValue([]);

        await service.create(payload);

        expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
          expect.objectContaining({
            jobType: 'destination.taxonomy.sync',
            connectionId: mockConnection.id,
            payload: { schemaVersion: 1, taxonomyOwner: null },
            idempotencyKey: `bootstrap:${mockConnection.id}:taxonomy:sync`,
          })
        );
      });

      it('should carry the resolved owner in the payload for an owner-keyed marketplace scope', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);
        destinationTaxonomy.resolveScope.mockResolvedValue({
          taxonomyOwner: 'allegro',
          connectionId: null,
        });
        destinationTaxonomy.browse.mockResolvedValue([]);

        await service.create(payload);

        expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
          expect.objectContaining({
            jobType: 'destination.taxonomy.sync',
            payload: { schemaVersion: 1, taxonomyOwner: 'allegro' },
          })
        );
      });

      it('should skip the enqueue when the scope already has root categories', async () => {
        // AC-4: a second marketplace connection joining an already-synced owner
        // must not re-walk thousands of nodes — the per-scope lock only guards
        // a CONCURRENT walk, not a sequential one.
        connectionPort.create.mockResolvedValue(mockConnection);
        destinationTaxonomy.resolveScope.mockResolvedValue({
          taxonomyOwner: 'allegro',
          connectionId: null,
        });
        destinationTaxonomy.browse.mockResolvedValue([
          { externalId: '1', name: 'Root' },
        ] as unknown as Awaited<ReturnType<IDestinationTaxonomyService['browse']>>);

        await service.create(payload);

        expect(jobEnqueue.enqueueJob).not.toHaveBeenCalledWith(
          expect.objectContaining({ jobType: 'destination.taxonomy.sync' })
        );
      });

      it('should skip the enqueue when the connection exposes no taxonomy source', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);
        destinationTaxonomy.resolveScope.mockRejectedValue(
          new Error('TaxonomySourceUnavailableException')
        );

        await service.create(payload);

        expect(jobEnqueue.enqueueJob).not.toHaveBeenCalledWith(
          expect.objectContaining({ jobType: 'destination.taxonomy.sync' })
        );
      });

      it('should not fail connection creation when the taxonomy enqueue throws', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);
        destinationTaxonomy.resolveScope.mockResolvedValue(shopScope);
        destinationTaxonomy.browse.mockResolvedValue([]);
        jobEnqueue.enqueueJob.mockRejectedValue(new Error('stream unavailable'));

        await expect(service.create(payload)).resolves.toEqual(mockConnection);
      });
    });

    // #1498 — stock write-back authority guard + default-off.
    describe('write-back capability defaults and guard (#1498)', () => {
      const woocommerceManifest = {
        adapterKey: 'woocommerce.restapi.v3',
        platformType: 'woocommerce',
        supportedCapabilities: [
          'ProductMaster',
          'InventoryMaster',
          'OrderProcessorManager',
          'OrderSource',
          'ProductPublisher',
          'CategoryProvisioner',
          'OfferManager',
        ],
      };

      it('should exclude OfferManager from defaulted capabilities when the manifest also declares InventoryMaster', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(
          woocommerceManifest as never
        );
        connectionPort.create.mockResolvedValue(mockConnection);

        await service.create({ ...payload, platformType: 'woocommerce' });

        const created = connectionPort.create.mock.calls[0][0] as {
          enabledCapabilities: string[];
        };
        expect(created.enabledCapabilities).not.toContain('OfferManager');
        expect(created.enabledCapabilities).toContain('InventoryMaster');
        // #3985: a shop that is also a catalog master defaults to master-only.
        expect(created.enabledCapabilities).toContain('ProductMaster');
        expect(created.enabledCapabilities).not.toContain('ProductPublisher');
      });

      it('should keep the full defaulted capability set for marketplace manifests without InventoryMaster', async () => {
        // Synthetic marketplace adapterKey with no registered config-shape
        // validator, so the test exercises only the capability-defaulting path.
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce({
          adapterKey: 'marketplace.test.v1',
          platformType: 'test-marketplace',
          supportedCapabilities: ['OrderSource', 'OfferManager'],
        } as never);
        connectionPort.create.mockResolvedValue(mockConnection);

        await service.create({ ...payload, platformType: 'test-marketplace' });

        const created = connectionPort.create.mock.calls[0][0] as {
          enabledCapabilities: string[];
        };
        expect(created.enabledCapabilities).toContain('OfferManager');
      });

      it('should reject create when InventoryMaster and OfferManager are both explicitly enabled', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(
          woocommerceManifest as never
        );

        await expect(
          service.create({
            ...payload,
            platformType: 'woocommerce',
            enabledCapabilities: ['InventoryMaster', 'OfferManager'] as never,
          })
        ).rejects.toThrow(/cannot both be enabled/);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should allow create with OfferManager enabled when InventoryMaster is not requested', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(
          woocommerceManifest as never
        );
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(
          service.create({
            ...payload,
            platformType: 'woocommerce',
            enabledCapabilities: ['OfferManager', 'ProductPublisher'] as never,
          })
        ).resolves.toEqual(mockConnection);
      });
    });

    // #3192 review (I1) — a dual-role fiscal manifest (Fiscalization +
    // Invoicing) must not silently grant the invoicing lane on an omitted
    // enabledCapabilities, the same server-side-defense-in-depth shape #1498
    // already gives InventoryMaster/OfferManager.
    describe('Invoicing capability defaults on a dual-role fiscal manifest (#3192 review I1)', () => {
      const eparagonyManifest = {
        adapterKey: 'eparagony.documents.v3',
        platformType: 'eparagony',
        supportedCapabilities: [
          'Fiscalization',
          'FiscalRegistrationLocator',
          'Invoicing',
          'RegulatoryStatusReader',
        ],
        defaultEnabledCapabilities: [
          'Fiscalization',
          'FiscalRegistrationLocator',
          'RegulatoryStatusReader',
        ],
      };

      it('should exclude Invoicing from defaulted capabilities when the manifest also declares Fiscalization', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(
          eparagonyManifest as never
        );
        connectionPort.create.mockResolvedValue(mockConnection);

        await service.create({ ...payload, platformType: 'eparagony' });

        const created = connectionPort.create.mock.calls[0][0] as {
          enabledCapabilities: string[];
        };
        expect(created.enabledCapabilities).not.toContain('Invoicing');
        expect(created.enabledCapabilities).toContain('Fiscalization');
      });

      it('should allow create with Invoicing explicitly requested', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(
          eparagonyManifest as never
        );
        connectionPort.create.mockResolvedValue(mockConnection);

        await service.create({
          ...payload,
          platformType: 'eparagony',
          enabledCapabilities: ['Fiscalization', 'Invoicing'] as never,
        });

        const created = connectionPort.create.mock.calls[0][0] as {
          enabledCapabilities: string[];
        };
        expect(created.enabledCapabilities).toContain('Invoicing');
      });

      it('should keep Invoicing defaulted for a manifest that declares it without Fiscalization', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce({
          adapterKey: 'invoicing-only.test.v1',
          platformType: 'test-invoicing-only',
          supportedCapabilities: ['Invoicing', 'RegulatoryStatusReader'],
        } as never);
        connectionPort.create.mockResolvedValue(mockConnection);

        await service.create({ ...payload, platformType: 'test-invoicing-only' });

        const created = connectionPort.create.mock.calls[0][0] as {
          enabledCapabilities: string[];
        };
        expect(created.enabledCapabilities).toContain('Invoicing');
      });
    });

    // #509 — create-path config validation. Mirrors the update-path hook
    // (#437) so that operators get the same 400 surface on POST /connections
    // as they do on PATCH /connections/:id.
    describe('config validation on create (#509)', () => {
      it('should reject PrestaShop create with invalid baseUrl', async () => {
        await expect(
          service.create({
            ...payload,
            config: { baseUrl: 'shop.example.com' }, // missing protocol
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject PrestaShop create with defaultCarrierId of 0', async () => {
        await expect(
          service.create({
            ...payload,
            config: { baseUrl: 'https://shop.example.com', defaultCarrierId: 0 },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject Allegro create with malformed sellerDefaults', async () => {
        // Side effect of #509 wiring: Allegro create is now validated too.
        // Closes the same DTO bypass that #437 only fixed on update.
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce({
          adapterKey: 'allegro.publicapi.v1',
          platformType: 'allegro',
          supportedCapabilities: ['OrderSource', 'OfferManager'],
        });
        await expect(
          service.create({
            name: 'Allegro Conn',
            platformType: 'allegro',
            credentialsRef: 'db:existing-ref',
            config: {
              environment: 'sandbox',
              sellerDefaults: {
                location: { countryCode: 'PL' }, // missing province/city/postCode
                responsibleProducerId: 'rp-1',
                safetyInformation: { type: 'NO_SAFETY_INFORMATION' },
              },
            },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should skip create-path validation for platforms with no validator', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce({
          adapterKey: 'shopify.unknown.v1',
          platformType: 'shopify',
          supportedCapabilities: [],
        });
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(
          service.create({
            name: 'Shopify Conn',
            platformType: 'shopify',
            credentialsRef: 'db:existing-ref',
            config: { whatever: 'goes' },
          })
        ).resolves.toEqual(mockConnection);
        expect(connectionPort.create).toHaveBeenCalled();
      });
    });

    describe('config.buyerEmails validation (#3554)', () => {
      // The channel rule reads OfferManager, which the default PrestaShop
      // manifest mock does not advertise; a shop that also sells through
      // OfferManager (WooCommerce's shape) needs it to be enable-able at all.
      beforeEach(() => {
        integrationsService.resolveAdapterMetadata.mockResolvedValue({
          adapterKey: 'prestashop.webservice.v1',
          platformType: 'prestashop',
          supportedCapabilities: [
            'ProductMaster',
            'InventoryMaster',
            'OrderSource',
            'OrderProcessorManager',
            'OfferManager',
          ],
        } as never);
      });

      const withEmails = (buyerEmails: unknown, enabledCapabilities?: string[]) => ({
        ...payload,
        ...(enabledCapabilities ? { enabledCapabilities } : {}),
        config: { ...payload.config, buyerEmails },
      });

      it('should accept a shop enabling order-confirmed with a valid sender', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);
        await expect(
          service.create(
            withEmails(
              {
                enabled: true,
                templates: { 'order-confirmed': { enabled: true, replyTo: 'help@shop.pl' } },
              },
              ['ProductMaster', 'OfferManager']
            ) as never
          )
        ).resolves.toEqual(mockConnection);
      });

      it('should reject order-confirmed on a marketplace connection', async () => {
        await expect(
          service.create(
            withEmails({ enabled: true, templates: { 'order-confirmed': { enabled: true } } }, [
              'OfferManager',
            ]) as never
          )
        ).rejects.toThrow(/sent by a shop/);
      });

      it('should reject an unknown template and a sender with a line break', async () => {
        await expect(
          service.create(
            withEmails({ enabled: true, templates: { marketing: { enabled: true } } }) as never
          )
        ).rejects.toThrow(/unknown template/);
        await expect(
          service.create(
            withEmails({
              enabled: true,
              templates: { shipped: { enabled: true, replyTo: 'a@b.pl\nBcc: x@y.pl' } },
            }) as never
          )
        ).rejects.toThrow(/single email address/);
      });

      it('should accept a default mailbox id and refuse an empty one (#4472)', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);
        await expect(
          service.create(withEmails({ enabled: false, templates: {}, mailboxId: '' }) as never)
        ).rejects.toThrow(/mailboxId must be a mailbox id/);
        await expect(
          service.create(
            withEmails({
              enabled: false,
              templates: {},
              mailboxId: '0b9d6c1e-7c2e-4c43-9f5b-2b5e8d7f4a11',
            }) as never
          )
        ).resolves.toEqual(mockConnection);
      });

      it('should accept named extra addresses and refuse a broken list (#4472)', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);
        const emails = (addresses: unknown) =>
          service.create(withEmails({ enabled: false, templates: {}, mailboxId: 'def', addresses }) as never);
        await expect(
          emails([
            { mailboxId: 'ship', label: 'shipping' },
            { mailboxId: 'books', label: 'Księgowość B2B' },
          ])
        ).resolves.toEqual(mockConnection);
        await expect(emails('ship')).rejects.toThrow(/addresses must be a list/);
        await expect(emails([{ mailboxId: 'ship', label: '' }])).rejects.toThrow(/label must be/);
        await expect(emails([{ mailboxId: 'def', label: 'orders' }])).rejects.toThrow(/listed once/);
        await expect(
          emails([
            { mailboxId: 'ship', label: 'a' },
            { mailboxId: 'ship', label: 'b' },
          ])
        ).rejects.toThrow(/listed once/);
        await expect(
          emails(Array.from({ length: 21 }, (_, i) => ({ mailboxId: `m${String(i)}`, label: 'x' })))
        ).rejects.toThrow(/at most 20/);
      });
    });

    describe('config.autoDispatch.trigger validation (#2729, D1)', () => {
      it.each(['on-accept', 'on-parcel-closed'])(
        'should accept the trigger %s',
        async (trigger) => {
          connectionPort.create.mockResolvedValue(mockConnection);

          await expect(
            service.create({
              ...payload,
              config: { ...payload.config, autoDispatch: { enabled: true, trigger } },
            })
          ).resolves.toEqual(mockConnection);
          expect(connectionPort.create).toHaveBeenCalled();
        }
      );

      it('should accept a create with no trigger at all, so an existing config is unchanged', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, autoDispatch: { enabled: true } },
          })
        ).resolves.toEqual(mockConnection);
      });

      it.each(['on-close', '', 'ON-ACCEPT', 1, true])(
        'should reject the unrecognised trigger %p, because reading is lenient but writing is strict',
        async (trigger) => {
          await expect(
            service.create({
              ...payload,
              config: {
                ...payload.config,
                autoDispatch: { enabled: true, trigger: trigger as unknown as string },
              },
            })
          ).rejects.toThrow(BadRequestException);
          expect(connectionPort.create).not.toHaveBeenCalled();
        }
      );
    });

    describe('config.rateLimit validation (#1810)', () => {
      it('should name the field, the rule and its bounds on a refusal (#3864)', async () => {
        const error = await service
          .create({ ...payload, config: { ...payload.config, rateLimit: { maxConcurrent: 99 } } })
          .catch((caught: unknown) => caught);

        expect((error as BadRequestException).getResponse()).toEqual({
          statusCode: 400,
          code: 'CONNECTION_CONFIG_INVALID',
          message: 'config.rateLimit.maxConcurrent must be a number between 1 and 64',
          params: { field: 'config.rateLimit.maxConcurrent', rule: 'range', min: 1, max: 64 },
        });
      });

      it('should accept a create with both knobs within bounds', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, rateLimit: { requestsPerMinute: 60, maxConcurrent: 4 } },
          })
        ).resolves.toEqual(mockConnection);
        expect(connectionPort.create).toHaveBeenCalled();
      });

      it('should accept a create with config.rateLimit absent — unlimited, byte-identical to today', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(service.create(payload)).resolves.toEqual(mockConnection);
        expect(connectionPort.create).toHaveBeenCalledWith(
          expect.objectContaining({ config: payload.config })
        );
      });

      it('should reject a create with requestsPerMinute below 1', async () => {
        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, rateLimit: { requestsPerMinute: 0 } },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject a create with requestsPerMinute above 6000', async () => {
        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, rateLimit: { requestsPerMinute: 6001 } },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject a create with maxConcurrent above 64', async () => {
        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, rateLimit: { maxConcurrent: 65 } },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject a create with a non-object rateLimit', async () => {
        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, rateLimit: 'fast' as unknown as ConnectionRateLimit },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should update accepting a valid rateLimit and never default a value into stored config', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);
        connectionPort.update.mockResolvedValue(mockConnection);
        const config = {
          baseUrl: 'https://shop.example.com',
          rateLimit: { requestsPerMinute: 30 },
        };

        await expect(service.update('connection-123', { config })).resolves.toEqual(mockConnection);
        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', { config });
      });

      it('should reject an update with an out-of-bounds maxConcurrent', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);

        await expect(
          service.update('connection-123', {
            config: { baseUrl: 'https://shop.example.com', rateLimit: { maxConcurrent: 0 } },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });
    });

    describe('config.salesDocument batch keys validation (#3582/#3583)', () => {
      it('should accept a create with a kind-scoped trigger model and a valid schedule', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(
          service.create({
            ...payload,
            config: {
              ...payload.config,
              salesDocument: {
                triggerModels: { invoice: 'batched' },
                batchSchedules: { invoice: { frequency: 'daily', time: '18:00' } },
              },
            },
          })
        ).resolves.toEqual(mockConnection);
      });

      it('should reject a create with an unrecognised kind-scoped trigger model', async () => {
        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, salesDocument: { triggerModels: { invoice: 'batch' } } },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject an update with a schedule the worker would silently read differently', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);

        await expect(
          service.update('connection-123', {
            config: {
              baseUrl: 'https://shop.example.com',
              salesDocument: {
                batchSchedules: { invoice: { frequency: 'daily', time: '6pm' } },
              },
            },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      // #4507: a fiscal receipt must exist at the sale.
      it('should refuse batched for the fiscal-receipt kind with a reason code', async () => {
        const error = await service
          .create({
            ...payload,
            config: { ...payload.config, salesDocument: { triggerModels: { 'fiscal-receipt': 'batched' } } },
          })
          .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          statusCode: 400,
          code: 'CONNECTION_CONFIG_INVALID',
          params: {
            field: 'config.salesDocument.triggerModels.fiscal-receipt',
            rule: 'not-batched-for-receipt',
          },
        });
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should refuse an update that switches the fiscal-receipt kind to batched', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);

        await expect(
          service.update('connection-123', {
            config: {
              baseUrl: 'https://shop.example.com',
              salesDocument: { triggerModels: { invoice: 'batched', 'fiscal-receipt': 'batched' } },
            },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should not refuse an unrelated save on a connection that already stored a batched receipt', async () => {
        const stored = {
          ...mockConnection,
          config: { ...mockConnection.config, salesDocument: { triggerModels: { 'fiscal-receipt': 'batched' } } },
        };
        connectionPort.get.mockResolvedValue(stored);
        connectionPort.update.mockResolvedValue(stored);

        await expect(
          service.update('connection-123', { config: { ...stored.config, baseUrl: 'https://other.example.com' } })
        ).resolves.toBeDefined();
      });

      // The auto-issue gate falls back to the legacy kind-agnostic key, so the
      // guard has to read the same resolution.
      it('should refuse the legacy batched trigger model on a connection that registers receipts', async () => {
        connectionPort.get.mockResolvedValue({
          ...mockConnection,
          enabledCapabilities: [...mockConnection.enabledCapabilities, 'Fiscalization'],
        });

        const error = await service
          .update('connection-123', {
            config: { baseUrl: 'https://shop.example.com', invoicing: { triggerModel: 'batched' } },
          })
          .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          params: { field: 'config.invoicing.triggerModel', rule: 'not-batched-for-receipt' },
        });
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should keep the legacy batched trigger model on a connection that issues no receipts', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);
        connectionPort.update.mockResolvedValue(mockConnection);

        await expect(
          service.update('connection-123', {
            config: { baseUrl: 'https://shop.example.com', invoicing: { triggerModel: 'batched' } },
          })
        ).resolves.toBeDefined();
      });

      it('should accept the legacy batched trigger model when the receipt key overrides it', async () => {
        connectionPort.get.mockResolvedValue({
          ...mockConnection,
          enabledCapabilities: [...mockConnection.enabledCapabilities, 'Fiscalization'],
        });
        connectionPort.update.mockResolvedValue(mockConnection);

        await expect(
          service.update('connection-123', {
            config: {
              baseUrl: 'https://shop.example.com',
              invoicing: { triggerModel: 'batched' },
              salesDocument: { triggerModels: { 'fiscal-receipt': 'auto-on-paid' } },
            },
          })
        ).resolves.toBeDefined();
      });
    });

    describe('catalogue mode validation (#4280)', () => {
      it('should accept none, linked and a cleared null on create', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        for (const catalogueMode of ['none', 'linked', null]) {
          await expect(
            service.create({ ...payload, config: { ...payload.config, catalogueMode } })
          ).resolves.toEqual(mockConnection);
        }
      });

      it('should accept a create with the key absent - an existing install is unchanged', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(service.create(payload)).resolves.toEqual(mockConnection);
        expect(connectionPort.create).toHaveBeenCalledWith(
          expect.objectContaining({ config: payload.config })
        );
      });

      it('should name the field, the rule and the allowed values on a refusal', async () => {
        const error = await service
          .create({ ...payload, config: { ...payload.config, catalogueMode: 'None' } })
          .catch((caught: unknown) => caught);

        expect((error as BadRequestException).getResponse()).toEqual({
          statusCode: 400,
          code: 'CONNECTION_CONFIG_INVALID',
          message: 'config.catalogueMode must be one of: linked, none',
          params: { field: 'config.catalogueMode', rule: 'one-of', allowed: 'linked, none' },
        });
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      describe('catalogueStream (#4710)', () => {
        const on = { enabled: true, status: 'published' as const };
        const master = { masterCatalogConnectionId: 'conn-master' };

        const create = (config: Record<string, unknown>): Promise<unknown> =>
          service
            .create({ ...payload, config: { ...payload.config, ...config } })
            .catch((caught: unknown) =>
              caught instanceof BadRequestException ? caught.getResponse() : caught
            );

        function acceptStream(accepts: boolean): void {
          integrationsService.resolveAdapterMetadata.mockResolvedValue({
            adapterKey: 'shop.test.v1',
            platformType: 'prestashop',
            supportedCapabilities: ['ProductMaster', 'InventoryMaster', 'OrderSource'],
            displayName: 'Shop',
            version: '1.0.0',
            ...(accepts && { acceptsCatalogueStream: true }),
          });
        }

        beforeEach(() => {
          connectionPort.create.mockResolvedValue(mockConnection);
          acceptStream(true);
        });

        it.each([
          ['on with a linked catalogue', { ...master, catalogueStream: on }],
          ['off without one', { catalogueStream: { ...on, enabled: false } }],
          ['cleared', { catalogueStream: null }],
        ])('should accept the setting %s', async (_case, config) => {
          expect(await create(config)).toEqual(mockConnection);
        });

        it.each([
          ['config.catalogueStream', 'object', 'yes'],
          ['config.catalogueStream.enabled', 'boolean', { enabled: 'true' }],
          ['config.catalogueStream.status', 'one-of', { enabled: true, status: 'live' }],
        ])('should refuse an unreadable %s', async (field, rule, catalogueStream) => {
          expect(await create({ ...master, catalogueStream })).toMatchObject({
            code: 'CONNECTION_CONFIG_INVALID',
            params: { field, rule },
          });
          expect(connectionPort.create).not.toHaveBeenCalled();
        });

        it('should refuse to turn it on without a linked catalogue', async () => {
          expect(await create({ catalogueStream: on })).toMatchObject({
            code: 'CATALOGUE_STREAM_NEEDS_MASTER',
          });
        });

        it('should refuse to turn it on for a shop that cannot follow a catalogue', async () => {
          acceptStream(false);

          expect(await create({ ...master, catalogueStream: on })).toMatchObject({
            code: 'CATALOGUE_STREAM_SHOP_UNSUPPORTED',
          });
        });

        it('should check an update the same way', async () => {
          connectionPort.get.mockResolvedValue(mockConnection);

          await expect(
            service.update('connection-123', {
              config: { baseUrl: 'https://shop.example.com', catalogueStream: on },
            })
          ).rejects.toMatchObject({ response: { code: 'CATALOGUE_STREAM_NEEDS_MASTER' } });
        });
      });

      it('should refuse a sendUnmappedAttributes that is not a boolean and accept one that is (#4711)', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);
        for (const sendUnmappedAttributes of [true, false, null]) {
          await expect(
            service.create({ ...payload, config: { ...payload.config, sendUnmappedAttributes } })
          ).resolves.toEqual(mockConnection);
        }
        connectionPort.create.mockClear();

        const error = await service
          .create({
            ...payload,
            config: { ...payload.config, sendUnmappedAttributes: 'true' as unknown as boolean },
          })
          .catch((caught: unknown) => caught);

        expect((error as BadRequestException).getResponse()).toMatchObject({
          code: 'CONNECTION_CONFIG_INVALID',
          params: { field: 'config.sendUnmappedAttributes', rule: 'boolean' },
        });
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject a non-string value on create', async () => {
        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, catalogueMode: true as unknown as string },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject an unrecognised value on update', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);

        await expect(
          service.update('connection-123', {
            config: { baseUrl: 'https://shop.example.com', catalogueMode: 'off' },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });
    });

    describe('fulfilment ownership flag validation (#2118)', () => {
      it('should accept a boolean flag and a cleared null on create', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, fulfilmentOwnedByDestination: true },
          })
        ).resolves.toEqual(mockConnection);
        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, fulfilmentOwnedByDestination: null },
          })
        ).resolves.toEqual(mockConnection);
      });

      it('should reject a non-boolean flag on create', async () => {
        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, fulfilmentOwnedByDestination: 'true' },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject a non-boolean flag on update', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);

        await expect(
          service.update('connection-123', {
            config: { baseUrl: 'https://shop.example.com', fulfilmentOwnedByDestination: 1 },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });
    });

    describe('payment-method map config validation (#3774)', () => {
      const withMap = (paymentMethodMap: unknown): typeof payload => ({
        ...payload,
        config: { ...payload.config, paymentMethodMap: paymentMethodMap as Record<string, string> },
      });

      it('should accept a valid map, an absent key and a null map on create', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(
          service.create(
            withMap({ payu: 'online', Cheque: 'bank_transfer', cod: 'cash_on_delivery' })
          )
        ).resolves.toEqual(mockConnection);
        await expect(service.create(withMap(null))).resolves.toEqual(mockConnection);
        await expect(service.create(payload)).resolves.toEqual(mockConnection);
      });

      it.each([
        ['a non-object map', 'online'],
        ['an array map', ['payu']],
        ['an invalid value', { payu: 'card' }],
        ['unknown as a value', { payu: 'unknown' }],
        ['a non-string value', { payu: 5 }],
        ['a blank key', { '  ': 'online' }],
        ['case-folded duplicate keys', { PayU: 'online', payu: 'bank_transfer' }],
      ])('should refuse %s on create', async (_label, map) => {
        await expect(service.create(withMap(map))).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should refuse an invalid map on update too', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);

        await expect(
          service.update('connection-123', {
            configPatch: { paymentMethodMap: { payu: 'card' } },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });
    });

    describe('payment-method map ownership on a whole-config update (#3775)', () => {
      const withStoredMap = (paymentMethodMap?: Record<string, string>): Connection =>
        new Connection(
          'connection-123',
          'prestashop',
          'Test Connection',
          'active',
          paymentMethodMap === undefined
            ? { baseUrl: 'https://example.com' }
            : { baseUrl: 'https://example.com', paymentMethodMap },
          'cred_123',
          new Date(),
          new Date(),
          undefined,
          ['OrderSource']
        );

      it('should keep the stored map when a stale settings form sends its old map', async () => {
        connectionPort.get.mockResolvedValue(withStoredMap({ payu: 'online', cheque: 'bank_transfer' }));
        connectionPort.update.mockResolvedValue(mockConnection);

        await service.update('connection-123', {
          config: { baseUrl: 'https://shop.example.com', paymentMethodMap: { payu: 'online' } },
        });

        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', {
          config: {
            baseUrl: 'https://shop.example.com',
            paymentMethodMap: { payu: 'online', cheque: 'bank_transfer' },
          },
        });
      });

      it('should keep the stored map when the whole config leaves the key out', async () => {
        connectionPort.get.mockResolvedValue(withStoredMap({ payu: 'online' }));
        connectionPort.update.mockResolvedValue(mockConnection);

        await service.update('connection-123', { config: { baseUrl: 'https://shop.example.com' } });

        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', {
          config: { baseUrl: 'https://shop.example.com', paymentMethodMap: { payu: 'online' } },
        });
      });

      it('should not let a whole config add a map when none is stored', async () => {
        connectionPort.get.mockResolvedValue(withStoredMap());
        connectionPort.update.mockResolvedValue(mockConnection);

        await service.update('connection-123', {
          config: { baseUrl: 'https://shop.example.com', paymentMethodMap: { payu: 'online' } },
        });

        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', {
          config: { baseUrl: 'https://shop.example.com' },
        });
      });

      it('should still write the map through configPatch, the map endpoint path', async () => {
        connectionPort.get.mockResolvedValue(withStoredMap({ payu: 'online' }));
        connectionPort.update.mockResolvedValue(mockConnection);

        await service.update('connection-123', {
          configPatch: { paymentMethodMap: { payu: 'online', cod: 'cash_on_delivery' } },
        });

        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', {
          config: undefined,
          configPatch: { paymentMethodMap: { payu: 'online', cod: 'cash_on_delivery' } },
        });
      });
    });

    describe('neutral stock and pricing config validation (#2610)', () => {
      it('should accept a create carrying all three keys within bounds', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(
          service.create({
            ...payload,
            config: {
              ...payload.config,
              stockSafetyBuffer: 3,
              stockZeroThreshold: 5,
              pricingRule: { type: 'margin', percent: 33.333, rounding: 'endingIn99' },
            },
          })
        ).resolves.toEqual(mockConnection);
        expect(connectionPort.create).toHaveBeenCalled();
      });

      it('should reject a margin of 100% or more, which core degrades to the catalogue price', async () => {
        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, pricingRule: { type: 'margin', percent: 120 } },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should accept a markup of 100% or more, which is a real price above the catalogue', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, pricingRule: { type: 'markup', percent: 120 } },
          })
        ).resolves.toEqual(mockConnection);
      });

      it('should reject a negative buffer and a non-numeric threshold', async () => {
        await expect(
          service.create({ ...payload, config: { ...payload.config, stockSafetyBuffer: -1 } })
        ).rejects.toThrow(BadRequestException);
        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, stockZeroThreshold: '5' as unknown as number },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject an unknown pricing rule type', async () => {
        await expect(
          service.create({
            ...payload,
            // A shape only a non-browser caller can send, which is the point.
            config: {
              ...payload.config,
              pricingRule: { type: 'discount', percent: 10 } as unknown as PricingRule,
            },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should accept the #3142 nested { default, sourceOverrides } shape within bounds', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(
          service.create({
            ...payload,
            config: {
              ...payload.config,
              pricingRule: {
                default: { type: 'markup', percent: 20 },
                sourceOverrides: { 'src-1': { type: 'margin', percent: 30 } },
              },
            },
          })
        ).resolves.toEqual(mockConnection);
        expect(connectionPort.create).toHaveBeenCalled();
      });

      it('should reject a >=100% margin inside a #3142 sourceOverrides entry', async () => {
        await expect(
          service.create({
            ...payload,
            config: {
              ...payload.config,
              pricingRule: {
                default: { type: 'passthrough' },
                sourceOverrides: { 'src-1': { type: 'margin', percent: 100 } },
              },
            },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject a >=100% margin in a headless { sourceOverrides } container with no `default` key (PR #3158 review, BLOCKING)', async () => {
        // Before the fix, the absence of a `default` key routed this whole
        // container through the LEGACY flat-shape validator, which checked
        // `type`/`percent`/`rounding` on the container itself (all
        // `undefined`) and let every override through unchecked.
        await expect(
          service.create({
            ...payload,
            config: {
              ...payload.config,
              pricingRule: {
                sourceOverrides: { 'src-1': { type: 'margin', percent: 150 } },
              },
            },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject a percent with no type, which coercePricingRule would silently drop on read (SUGGESTION 1)', async () => {
        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, pricingRule: { percent: 150 } as unknown as PricingRule },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject the same values on update, which is the path the raw JSON editor takes', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);

        await expect(
          service.update('connection-123', {
            config: {
              baseUrl: 'https://shop.example.com',
              pricingRule: { type: 'margin', percent: 100 },
            },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should leave a config with none of the three keys untouched', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);
        connectionPort.update.mockResolvedValue(mockConnection);
        const config = { baseUrl: 'https://shop.example.com' };

        await expect(service.update('connection-123', { config })).resolves.toEqual(mockConnection);
        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', { config });
      });
    });

    describe('stockLocationOverride validation (#3206)', () => {
      it('should accept a create whose override names an existing location', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);
        locations.getLocation.mockResolvedValue({
          id: 'ol_location_main',
          status: 'active',
        } as never);

        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, stockLocationOverride: 'ol_location_main' },
          })
        ).resolves.toEqual(mockConnection);
        expect(locations.getLocation).toHaveBeenCalledWith('ol_location_main');
        expect(connectionPort.create).toHaveBeenCalled();
      });

      it('should reject a create whose override names an unknown location', async () => {
        locations.getLocation.mockResolvedValue(null);

        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, stockLocationOverride: 'ol_location_ghost' },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      // #3207 review — the FE mapping branches on this machine-readable
      // code, not on the message text. Pin the response shape so a future
      // reword of the message can't silently drop the code too.
      it('should carry the machine-readable error code (#3207 review)', async () => {
        locations.getLocation.mockResolvedValue(null);

        try {
          await service.create({
            ...payload,
            config: { ...payload.config, stockLocationOverride: 'ol_location_ghost' },
          });
          throw new Error('expected create() to reject');
        } catch (error) {
          expect(error).toBeInstanceOf(BadRequestException);
          const response = (error as BadRequestException).getResponse();
          expect(response).toMatchObject({ error: STOCK_LOCATION_OVERRIDE_INVALID_ERROR_CODE });
          expect(response).toMatchObject({
            code: STOCK_LOCATION_OVERRIDE_INVALID_ERROR_CODE,
            params: { reason: 'unknown-location', locationId: 'ol_location_ghost' },
          });
        }
      });

      it('should reject a non-string override value', async () => {
        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, stockLocationOverride: 42 as unknown as string },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should leave an absent override untouched and never call the location lookup', async () => {
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(service.create(payload)).resolves.toEqual(mockConnection);
        expect(locations.getLocation).not.toHaveBeenCalled();
      });

      it('should reject the same unknown-location value on update', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);
        locations.getLocation.mockResolvedValue(null);

        await expect(
          service.update('connection-123', {
            config: {
              baseUrl: 'https://shop.example.com',
              stockLocationOverride: 'ol_location_ghost',
            },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      // An inactive location is retired: the fulfilment router filters
      // `status: 'active'`, so an override naming it writes a config that
      // decides nothing — the #2407 shape this refusal exists to prevent.
      it('should reject a create whose override names a retired location', async () => {
        locations.getLocation.mockResolvedValue({
          id: 'ol_location_retired',
          status: 'inactive',
        } as never);

        await expect(
          service.create({
            ...payload,
            config: { ...payload.config, stockLocationOverride: 'ol_location_retired' },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      // Transition-scoped, mirroring `assertRouterEnablementPreconditions`:
      // `config` is replaced wholesale, so every unrelated patch re-asserts the
      // stored override. A location retired AFTER the override was set must not
      // make the connection un-editable.
      it('should not re-validate an unchanged override on update', async () => {
        connectionPort.get.mockResolvedValue(
          new Connection(
            'connection-123',
            'prestashop',
            'Test Connection',
            'active',
            { baseUrl: 'https://example.com', stockLocationOverride: 'ol_location_retired' },
            'cred_123',
            new Date(),
            new Date(),
            undefined,
            ['ProductMaster']
          )
        );
        connectionPort.update.mockResolvedValue(mockConnection);

        await expect(
          service.update('connection-123', {
            config: {
              baseUrl: 'https://shop.example.com',
              stockLocationOverride: 'ol_location_retired',
            },
          })
        ).resolves.toBeDefined();
        expect(locations.getLocation).not.toHaveBeenCalled();
      });
    });
  });

  describe('list', () => {
    it('should return list of connections', async () => {
      connectionPort.list.mockResolvedValue([mockConnection]);

      const result = await service.list();

      expect(result).toHaveLength(1);
      expect(result[0]).toEqual(mockConnection);
    });

    it('should pass filters to port', async () => {
      const filters: ConnectionFilters = { platformType: 'prestashop' };
      connectionPort.list.mockResolvedValue([mockConnection]);

      await service.list(filters);

      expect(connectionPort.list).toHaveBeenCalledWith(filters);
    });
  });

  describe('get', () => {
    it('should return connection when found', async () => {
      connectionPort.get.mockResolvedValue(mockConnection);

      const result = await service.get('connection-123');

      expect(result).toEqual(mockConnection);
    });

    it('should throw NotFoundException when connection not found', async () => {
      connectionPort.get.mockRejectedValue(new ConnectionNotFoundException('connection-123'));

      await expect(service.get('connection-123')).rejects.toThrow(NotFoundException);
    });

    it('should name the code and the connection when it is not found (#3864)', async () => {
      connectionPort.get.mockRejectedValue(new ConnectionNotFoundException('connection-123'));

      const error = await service.get('connection-123').catch((caught: unknown) => caught);

      expect((error as NotFoundException).getResponse()).toMatchObject({
        statusCode: 404,
        code: 'CONNECTION_NOT_FOUND',
        params: { connectionId: 'connection-123' },
      });
    });
  });

  describe('update', () => {
    it('should update and return connection', async () => {
      const patch: ConnectionUpdate = { name: 'Updated Name' };
      const updatedConnection = new Connection(
        'connection-123',
        'prestashop',
        'Updated Name',
        'active',
        {},
        'cred_123',
        new Date(),
        new Date(),

        undefined,
        ['ProductMaster', 'InventoryMaster', 'OrderSource', 'OrderProcessorManager', 'OfferManager']
      );

      connectionPort.get.mockResolvedValue(mockConnection);
      connectionPort.update.mockResolvedValue(updatedConnection);

      const result = await service.update('connection-123', patch);

      expect(result).toEqual(updatedConnection);
      expect(connectionPort.update).toHaveBeenCalledWith('connection-123', patch);
    });

    describe('configPatch (#4387)', () => {
      it('should hand the port the keys to merge, never a whole config built from this read', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);
        connectionPort.update.mockResolvedValue(mockConnection);

        await service.update('connection-123', { configPatch: { packPolicy: { shelf: 'report' } } });

        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', {
          config: undefined,
          configPatch: { packPolicy: { shelf: 'report' } },
        });
      });

      it('should validate the merged whole config, so a stored key still counts', async () => {
        connectionPort.get.mockResolvedValue(
          new Connection(
            'connection-123',
            'prestashop',
            'Test Connection',
            'active',
            { baseUrl: 'https://example.com', rateLimit: { requestsPerMinute: 0 } },
            'cred_123',
            new Date(),
            new Date(),
            undefined,
            ['ProductMaster']
          )
        );

        await expect(
          service.update('connection-123', { configPatch: { packPolicy: { shelf: 'report' } } })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should refuse config and configPatch together and write nothing', async () => {
        await expect(
          service.update('connection-123', { config: {}, configPatch: { packPolicy: {} } })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.get).not.toHaveBeenCalled();
        expect(connectionPort.update).not.toHaveBeenCalled();
      });
    });

    describe('unique config keys (#3391)', () => {
      const subiektMetadata = {
        adapterKey: 'subiekt.invoicing.v1',
        platformType: 'subiekt',
        supportedCapabilities: ['Invoicing'],
        uniqueConfigKeys: ['bridgeBaseUrl'],
      };
      const subiektConnection = new Connection(
        'subiekt-self',
        'subiekt',
        'Self',
        'active',
        { bridgeBaseUrl: 'http://127.0.0.1:5056' },
        'db:cred-self',
        new Date(),
        new Date(),
        'subiekt.invoicing.v1',
        ['Invoicing']
      );

      it('should refuse an update that collides with ANOTHER active sibling', async () => {
        connectionPort.get.mockResolvedValue(subiektConnection);
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(subiektMetadata as never);
        connectionPort.list.mockResolvedValueOnce([
          subiektConnection,
          new Connection(
            'subiekt-sibling',
            'subiekt',
            'Sibling',
            'active',
            { bridgeBaseUrl: 'http://10.0.0.9:5056' },
            'db:cred-sibling',
            new Date(),
            new Date(),
            'subiekt.invoicing.v1',
            ['Invoicing']
          ),
        ]);

        await expect(
          service.update('subiekt-self', {
            config: { bridgeBaseUrl: 'http://10.0.0.9:5056' },
          })
        ).rejects.toThrow(/must be unique/);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should NOT collide with its own unchanged row (self-exclusion)', async () => {
        connectionPort.get.mockResolvedValue(subiektConnection);
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(subiektMetadata as never);
        connectionPort.list.mockResolvedValueOnce([subiektConnection]);
        connectionPort.update.mockResolvedValue(subiektConnection);

        await expect(
          service.update('subiekt-self', {
            config: { bridgeBaseUrl: 'http://127.0.0.1:5056' },
          })
        ).resolves.toEqual(subiektConnection);
      });
    });

    describe('taxonomy bootstrap on enable (#2084)', () => {
      const withStatus = (status: 'active' | 'disabled'): Connection =>
        new Connection(
          'connection-123',
          'prestashop',
          'Test Connection',
          status,
          {},
          'cred_123',
          new Date(),
          new Date(),
          undefined,
          ['ProductPublisher']
        );

      beforeEach(() => {
        destinationTaxonomy.resolveScope.mockResolvedValue({
          taxonomyOwner: null,
          connectionId: 'connection-123',
        });
        destinationTaxonomy.browse.mockResolvedValue([]);
      });

      it('should enqueue the bootstrap when a disabled connection transitions to active', async () => {
        // A connection created disabled skipped the create-time bootstrap (its
        // adapter could not resolve), so enabling is when its tree first
        // becomes fetchable.
        connectionPort.get.mockResolvedValue(withStatus('disabled'));
        connectionPort.update.mockResolvedValue(withStatus('active'));

        await service.update('connection-123', { status: 'active' } as ConnectionUpdate);

        expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
          expect.objectContaining({
            jobType: 'destination.taxonomy.sync',
            idempotencyKey: 'bootstrap:connection-123:taxonomy:sync',
          })
        );
      });

      it('should not enqueue when the connection was already active', async () => {
        connectionPort.get.mockResolvedValue(withStatus('active'));
        connectionPort.update.mockResolvedValue(withStatus('active'));

        await service.update('connection-123', { name: 'Renamed' } as ConnectionUpdate);

        expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
      });

      it('should not enqueue when the patch leaves the connection disabled', async () => {
        connectionPort.get.mockResolvedValue(withStatus('disabled'));
        connectionPort.update.mockResolvedValue(withStatus('disabled'));

        await service.update('connection-123', { name: 'Renamed' } as ConnectionUpdate);

        expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
      });

      it('should not fail the update when the bootstrap enqueue throws', async () => {
        connectionPort.get.mockResolvedValue(withStatus('disabled'));
        const enabled = withStatus('active');
        connectionPort.update.mockResolvedValue(enabled);
        jobEnqueue.enqueueJob.mockRejectedValue(new Error('stream unavailable'));

        await expect(
          service.update('connection-123', { status: 'active' } as ConnectionUpdate)
        ).resolves.toEqual(enabled);
      });
    });

    describe('queued jobs of a capability switched off (#4460)', () => {
      const withCaps = (enabledCapabilities: string[]): Connection =>
        new Connection(
          'connection-123',
          'allegro',
          'Test Connection',
          'active',
          {},
          'cred_123',
          new Date(),
          new Date(),
          undefined,
          enabledCapabilities
        );

      beforeEach(() => {
        integrationsService.resolveAdapterMetadata.mockResolvedValue({
          adapterKey: 'allegro.publicapi.v1',
          platformType: 'allegro',
          supportedCapabilities: ['OrderSource', 'OfferManager'],
        } as unknown as Awaited<ReturnType<IIntegrationsService['resolveAdapterMetadata']>>);
      });

      it('should discard the offer jobs and report the count when OfferManager is switched off', async () => {
        connectionPort.get.mockResolvedValue(withCaps(['OrderSource', 'OfferManager']));
        connectionPort.update.mockResolvedValue(withCaps(['OrderSource']));
        syncJobs.discardQueuedJobs.mockResolvedValue(170);

        const result = await service.updateWithEffects('connection-123', {
          enabledCapabilities: ['OrderSource'],
        } as ConnectionUpdate);

        expect(result.removedQueuedJobs).toBe(170);
        const [connectionId, jobTypes] = syncJobs.discardQueuedJobs.mock.calls[0];
        expect(connectionId).toBe('connection-123');
        expect(jobTypes).toEqual(
          expect.arrayContaining([
            'marketplace.offers.sync',
            'marketplace.offer.statusSync',
            'marketplace.offerQuantity.reconcile',
          ])
        );
        expect(jobTypes).not.toContain('marketplace.orders.poll');
      });

      it('should discard nothing when no capability was switched off', async () => {
        connectionPort.get.mockResolvedValue(withCaps(['OrderSource']));
        connectionPort.update.mockResolvedValue(withCaps(['OrderSource', 'OfferManager']));

        const result = await service.updateWithEffects('connection-123', {
          enabledCapabilities: ['OrderSource', 'OfferManager'],
        } as ConnectionUpdate);

        expect(result.removedQueuedJobs).toBe(0);
        expect(syncJobs.discardQueuedJobs).not.toHaveBeenCalled();
      });

      it('should keep the save and report null when the discard fails', async () => {
        connectionPort.get.mockResolvedValue(withCaps(['OrderSource', 'OfferManager']));
        connectionPort.update.mockResolvedValue(withCaps(['OrderSource']));
        syncJobs.discardQueuedJobs.mockRejectedValue(new Error('db down'));

        const result = await service.updateWithEffects('connection-123', {
          enabledCapabilities: ['OrderSource'],
        } as ConnectionUpdate);

        expect(result.connection.enabledCapabilities).toEqual(['OrderSource']);
        expect(result.removedQueuedJobs).toBeNull();
      });
    });

    describe('catalogue bootstrap on enable', () => {
      const withState = (
        status: 'active' | 'disabled',
        enabledCapabilities: string[]
      ): Connection =>
        new Connection(
          'connection-123',
          'shoper',
          'Test Connection',
          status,
          {},
          'cred_123',
          new Date(),
          new Date(),
          undefined,
          enabledCapabilities
        );

      const syncAll = expect.objectContaining({
        jobType: 'master.product.syncAll',
        idempotencyKey: 'bootstrap:connection-123:product:syncAll',
      });

      beforeEach(() => {
        integrationsService.getAdapter.mockResolvedValue({
          connection: mockConnection,
          adapter: {},
          metadata: { supportedCapabilities: ['ProductMaster', 'ProductPublisher'] },
        } as unknown as Awaited<ReturnType<IIntegrationsService['getAdapter']>>);
        integrationsService.resolveAdapterMetadata.mockResolvedValue({
          adapterKey: 'shoper.restapi.v1',
          platformType: 'shoper',
          supportedCapabilities: ['ProductMaster', 'ProductPublisher'],
        } as unknown as Awaited<ReturnType<IIntegrationsService['resolveAdapterMetadata']>>);
      });

      // Create skipped the bootstrap because ProductMaster was off then, so
      // switching it on is the first moment the catalogue should be pulled.
      it('should enqueue the bootstrap when ProductMaster is switched on', async () => {
        connectionPort.get.mockResolvedValue(withState('active', []));
        connectionPort.update.mockResolvedValue(withState('active', ['ProductMaster']));

        await service.update('connection-123', {
          enabledCapabilities: ['ProductMaster'],
        } as ConnectionUpdate);

        expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(syncAll);
      });

      it('should enqueue the bootstrap when a master connection transitions to active', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', ['ProductMaster']));
        connectionPort.update.mockResolvedValue(withState('active', ['ProductMaster']));

        await service.update('connection-123', { status: 'active' } as ConnectionUpdate);

        expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(syncAll);
      });

      it('should not enqueue when a publish-only connection transitions to active', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', ['ProductPublisher']));
        connectionPort.update.mockResolvedValue(withState('active', ['ProductPublisher']));

        await service.update('connection-123', { status: 'active' } as ConnectionUpdate);

        expect(jobEnqueue.enqueueJob).not.toHaveBeenCalledWith(syncAll);
      });

      it('should not enqueue when ProductMaster was already enabled and nothing transitions', async () => {
        connectionPort.get.mockResolvedValue(withState('active', ['ProductMaster']));
        connectionPort.update.mockResolvedValue(withState('active', ['ProductMaster']));

        await service.update('connection-123', { name: 'Renamed' } as ConnectionUpdate);

        expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
      });

      it('should not enqueue when ProductMaster is switched off', async () => {
        connectionPort.get.mockResolvedValue(
          withState('active', ['ProductMaster', 'ProductPublisher'])
        );
        connectionPort.update.mockResolvedValue(withState('active', ['ProductPublisher']));

        await service.update('connection-123', {
          enabledCapabilities: ['ProductPublisher'],
        } as ConnectionUpdate);

        expect(jobEnqueue.enqueueJob).not.toHaveBeenCalledWith(syncAll);
      });

      it('should not fail the update when the bootstrap enqueue throws', async () => {
        connectionPort.get.mockResolvedValue(withState('active', []));
        const enabled = withState('active', ['ProductMaster']);
        connectionPort.update.mockResolvedValue(enabled);
        jobEnqueue.enqueueJob.mockRejectedValue(new Error('stream unavailable'));

        await expect(
          service.update('connection-123', {
            enabledCapabilities: ['ProductMaster'],
          } as ConnectionUpdate)
        ).resolves.toEqual(enabled);
      });
    });

    it('should throw NotFoundException when connection not found', async () => {
      connectionPort.get.mockRejectedValue(new ConnectionNotFoundException('connection-123'));

      await expect(service.update('connection-123', { name: 'Updated' })).rejects.toThrow(
        NotFoundException
      );
    });

    // #3985 - master/publisher exclusion.
    describe('master and publisher exclusion (#3985)', () => {
      const shopManifest = {
        adapterKey: 'woocommerce.restapi.v3',
        platformType: 'woocommerce',
        supportedCapabilities: ['ProductMaster', 'ProductPublisher', 'OrderSource'],
      };

      it('should reject create when ProductMaster and ProductPublisher are both explicitly enabled', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(shopManifest as never);

        await expect(
          service.create({
            name: 'New Connection',
            config: { baseUrl: 'https://new.com' },
            credentialsRef: 'db:existing-ref',
            platformType: 'woocommerce',
            enabledCapabilities: ['ProductMaster', 'ProductPublisher'] as never,
          })
        ).rejects.toMatchObject({
          response: { code: 'CONNECTION_MASTER_PUBLISHER_CONFLICT' },
        });
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should reject ProductMaster beside an OfferManager that creates listings (#4182)', async () => {
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce({
          adapterKey: 'amazon.spapi.v1',
          platformType: 'amazon',
          supportedCapabilities: ['OrderSource', 'OfferManager', 'ProductMaster', 'OfferCreator'],
        } as never);

        await expect(
          service.create({
            name: 'Amazon',
            config: {},
            credentialsRef: 'db:existing-ref',
            platformType: 'amazon',
            enabledCapabilities: ['ProductMaster', 'OfferManager'] as never,
          })
        ).rejects.toMatchObject({
          response: { code: 'CONNECTION_MASTER_PUBLISHER_CONFLICT' },
        });
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should allow ProductMaster beside an OfferManager that only writes stock back', async () => {
        const shop = { ...mockConnection, enabledCapabilities: ['ProductMaster'] };
        connectionPort.get.mockResolvedValue(shop);
        connectionPort.update.mockResolvedValue({ ...shop, enabledCapabilities: ['ProductMaster', 'OfferManager'] });
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce({
          adapterKey: 'woocommerce.restapi.v3',
          platformType: 'woocommerce',
          supportedCapabilities: ['ProductMaster', 'OfferManager', 'ProductPublisher'],
        } as never);

        await service.update('connection-123', {
          enabledCapabilities: ['ProductMaster', 'OfferManager'] as never,
        });

        expect(connectionPort.update).toHaveBeenCalled();
      });

      it('should reject update when the patch moves a connection into the combination', async () => {
        connectionPort.get.mockResolvedValue({
          ...mockConnection,
          enabledCapabilities: ['ProductMaster'],
        });
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(shopManifest as never);

        await expect(
          service.update('connection-123', {
            enabledCapabilities: ['ProductMaster', 'ProductPublisher'] as never,
          })
        ).rejects.toMatchObject({
          response: { code: 'CONNECTION_MASTER_PUBLISHER_CONFLICT' },
        });
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should allow an update that keeps an already-conflicting connection as it was', async () => {
        const legacy = {
          ...mockConnection,
          enabledCapabilities: ['ProductMaster', 'ProductPublisher'],
        };
        connectionPort.get.mockResolvedValue(legacy);
        connectionPort.update.mockResolvedValue(legacy);
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce(shopManifest as never);

        await service.update('connection-123', {
          enabledCapabilities: ['ProductMaster', 'ProductPublisher', 'OrderSource'] as never,
        });

        expect(connectionPort.update).toHaveBeenCalled();
      });

      it('should warn once per process when a read returns a connection holding both', async () => {
        const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        const legacy = {
          ...mockConnection,
          enabledCapabilities: ['ProductMaster', 'ProductPublisher'],
        };
        connectionPort.get.mockResolvedValue(legacy);

        await service.get('connection-123');
        await service.get('connection-123');

        const hits = warnSpy.mock.calls.filter(([message]) =>
          String(message).includes('holds ProductMaster and ProductPublisher')
        );
        expect(hits).toHaveLength(1);
        expect(String(hits[0][0])).toContain('connection-123');
        warnSpy.mockRestore();
      });
    });

    // #1498 — write-back authority guard on the update path.
    describe('write-back capability guard on update (#1498)', () => {
      it('should reject update when the patch enables InventoryMaster and OfferManager together', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce({
          adapterKey: 'woocommerce.restapi.v3',
          platformType: 'woocommerce',
          supportedCapabilities: ['InventoryMaster', 'OfferManager', 'ProductPublisher'],
        } as never);

        await expect(
          service.update('connection-123', {
            enabledCapabilities: ['InventoryMaster', 'OfferManager'] as never,
          })
        ).rejects.toThrow(/cannot both be enabled/);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should allow update enabling OfferManager alone', async () => {
        connectionPort.get.mockResolvedValue(mockConnection);
        connectionPort.update.mockResolvedValue(mockConnection);
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce({
          adapterKey: 'woocommerce.restapi.v3',
          platformType: 'woocommerce',
          supportedCapabilities: ['InventoryMaster', 'OfferManager', 'ProductPublisher'],
        } as never);

        await expect(
          service.update('connection-123', {
            enabledCapabilities: ['OfferManager', 'ProductPublisher'] as never,
          })
        ).resolves.toEqual(mockConnection);
      });
    });

    // #437 — service-layer Allegro config validation. Closes the bypass on
    // `UpdateConnectionDto.config: Record<string, unknown>` by re-validating
    // the platform-specific shape before persistence.
    describe('Allegro config validation (#437)', () => {
      const allegroConnection = new Connection(
        'allegro-conn-1',
        'allegro',
        'Allegro PL',
        'active',
        { environment: 'sandbox' },
        'db:cred-ref-allegro',
        new Date(),
        new Date(),
        undefined,
        ['OrderSource', 'OfferManager']
      );

      const validAllegroConfig = {
        environment: 'sandbox',
        sellerDefaults: {
          location: {
            countryCode: 'PL',
            province: 'MAZOWIECKIE',
            city: 'Warszawa',
            postCode: '00-001',
          },
          responsibleProducerId: 'rp-123',
          safetyInformation: { type: 'NO_SAFETY_INFORMATION' },
        },
      };

      beforeEach(() => {
        connectionPort.get.mockResolvedValue(allegroConnection);
        connectionPort.update.mockResolvedValue(allegroConnection);
        // resolveAdapterMetadata picks the adapterKey used to look up the
        // shape-validator registry — pin it to Allegro for this describe.
        integrationsService.resolveAdapterMetadata.mockResolvedValue({
          adapterKey: 'allegro.publicapi.v1',
          platformType: 'allegro',
          supportedCapabilities: ['OrderSource', 'OfferManager'],
        });
      });

      it('should accept a fully-formed Allegro config', async () => {
        await expect(
          service.update('allegro-conn-1', { config: validAllegroConfig })
        ).resolves.toEqual(allegroConnection);
        expect(connectionPort.update).toHaveBeenCalledWith('allegro-conn-1', {
          config: validAllegroConfig,
        });
      });

      it('should reject sellerDefaults missing location.countryCode', async () => {
        const partial = {
          ...validAllegroConfig,
          sellerDefaults: {
            ...validAllegroConfig.sellerDefaults,
            location: { ...validAllegroConfig.sellerDefaults.location, countryCode: undefined },
          },
        };
        await expect(service.update('allegro-conn-1', { config: partial })).rejects.toThrow(
          BadRequestException
        );
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should reject sellerDefaults missing responsibleProducerId', async () => {
        const partial = {
          ...validAllegroConfig,
          sellerDefaults: {
            ...validAllegroConfig.sellerDefaults,
            responsibleProducerId: undefined,
          },
        };
        await expect(service.update('allegro-conn-1', { config: partial })).rejects.toThrow(
          BadRequestException
        );
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should reject sellerDefaults missing safetyInformation.type', async () => {
        const partial = {
          ...validAllegroConfig,
          sellerDefaults: {
            ...validAllegroConfig.sellerDefaults,
            safetyInformation: {},
          },
        };
        await expect(service.update('allegro-conn-1', { config: partial })).rejects.toThrow(
          BadRequestException
        );
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should reject TEXT without description (#445)', async () => {
        const partial = {
          ...validAllegroConfig,
          sellerDefaults: {
            ...validAllegroConfig.sellerDefaults,
            safetyInformation: { type: 'TEXT' },
          },
        };
        await expect(service.update('allegro-conn-1', { config: partial })).rejects.toThrow(
          BadRequestException
        );
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should reject ATTACHMENTS without attachments array (#445)', async () => {
        const partial = {
          ...validAllegroConfig,
          sellerDefaults: {
            ...validAllegroConfig.sellerDefaults,
            safetyInformation: { type: 'ATTACHMENTS' },
          },
        };
        await expect(service.update('allegro-conn-1', { config: partial })).rejects.toThrow(
          BadRequestException
        );
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should reject ATTACHMENTS exceeding 20 entries (#445)', async () => {
        const tooMany = Array.from({ length: 21 }, (_, i) => ({ id: `att-${i}` }));
        const partial = {
          ...validAllegroConfig,
          sellerDefaults: {
            ...validAllegroConfig.sellerDefaults,
            safetyInformation: { type: 'ATTACHMENTS', attachments: tooMany },
          },
        };
        await expect(service.update('allegro-conn-1', { config: partial })).rejects.toThrow(
          BadRequestException
        );
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should accept TEXT with valid description (#445)', async () => {
        const partial = {
          ...validAllegroConfig,
          sellerDefaults: {
            ...validAllegroConfig.sellerDefaults,
            safetyInformation: {
              type: 'TEXT',
              description: 'Aparat z akumulatorem litowo-jonowym. Spelnia normy CE/RoHS.',
            },
          },
        };
        await expect(service.update('allegro-conn-1', { config: partial })).resolves.toEqual(
          allegroConnection
        );
        expect(connectionPort.update).toHaveBeenCalled();
      });

      it('should skip config validation when no validator is registered for the platform', async () => {
        // A platform with no validator (e.g. a hypothetical `shopify`) must
        // skip the validation pass and persist whatever blob the operator
        // sent. CONNECTION_CONFIG_VALIDATORS lookup returns `undefined` and
        // the call site short-circuits.
        const shopifyConnection = new Connection(
          'shopify-conn-1',
          'shopify',
          'Shopify Store',
          'active',
          {},
          'db:cred-ref-shopify',
          new Date(),
          new Date(),
          undefined,
          []
        );
        connectionPort.get.mockResolvedValue(shopifyConnection);
        connectionPort.update.mockResolvedValue(shopifyConnection);
        // Override the Allegro adapterKey set by the surrounding beforeEach
        // to a key that isn't registered in the validator registry; the
        // shape-validation pass should short-circuit and persist the blob.
        integrationsService.resolveAdapterMetadata.mockResolvedValueOnce({
          adapterKey: 'shopify.unknown.v1',
          platformType: 'shopify',
          supportedCapabilities: [],
        });

        await expect(
          service.update('shopify-conn-1', {
            config: { whatever: 'goes' },
          })
        ).resolves.toEqual(shopifyConnection);
        expect(connectionPort.update).toHaveBeenCalled();
      });
    });

    // #509 — service-layer PrestaShop config validation. Closes the same
    // bypass on `UpdateConnectionDto.config: Record<string, unknown>` for
    // the PrestaShop side (#437 wired Allegro only).
    describe('PrestaShop config validation (#509)', () => {
      const prestashopConnection = new Connection(
        'ps-conn-1',
        'prestashop',
        'PS Shop',
        'active',
        { baseUrl: 'https://shop.example.com' },
        'db:cred-ref-ps',
        new Date(),
        new Date(),
        undefined,
        ['ProductMaster', 'InventoryMaster', 'OrderSource', 'OrderProcessorManager']
      );

      const validPsConfig = {
        baseUrl: 'https://shop.example.com',
        shopId: 1,
        defaultCarrierId: 2,
        guestCustomerGroupId: 2,
        currency: 'PLN',
        responseFormat: 'auto' as const,
      };

      beforeEach(() => {
        connectionPort.get.mockResolvedValue(prestashopConnection);
        connectionPort.update.mockResolvedValue(prestashopConnection);
      });

      it('should accept a fully-formed PrestaShop config', async () => {
        await expect(service.update('ps-conn-1', { config: validPsConfig })).resolves.toEqual(
          prestashopConnection
        );
        expect(connectionPort.update).toHaveBeenCalledWith('ps-conn-1', {
          config: validPsConfig,
        });
      });

      it('should reject baseUrl missing protocol', async () => {
        await expect(
          service.update('ps-conn-1', {
            config: { ...validPsConfig, baseUrl: 'shop.example.com' },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should reject defaultCarrierId of 0', async () => {
        await expect(
          service.update('ps-conn-1', {
            config: { ...validPsConfig, defaultCarrierId: 0 },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should reject negative guestCustomerGroupId', async () => {
        await expect(
          service.update('ps-conn-1', {
            config: { ...validPsConfig, guestCustomerGroupId: -1 },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should reject lowercase currency', async () => {
        await expect(
          service.update('ps-conn-1', {
            config: { ...validPsConfig, currency: 'pln' },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should reject responseFormat outside the allowed set', async () => {
        await expect(
          service.update('ps-conn-1', {
            config: { ...validPsConfig, responseFormat: 'csv' },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should reject timeoutMs above the sanity max', async () => {
        await expect(
          service.update('ps-conn-1', {
            config: { ...validPsConfig, timeoutMs: 999999999 },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should reject pageSize above the sanity max', async () => {
        await expect(
          service.update('ps-conn-1', {
            config: { ...validPsConfig, pageSize: 5000 },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should accept config with adjacent unknown keys (whitelist=false)', async () => {
        // The validator owns shape-correctness on what the DTO describes,
        // not exhaustive ownership of the JSONB blob. Adjacent keys must not
        // raise.
        await expect(
          service.update('ps-conn-1', {
            config: { ...validPsConfig, futureFlag: true },
          })
        ).resolves.toEqual(prestashopConnection);
        expect(connectionPort.update).toHaveBeenCalled();
      });

      it('should reject paymentModuleOverrides containing non-string entries', async () => {
        await expect(
          service.update('ps-conn-1', {
            config: { ...validPsConfig, paymentModuleOverrides: ['ok', 42] },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });
    });
  });

  describe('updateCredentials', () => {
    it('should rotate credentials for a db-backed connection', async () => {
      const dbConnection = new Connection(
        'connection-123',
        'prestashop',
        'Test Connection',
        'active',
        {},
        'db:cred-ref-1',
        new Date(),
        new Date(),
        undefined,
        ['ProductMaster']
      );
      connectionPort.get.mockResolvedValue(dbConnection);

      await service.updateCredentials('connection-123', { webserviceApiKey: 'NEW' });

      expect(credentials.update).toHaveBeenCalledWith('cred-ref-1', {
        credentialsJson: { webserviceApiKey: 'NEW' },
      });
    });

    it('should merge onto existing stored fields instead of replacing the whole blob', async () => {
      const dbConnection = new Connection(
        'connection-123',
        'prestashop',
        'Test Connection',
        'active',
        {},
        'db:cred-ref-1',
        new Date(),
        new Date(),
        undefined,
        ['ProductMaster']
      );
      connectionPort.get.mockResolvedValue(dbConnection);
      credentials.getByRef.mockResolvedValue({
        id: 'cred-row-1',
        ref: 'cred-ref-1',
        platformType: 'prestashop',
        credentialsJson: { webserviceApiKey: 'OLD', otherField: 'keep-me' },
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await service.updateCredentials('connection-123', { webserviceApiKey: 'NEW' });

      expect(credentials.update).toHaveBeenCalledWith('cred-ref-1', {
        credentialsJson: { webserviceApiKey: 'NEW', otherField: 'keep-me' },
      });
    });

    describe('needs_reauth recovery (#4446)', () => {
      const connectionWithStatus = (status: Connection['status']): Connection =>
        new Connection(
          'connection-123',
          'prestashop',
          'Test Connection',
          status,
          {},
          'db:cred-ref-1',
          new Date(),
          new Date(),
          undefined,
          ['ProductMaster']
        );

      it('should set a needs_reauth connection back to active when credentials are rotated', async () => {
        connectionPort.get.mockResolvedValue(connectionWithStatus('needs_reauth'));

        await service.updateCredentials('connection-123', { webserviceApiKey: 'NEW' });

        expect(credentials.update).toHaveBeenCalled();
        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', { status: 'active' });
      });

      it('should leave a disabled connection disabled when credentials are rotated', async () => {
        connectionPort.get.mockResolvedValue(connectionWithStatus('disabled'));

        await service.updateCredentials('connection-123', { webserviceApiKey: 'NEW' });

        expect(credentials.update).toHaveBeenCalled();
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should not write the status when the connection is already active', async () => {
        connectionPort.get.mockResolvedValue(connectionWithStatus('active'));

        await service.updateCredentials('connection-123', { webserviceApiKey: 'NEW' });

        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should leave the status unchanged when shape validation fails', async () => {
        connectionPort.get.mockResolvedValue(connectionWithStatus('needs_reauth'));

        await expect(
          service.updateCredentials('connection-123', { webserviceApiKey: '' })
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(credentials.update).not.toHaveBeenCalled();
        expect(connectionPort.update).not.toHaveBeenCalled();
      });
    });

    it('should reject rotation on non-db-backed connection', async () => {
      const legacy = new Connection(
        'connection-123',
        'prestashop',
        'Test Connection',
        'active',
        {},
        'LEGACY_RAW_KEY',
        new Date(),
        new Date(),
        undefined,
        ['ProductMaster']
      );
      connectionPort.get.mockResolvedValue(legacy);

      await expect(
        service.updateCredentials('connection-123', { webserviceApiKey: 'NEW' })
      ).rejects.toThrow(/does not have a db-backed/);
      expect(credentials.update).not.toHaveBeenCalled();
    });

    describe('credentials rewriter dispatch (#1387, ADR-031)', () => {
      // ConnectionService has zero platform-specific knowledge of what a
      // rewriter does (that logic — e.g. Erli's Allegro-credentials-reuse
      // resolution — lives behind `ConnectionCredentialsRewriterPort` in the
      // owning plugin package and is unit-tested there). These tests only
      // pin the generic dispatch contract: no-op passthrough when nothing is
      // registered for the adapterKey, and delegation + error-mapping when a
      // rewriter is registered.
      const dbConnection = new Connection(
        'connection-123',
        'prestashop',
        'Test Connection',
        'active',
        {},
        'db:cred-ref-1',
        new Date(),
        new Date(),
        undefined,
        ['ProductMaster']
      );

      beforeEach(() => {
        connectionPort.get.mockResolvedValue(dbConnection);
        credentials.getByRef.mockResolvedValue({
          id: 'cred-row-1',
          ref: 'cred-ref-1',
          platformType: 'prestashop',
          credentialsJson: { webserviceApiKey: 'EXISTING' },
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      });

      it('should pass the credentials through unchanged when no rewriter is registered for the adapterKey', async () => {
        await service.updateCredentials('connection-123', { webserviceApiKey: 'NEW' });

        expect(credentials.update).toHaveBeenCalledWith('cred-ref-1', {
          credentialsJson: { webserviceApiKey: 'NEW' },
        });
      });

      it('should delegate to the registered rewriter and persist its returned payload', async () => {
        const stubRewriter: jest.Mocked<ConnectionCredentialsRewriterPort> = {
          rewrite: jest
            .fn()
            .mockResolvedValue({ webserviceApiKey: 'REWRITTEN', extraField: 'added-by-rewriter' }),
        };
        credentialsRewriterRegistry.register('prestashop.webservice.v1', stubRewriter);

        await service.updateCredentials('connection-123', { webserviceApiKey: 'NEW' });

        expect(stubRewriter.rewrite).toHaveBeenCalledWith({ webserviceApiKey: 'NEW' });
        expect(credentials.update).toHaveBeenCalledWith('cred-ref-1', {
          credentialsJson: { webserviceApiKey: 'REWRITTEN', extraField: 'added-by-rewriter' },
        });
      });

      it('should map a ConnectionCredentialsRewriteException from the rewriter to BadRequestException', async () => {
        const stubRewriter: jest.Mocked<ConnectionCredentialsRewriterPort> = {
          rewrite: jest
            .fn()
            .mockRejectedValue(
              new ConnectionCredentialsRewriteException('Stub', 'source connection is invalid')
            ),
        };
        credentialsRewriterRegistry.register('prestashop.webservice.v1', stubRewriter);

        await expect(
          service.updateCredentials('connection-123', { webserviceApiKey: 'NEW' })
        ).rejects.toThrow(BadRequestException);
        expect(credentials.update).not.toHaveBeenCalled();
      });

      it('should send the rewriter refusal as PROVIDER_REJECTED with its words apart (#3864)', async () => {
        const refusal = new ConnectionCredentialsRewriteException(
          'Stub',
          'source connection is invalid'
        );
        credentialsRewriterRegistry.register('prestashop.webservice.v1', {
          rewrite: jest.fn().mockRejectedValue(refusal),
        });

        const error = await service
          .updateCredentials('connection-123', { webserviceApiKey: 'NEW' })
          .catch((caught: unknown) => caught);

        expect((error as BadRequestException).getResponse()).toEqual({
          statusCode: 400,
          code: 'PROVIDER_REJECTED',
          message: refusal.message,
          params: { provider: 'prestashop.webservice.v1' },
          providerMessage: refusal.message,
        });
      });
    });
  });

  describe('testConnection', () => {
    it('should delegate to the registered tester and return result', async () => {
      connectionPort.get.mockResolvedValue(mockConnection);
      mockTester.test.mockResolvedValue({
        success: true,
        status: 200,
        message: 'OK',
        latencyMs: 123,
      });

      const result = await service.testConnection('connection-123');

      expect(result).toEqual({ success: true, status: 200, message: 'OK', latencyMs: 123 });
      expect(mockTester.test).toHaveBeenCalledWith(mockConnection, expect.anything());
    });

    it.each([
      ['unauthorized', 'active', 'needs_reauth'],
      ['ok', 'needs_reauth', 'active'],
      ['ok', 'error', 'active'],
      ['ok', 'active', undefined],
      ['unreachable', 'active', undefined],
      ['ok', 'disabled', undefined],
      ['unauthorized', 'disabled', undefined],
    ] as const)(
      'should record a login that answered %s on a connection that was %s as %s',
      async (outcome, status, saved) => {
        connectionPort.get.mockResolvedValue({ ...mockConnection, status } as Connection);
        mockTester.test.mockResolvedValue({
          success: outcome === 'ok',
          message: outcome,
          latencyMs: 1,
          outcome,
        });

        await service.testConnection('connection-123');
        expect(connectionPort.update).not.toHaveBeenCalled();
        await service.testConnection('connection-123', { recordLogin: true });

        if (saved === undefined) expect(connectionPort.update).not.toHaveBeenCalled();
        else expect(connectionPort.update).toHaveBeenCalledWith(mockConnection.id, { status: saved });
      }
    );

    it('should throw BadRequest when no tester is registered for the adapter', async () => {
      const adapterLessConnection = new Connection(
        'connection-999',
        'unknown-platform',
        'X',
        'active',
        {},
        'db:ref',
        new Date(),
        new Date(),
        undefined,
        []
      );
      connectionPort.get.mockResolvedValue(adapterLessConnection);
      integrationsService.resolveAdapterMetadata.mockResolvedValue({
        adapterKey: 'unknown.v1',
        platformType: 'unknown-platform',
        supportedCapabilities: [],
      });

      await expect(service.testConnection('connection-999')).rejects.toThrow(/not supported/);
    });
  });

  describe('restartOrderSync (#4228)', () => {
    const orderConnection = (): Connection =>
      new Connection(
        'connection-123',
        'prestashop',
        'Shop',
        'active',
        {},
        'db:ref',
        new Date(),
        new Date(),
        undefined,
        ['OrderSource']
      );

    it('should drop the order cursors and store the new start', async () => {
      connectionPort.get.mockResolvedValue(orderConnection());

      await service.restartOrderSync('connection-123', { mode: 'all' });

      expect(syncCursors.deleteOrderFeedCursors).toHaveBeenCalledWith('connection-123');
      expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
        'connection-123',
        'orders.syncStart',
        expect.stringContaining('all')
      );
    });

    it('should change nothing when "new orders only" is asked of a feed that already has a position', async () => {
      connectionPort.get.mockResolvedValue(orderConnection());
      syncCursors.hasOrderFeedCursor.mockResolvedValue(true);

      const result = await service.restartOrderSync('connection-123', { mode: 'now' });

      // Resetting to the shop's head would skip every order placed since the last check.
      expect(result).toEqual({ applied: false, reason: 'already-following-feed' });
      expect(syncCursors.deleteOrderFeedCursors).not.toHaveBeenCalled();
      expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
      expect(lock.release).toHaveBeenCalledWith(
        'marketplace:orders:poll:connection-123',
        'lock-token'
      );
    });

    it('should write the intent before it deletes the cursors and report applied', async () => {
      connectionPort.get.mockResolvedValue(orderConnection());
      const calls: string[] = [];
      syncCursors.advanceCursor.mockImplementation(() => {
        calls.push('store');
        return Promise.resolve();
      });
      syncCursors.deleteOrderFeedCursors.mockImplementation(() => {
        calls.push('delete');
        return Promise.resolve([]);
      });

      const result = await service.restartOrderSync('connection-123', { mode: 'all' });

      expect(result).toEqual({ applied: true });
      expect(calls).toEqual(['store', 'delete']);
      expect(lock.release).toHaveBeenCalledWith(
        'marketplace:orders:poll:connection-123',
        'lock-token'
      );
    });

    it('should leave the cursors intact and release the lock when storing the intent fails', async () => {
      connectionPort.get.mockResolvedValue(orderConnection());
      syncCursors.advanceCursor.mockRejectedValueOnce(new Error('db down'));

      await expect(service.restartOrderSync('connection-123', { mode: 'all' })).rejects.toThrow();

      expect(syncCursors.deleteOrderFeedCursors).not.toHaveBeenCalled();
      expect(lock.release).toHaveBeenCalledWith(
        'marketplace:orders:poll:connection-123',
        'lock-token'
      );
    });

    it('should answer 409 ORDER_SYNC_BUSY and touch nothing while an order poll holds the lock', async () => {
      connectionPort.get.mockResolvedValue(orderConnection());
      lock.acquire.mockResolvedValue(null);

      const failure = await service
        .restartOrderSync('connection-123', { mode: 'all' })
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(ConflictException);
      expect((failure as ConflictException).getResponse()).toMatchObject({
        code: 'ORDER_SYNC_BUSY',
      });
      expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
      expect(syncCursors.deleteOrderFeedCursors).not.toHaveBeenCalled();
      expect(lock.release).not.toHaveBeenCalled();
    });

    it('should seed "new orders only" normally when the feed has no position yet', async () => {
      connectionPort.get.mockResolvedValue(orderConnection());
      syncCursors.hasOrderFeedCursor.mockResolvedValue(false);

      await service.restartOrderSync('connection-123', { mode: 'now' });

      expect(syncCursors.deleteOrderFeedCursors).toHaveBeenCalledWith('connection-123');
      expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
        'connection-123',
        'orders.syncStart',
        expect.stringContaining('now')
      );
    });

    it('should refuse a start the adapter cannot honour and leave the cursors alone', async () => {
      connectionPort.get.mockResolvedValue(orderConnection());

      await expect(
        service.restartOrderSync('connection-123', { mode: 'from', from: '2999-01-01' })
      ).rejects.toThrow(BadRequestException);

      expect(syncCursors.deleteOrderFeedCursors).not.toHaveBeenCalled();
      expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
    });
  });

  describe('startOrderImport (#4228)', () => {
    const windowMetadata = {
      adapterKey: 'prestashop.webservice.v1',
      platformType: 'prestashop',
      supportedCapabilities: ['OrderSource'],
      orderWindowImport: true,
    };
    const importConnection = (
      status: 'active' | 'disabled' = 'active',
      caps = ['OrderSource']
    ): Connection =>
      new Connection(
        'connection-123',
        'prestashop',
        'Shop',
        status,
        {},
        'db:ref',
        new Date(),
        new Date(),
        undefined,
        caps
      );

    beforeEach(() => {
      integrationsService.resolveAdapterMetadata.mockResolvedValue(windowMetadata as never);
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'j1', isExisting: false });
    });

    it('should enqueue page 1 under a fresh run id and return it', async () => {
      connectionPort.get.mockResolvedValue(importConnection());

      const first = await service.startOrderImport('connection-123', {
        from: '2026-10-01',
        to: '2026-10-31',
        direction: 'newest-first',
      });
      const second = await service.startOrderImport('connection-123', {
        direction: 'oldest-first',
      });

      expect(first.runId).toMatch(/^manual:connection-123:[a-z0-9]+$/);
      expect(second.runId).not.toBe(first.runId);
      expect(jobEnqueue.enqueueJob).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          jobType: 'marketplace.orders.import',
          connectionId: 'connection-123',
          idempotencyKey: `marketplace:connection-123:orders-import:${first.runId}:1`,
          payload: expect.objectContaining({
            runId: first.runId,
            from: '2026-10-01',
            to: '2026-10-31',
            direction: 'newest-first',
            cursor: null,
            page: 1,
          }),
        })
      );
    });

    it('should refuse an adapter that does not declare window import', async () => {
      connectionPort.get.mockResolvedValue(importConnection());
      integrationsService.resolveAdapterMetadata.mockResolvedValue({
        ...windowMetadata,
        orderWindowImport: undefined,
      } as never);

      const failure = await service
        .startOrderImport('connection-123', { direction: 'oldest-first' })
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(BadRequestException);
      expect((failure as BadRequestException).getResponse()).toMatchObject({
        code: 'ORDER_IMPORT_UNSUPPORTED',
      });
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should refuse a connection that does not import orders', async () => {
      connectionPort.get.mockResolvedValue(importConnection('active', ['ProductMaster']));

      const failure = await service
        .startOrderImport('connection-123', { direction: 'oldest-first' })
        .catch((error: unknown) => error);

      expect((failure as BadRequestException).getResponse()).toMatchObject({
        code: 'ORDER_SOURCE_NOT_ENABLED',
      });
    });

    it('should refuse a connection that is not active', async () => {
      connectionPort.get.mockResolvedValue(importConnection('disabled'));

      await expect(
        service.startOrderImport('connection-123', { direction: 'oldest-first' })
      ).rejects.toBeInstanceOf(ConflictException);
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it.each([
      [{ from: '2026-10-31', to: '2026-10-01' }, 'to-before-from'],
      [{ from: 'not-a-date' }, 'unparseable'],
    ])('should refuse the range %j', async (range, reason) => {
      connectionPort.get.mockResolvedValue(importConnection());

      const failure = await service
        .startOrderImport('connection-123', { ...range, direction: 'oldest-first' })
        .catch((error: unknown) => error);

      expect((failure as BadRequestException).getResponse()).toMatchObject({
        code: 'ORDER_IMPORT_RANGE_INVALID',
        params: { reason },
      });
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it.each([
      [{ from: '2999-01-01' }, 'in-future', 'from'],
      [{ to: '2999-01-01' }, 'in-future', 'to'],
      [{ from: '1990-01-01' }, 'too-old', 'from'],
      [{ to: '1990-01-01' }, 'too-old', 'to'],
    ])('should refuse the out-of-bounds range %j', async (range, reason, field) => {
      connectionPort.get.mockResolvedValue(importConnection());

      const failure = await service
        .startOrderImport('connection-123', { ...range, direction: 'oldest-first' })
        .catch((error: unknown) => error);

      expect((failure as BadRequestException).getResponse()).toMatchObject({
        code: 'ORDER_IMPORT_RANGE_INVALID',
        params: { reason, field },
      });
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should fail rather than report success when the first page key already exists', async () => {
      connectionPort.get.mockResolvedValue(importConnection());
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'j1', isExisting: true });

      await expect(
        service.startOrderImport('connection-123', { direction: 'oldest-first' })
      ).rejects.toThrow();
    });
  });

  describe('enabling OrderSource later (#4228)', () => {
    const withoutOrders = (): Connection =>
      new Connection(
        'connection-123',
        'prestashop',
        'Shop',
        'active',
        {},
        'db:ref',
        new Date(),
        new Date(),
        undefined,
        ['ProductMaster']
      );
    const withOrders = (): Connection =>
      new Connection(
        'connection-123',
        'prestashop',
        'Shop',
        'active',
        {},
        'db:ref',
        new Date(),
        new Date(),
        undefined,
        ['ProductMaster', 'OrderSource']
      );
    const dateModes = {
      adapterKey: 'prestashop.webservice.v1',
      platformType: 'prestashop',
      supportedCapabilities: ['ProductMaster', 'OrderSource'],
      orderSyncStartModes: ['now', 'from', 'all'],
    };

    beforeEach(() => {
      integrationsService.resolveAdapterMetadata.mockResolvedValue(dateModes as never);
      syncCursors.hasOrderFeedCursor.mockResolvedValue(false);
      connectionPort.get.mockResolvedValue(withoutOrders());
      connectionPort.update.mockResolvedValue(withOrders());
    });

    it('should store a now intent when OrderSource is turned on and nothing exists yet', async () => {
      await service.update('connection-123', {
        enabledCapabilities: ['ProductMaster', 'OrderSource'],
      });

      expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
        'connection-123',
        'orders.syncStart',
        '{"mode":"now"}'
      );
    });

    it('should store the chosen start and keep it out of the persisted patch', async () => {
      await service.update('connection-123', {
        enabledCapabilities: ['ProductMaster', 'OrderSource'],
        orderSyncStart: { mode: 'all' },
      });

      expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
        'connection-123',
        'orders.syncStart',
        '{"mode":"all"}'
      );
      expect(connectionPort.update.mock.calls[0][1]).not.toHaveProperty('orderSyncStart');
    });

    it('should store nothing when the patch does not touch the capabilities', async () => {
      connectionPort.get.mockResolvedValue(withOrders());

      await service.update('connection-123', { name: 'Renamed' });

      expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
    });

    it('should never overwrite an existing feed position', async () => {
      syncCursors.hasOrderFeedCursor.mockResolvedValue(true);

      await service.update('connection-123', {
        enabledCapabilities: ['ProductMaster', 'OrderSource'],
      });

      expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
    });

    it('should never overwrite an existing intent', async () => {
      syncCursors.getCursor.mockResolvedValue('{"mode":"all"}');

      await service.update('connection-123', {
        enabledCapabilities: ['ProductMaster', 'OrderSource'],
      });

      expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
    });

    it('should refuse a start the adapter cannot honour before anything is written', async () => {
      await expect(
        service.update('connection-123', {
          enabledCapabilities: ['ProductMaster', 'OrderSource'],
          orderSyncStart: { mode: 'from', from: '2999-01-01' },
        })
      ).rejects.toThrow(BadRequestException);

      expect(connectionPort.update).not.toHaveBeenCalled();
      expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
    });
  });

  describe('installWebhooks', () => {
    it('should delegate to the registered provisioner and return the result', async () => {
      connectionPort.get.mockResolvedValue(mockConnection);
      mockWebhookProvisioner.install.mockResolvedValue({
        webhooksConfigured: true,
        testPingTriggered: true,
      });

      const result = await service.installWebhooks('connection-123', 'user-1');

      expect(result).toEqual({
        webhooksConfigured: true,
        testPingTriggered: true,
      });
      expect(mockWebhookProvisioner.install).toHaveBeenCalledWith('connection-123', 'user-1');
    });

    it('should throw BadRequest when no provisioner is registered for the adapter', async () => {
      const adapterLessConnection = new Connection(
        'connection-999',
        'unknown-platform',
        'X',
        'active',
        {},
        'db:ref',
        new Date(),
        new Date(),
        undefined,
        []
      );
      connectionPort.get.mockResolvedValue(adapterLessConnection);
      integrationsService.resolveAdapterMetadata.mockResolvedValue({
        adapterKey: 'unknown.v1',
        platformType: 'unknown-platform',
        supportedCapabilities: [],
      });

      await expect(service.installWebhooks('connection-999')).rejects.toThrow(BadRequestException);
      await expect(service.installWebhooks('connection-999')).rejects.toThrow(/not supported/);
    });
  });

  describe('disable', () => {
    it('should disable and return connection', async () => {
      const disabledConnection = new Connection(
        'connection-123',
        'prestashop',
        'Test Connection',
        'disabled',
        {},
        'cred_123',
        new Date(),
        new Date(),

        undefined,
        ['ProductMaster', 'InventoryMaster', 'OrderSource', 'OrderProcessorManager', 'OfferManager']
      );

      connectionPort.disable.mockResolvedValue(disabledConnection);

      const result = await service.disable('connection-123');

      expect(result.status).toBe('disabled');
      expect(connectionPort.disable).toHaveBeenCalledWith('connection-123');
    });

    it('should evict the connection from the rate-limiter/transport cache so it stops leaking process memory', async () => {
      const disabledConnection = new Connection(
        'connection-123',
        'prestashop',
        'Test Connection',
        'disabled',
        {},
        'cred_123',
        new Date(),
        new Date(),

        undefined,
        ['ProductMaster']
      );

      connectionPort.disable.mockResolvedValue(disabledConnection);

      await service.disable('connection-123');

      expect(mockHttpTransportFactory.evict).toHaveBeenCalledWith('connection-123');
    });

    it('should throw NotFoundException when connection not found', async () => {
      connectionPort.disable.mockRejectedValue(new ConnectionNotFoundException('connection-123'));

      await expect(service.disable('connection-123')).rejects.toThrow(NotFoundException);
    });
  });

  describe('routing enablement guard (#2407)', () => {
    const claiming = (config: Record<string, unknown>): ConnectionCreateInput => ({
      name: 'Routing shop',
      platformType: 'prestashop',
      config: { baseUrl: 'https://new.com', ...config },
      credentialsRef: 'db:existing-ref',
    });

    const persisted = (config: Record<string, unknown>): Connection =>
      new Connection(
        'connection-123',
        'prestashop',
        'Test Connection',
        'active',
        { baseUrl: 'https://example.com', ...config },
        'cred_123',
        new Date(),
        new Date(),
        undefined,
        ['ProductMaster']
      );

    describe('create', () => {
      it('should refuse a routing claim while no active location exists', async () => {
        locations.countActiveLocations.mockResolvedValue(0);

        await expect(service.create(claiming({ sourcingAuthority: true }))).rejects.toThrow(
          BadRequestException
        );
        // The message must name the remedy — an operator who cannot act on a
        // refusal is worse off than one who was allowed to misconfigure.
        await expect(service.create(claiming({ sourcingAuthority: true }))).rejects.toThrow(
          /at least one active inventory location/i
        );
        expect(connectionPort.create).not.toHaveBeenCalled();
      });

      it('should carry a machine-readable code on the refusal (#3457)', async () => {
        // The OMS onboarding wizard branches on this field, never on the prose,
        // so a reworded message cannot silently turn its inline remedy into a
        // generic error banner.
        locations.countActiveLocations.mockResolvedValue(0);

        const error = await service
          .create(claiming({ sourcingAuthority: true }))
          .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toEqual(
          expect.objectContaining({ error: ROUTING_REQUIRES_ACTIVE_LOCATION_ERROR_CODE })
        );
      });

      it('should allow the same claim once a location exists', async () => {
        // The control for the test above: proves the refusal was caused by the
        // location count and not by the payload being rejected for some other
        // reason.
        locations.countActiveLocations.mockResolvedValue(1);
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(service.create(claiming({ sourcingAuthority: true }))).resolves.toEqual(
          mockConnection
        );
      });

      it('should not read the location count at all when nothing claims routing', async () => {
        // The guard short-circuits on the claim, so an untouched install pays
        // no extra query. Asserting the call count is what makes that true
        // rather than merely intended.
        locations.countActiveLocations.mockResolvedValue(0);
        connectionPort.create.mockResolvedValue(mockConnection);

        await service.create(claiming({}));

        expect(locations.countActiveLocations).not.toHaveBeenCalled();
      });
    });

    describe('update', () => {
      it('should refuse the false -> true transition with no location', async () => {
        locations.countActiveLocations.mockResolvedValue(0);
        connectionPort.get.mockResolvedValue(persisted({}));

        await expect(
          service.update('connection-123', {
            config: { baseUrl: 'https://example.com', sourcingAuthority: true },
          })
        ).rejects.toThrow(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should NOT refuse a patch on a connection that already claims routing', async () => {
        // Enable-time only (D7). A connection already carrying the claim must
        // stay editable even at zero locations — refusing here would punish an
        // operator for a state the guard already let through, and would make an
        // unrelated field un-editable. Distinguishes a transition guard from a
        // standing invariant.
        locations.countActiveLocations.mockResolvedValue(0);
        connectionPort.get.mockResolvedValue(persisted({ sourcingAuthority: true }));
        connectionPort.update.mockResolvedValue(persisted({ sourcingAuthority: true }));

        await expect(
          service.update('connection-123', {
            config: { baseUrl: 'https://example.com', sourcingAuthority: true },
          })
        ).resolves.toBeDefined();
        expect(connectionPort.update).toHaveBeenCalled();
      });
    });

    describe('malformed config', () => {
      // Must FAIL TO MATCH rather than throw: a config OpenLinker cannot read
      // is not a claim, and an install that never opted in stays byte-identical.
      it.each([
        ['a non-boolean string', { sourcingAuthority: 'yes' }],
        ['an array', { sourcingAuthority: [] }],
        ['a number', { sourcingAuthority: 42 }],
        ['an object without enabled', { sourcingAuthority: { scopes: [] } }],
        ['an explicitly disabled claim', { sourcingAuthority: { enabled: false } }],
      ])('should neither refuse nor throw for %s', async (_label, config) => {
        locations.countActiveLocations.mockResolvedValue(0);
        connectionPort.create.mockResolvedValue(mockConnection);

        await expect(service.create(claiming(config as Record<string, unknown>))).resolves.toEqual(
          mockConnection
        );
      });
    });
  });
  describe('archive / restore (#3657)', () => {
    const withState = (status: Connection['status'], credentialsRef: string): Connection =>
      new Connection(
        'connection-123',
        'prestashop',
        'Test Connection',
        status,
        {},
        credentialsRef,
        new Date(),
        new Date(),
        undefined,
        ['ProductMaster']
      );

    describe('archive', () => {
      beforeEach(() => {
        connectionPort.list.mockResolvedValue([]);
      });

      const marketplaceNaming = (
        id: string,
        name: string,
        masterCatalogConnectionId: string
      ): Connection =>
        new Connection(
          id,
          'allegro',
          name,
          'active',
          { masterCatalogConnectionId },
          'db:other-ref',
          new Date(),
          new Date(),
          undefined,
          ['OfferManager']
        );

      it('should refuse with ConnectionInUseException naming the referrers and change nothing when another connection uses it as its catalog', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', 'db:cred-ref-1'));
        connectionPort.list.mockResolvedValue([
          marketplaceNaming('allegro-1', 'Allegro PL', 'connection-123'),
          marketplaceNaming('erli-1', 'Erli', 'connection-123'),
          marketplaceNaming('allegro-2', 'Allegro CZ', 'some-other-shop'),
        ]);

        const refusal = await service.archive('connection-123').catch((error: unknown) => error);

        expect(refusal).toBeInstanceOf(ConnectionInUseException);
        expect(refusal).toMatchObject({
          connectionId: 'connection-123',
          reason: 'master-catalog-referenced',
          referrers: [
            { id: 'allegro-1', name: 'Allegro PL' },
            { id: 'erli-1', name: 'Erli' },
          ],
        });
        expect(credentials.delete).not.toHaveBeenCalled();
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should archive when no other connection uses it as its catalog', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', 'db:cred-ref-1'));
        connectionPort.list.mockResolvedValue([
          marketplaceNaming('allegro-2', 'Allegro CZ', 'some-other-shop'),
        ]);
        connectionPort.update.mockResolvedValue(withState('archived', ''));

        await expect(service.archive('connection-123')).resolves.toMatchObject({
          status: 'archived',
        });
        // Unfiltered list(): archived referrers are left out by the port, so
        // they never block an archive.
        expect(connectionPort.list).toHaveBeenCalledWith();
      });

      it('should delete the credential, clear the ref and set archived when the connection is disabled', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', 'db:cred-ref-1'));
        connectionPort.update.mockResolvedValue(withState('archived', ''));

        const result = await service.archive('connection-123');

        expect(credentials.delete).toHaveBeenCalledWith('cred-ref-1');
        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', {
          status: 'archived',
          credentialsRef: '',
        });
        expect(mockHttpTransportFactory.evict).toHaveBeenCalledWith('connection-123');
        expect(result.status).toBe('archived');
      });

      it('should call the plugin archive hook with the archived connection (#3974)', async () => {
        const archived = withState('archived', '');
        connectionPort.get.mockResolvedValue(withState('disabled', 'db:cred-ref-1'));
        connectionPort.update.mockResolvedValue(archived);
        const onArchived = jest.fn().mockResolvedValue(undefined);
        archiveHookRegistry.register('prestashop.webservice.v1', { onArchived });

        await service.archive('connection-123');

        expect(onArchived).toHaveBeenCalledWith(archived);
      });

      it('should still archive when the plugin archive hook fails (#3974)', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', 'db:cred-ref-1'));
        connectionPort.update.mockResolvedValue(withState('archived', ''));
        archiveHookRegistry.register('prestashop.webservice.v1', {
          onArchived: jest.fn().mockRejectedValue(new Error('cache down')),
        });

        await expect(service.archive('connection-123')).resolves.toMatchObject({
          status: 'archived',
        });
      });

      it('should remove the credential before archiving the row when both are written', async () => {
        const order: string[] = [];
        connectionPort.get.mockResolvedValue(withState('disabled', 'db:cred-ref-1'));
        credentials.delete.mockImplementation(() => {
          order.push('credential');
          return Promise.resolve(true);
        });
        connectionPort.update.mockImplementation(() => {
          order.push('row');
          return Promise.resolve(withState('archived', ''));
        });

        await service.archive('connection-123');

        expect(order).toEqual(['credential', 'row']);
      });

      it('should skip the credential delete when the ref is not db-backed', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', ''));
        connectionPort.update.mockResolvedValue(withState('archived', ''));

        await service.archive('connection-123');

        expect(credentials.delete).not.toHaveBeenCalled();
        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', {
          status: 'archived',
          credentialsRef: '',
        });
      });

      it('should still archive when the credential row was already gone', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', 'db:cred-ref-1'));
        credentials.delete.mockResolvedValue(false);
        connectionPort.update.mockResolvedValue(withState('archived', ''));

        await expect(service.archive('connection-123')).resolves.toMatchObject({
          status: 'archived',
        });
      });

      it.each(['active', 'error', 'needs_reauth'] as const)(
        'should refuse with 409 and change nothing when the connection is %s',
        async (status) => {
          connectionPort.get.mockResolvedValue(withState(status, 'db:cred-ref-1'));

          await expect(service.archive('connection-123')).rejects.toBeInstanceOf(ConflictException);
          expect(credentials.delete).not.toHaveBeenCalled();
          expect(connectionPort.update).not.toHaveBeenCalled();
        }
      );

      it('should refuse with 409 and change nothing when the adapter declares itself non-archivable', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', ''));
        integrationsService.resolveAdapterMetadata.mockResolvedValue({
          adapterKey: 'openlinker.oms.v1',
          platformType: 'openlinker',
          supportedCapabilities: ['FulfillmentExecutor'],
          requiresCredentials: false,
          archivable: false,
        } as never);

        await expect(service.archive('connection-123')).rejects.toBeInstanceOf(ConflictException);
        expect(credentials.delete).not.toHaveBeenCalled();
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should return the row unchanged when the connection is already archived', async () => {
        const archived = withState('archived', '');
        connectionPort.get.mockResolvedValue(archived);

        await expect(service.archive('connection-123')).resolves.toBe(archived);
        expect(credentials.delete).not.toHaveBeenCalled();
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should answer 404 when the connection does not exist', async () => {
        connectionPort.get.mockRejectedValue(new ConnectionNotFoundException('connection-123'));

        await expect(service.archive('connection-123')).rejects.toBeInstanceOf(NotFoundException);
      });
    });

    describe('restore', () => {
      it('should return an archived connection to disabled', async () => {
        connectionPort.get.mockResolvedValue(withState('archived', ''));
        connectionPort.update.mockResolvedValue(withState('disabled', ''));

        const result = await service.restore('connection-123');

        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', {
          status: 'disabled',
        });
        expect(result.status).toBe('disabled');
      });

      it.each(['active', 'disabled', 'error', 'needs_reauth'] as const)(
        'should refuse with 409 when the connection is %s',
        async (status) => {
          connectionPort.get.mockResolvedValue(withState(status, 'db:cred-ref-1'));

          await expect(service.restore('connection-123')).rejects.toBeInstanceOf(ConflictException);
          expect(connectionPort.update).not.toHaveBeenCalled();
        }
      );
    });

    describe('update guards', () => {
      it('should refuse to set archived through a plain update', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', 'db:cred-ref-1'));

        await expect(
          service.update('connection-123', { status: 'archived' })
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should refuse any status change on an archived connection', async () => {
        connectionPort.get.mockResolvedValue(withState('archived', ''));

        await expect(service.update('connection-123', { status: 'active' })).rejects.toBeInstanceOf(
          ConflictException
        );
        expect(connectionPort.update).not.toHaveBeenCalled();
      });

      it('should still allow a rename on an archived connection', async () => {
        connectionPort.get.mockResolvedValue(withState('archived', ''));
        connectionPort.update.mockResolvedValue(withState('archived', ''));

        await expect(service.update('connection-123', { name: 'Old shop' })).resolves.toBeDefined();
        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', { name: 'Old shop' });
      });
    });

    describe('updateCredentials after a restore', () => {
      it('should store a fresh credential row and point the connection at it', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', ''));
        connectionPort.update.mockResolvedValue(withState('disabled', 'db:new'));

        await service.updateCredentials('connection-123', {
          webserviceApiKey: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345',
        });

        expect(credentials.create).toHaveBeenCalledWith(
          expect.objectContaining({
            platformType: 'prestashop',
            credentialsJson: { webserviceApiKey: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345' },
          })
        );
        const createdRef = (credentials.create.mock.calls[0][0] as { ref: string }).ref;
        expect(connectionPort.update).toHaveBeenCalledWith('connection-123', {
          credentialsRef: `db:${createdRef}`,
        });
        expect(credentials.update).not.toHaveBeenCalled();
      });

      it('should delete the new credential row when pointing the connection at it fails', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', ''));
        connectionPort.update.mockRejectedValue(new Error('db down'));

        await expect(
          service.updateCredentials('connection-123', {
            webserviceApiKey: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345',
          })
        ).rejects.toThrow('db down');

        const createdRef = (credentials.create.mock.calls[0][0] as { ref: string }).ref;
        expect(credentials.delete).toHaveBeenCalledWith(createdRef);
      });

      it('should refuse with 409 while the connection is still archived', async () => {
        connectionPort.get.mockResolvedValue(withState('archived', ''));

        await expect(
          service.updateCredentials('connection-123', { webserviceApiKey: 'KEY' })
        ).rejects.toBeInstanceOf(ConflictException);
        expect(credentials.create).not.toHaveBeenCalled();
      });

      it('should refuse when the adapter takes no credentials', async () => {
        connectionPort.get.mockResolvedValue(withState('disabled', ''));
        integrationsService.resolveAdapterMetadata.mockResolvedValue({
          adapterKey: 'openlinker.oms.v1',
          platformType: 'openlinker',
          supportedCapabilities: [],
          requiresCredentials: false,
        } as never);

        await expect(
          service.updateCredentials('connection-123', { anything: 'x' })
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(credentials.create).not.toHaveBeenCalled();
      });
    });
  });
  describe('findSharedRateLimitBucketWarnings (#1594)', () => {
    function ksefConnection(
      id: string,
      name: string,
      nip: string | undefined,
      adapterKey = 'ksef.publicapi.v2',
      status: 'active' | 'disabled' = 'active'
    ): Connection {
      return new Connection(
        id,
        'ksef',
        name,
        status,
        nip ? { env: 'test', seller: { nip } } : { env: 'test' },
        'cred_x',
        new Date(),
        new Date(),
        adapterKey,
        ['Invoicing']
      );
    }

    it('returns no warning when the connection carries no seller tax id', async () => {
      const conn = ksefConnection('c1', 'A', undefined);
      const warnings = await service.findSharedRateLimitBucketWarnings(conn);
      expect(warnings).toEqual([]);
      expect(connectionPort.list).not.toHaveBeenCalled();
    });

    it('warns when another active connection shares adapter + seller tax id', async () => {
      const subject = ksefConnection('c1', 'Channel A', '1234567890');
      const sibling = ksefConnection('c2', 'Channel B', '1234567890');
      connectionPort.list.mockResolvedValue([subject, sibling]);

      const warnings = await service.findSharedRateLimitBucketWarnings(subject);

      expect(connectionPort.list).toHaveBeenCalledWith({ status: 'active' });
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('Channel B');
      expect(warnings[0]).toContain('1234567890');
    });

    it('does not warn about itself', async () => {
      const subject = ksefConnection('c1', 'Channel A', '1234567890');
      connectionPort.list.mockResolvedValue([subject]);
      const warnings = await service.findSharedRateLimitBucketWarnings(subject);
      expect(warnings).toEqual([]);
    });

    it('does not warn when the shared NIP is on a different adapter', async () => {
      const subject = ksefConnection('c1', 'Channel A', '1234567890', 'ksef.publicapi.v2');
      const other = ksefConnection('c2', 'Infakt B', '1234567890', 'infakt.accounting.v1');
      connectionPort.list.mockResolvedValue([subject, other]);
      const warnings = await service.findSharedRateLimitBucketWarnings(subject);
      expect(warnings).toEqual([]);
    });

    it('is advisory: a list failure yields no warning rather than throwing', async () => {
      const subject = ksefConnection('c1', 'Channel A', '1234567890');
      connectionPort.list.mockRejectedValue(new Error('db down'));
      await expect(service.findSharedRateLimitBucketWarnings(subject)).resolves.toEqual([]);
    });
  });
});
