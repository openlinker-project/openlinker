/**
 * Allegro Controller Unit Tests
 *
 * Unit tests for AllegroController, verifying HTTP endpoint handling,
 * OAuth flow, cursor queries, and command queries.
 *
 * @module apps/api/src/integrations/http
 */
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AllegroController } from './allegro.controller';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import type {
  IOAuthConnectionService,
  OAuthStateData,
} from '../application/interfaces/oauth-connection.service.interface';
import { OAUTH_CONNECTION_SERVICE_TOKEN } from '../application/interfaces/oauth-connection.service.interface';
import {
  INTEGRATIONS_SERVICE_TOKEN,
  type IIntegrationsService,
} from '@openlinker/core/integrations';
import type { ConnectionCursorRepositoryPort } from '@openlinker/core/sync';
import { CONNECTION_CURSOR_REPOSITORY_TOKEN } from '@openlinker/core/sync';
import type { AllegroQuantityCommandRepositoryPort } from '@openlinker/integrations-allegro';
import {
  ALLEGRO_QUANTITY_COMMAND_REPOSITORY_TOKEN,
  AllegroQuantityCommand,
} from '@openlinker/integrations-allegro';
import { Connection } from '@openlinker/core/identifier-mapping';

describe('AllegroController', () => {
  let controller: AllegroController;
  let oauthService: jest.Mocked<IOAuthConnectionService>;
  let cursorRepository: jest.Mocked<ConnectionCursorRepositoryPort>;
  let commandRepository: jest.Mocked<AllegroQuantityCommandRepositoryPort>;

  const mockConnection = new Connection(
    'connection-123',
    'allegro',
    'Test Allegro Connection',
    'active',
    { environment: 'sandbox' },
    'db:allegro_123',
    new Date('2025-01-01'),
    new Date('2025-01-01'),

    undefined,
    ['ProductMaster', 'InventoryMaster', 'OrderSource', 'OrderProcessorManager', 'OfferManager']
  );

  beforeEach(async () => {
    const mockOAuthService = {
      generateAuthorizationUrl: jest.fn(),
      validateState: jest.fn(),
      completeAuthorization: jest.fn(),
      markStateCompleted: jest.fn(),
      checkCompletedState: jest.fn(),
    } as unknown as jest.Mocked<IOAuthConnectionService>;

    const mockCursorRepository = {
      get: jest.fn(),
      set: jest.fn(),
      delete: jest.fn(),
    } as unknown as jest.Mocked<ConnectionCursorRepositoryPort>;

    const mockCommandRepository = {
      findByCommandId: jest.fn(),
      find: jest.fn(),
      create: jest.fn(),
      updateStatus: jest.fn(),
      updateOfferStatus: jest.fn(),
    } as unknown as jest.Mocked<AllegroQuantityCommandRepositoryPort>;

    const mockIntegrationsService = {
      getCapabilityAdapter: jest.fn(),
      listCapabilityAdapters: jest.fn(),
      getCapabilityAdapters: jest.fn(),
    } as unknown as jest.Mocked<IIntegrationsService>;

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AllegroController],
      providers: [
        {
          provide: OAUTH_CONNECTION_SERVICE_TOKEN,
          useValue: mockOAuthService,
        },
        {
          provide: CONNECTION_CURSOR_REPOSITORY_TOKEN,
          useValue: mockCursorRepository,
        },
        {
          provide: ALLEGRO_QUANTITY_COMMAND_REPOSITORY_TOKEN,
          useValue: mockCommandRepository,
        },
        {
          provide: INTEGRATIONS_SERVICE_TOKEN,
          useValue: mockIntegrationsService,
        },
      ],
    }).compile();

    controller = module.get<AllegroController>(AllegroController);
    oauthService = module.get(OAUTH_CONNECTION_SERVICE_TOKEN);
    cursorRepository = module.get(CONNECTION_CURSOR_REPOSITORY_TOKEN);
    commandRepository = module.get(ALLEGRO_QUANTITY_COMMAND_REPOSITORY_TOKEN);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('connect', () => {
    it('should generate OAuth authorization URL', async () => {
      const dto = {
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret',
        redirectUri: 'https://example.com/callback',
        environment: 'sandbox',
        connectionName: 'Test Connection',
      };

      const expectedResult = {
        authorizationUrl:
          'https://allegro.pl.allegrosandbox.pl/auth/oauth/authorize?client_id=test-client-id&response_type=code&redirect_uri=https://example.com/callback&state=state-123',
        state: 'state-123',
      };

      oauthService.generateAuthorizationUrl.mockResolvedValue(expectedResult);

      const result = await controller.connect(dto);

      expect(result).toEqual(expectedResult);
      // The controller supplies the Allegro platform binding + the neutral
      // service consumes a single input object (#859).
      expect(oauthService.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          adapterKey: 'allegro.publicapi.v1',
          platformType: 'allegro',
          clientId: 'test-client-id',
          clientSecret: 'test-client-secret',
          redirectUri: 'https://example.com/callback',
          connectionName: 'Test Connection',
          initialConfig: { environment: 'sandbox' },
        })
      );
    });

    it('should use sandbox as default environment', async () => {
      const dto = {
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret',
        redirectUri: 'https://example.com/callback',
      };

      const expectedResult = {
        authorizationUrl: 'https://allegro.pl.allegrosandbox.pl/auth/oauth/authorize?...',
        state: 'state-123',
      };

      oauthService.generateAuthorizationUrl.mockResolvedValue(expectedResult);

      await controller.connect(dto);

      expect(oauthService.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          adapterKey: 'allegro.publicapi.v1',
          platformType: 'allegro',
          initialConfig: { environment: 'sandbox' },
          // Default name synthesised from the environment when none supplied.
          connectionName: expect.stringContaining('Allegro sandbox'),
        })
      );
    });

    it('forwards the masterCatalogConnectionId into initialConfig and connectionId for re-auth', async () => {
      const dto = {
        clientId: 'c',
        clientSecret: 's',
        redirectUri: 'https://example.com/callback',
        environment: 'production',
        masterCatalogConnectionId: 'mc-1',
        connectionId: 'conn-existing',
      };
      oauthService.generateAuthorizationUrl.mockResolvedValue({
        authorizationUrl: 'https://allegro.pl/auth/oauth/authorize?...',
        state: 's',
      });

      await controller.connect(dto);

      expect(oauthService.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          connectionId: 'conn-existing',
          initialConfig: { environment: 'production', masterCatalogConnectionId: 'mc-1' },
        })
      );
    });

    it('seeds deliveryOnDocuments into initialConfig for a new connection', async () => {
      const deliveryOnDocuments = {
        countries: { PL: { name: 'Koszt dostawy', rate: 'goods', freeDelivery: 'omit', rateFormat: 'plain' } },
        default: { name: 'Shipping', rate: 'goods', freeDelivery: 'omit', rateFormat: 'plain' },
      };
      oauthService.generateAuthorizationUrl.mockResolvedValue({ authorizationUrl: 'u', state: 's' });

      await controller.connect({
        clientId: 'c',
        clientSecret: 's',
        redirectUri: 'https://example.com/callback',
        deliveryOnDocuments,
      });

      expect(oauthService.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          initialConfig: { environment: 'sandbox', deliveryOnDocuments },
        })
      );
    });

    it('seeds catalogueMode none into initialConfig for a new connection (#4280)', async () => {
      oauthService.generateAuthorizationUrl.mockResolvedValue({ authorizationUrl: 'u', state: 's' });

      await controller.connect({
        clientId: 'c',
        clientSecret: 's',
        redirectUri: 'https://example.com/callback',
        catalogueMode: 'none',
      });

      expect(oauthService.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({ initialConfig: { environment: 'sandbox', catalogueMode: 'none' } })
      );
    });

    it('leaves linked and re-authentication out of config so the default and existing config stay untouched (#4280)', async () => {
      oauthService.generateAuthorizationUrl.mockResolvedValue({ authorizationUrl: 'u', state: 's' });

      await controller.connect({
        clientId: 'c',
        clientSecret: 's',
        redirectUri: 'https://example.com/callback',
        catalogueMode: 'linked',
      });
      await controller.connect({
        clientId: 'c',
        clientSecret: 's',
        redirectUri: 'https://example.com/callback',
        connectionId: 'conn-existing',
        catalogueMode: 'none',
      });

      expect(oauthService.generateAuthorizationUrl).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ initialConfig: { environment: 'sandbox' } })
      );
      // A reauth seeds nothing: the service reads the stored config, environment included (#4568).
      expect(oauthService.generateAuthorizationUrl).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ initialConfig: {} })
      );
    });

    it('drops deliveryOnDocuments when re-authenticating so config is untouched', async () => {
      oauthService.generateAuthorizationUrl.mockResolvedValue({ authorizationUrl: 'u', state: 's' });

      await controller.connect({
        clientId: 'c',
        clientSecret: 's',
        redirectUri: 'https://example.com/callback',
        connectionId: 'conn-existing',
        deliveryOnDocuments: { default: { name: 'Shipping', rate: 'goods', freeDelivery: 'omit', rateFormat: 'plain' } },
      });

      expect(oauthService.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({ initialConfig: {} })
      );
    });

    it('keeps an explicit environment on a reauth and adds none when it is absent (#4568)', async () => {
      oauthService.generateAuthorizationUrl.mockResolvedValue({ authorizationUrl: 'u', state: 's' });

      await controller.connect({
        redirectUri: 'https://example.com/callback',
        connectionId: 'conn-existing',
        environment: 'production',
      });
      await controller.connect({ redirectUri: 'https://example.com/callback', connectionId: 'conn-existing' });

      expect(oauthService.generateAuthorizationUrl).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ initialConfig: { environment: 'production' }, clientId: undefined })
      );
      expect(oauthService.generateAuthorizationUrl).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ initialConfig: {}, clientSecret: undefined })
      );
    });

    it('rejects an invalid deliveryOnDocuments before starting OAuth', async () => {
      await expect(
        controller.connect({
          clientId: 'c',
          clientSecret: 's',
          redirectUri: 'https://example.com/callback',
          deliveryOnDocuments: { countries: { POL: {} } },
        })
      ).rejects.toThrow(BadRequestException);
      expect(oauthService.generateAuthorizationUrl).not.toHaveBeenCalled();
    });
  });

  describe('callback', () => {
    it('should process OAuth callback and create connection', async () => {
      const query = {
        code: 'auth-code-123',
        state: 'state-123',
      };

      const stateData: OAuthStateData = {
        adapterKey: 'allegro.publicapi.v1',
        platformType: 'allegro',
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret',
        redirectUri: 'https://example.com/callback',
        connectionName: 'Test Connection',
        initialConfig: { environment: 'sandbox' },
      };

      oauthService.validateState.mockResolvedValue(stateData);
      oauthService.completeAuthorization.mockResolvedValue(mockConnection);
      oauthService.markStateCompleted.mockResolvedValue(undefined);

      const result = await controller.callback(query);

      expect(result).toEqual({
        message: 'OAuth callback processed successfully. Connection created.',
        connectionId: 'connection-123',
        connectionName: 'Test Allegro Connection',
      });
      expect(oauthService.validateState).toHaveBeenCalledWith('state-123');
      expect(oauthService.completeAuthorization).toHaveBeenCalledWith('auth-code-123', stateData);
      expect(oauthService.markStateCompleted).toHaveBeenCalledWith(
        'state-123',
        'connection-123',
        'Test Allegro Connection'
      );
    });

    it('should throw BadRequestException when state is missing', async () => {
      const query = {
        code: 'auth-code-123',
        state: undefined,
      };

      await expect(controller.callback(query)).rejects.toThrow(BadRequestException);
      await expect(controller.callback(query)).rejects.toThrow('Missing state parameter');
    });

    it('should throw BadRequestException when state is invalid and no completed marker exists', async () => {
      const query = {
        code: 'auth-code-123',
        state: 'invalid-state',
      };

      oauthService.validateState.mockResolvedValue(null);
      oauthService.checkCompletedState.mockResolvedValue(null);

      await expect(controller.callback(query)).rejects.toThrow(BadRequestException);
      await expect(controller.callback(query)).rejects.toThrow(
        'Invalid or expired OAuth state parameter'
      );
      await expect(controller.callback(query)).rejects.toMatchObject({
        response: { code: 'OAUTH_STATE_INVALID' },
      });
    });

    it('should return idempotent success when callback is replayed within completed-state TTL', async () => {
      const query = {
        code: 'auth-code-123',
        state: 'already-completed-state',
      };

      oauthService.validateState.mockResolvedValue(null);
      oauthService.checkCompletedState.mockResolvedValue({
        connectionId: 'connection-123',
        connectionName: 'Test Allegro Connection',
      });

      const result = await controller.callback(query);

      expect(result).toEqual({
        message: 'OAuth callback processed successfully. Connection created.',
        connectionId: 'connection-123',
        connectionName: 'Test Allegro Connection',
      });
      expect(oauthService.completeAuthorization).not.toHaveBeenCalled();
    });

    it('should handle OAuth service errors', async () => {
      const query = {
        code: 'auth-code-123',
        state: 'state-123',
      };

      oauthService.validateState.mockResolvedValue({
        adapterKey: 'allegro.publicapi.v1',
        platformType: 'allegro',
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret',
        redirectUri: 'https://example.com/callback',
        initialConfig: { environment: 'sandbox' },
      });
      oauthService.completeAuthorization.mockRejectedValue(new Error('Token exchange failed'));

      await expect(controller.callback(query)).rejects.toThrow('Token exchange failed');
    });
  });

  describe('getCursors', () => {
    it('should return cursors for connection', async () => {
      const connectionId = 'connection-123';
      const cursorKey = 'allegro.orders.lastEventId';
      const cursorValue = 'event-123';

      cursorRepository.get.mockResolvedValue(cursorValue);

      const result = await controller.getCursors(connectionId, cursorKey);

      expect(result.cursors).toHaveLength(1);
      expect(result.cursors[0].cursorKey).toBe(cursorKey);
      expect(result.cursors[0].value).toBe(cursorValue);
      expect(cursorRepository.get).toHaveBeenCalledWith(connectionId, cursorKey);
    });

    it('should return all cursors when cursorKey not provided', async () => {
      const connectionId = 'connection-123';

      // Mock to return multiple cursors (would need list method in repository)
      // For now, we'll test with single cursor
      cursorRepository.get.mockResolvedValue('event-123');

      const result = await controller.getCursors(connectionId);

      expect(result.cursors).toBeDefined();
      expect(Array.isArray(result.cursors)).toBe(true);
    });
  });

  describe('getCommands', () => {
    it('should return commands for connection', async () => {
      const connectionId = 'connection-123';
      const commands: AllegroQuantityCommand[] = [
        AllegroQuantityCommand.create('cmd-1', connectionId, 'offer-1', 10, 'accepted'),
        AllegroQuantityCommand.create('cmd-2', connectionId, 'offer-2', 20, 'queued'),
      ];

      commandRepository.find.mockResolvedValue(commands);

      const result = await controller.getCommands(connectionId, {});

      expect(result).toHaveLength(2);
      expect(result[0].commandId).toBe('cmd-1');
      expect(result[1].commandId).toBe('cmd-2');
      expect(commandRepository.find).toHaveBeenCalledWith({
        connectionId,
        limit: undefined,
        offset: undefined,
        status: undefined,
      });
    });

    it('should filter commands by status', async () => {
      const connectionId = 'connection-123';
      const commands: AllegroQuantityCommand[] = [
        AllegroQuantityCommand.create('cmd-1', connectionId, 'offer-1', 10, 'failed'),
      ];

      commandRepository.find.mockResolvedValue(commands);

      const result = await controller.getCommands(connectionId, { status: 'failed' });

      expect(result).toHaveLength(1);
      expect(result[0].status).toBe('failed');
      expect(commandRepository.find).toHaveBeenCalledWith({
        connectionId,
        status: 'failed',
        limit: undefined,
        offset: undefined,
      });
    });

    it('should apply pagination', async () => {
      const connectionId = 'connection-123';
      const commands: AllegroQuantityCommand[] = [];

      commandRepository.find.mockResolvedValue(commands);

      await controller.getCommands(connectionId, { limit: 10, offset: 20 });

      expect(commandRepository.find).toHaveBeenCalledWith({
        connectionId,
        limit: 10,
        offset: 20,
        status: undefined,
      });
    });
  });

  describe('getFailedCommands', () => {
    it('should return failed commands for connection', async () => {
      const connectionId = 'connection-123';
      const commands: AllegroQuantityCommand[] = [
        AllegroQuantityCommand.create(
          'cmd-1',
          connectionId,
          'offer-1',
          10,
          'failed',
          'Error message'
        ),
      ];

      commandRepository.find.mockResolvedValue(commands);

      const result = await controller.getFailedCommands(connectionId);

      expect(result).toHaveLength(1);
      expect(result[0].status).toBe('failed');
      expect(commandRepository.find).toHaveBeenCalledWith({
        connectionId,
        status: 'failed',
      });
    });
  });

  describe('getCommand', () => {
    it('should return command rows by ID for connection', async () => {
      const connectionId = 'connection-123';
      const commandId = 'cmd-123';
      const command = AllegroQuantityCommand.create(
        commandId,
        connectionId,
        'offer-1',
        10,
        'accepted'
      );

      commandRepository.findByCommandId.mockResolvedValue([command]);

      const result = await controller.getCommand(connectionId, commandId);

      expect(result).toHaveLength(1);
      expect(result[0].commandId).toBe(commandId);
      expect(result[0].connectionId).toBe(connectionId);
      expect(commandRepository.findByCommandId).toHaveBeenCalledWith(commandId);
    });

    it('should return one row per offer for a batched command (#2622)', async () => {
      const connectionId = 'connection-123';
      const commandId = 'cmd-batch';
      const commands = [
        AllegroQuantityCommand.create(commandId, connectionId, 'offer-1', 10, 'succeeded'),
        AllegroQuantityCommand.create(commandId, connectionId, 'offer-2', 10, 'failed', 'boom'),
      ];

      commandRepository.findByCommandId.mockResolvedValue(commands);

      const result = await controller.getCommand(connectionId, commandId);

      expect(result.map((r) => r.offerId).sort()).toEqual(['offer-1', 'offer-2']);
    });

    it('should throw NotFoundException when command not found', async () => {
      const connectionId = 'connection-123';
      const commandId = 'non-existent-cmd';

      commandRepository.findByCommandId.mockResolvedValue([]);

      await expect(controller.getCommand(connectionId, commandId)).rejects.toThrow(
        NotFoundException
      );
      await expect(controller.getCommand(connectionId, commandId)).rejects.toThrow(
        'Command not found'
      );
    });

    it('should throw NotFoundException when command belongs to different connection', async () => {
      const connectionId = 'connection-123';
      const commandId = 'cmd-123';
      const command = AllegroQuantityCommand.create(
        commandId,
        'other-connection-id',
        'offer-1',
        10,
        'accepted'
      );

      commandRepository.findByCommandId.mockResolvedValue([command]);

      await expect(controller.getCommand(connectionId, commandId)).rejects.toThrow(
        NotFoundException
      );
      await expect(controller.getCommand(connectionId, commandId)).rejects.toThrow(
        'Command not found'
      );
    });
  });

  // ─── @Roles metadata (#1707) ──────────────────────────────────────────────
  //
  // Listing responsible producers is a read of the same data the listings
  // controller already exposes to admin/operator/viewer (#1608). Its role gate
  // must match so a non-admin editing an Allegro connection doesn't get a
  // spurious 403 "Insufficient permissions". Reads decorator metadata directly
  // to stay in the fast unit tier.
  describe('@Roles metadata (#1707 — responsible-producers read parity)', () => {
    function rolesOf(methodName: string): string[] | undefined {
      const proto = AllegroController.prototype as unknown as Record<string, unknown>;
      return Reflect.getMetadata(ROLES_KEY, proto[methodName] as object) as string[] | undefined;
    }

    it('listResponsibleProducers includes admin, operator, and viewer', () => {
      expect(rolesOf('listResponsibleProducers')).toEqual(['admin', 'operator', 'viewer']);
    });
  });
});
