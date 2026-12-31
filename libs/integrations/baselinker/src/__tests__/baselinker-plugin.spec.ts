import type { HostServices } from '@openlinker/plugin-sdk';

import { baselinkerAdapterManifest, createBaselinkerPlugin } from '../baselinker-plugin';
import { BaselinkerInventoryMasterAdapter } from '../infrastructure/adapters/inventory-master/baselinker-inventory-master.adapter';
import { BaselinkerProductMasterAdapter } from '../infrastructure/adapters/product-master/baselinker-product-master.adapter';
import { TOKEN, baseConnection } from './baselinker-test-data';

const REGISTRIES = [
  'connectionTesterRegistry',
  'connectionConfigShapeValidatorRegistry',
  'connectionCredentialsShapeValidatorRegistry',
  'authFailureClassifierRegistry',
  'retryClassifierRegistry',
] as const;

type Validator = { validate(payload: Record<string, unknown>): Promise<void> };

function fakeHost(): HostServices & Record<(typeof REGISTRIES)[number], { register: jest.Mock }> {
  return {
    ...Object.fromEntries(REGISTRIES.map((name) => [name, { register: jest.fn() }])),
    identifierMapping: {},
    credentialsResolver: { get: jest.fn().mockResolvedValue({ token: TOKEN }) },
    http: { forConnection: jest.fn().mockReturnValue(jest.fn()), evict: jest.fn() },
  } as unknown as ReturnType<typeof fakeHost>;
}

describe('Base plugin', () => {
  it('should offer the catalogue, and stock only when the operator turns it on', () => {
    expect(baselinkerAdapterManifest).toMatchObject({
      adapterKey: 'baselinker.api.v1',
      platformType: 'baselinker',
      displayName: 'Base',
      supportedCapabilities: ['ProductMaster', 'InventoryMaster'],
      defaultEnabledCapabilities: ['ProductMaster'],
    });
    expect(baselinkerAdapterManifest.defaultRateLimit?.requestsPerMinute).toBeLessThan(100);
  });

  it('should register its tester, validators and classifiers under the adapter key', () => {
    const host = fakeHost();

    createBaselinkerPlugin().register?.(host);

    for (const name of REGISTRIES) {
      expect(host[name].register).toHaveBeenCalledWith('baselinker.api.v1', expect.anything());
    }
  });

  it('should refuse a config without a catalogue and credentials without a token', async () => {
    const host = fakeHost();
    createBaselinkerPlugin().register?.(host);
    const registered = (name: (typeof REGISTRIES)[number]): Validator =>
      (host[name].register.mock.calls[0] as [string, Validator])[1];
    const config = registered('connectionConfigShapeValidatorRegistry');
    const credentials = registered('connectionCredentialsShapeValidatorRegistry');

    await expect(config.validate({ inventoryId: 1, priceGroupId: 2, rateLimit: {} })).resolves.toBeUndefined();
    await expect(config.validate({ priceGroupId: 2 })).rejects.toMatchObject({
      errors: [expect.objectContaining({ path: 'inventoryId' })],
    });
    await expect(credentials.validate({ token: 'x' })).resolves.toBeUndefined();
    await expect(credentials.validate({ token: ' ' })).rejects.toThrow('token');
  });

  it('should build the product and inventory masters and refuse any other capability', async () => {
    const plugin = createBaselinkerPlugin();
    const host = fakeHost();

    await expect(
      plugin.createCapabilityAdapter(baseConnection(), 'ProductMaster', host),
    ).resolves.toBeInstanceOf(BaselinkerProductMasterAdapter);
    await expect(
      plugin.createCapabilityAdapter(baseConnection(), 'InventoryMaster', host),
    ).resolves.toBeInstanceOf(BaselinkerInventoryMasterAdapter);
    await expect(
      plugin.createCapabilityAdapter(baseConnection(), 'OrderSource', host),
    ).rejects.toThrow('does not support capability: OrderSource');
  });

  it('should refuse a connection whose config or token is unusable', async () => {
    const plugin = createBaselinkerPlugin();

    await expect(
      plugin.createCapabilityAdapter(baseConnection({ config: {} }), 'ProductMaster', fakeHost()),
    ).rejects.toThrow('misconfigured');
    await expect(
      plugin.createCapabilityAdapter(baseConnection({ credentialsRef: '' }), 'ProductMaster', fakeHost()),
    ).rejects.toThrow('no stored credentials');
  });
});
