/**
 * DHL plugin descriptor - unit tests
 *
 * Pins the manifest and that every side registration lands under the right key.
 * The retry-classifier registration is what makes a lost `createShipments`
 * terminal at the job level, so dropping it must fail a test.
 */
import type { HostServices } from '@openlinker/plugin-sdk';

import { createDhlPlugin, dhlAdapterManifest } from '../dhl-plugin';
import { DhlRetryClassifierAdapter } from '../infrastructure/adapters/dhl-retry-classifier.adapter';

function registry(): { register: jest.Mock } {
  return { register: jest.fn() };
}

describe('createDhlPlugin', () => {
  it('should expose the static manifest', () => {
    expect(createDhlPlugin().manifest).toBe(dhlAdapterManifest);
    expect(dhlAdapterManifest).toMatchObject({
      adapterKey: 'dhl.parcel.webapi2.v1',
      platformType: 'dhl',
      isDefault: true,
      supportedCapabilities: ['ShippingProviderManager'],
    });
  });

  it('should register the validator, tester, classifiers and status poll under the adapter key', () => {
    const host = {
      http: { forConnection: jest.fn() },
      connectionTesterRegistry: registry(),
      connectionConfigShapeValidatorRegistry: registry(),
      retryClassifierRegistry: registry(),
      authFailureClassifierRegistry: registry(),
      schedulerTaskRegistry: registry(),
    } as unknown as HostServices;

    createDhlPlugin().register?.(host);

    for (const name of [
      'connectionTesterRegistry',
      'connectionConfigShapeValidatorRegistry',
      'authFailureClassifierRegistry',
    ] as const) {
      expect((host[name] as unknown as { register: jest.Mock }).register).toHaveBeenCalledWith(
        'dhl.parcel.webapi2.v1',
        expect.anything(),
      );
    }
    const retry = host.retryClassifierRegistry as unknown as { register: jest.Mock };
    expect(retry.register).toHaveBeenCalledWith(
      'dhl.parcel.webapi2.v1',
      expect.any(DhlRetryClassifierAdapter),
    );
    const tasks = host.schedulerTaskRegistry as unknown as { register: jest.Mock };
    expect(tasks.register).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: 'dhl-shipment-status-sync',
        requiredCapability: 'ShippingProviderManager',
      }),
    );
  });
});
