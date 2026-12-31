/**
 * Furgonetka Controller Unit Tests
 *
 * The connect step reads the OAuth app from env vars (never from the request),
 * seeds environment + companyId, and refuses when the app is not configured;
 * the callback validates state, answers an idempotent replay, and refuses a
 * state minted for another platform.
 *
 * @module apps/api/src/integrations/http
 */
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Connection } from '@openlinker/core/identifier-mapping';

import type {
  IOAuthConnectionService,
  OAuthStateData,
} from '../application/interfaces/oauth-connection.service.interface';
import { FurgonetkaController } from './furgonetka.controller';

function configOf(values: Record<string, string | undefined>): ConfigService {
  return { get: jest.fn((key: string) => values[key]) } as unknown as ConfigService;
}

function oauthServiceMock(): jest.Mocked<IOAuthConnectionService> {
  return {
    generateAuthorizationUrl: jest.fn().mockResolvedValue({ authorizationUrl: 'https://x/oauth/authorize', state: 's1' }),
    validateState: jest.fn(),
    completeAuthorization: jest.fn(),
    markStateCompleted: jest.fn().mockResolvedValue(undefined),
    checkCompletedState: jest.fn().mockResolvedValue(null),
  } as unknown as jest.Mocked<IOAuthConnectionService>;
}

const APP_ENV = {
  OL_FURGONETKA_CLIENT_ID: 'client',
  OL_FURGONETKA_CLIENT_SECRET: 'secret',
  WEB_URL: 'https://ol.example.com/',
};

const stateData: OAuthStateData = {
  adapterKey: 'furgonetka.api.v1',
  platformType: 'furgonetka',
  clientId: 'client',
  clientSecret: 'secret',
  redirectUri: 'https://ol.example.com/integrations/furgonetka/connect/callback',
  initialConfig: { environment: 'sandbox' },
};

describe('FurgonetkaController', () => {
  describe('connect', () => {
    it('should start the flow with the env app and the default web callback when no redirect is configured', async () => {
      const oauth = oauthServiceMock();
      const controller = new FurgonetkaController(oauth, configOf(APP_ENV));

      await expect(controller.connect({ environment: 'sandbox', companyId: 524123, salesSpaceId: 'f-1', setupItemId: 'i-1' })).resolves.toEqual({
        authorizationUrl: 'https://x/oauth/authorize',
        state: 's1',
      });

      expect(oauth.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          adapterKey: 'furgonetka.api.v1',
          platformType: 'furgonetka',
          clientId: 'client',
          clientSecret: 'secret',
          redirectUri: 'https://ol.example.com/integrations/furgonetka/connect/callback',
          connectionName: 'Furgonetka sandbox',
          initialConfig: { environment: 'sandbox', companyId: 524123 },
          salesSpaceId: 'f-1',
          setupItemId: 'i-1',
        }),
      );
    });

    it('should use the configured redirect URI and pass a re-auth connection id through', async () => {
      const oauth = oauthServiceMock();
      const controller = new FurgonetkaController(
        oauth,
        configOf({ ...APP_ENV, OL_FURGONETKA_REDIRECT_URI: 'https://custom.example.com/cb' }),
      );

      await controller.connect({ environment: 'production', connectionId: 'c-1', connectionName: 'Main' });

      expect(oauth.generateAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          redirectUri: 'https://custom.example.com/cb',
          connectionId: 'c-1',
          connectionName: 'Main',
          initialConfig: { environment: 'production' },
        }),
      );
    });

    it('should answer 503 when the OAuth app is not configured', async () => {
      const oauth = oauthServiceMock();
      const controller = new FurgonetkaController(oauth, configOf({ OL_FURGONETKA_CLIENT_ID: 'client' }));

      const error = await controller.connect({ environment: 'sandbox' }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(503);
      expect(oauth.generateAuthorizationUrl).not.toHaveBeenCalled();
    });
  });

  describe('callback', () => {
    const connection = new Connection(
      'conn-1',
      'furgonetka',
      'Furgonetka sandbox',
      'active',
      { environment: 'sandbox' },
      'db:cred',
      new Date(),
      new Date(),
      'furgonetka.api.v1',
      [],
    );

    it('should refuse a callback without state', async () => {
      const controller = new FurgonetkaController(oauthServiceMock(), configOf(APP_ENV));

      const error = await controller.callback({ code: 'c' }).catch((e: unknown) => e);

      expect((error as HttpException).getStatus()).toBe(400);
    });

    it('should complete the authorization and mark the state completed', async () => {
      const oauth = oauthServiceMock();
      oauth.validateState.mockResolvedValue(stateData);
      oauth.completeAuthorization.mockResolvedValue(connection);
      const controller = new FurgonetkaController(oauth, configOf(APP_ENV));

      await expect(controller.callback({ code: 'code-1', state: 's1' })).resolves.toEqual({
        message: 'Furgonetka account connected.',
        connectionId: 'conn-1',
        connectionName: 'Furgonetka sandbox',
      });
      expect(oauth.completeAuthorization).toHaveBeenCalledWith('code-1', stateData);
      expect(oauth.markStateCompleted).toHaveBeenCalledWith('s1', 'conn-1', 'Furgonetka sandbox');
    });

    it('should answer a replayed callback with the connection it already created', async () => {
      const oauth = oauthServiceMock();
      oauth.validateState.mockResolvedValue(null);
      oauth.checkCompletedState.mockResolvedValue({ connectionId: 'conn-1', connectionName: 'Furgonetka sandbox' });
      const controller = new FurgonetkaController(oauth, configOf(APP_ENV));

      await expect(controller.callback({ code: 'code-1', state: 's1' })).resolves.toMatchObject({ connectionId: 'conn-1' });
      expect(oauth.completeAuthorization).not.toHaveBeenCalled();
    });

    it('should refuse a state minted for another platform', async () => {
      const oauth = oauthServiceMock();
      oauth.validateState.mockResolvedValue({ ...stateData, adapterKey: 'allegro.publicapi.v1' });
      const controller = new FurgonetkaController(oauth, configOf(APP_ENV));

      const error = await controller.callback({ code: 'code-1', state: 's1' }).catch((e: unknown) => e);

      expect((error as HttpException).getStatus()).toBe(400);
      expect(oauth.completeAuthorization).not.toHaveBeenCalled();
    });
  });
});
