/**
 * InPost Von Halsky Plugin - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/__tests__
 */
import {
  InvalidConnectionConfigException,
  InvalidCredentialsShapeException,
} from '@openlinker/core/integrations';
import type { HostServices } from '@openlinker/plugin-sdk';

import { VonHalskyConnectionConfigShapeValidatorAdapter } from '../infrastructure/adapters/vonhalsky-connection-config-shape-validator.adapter';
import { VonHalskyConnectionCredentialsShapeValidatorAdapter } from '../infrastructure/adapters/vonhalsky-connection-credentials-shape-validator.adapter';
import { createVonHalskyPlugin, vonHalskyAdapterManifest } from '../vonhalsky-plugin';
import { caught, connectionFixture, ORGANIZATION_ID } from './vonhalsky-test.helper';

describe('createVonHalskyPlugin', () => {
  it('should advertise the capability it delivers and no guessed rate limit', () => {
    const { manifest } = createVonHalskyPlugin();
    expect(manifest).toBe(vonHalskyAdapterManifest);
    expect(manifest).toMatchObject({
      adapterKey: 'inpost.vonhalsky.v1',
      platformType: 'inpost-vonhalsky',
      supportedCapabilities: ['OfferManager', 'OrderSource', 'OrderCancelPreflight'],
      orderSyncStartModes: ['now', 'from', 'all'],
      orderWindowImport: true,
      isDefault: true,
    });
    expect(manifest.defaultRateLimit).toBeUndefined();
  });

  it('should register the tester, both validators, both classifiers and its scheduler tasks', () => {
    const registries = {
      connectionTesterRegistry: { register: jest.fn() },
      connectionConfigShapeValidatorRegistry: { register: jest.fn() },
      connectionCredentialsShapeValidatorRegistry: { register: jest.fn() },
      retryClassifierRegistry: { register: jest.fn() },
      authFailureClassifierRegistry: { register: jest.fn() },
    };
    const schedulerTaskRegistry = { register: jest.fn() };
    createVonHalskyPlugin().register?.({
      http: {},
      schedulerTaskRegistry,
      ...registries,
    } as unknown as HostServices);
    expect(schedulerTaskRegistry.register).toHaveBeenCalledTimes(4);
    for (const registry of Object.values(registries)) {
      expect(registry.register.mock.calls).toEqual([['inpost.vonhalsky.v1', expect.any(Object)]]);
    }
  });

  it('should not build an offer manager without the table that traces stock writes', async () => {
    const error = await caught(
      createVonHalskyPlugin().createCapabilityAdapter(
        connectionFixture(),
        'OfferManager',
        {} as HostServices,
      ),
    );
    expect(error).toMatchObject({ name: 'VonHalskyConfigException' });
  });

  it('should reject a capability it does not deliver', async () => {
    const error = await caught(
      createVonHalskyPlugin().createCapabilityAdapter(
        connectionFixture(),
        'ProductMaster',
        {} as HostServices,
      ),
    );
    expect((error as Error).message).toContain('does not support capability: ProductMaster');
  });
});

describe('Von Halsky shape validators', () => {
  const config = new VonHalskyConnectionConfigShapeValidatorAdapter();
  const credentials = new VonHalskyConnectionCredentialsShapeValidatorAdapter();

  it('should accept a complete connection', async () => {
    await expect(
      config.validate({ environment: 'production', organizationId: ORGANIZATION_ID }),
    ).resolves.toBeUndefined();
    await expect(credentials.validate({ clientId: 'a', clientSecret: 'b' })).resolves.toBeUndefined();
  });

  it('should name the wrong config field', async () => {
    const error = await caught(config.validate({ environment: 'stage' }));
    expect(error).toBeInstanceOf(InvalidConnectionConfigException);
    expect((error as InvalidConnectionConfigException).errors.map((e) => e.path)).toEqual(['organizationId']);
  });

  it('should refuse a change of the environment or the organization ID on an update', async () => {
    const previous = { environment: 'stage', organizationId: ORGANIZATION_ID };
    const error = await caught(
      config.validate(
        { environment: 'production', organizationId: '11111111-2222-4333-8444-555555555555' },
        { previous },
      ),
    );
    expect(error).toBeInstanceOf(InvalidConnectionConfigException);
    expect((error as InvalidConnectionConfigException).errors.map((e) => e.path)).toEqual([
      'environment',
      'organizationId',
    ]);
  });

  it('should accept an update that keeps the store, whatever the letter case of the ID', async () => {
    const previous = { environment: 'stage', organizationId: ORGANIZATION_ID };
    await expect(
      config.validate(
        { environment: 'stage', organizationId: ORGANIZATION_ID.toUpperCase(), extra: 1 },
        { previous },
      ),
    ).resolves.toBeUndefined();
  });

  it('should let an update fill in a store that was never set', async () => {
    await expect(
      config.validate(
        { environment: 'stage', organizationId: ORGANIZATION_ID },
        { previous: { environment: 'stage', organizationId: 'not-a-uuid' } },
      ),
    ).resolves.toBeUndefined();
    await expect(
      config.validate(
        { environment: 'production', organizationId: ORGANIZATION_ID },
        { previous: { organizationId: ORGANIZATION_ID } },
      ),
    ).resolves.toBeUndefined();
  });

  it('should accept a new store on create', async () => {
    await expect(
      config.validate({ environment: 'stage', organizationId: ORGANIZATION_ID }, {}),
    ).resolves.toBeUndefined();
  });

  it('should name the missing key and not quote the other one', async () => {
    const error = (await caught(credentials.validate({ clientId: 'visible-id' }))) as Error;
    expect(error).toBeInstanceOf(InvalidCredentialsShapeException);
    expect(error.message).toContain('clientSecret');
    expect(error.message).not.toContain('visible-id');
  });
});
