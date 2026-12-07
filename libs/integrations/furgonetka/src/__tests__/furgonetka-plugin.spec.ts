/**
 * Furgonetka plugin descriptor - unit tests
 *
 * Pins the manifest, that every side registration lands under the right key,
 * and that `ShippingProviderManager` resolves the shipping adapter.
 */
import { Connection } from '@openlinker/core/identifier-mapping';
import type { HostServices } from '@openlinker/plugin-sdk';

import { createFurgonetkaPlugin, furgonetkaAdapterManifest } from '../furgonetka-plugin';
import { FurgonetkaShippingAdapter } from '../infrastructure/adapters/furgonetka-shipping.adapter';

function registry(): { register: jest.Mock } {
  return { register: jest.fn() };
}

describe('createFurgonetkaPlugin', () => {
  it('should expose the static manifest', () => {
    expect(createFurgonetkaPlugin().manifest).toBe(furgonetkaAdapterManifest);
    expect(furgonetkaAdapterManifest).toMatchObject({
      adapterKey: 'furgonetka.api.v1',
      platformType: 'furgonetka',
      displayName: 'Furgonetka.pl',
      isDefault: true,
      supportedCapabilities: ['ShippingProviderManager'],
    });
  });

  it('should register the tester, validators, classifiers and OAuth completion under the adapter key', () => {
    const host = {
      http: { forConnection: jest.fn() },
      connectionTesterRegistry: registry(),
      connectionConfigShapeValidatorRegistry: registry(),
      connectionCredentialsShapeValidatorRegistry: registry(),
      retryClassifierRegistry: registry(),
      authFailureClassifierRegistry: registry(),
      oauthCompletionRegistry: registry(),
      inboundWebhookDecoderRegistry: registry(),
      webhookEventTranslatorRegistry: registry(),
      schedulerTaskRegistry: registry(),
    } as unknown as HostServices;

    createFurgonetkaPlugin().register?.(host);

    for (const name of [
      'connectionTesterRegistry',
      'connectionConfigShapeValidatorRegistry',
      'connectionCredentialsShapeValidatorRegistry',
      'retryClassifierRegistry',
      'authFailureClassifierRegistry',
      'oauthCompletionRegistry',
    ] as const) {
      expect((host[name] as unknown as { register: jest.Mock }).register).toHaveBeenCalledWith(
        'furgonetka.api.v1',
        expect.anything(),
      );
    }
    const decoders = host.inboundWebhookDecoderRegistry as unknown as { register: jest.Mock };
    const translators = host.webhookEventTranslatorRegistry as unknown as { register: jest.Mock };
    const tasks = host.schedulerTaskRegistry as unknown as { register: jest.Mock };
    expect(decoders.register).toHaveBeenCalledWith('furgonetka', expect.anything());
    expect(translators.register).toHaveBeenCalledWith('furgonetka.api.v1', expect.anything());
    expect(tasks.register).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: 'furgonetka-shipment-status-sync', requiredCapability: 'ShippingProviderManager' }),
    );
  });

  function connection(): Connection {
    return new Connection(
      'c1',
      'furgonetka',
      'F',
      'active',
      { environment: 'sandbox' },
      'db:x',
      new Date(),
      new Date(),
      'furgonetka.api.v1',
      [],
    );
  }

  it('should refuse a capability it does not offer without reading credentials', async () => {
    const credentialsResolver = { get: jest.fn() };
    await expect(
      createFurgonetkaPlugin().createCapabilityAdapter(connection(), 'OfferManager', {
        credentialsResolver,
      } as unknown as HostServices),
    ).rejects.toThrow(/does not support capability/);
    expect(credentialsResolver.get).not.toHaveBeenCalled();
  });

  it('should resolve ShippingProviderManager to the shipping adapter', async () => {
    const host = {
      http: { forConnection: jest.fn().mockReturnValue(jest.fn()) },
      credentialsResolver: {
        get: jest.fn().mockResolvedValue({
          accessToken: 'a',
          refreshToken: 'r',
          expiresAt: new Date(Date.now() + 30 * 24 * 3600_000).toISOString(),
          clientId: 'id',
          clientSecret: 'secret',
        }),
      },
    } as unknown as HostServices;

    const adapter = await createFurgonetkaPlugin().createCapabilityAdapter(
      connection(),
      'ShippingProviderManager',
      host,
    );

    expect(adapter).toBeInstanceOf(FurgonetkaShippingAdapter);
  });
});
