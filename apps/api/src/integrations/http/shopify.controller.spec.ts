/**
 * Unit tests for ShopifyController: the OAuth install of the Shopify app
 * (#3974). The neutral OAuth service is mocked; the Shopify callback check
 * (hmac + shop) is exercised for real.
 */
import { createHmac } from 'node:crypto';
import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import { CONNECTION_SERVICE_TOKEN } from '../application/interfaces/connection.service.interface';
import { SHOPIFY_LOCATION_READER_TOKEN } from '@openlinker/integrations-shopify';

import {
  OAUTH_CONNECTION_SERVICE_TOKEN,
  type IOAuthConnectionService,
  type OAuthStateData,
} from '../application/interfaces/oauth-connection.service.interface';
import { ShopifyController } from './shopify.controller';

const SECRET = 'app-secret';
const STORE = 'my-shop.myshopify.com';

/** Signs the way Shopify does: sorted, form-encoded, `hmac` excluded. */
function signedQuery(params: Record<string, string>, secret = SECRET): string {
  const message = new URLSearchParams(
    Object.keys(params)
      .sort()
      .map((k): [string, string] => [k, params[k]]),
  ).toString();
  const hmac = createHmac('sha256', secret).update(message).digest('hex');
  return `?${new URLSearchParams({ ...params, hmac }).toString()}`;
}

const STATE_DATA: OAuthStateData = {
  adapterKey: 'shopify.admin.v1',
  platformType: 'shopify',
  clientId: 'id',
  clientSecret: SECRET,
  redirectUri: 'https://ol.example.com/integrations/shopify/connect/callback',
  connectionName: 'Shopify my-shop',
  initialConfig: { storeDomain: STORE },
};

describe('ShopifyController', () => {
  let controller: ShopifyController;
  let oauth: jest.Mocked<IOAuthConnectionService>;
  let locationReader: { listLocations: jest.Mock };
  let connections: { get: jest.Mock };
  let integrations: { resolveAdapterMetadata: jest.Mock };

  beforeEach(async () => {
    oauth = {
      generateAuthorizationUrl: jest.fn().mockResolvedValue({ authorizationUrl: 'https://x', state: 'st' }),
      validateState: jest.fn().mockResolvedValue(STATE_DATA),
      completeAuthorization: jest
        .fn()
        .mockResolvedValue({ id: 'conn-1', name: 'Shopify my-shop' } as unknown as Connection),
      markStateCompleted: jest.fn().mockResolvedValue(undefined),
      checkCompletedState: jest.fn().mockResolvedValue(null),
    } as unknown as jest.Mocked<IOAuthConnectionService>;
    locationReader = { listLocations: jest.fn() };
    connections = { get: jest.fn().mockResolvedValue({ id: 'conn-1', platformType: 'shopify' }) };
    integrations = {
      resolveAdapterMetadata: jest.fn().mockResolvedValue({ orderSyncStartModes: ['now', 'from', 'all'] }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ShopifyController],
      providers: [
        { provide: OAUTH_CONNECTION_SERVICE_TOKEN, useValue: oauth },
        { provide: SHOPIFY_LOCATION_READER_TOKEN, useValue: locationReader },
        { provide: CONNECTION_SERVICE_TOKEN, useValue: connections },
        { provide: INTEGRATIONS_SERVICE_TOKEN, useValue: integrations },
      ],
    }).compile();
    controller = module.get(ShopifyController);
  });

  describe('connect', () => {
    it('should start a reauth with only the connection id, leaving the store to the stored config (#4568)', async () => {
      await controller.connect({ redirectUri: STATE_DATA.redirectUri, connectionId: 'conn-1' });

      expect(oauth.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          connectionId: 'conn-1',
          initialConfig: {},
          clientId: undefined,
          clientSecret: undefined,
        }),
      );
    });

    it('should lay a location a reauth sends over the stored config, keeping the stored store', async () => {
      await controller.connect({ redirectUri: STATE_DATA.redirectUri, connectionId: 'conn-1', locationId: '123' });

      expect(oauth.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({ connectionId: 'conn-1', initialConfig: { locationId: '123' } }),
      );
    });

    it('should refuse an API version a reauth sends that is not supported', async () => {
      await expect(
        controller.connect({ redirectUri: STATE_DATA.redirectUri, connectionId: 'conn-1', apiVersion: '1999-01' }),
      ).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
      expect(oauth.generateAuthorizationUrl).not.toHaveBeenCalled();
    });

    it('should still check a store domain a reauth does send (#4568)', async () => {
      await expect(
        controller.connect({ storeDomain: 'not a shop', redirectUri: STATE_DATA.redirectUri, connectionId: 'conn-1' }),
      ).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
      expect(oauth.generateAuthorizationUrl).not.toHaveBeenCalled();
    });

    it('should start the install with the normalised store as the config seed', async () => {
      await controller.connect({
        storeDomain: 'https://My-Shop.myshopify.com/',
        clientId: 'id',
        clientSecret: SECRET,
        salesSpaceId: 'f-1',
        setupItemId: 'i-1',
        redirectUri: STATE_DATA.redirectUri,
        locationId: '123',
      });

      expect(oauth.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({ salesSpaceId: 'f-1', setupItemId: 'i-1',
          adapterKey: 'shopify.admin.v1',
          platformType: 'shopify',
          connectionName: `Shopify ${STORE}`,
          initialConfig: { storeDomain: STORE, locationId: '123' },
        }),
      );
    });

    it('should carry a chosen capability set into the install', async () => {
      await controller.connect({
        storeDomain: STORE,
        clientId: 'id',
        clientSecret: SECRET,
        redirectUri: STATE_DATA.redirectUri,
        enabledCapabilities: ['ProductPublisher', 'CategoryProvisioner'],
      });

      expect(oauth.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({ enabledCapabilities: ['ProductPublisher', 'CategoryProvisioner'] }),
      );
    });

    it('should carry the chosen order start through the install so the callback can store it (#4265)', async () => {
      await controller.connect({
        storeDomain: STORE,
        clientId: 'id',
        clientSecret: SECRET,
        redirectUri: STATE_DATA.redirectUri,
        orderSyncStart: { mode: 'from', from: '2026-10-01', order: 'newest-first' },
      });

      expect(oauth.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({ orderSyncStart: { mode: 'from', from: '2026-10-01', order: 'newest-first' } }),
      );
    });

    it('should carry an explicit "now" choice as it is, like the Allegro install', async () => {
      await controller.connect({
        storeDomain: STORE,
        clientId: 'id',
        clientSecret: SECRET,
        redirectUri: STATE_DATA.redirectUri,
        orderSyncStart: { mode: 'now' },
      });

      expect(oauth.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({ orderSyncStart: { mode: 'now' } }),
      );
    });

    it('should refuse a start mode the adapter does not declare before redirecting the merchant', async () => {
      integrations.resolveAdapterMetadata.mockResolvedValue({ orderSyncStartModes: ['now'] });

      await expect(
        controller.connect({
          storeDomain: STORE,
          clientId: 'id',
          clientSecret: SECRET,
          redirectUri: STATE_DATA.redirectUri,
          orderSyncStart: { mode: 'all' },
        }),
      ).rejects.toBeDefined();
      expect(oauth.generateAuthorizationUrl).not.toHaveBeenCalled();
    });

    it('should ignore a start on a re-authentication, which rotates credentials only', async () => {
      await controller.connect({
        storeDomain: STORE,
        clientId: 'id',
        clientSecret: SECRET,
        redirectUri: STATE_DATA.redirectUri,
        connectionId: '3f6b8f26-8c6f-4c64-9a5d-2f2f6e3d1a11',
        orderSyncStart: { mode: 'all' },
      });

      expect(oauth.generateAuthorizationUrl.mock.calls[0][0]).not.toHaveProperty('orderSyncStart');
    });

    it('should refuse a master plus publisher set before redirecting the merchant', async () => {
      await expect(
        controller.connect({
          storeDomain: STORE,
          clientId: 'id',
          clientSecret: SECRET,
          redirectUri: STATE_DATA.redirectUri,
          enabledCapabilities: ['ProductMaster', 'ProductPublisher'],
        }),
      ).rejects.toMatchObject({ response: { code: 'CONNECTION_MASTER_PUBLISHER_CONFLICT' } });
      expect(oauth.generateAuthorizationUrl).not.toHaveBeenCalled();
    });

    it('should refuse a store that is not a *.myshopify.com domain before redirecting', async () => {
      await expect(
        controller.connect({
          storeDomain: 'shop.example.com',
          clientId: 'id',
          clientSecret: SECRET,
          redirectUri: STATE_DATA.redirectUri,
        }),
      ).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', fields: [{ path: 'storeDomain', code: 'invalid' }] },
      });
      expect(oauth.generateAuthorizationUrl).not.toHaveBeenCalled();
    });
  });

  describe('callback', () => {
    const params = { code: 'c0de', shop: STORE, state: 'st', timestamp: '1700000000' };

    it('should exchange the code once the hmac and shop check out', async () => {
      await expect(controller.callback({ rawQuery: signedQuery(params) })).resolves.toEqual({
        message: 'Shopify store connected.',
        connectionId: 'conn-1',
        connectionName: 'Shopify my-shop',
      });
      expect(oauth.completeAuthorization).toHaveBeenCalledWith('c0de', STATE_DATA);
      expect(oauth.markStateCompleted).toHaveBeenCalledWith('st', 'conn-1', 'Shopify my-shop');
    });

    it('should refuse a forged redirect without exchanging the code', async () => {
      const error = await controller
        .callback({ rawQuery: signedQuery(params, 'forged') })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'OAUTH_CALLBACK_UNVERIFIED',
        params: { platformType: 'shopify', reason: 'bad-hmac' },
      });
      expect(oauth.completeAuthorization).not.toHaveBeenCalled();
    });

    it('should refuse a redirect for another store than the install', async () => {
      const error = await controller
        .callback({ rawQuery: signedQuery({ ...params, shop: 'other.myshopify.com' }) })
        .catch((e: unknown) => e);

      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'OAUTH_CALLBACK_UNVERIFIED',
        params: { platformType: 'shopify', reason: 'shop-mismatch' },
      });
      expect(oauth.completeAuthorization).not.toHaveBeenCalled();
    });

    it('should answer a replayed callback from the completed marker', async () => {
      oauth.validateState.mockResolvedValue(null);
      oauth.checkCompletedState.mockResolvedValue({ connectionId: 'conn-1', connectionName: 'S' });

      await expect(controller.callback({ rawQuery: signedQuery(params) })).resolves.toMatchObject({
        connectionId: 'conn-1',
      });
      expect(oauth.completeAuthorization).not.toHaveBeenCalled();
    });

    it('should refuse a state that belongs to another platform', async () => {
      oauth.validateState.mockResolvedValue({ ...STATE_DATA, adapterKey: 'allegro.publicapi.v1' });

      await expect(controller.callback({ rawQuery: signedQuery(params) })).rejects.toMatchObject({
        response: { code: 'OAUTH_STATE_INVALID' },
      });
    });

    it('should refuse a redirect with no state before reading any state', async () => {
      const withoutState = { code: params.code, shop: params.shop, timestamp: params.timestamp };
      await expect(controller.callback({ rawQuery: signedQuery(withoutState) })).rejects.toMatchObject({
        response: { code: 'OAUTH_STATE_MISSING' },
      });
      expect(oauth.validateState).not.toHaveBeenCalled();
    });

    it('should accept a redirect whose host parameter carries base64 padding', async () => {
      const query = signedQuery({ ...params, host: 'YWRtaW4uc2hvcGlmeS5jb20vc3RvcmUvbXktc2hvcA==' });
      await expect(controller.callback({ rawQuery: query })).resolves.toMatchObject({
        connectionId: 'conn-1',
      });
    });
  });

  describe('listLocations', () => {
    it('should return the locations the reader lists', async () => {
      const locations = [{ id: '1', name: 'Main', isActive: true, isPrimary: true }];
      locationReader.listLocations.mockResolvedValueOnce(locations);

      await expect(controller.listLocations('conn-1')).resolves.toEqual({ locations });
    });

    it('should refuse a connection that is not a Shopify one before reading any store', async () => {
      connections.get.mockResolvedValueOnce({ id: 'conn-1', platformType: 'allegro' });

      await expect(controller.listLocations('conn-1')).rejects.toBeInstanceOf(BadRequestException);
      expect(locationReader.listLocations).not.toHaveBeenCalled();
    });

    it('should answer 502 when the store cannot be read', async () => {
      locationReader.listLocations.mockRejectedValueOnce(new Error('ECONNRESET'));

      await expect(controller.listLocations('conn-1')).rejects.toBeInstanceOf(BadGatewayException);
    });

    it('should pass a refusal through unchanged', async () => {
      locationReader.listLocations.mockRejectedValueOnce(new BadRequestException('not shopify'));

      await expect(controller.listLocations('conn-1')).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
