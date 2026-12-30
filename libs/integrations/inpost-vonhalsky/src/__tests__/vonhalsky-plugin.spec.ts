/**
 * InPost Von Halsky Plugin - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/__tests__
 */
import {
  InvalidConnectionConfigException,
  InvalidCredentialsShapeException,
} from '@openlinker/core/integrations';
import {
  isRefundExecutor,
  isRefundPaymentRetrier,
  type OrderSourcePort,
} from '@openlinker/core/orders';
import type { HostServices } from '@openlinker/plugin-sdk';

import { VonHalskyConnectionConfigShapeValidatorAdapter } from '../infrastructure/adapters/vonhalsky-connection-config-shape-validator.adapter';
import { VonHalskyConnectionCredentialsShapeValidatorAdapter } from '../infrastructure/adapters/vonhalsky-connection-credentials-shape-validator.adapter';
import { createVonHalskyPlugin, vonHalskyAdapterManifest } from '../vonhalsky-plugin';
import {
  caught,
  connectionFixture,
  credentialsResolver,
  ORGANIZATION_ID,
} from './vonhalsky-test.helper';

describe('createVonHalskyPlugin', () => {
  it('should advertise the capability it delivers and no guessed rate limit', () => {
    const { manifest } = createVonHalskyPlugin();
    expect(manifest).toBe(vonHalskyAdapterManifest);
    expect(manifest).toMatchObject({
      adapterKey: 'inpost.vonhalsky.v1',
      platformType: 'inpost-vonhalsky',
      supportedCapabilities: [
        'OfferManager',
        'OrderSource',
        'OrderCancelPreflight',
        'ReturnSourceReader',
        'ReturnDecliner',
        'RefundPaymentReader',
        'ComplaintResponder',
      ],
      asksComplaintItemReturn: false,
      publicConfigKeys: ['refundsThroughInpost'],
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
    expect(schedulerTaskRegistry.register).toHaveBeenCalledTimes(7);
    for (const registry of Object.values(registries)) {
      expect(registry.register.mock.calls).toEqual([['inpost.vonhalsky.v1', expect.any(Object)]]);
    }
  });

  it.each([
    ['is not set', {}, false],
    ['is off', { refundsThroughInpost: false }, false],
    ['is on', { refundsThroughInpost: true }, true],
  ])('should let core find a refund executor only when the switch %s', async (_name, change, pays) => {
    const connection = connectionFixture();
    const adapter = await createVonHalskyPlugin().createCapabilityAdapter<OrderSourcePort>(
      { ...connection, config: { ...connection.config, ...change } },
      'OrderSource',
      {
        credentialsResolver: credentialsResolver(),
        http: { forConnection: () => jest.fn() },
      } as unknown as HostServices,
    );
    expect([isRefundExecutor(adapter), isRefundPaymentRetrier(adapter)]).toEqual([pays, pays]);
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

  it('should name the missing key and not quote the other one', async () => {
    const error = (await caught(credentials.validate({ clientId: 'visible-id' }))) as Error;
    expect(error).toBeInstanceOf(InvalidCredentialsShapeException);
    expect(error.message).toContain('clientSecret');
    expect(error.message).not.toContain('visible-id');
  });
});
