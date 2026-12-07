/**
 * Furgonetka plugin descriptor - unit tests
 *
 * Pins the manifest other tasks build on and that every side registration
 * lands under the adapter key.
 */
import { Connection } from '@openlinker/core/identifier-mapping';
import type { HostServices } from '@openlinker/plugin-sdk';

import { createFurgonetkaPlugin, furgonetkaAdapterManifest } from '../furgonetka-plugin';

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
      supportedCapabilities: [],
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
  });

  it('should refuse every capability until the shipping adapter is added', async () => {
    const connection = new Connection(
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

    await expect(
      createFurgonetkaPlugin().createCapabilityAdapter(connection, 'ShippingProviderManager', {} as HostServices),
    ).rejects.toThrow(/does not support capability/);
  });
});
