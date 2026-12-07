/**
 * Furgonetka webhook provisioning - sets the account webhook to OpenLinker.
 */
import { BadRequestException } from '@nestjs/common';
import { Connection } from '@openlinker/core/identifier-mapping';
import type { ConnectionPort } from '@openlinker/core/identifier-mapping';
import type { CredentialsResolverPort, IWebhookSecretService } from '@openlinker/core/integrations';
import type { HttpTransportFactoryPort } from '@openlinker/shared/http';

import { FurgonetkaWebhookProvisioningAdapter } from '../furgonetka-webhook-provisioning.adapter';

function connection(config: Record<string, unknown>): Connection {
  return new Connection('c1', 'furgonetka', 'F', 'active', config, 'db:x', new Date(), new Date(), 'furgonetka.api.v1', [
    'ShippingProviderManager',
  ]);
}

interface Setup {
  readonly adapter: FurgonetkaWebhookProvisioningAdapter;
  readonly fetchMock: jest.Mock;
  readonly connectionPort: { get: jest.Mock; update: jest.Mock };
  readonly secrets: { rotate: jest.Mock; set: jest.Mock };
}

function setup(config: Record<string, unknown>): Setup {
  const fetchMock = jest.fn().mockResolvedValue(new Response(null, { status: 204 }));
  const connectionPort = {
    get: jest.fn().mockResolvedValue(connection(config)),
    update: jest.fn().mockResolvedValue(undefined),
  };
  const secrets = { rotate: jest.fn().mockResolvedValue({ secret: 's3cret' }), set: jest.fn() };
  const credentials = {
    get: jest.fn().mockResolvedValue({
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: new Date(Date.now() + 30 * 24 * 3600_000).toISOString(),
      clientId: 'id',
      clientSecret: 'cs',
    }),
  };
  const adapter = new FurgonetkaWebhookProvisioningAdapter(
    connectionPort as unknown as ConnectionPort,
    secrets as unknown as IWebhookSecretService,
    credentials as unknown as CredentialsResolverPort,
    { forConnection: () => fetchMock } as unknown as HttpTransportFactoryPort,
    {},
  );
  return { adapter, fetchMock, connectionPort, secrets };
}

describe('FurgonetkaWebhookProvisioningAdapter', () => {
  it('should point the account webhook at the connection ingress with a fresh token', async () => {
    const { adapter, fetchMock, connectionPort, secrets } = setup({
      environment: 'sandbox',
      openlinkerCallbackBaseUrl: 'https://ol.example.com/',
    });

    await expect(adapter.install('c1', 'u1')).resolves.toEqual({ webhooksConfigured: true, testPingTriggered: false });

    expect(secrets.rotate).toHaveBeenCalledWith('furgonetka', 'c1', 'u1');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.sandbox.furgonetka.pl/account/settings/notification/webhook');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({
      url: 'https://ol.example.com/webhooks/furgonetka/c1',
      format: 'json',
      token: 's3cret',
    });
    expect(connectionPort.update).toHaveBeenCalledWith('c1', {
      config: expect.objectContaining({ webhooksConfigured: true }),
    });
  });

  it('should refuse without a callback URL and rotate nothing', async () => {
    const { adapter, secrets } = setup({ environment: 'sandbox' });
    await expect(adapter.install('c1')).rejects.toBeInstanceOf(BadRequestException);
    expect(secrets.rotate).not.toHaveBeenCalled();
  });
});
