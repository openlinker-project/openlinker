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
  const json = (body: unknown): Response =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const fetchMock = jest
    .fn()
    .mockResolvedValueOnce(json({ status: 'in_progress' }))
    .mockResolvedValueOnce(json({ status: 'successful' }))
    .mockResolvedValue(new Response(null, { status: 204 }));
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
    0,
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
    const webhook = {
      webhookUrl: 'https://ol.example.com/webhooks/furgonetka/c1',
      webhookToken: 's3cret',
      webhookFormat: 'json',
    };
    const [checkUrl, checkInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(checkUrl).toMatch(
      /^https:\/\/api\.sandbox\.furgonetka\.pl\/account\/settings\/notification\/webhook\/check-command\/[0-9a-f-]{36}$/,
    );
    expect(checkInit.method).toBe('PUT');
    expect(JSON.parse(String(checkInit.body))).toEqual(webhook);
    const [saveUrl, saveInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(saveUrl).toBe('https://api.sandbox.furgonetka.pl/account/settings/notification');
    expect(saveInit.method).toBe('POST');
    const saved = JSON.parse(String(saveInit.body)) as Record<string, unknown>;
    expect(saved).toMatchObject(webhook);
    expect(saved.trackingNotifications).toContainEqual({ state: 'delivered', webhook: true });
    expect(saved.orderNotifications).toEqual([{ state: 'canceled', webhook: false, email: true }]);
    expect(connectionPort.update).toHaveBeenCalledWith('c1', {
      config: expect.objectContaining({ webhooksConfigured: true }),
    });
  });

  it('should refuse to save a webhook Furgonetka could not verify', async () => {
    const { adapter, fetchMock } = setup({ environment: 'sandbox', openlinkerCallbackBaseUrl: 'https://ol.example.com' });
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'in_progress' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'error', errors: [{ message: 'HTTP 404' }] }), { status: 200 }));
    await expect(adapter.install('c1')).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('should tell the operator a failed re-install broke the webhook that worked before', async () => {
    const { adapter, fetchMock } = setup({
      environment: 'sandbox',
      openlinkerCallbackBaseUrl: 'https://ol.example.com',
      webhooksConfigured: true,
    });
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'error' }), { status: 200 }));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'error' }), { status: 200 }));

    const error = await adapter.install('c1').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toContain('no longer works');
    expect((error as BadRequestException).message).toContain('status poll');
  });

  it('should not claim a previous webhook broke on a first install', async () => {
    const { adapter, fetchMock } = setup({ environment: 'sandbox', openlinkerCallbackBaseUrl: 'https://ol.example.com' });
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'error' }), { status: 200 }));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'error' }), { status: 200 }));

    const error = await adapter.install('c1').catch((e: unknown) => e);

    expect((error as BadRequestException).message).not.toContain('no longer works');
  });

  it('should refuse a webhook URL longer than Furgonetka accepts before rotating the secret', async () => {
    const { adapter, fetchMock, secrets } = setup({
      environment: 'sandbox',
      // 81 + `/webhooks/furgonetka/c1` (23) = 104 characters.
      openlinkerCallbackBaseUrl: `https://${'a'.repeat(61)}.example.com`,
    });
    await expect(adapter.install('c1')).rejects.toThrow(/at most 100 characters/);
    expect(secrets.rotate).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should refuse without a callback URL and rotate nothing', async () => {
    const { adapter, secrets } = setup({ environment: 'sandbox' });
    await expect(adapter.install('c1')).rejects.toBeInstanceOf(BadRequestException);
    expect(secrets.rotate).not.toHaveBeenCalled();
  });
});
