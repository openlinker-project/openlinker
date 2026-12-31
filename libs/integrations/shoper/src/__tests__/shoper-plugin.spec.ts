import type { Connection } from '@openlinker/core/identifier-mapping';
import {
  isCategoryProvisioner,
  isShopAttributeReader,
  isShopCategoryBrowser,
  isShopProductStatusReader,
} from '@openlinker/core/listings';
import type { OrderProcessorManagerPort, OrderSourcePort } from '@openlinker/core/orders';
import {
  isFulfillmentStatusReader,
  isOrderStatusWriteback,
  isSourceOptionsReader,
} from '@openlinker/core/orders';
import type { HostServices } from '@openlinker/plugin-sdk';

import { ShoperInventoryMasterAdapter } from '../infrastructure/adapters/inventory-master/shoper-inventory-master.adapter';
import { ShoperProductPublisherAdapter } from '../infrastructure/adapters/product-publisher/shoper-product-publisher.adapter';
import { ShoperProductMasterAdapter } from '../infrastructure/adapters/product-master/shoper-product-master.adapter';
import { ShoperOrderProcessorAdapter } from '../infrastructure/adapters/order-processor/shoper-order-processor.adapter';
import { ShoperInboundWebhookDecoderAdapter } from '../infrastructure/adapters/shoper-inbound-webhook-decoder.adapter';
import { ShoperWebhookEventTranslatorAdapter } from '../infrastructure/adapters/shoper-webhook-event-translator.adapter';
import { ShoperOrderSourceAdapter } from '../infrastructure/adapters/order-source/shoper-order-source.adapter';
import type { IMappingConfigService } from '@openlinker/core/mappings';
import type { ShoperCustomerProvisioner } from '../infrastructure/provisioners/shoper-customer.provisioner';
import { createShoperPlugin, shoperAdapterManifest } from '../shoper-plugin';

function hostWithRegistries(): {
  host: HostServices;
  registries: Record<string, { register: jest.Mock }>;
  webhookRegistries: { decoder: { register: jest.Mock }; translator: { register: jest.Mock } };
  schedulerRegister: jest.Mock;
  credentialsGet: jest.Mock;
} {
  const registries = {
    connectionTesterRegistry: { register: jest.fn() },
    connectionConfigShapeValidatorRegistry: { register: jest.fn() },
    connectionCredentialsShapeValidatorRegistry: { register: jest.fn() },
    authFailureClassifierRegistry: { register: jest.fn() },
    retryClassifierRegistry: { register: jest.fn() },
  };
  const webhookRegistries = { decoder: { register: jest.fn() }, translator: { register: jest.fn() } };
  const schedulerRegister = jest.fn();
  const credentialsGet = jest.fn().mockResolvedValue({ token: 'secret-token-value' });
  const host = {
    http: { forConnection: jest.fn().mockReturnValue(jest.fn()) },
    identifierMapping: {},
    credentialsResolver: { get: credentialsGet },
    inboundWebhookDecoderRegistry: webhookRegistries.decoder,
    webhookEventTranslatorRegistry: webhookRegistries.translator,
    schedulerTaskRegistry: { register: schedulerRegister },
    ...registries,
  } as unknown as HostServices;
  return { host, registries, webhookRegistries, schedulerRegister, credentialsGet };
}

function connection(overrides: Record<string, unknown> = {}): Connection {
  return {
    id: 'c',
    platformType: 'shoper',
    config: { baseUrl: 'sklep729770.shoparena.pl' },
    credentialsRef: 'db:cred-1',
    ...overrides,
  } as unknown as Connection;
}

describe('Shoper plugin', () => {
  it('should not enable ProductPublisher, OrderProcessorManager or OrderSource by default, so a catalogue-only shop is neither written to nor fed orders', () => {
    const defaults = shoperAdapterManifest.defaultEnabledCapabilities;

    expect(defaults).toEqual(['ProductMaster', 'InventoryMaster']);
    expect(defaults).not.toContain('ProductPublisher');
    expect(defaults).not.toContain('CategoryProvisioner');
    expect(defaults).not.toContain('OrderProcessorManager');
    expect(defaults).not.toContain('OrderSource');
    // Every default must be a capability the adapter really supports.
    for (const capability of defaults ?? []) {
      expect(shoperAdapterManifest.supportedCapabilities).toContain(capability);
    }
  });

  it('should expose the documented manifest with its six dispatched capabilities and the publisher read sub-capabilities', () => {
    expect(shoperAdapterManifest).toMatchObject({
      adapterKey: 'shoper.restapi.v1',
      platformType: 'shoper',
      supportedCapabilities: [
        'ProductMaster',
        'InventoryMaster',
        'ProductPublisher',
        'CategoryProvisioner',
        'OrderProcessorManager',
        'OrderSource',
        'ShopCategoryBrowser',
        'ShopProductStatusReader',
        'ShopAttributeReader',
        'ShopProductVisibilityWriter',
      ],
      isDefault: true,
    });
    // Calibrated against the measured per-shop limit (10 req/s, shared by every
    // integration on the shop): half of it, for every OpenLinker connection to
    // the shop together, not copied from another platform.
    expect(shoperAdapterManifest.defaultRateLimit).toEqual({
      requestsPerMinute: 300,
      maxConcurrent: 4,
    });
    expect(createShoperPlugin().manifest).toBe(shoperAdapterManifest);
  });

  it('should take part in the catalogue stream, because the publisher keeps the shop state (#4731)', () => {
    expect(shoperAdapterManifest.acceptsCatalogueStream).toBe(true);
  });

  it('should register the tester, both shape validators and both classifiers under its adapter key', () => {
    const { host, registries } = hostWithRegistries();

    createShoperPlugin().register?.(host);

    for (const registry of Object.values(registries)) {
      expect(registry.register).toHaveBeenCalledTimes(1);
      expect(registry.register).toHaveBeenCalledWith('shoper.restapi.v1', expect.any(Object));
    }
  });

  it('should register the orders-poll backstop, both fulfilment read-backs and the published-product status reconcile', () => {
    const { host, schedulerRegister } = hostWithRegistries();

    createShoperPlugin().register?.(host);

    expect(schedulerRegister).toHaveBeenCalledTimes(4);
    expect(schedulerRegister).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: 'shoper-orders-poll', jobType: 'marketplace.orders.poll' }),
    );
    expect(schedulerRegister).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: 'shoper-fulfillment-status-sync',
        jobType: 'marketplace.fulfillment.statusSync',
      }),
    );
    expect(schedulerRegister).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: 'shoper-source-fulfillment-status-sync',
        jobType: 'marketplace.sourceFulfillment.statusSync',
      }),
    );
    expect(schedulerRegister).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: 'shoper-product-status-sync',
        jobType: 'shop.product.statusSync',
      }),
    );
  });

  it('should register the webhook decoder by PLATFORM TYPE and the translator by adapter key', () => {
    const { host, webhookRegistries } = hostWithRegistries();

    createShoperPlugin().register?.(host);

    expect(webhookRegistries.decoder.register).toHaveBeenCalledTimes(1);
    expect(webhookRegistries.decoder.register).toHaveBeenCalledWith(
      'shoper',
      expect.any(ShoperInboundWebhookDecoderAdapter),
    );
    expect(webhookRegistries.translator.register).toHaveBeenCalledTimes(1);
    expect(webhookRegistries.translator.register).toHaveBeenCalledWith(
      'shoper.restapi.v1',
      expect.any(ShoperWebhookEventTranslatorAdapter),
    );
  });

  it('should resolve ProductMaster to the Shoper product master adapter', async () => {
    const { host } = hostWithRegistries();

    const adapter = await createShoperPlugin().createCapabilityAdapter<unknown>(
      connection(),
      'ProductMaster',
      host,
    );

    expect(adapter).toBeInstanceOf(ShoperProductMasterAdapter);
  });

  it('should resolve ProductPublisher to the Shoper product publisher adapter', async () => {
    const { host } = hostWithRegistries();

    const adapter = await createShoperPlugin().createCapabilityAdapter<unknown>(
      connection(),
      'ProductPublisher',
      host,
    );

    expect(adapter).toBeInstanceOf(ShoperProductPublisherAdapter);
  });

  it('should resolve CategoryProvisioner to the same publisher adapter, which satisfies the capability guard', async () => {
    const { host } = hostWithRegistries();
    const plugin = createShoperPlugin();

    const adapter = await plugin.createCapabilityAdapter<unknown>(connection(), 'CategoryProvisioner', host);

    expect(adapter).toBeInstanceOf(ShoperProductPublisherAdapter);
    expect(isCategoryProvisioner(adapter as ShoperProductPublisherAdapter)).toBe(true);
  });

  it('should serve the advertised publisher read sub-capabilities by narrowing the ProductPublisher adapter, not by dispatch', async () => {
    const { host } = hostWithRegistries();
    const plugin = createShoperPlugin();

    const publisher = await plugin.createCapabilityAdapter<ShoperProductPublisherAdapter>(
      connection(),
      'ProductPublisher',
      host,
    );

    expect(isShopCategoryBrowser(publisher)).toBe(true);
    expect(isShopProductStatusReader(publisher)).toBe(true);
    expect(isShopAttributeReader(publisher)).toBe(true);
    for (const subCapability of ['ShopCategoryBrowser', 'ShopProductStatusReader', 'ShopAttributeReader']) {
      await expect(
        plugin.createCapabilityAdapter<unknown>(connection(), subCapability, host),
      ).rejects.toThrow(/does not support/);
    }
  });

  it('should resolve InventoryMaster to the Shoper inventory master adapter', async () => {
    const { host } = hostWithRegistries();

    const adapter = await createShoperPlugin().createCapabilityAdapter<unknown>(
      connection(),
      'InventoryMaster',
      host,
    );

    expect(adapter).toBeInstanceOf(ShoperInventoryMasterAdapter);
  });

  it('should resolve OrderSource to the Shoper order source adapter without the Nest-provided deps', async () => {
    const { host } = hostWithRegistries();

    const adapter = await createShoperPlugin().createCapabilityAdapter<unknown>(
      connection(),
      'OrderSource',
      host,
    );

    expect(adapter).toBeInstanceOf(ShoperOrderSourceAdapter);
    // A source-only shop is reached by the lifecycle relay through its source
    // capability, and the mapping page reads its options through the same one.
    expect(isOrderStatusWriteback(adapter as object)).toBe(true);
    expect(isSourceOptionsReader(adapter as OrderSourcePort)).toBe(true);
  });

  it('should resolve OrderProcessorManager to the Shoper order processor adapter', async () => {
    const { host } = hostWithRegistries();
    const deps = {
      customerProvisioner: {} as ShoperCustomerProvisioner,
      mappingConfigService: {} as IMappingConfigService,
    };

    const adapter = await createShoperPlugin(deps).createCapabilityAdapter<unknown>(
      connection(),
      'OrderProcessorManager',
      host,
    );

    expect(adapter).toBeInstanceOf(ShoperOrderProcessorAdapter);
    // The lifecycle relay reaches a destination through exactly this narrowing
    // (#3643): resolve as OrderProcessorManager, then isOrderStatusWriteback.
    expect(isOrderStatusWriteback(adapter as object)).toBe(true);
    expect(isFulfillmentStatusReader(adapter as OrderProcessorManagerPort)).toBe(true);
  });

  it('should refuse OrderProcessorManager when built without the customer provisioner', async () => {
    const { host } = hostWithRegistries();

    await expect(
      createShoperPlugin().createCapabilityAdapter(connection(), 'OrderProcessorManager', host),
    ).rejects.toThrow(/customer provisioner/);
  });

  it('should route the connection through the paced connection-bound transport', async () => {
    const { host } = hostWithRegistries();
    const conn = connection();

    await createShoperPlugin().createCapabilityAdapter<unknown>(conn, 'ProductMaster', host);

    expect(host.http.forConnection).toHaveBeenCalledWith(
      conn,
      { requestsPerMinute: 300, maxConcurrent: 4 },
      { bucketKey: 'shoper:host:sklep729770.shoparena.pl' },
    );
  });

  describe('the shared per-shop rate-limit bucket', () => {
    it('should give every spelling of one shop the same bucket when the baseUrl differs only in scheme or case', async () => {
      const { host } = hostWithRegistries();
      const plugin = createShoperPlugin();

      await plugin.createCapabilityAdapter<unknown>(
        connection({ id: 'c1', config: { baseUrl: 'SKLEP1.shoparena.pl' } }),
        'ProductMaster',
        host,
      );
      await plugin.createCapabilityAdapter<unknown>(
        connection({ id: 'c2', config: { baseUrl: 'https://sklep1.shoparena.pl' } }),
        'OrderSource',
        host,
      );

      const bucketKeys = (host.http.forConnection as jest.Mock).mock.calls.map(
        ([, , options]: [unknown, unknown, { bucketKey?: string }]) => options.bucketKey,
      );
      expect(bucketKeys).toEqual([
        'shoper:host:sklep1.shoparena.pl',
        'shoper:host:sklep1.shoparena.pl',
      ]);
    });

    it('should give two different shops two different buckets', async () => {
      const { host } = hostWithRegistries();
      const plugin = createShoperPlugin();

      await plugin.createCapabilityAdapter<unknown>(
        connection({ id: 'c1', config: { baseUrl: 'sklep1.shoparena.pl' } }),
        'ProductMaster',
        host,
      );
      await plugin.createCapabilityAdapter<unknown>(
        connection({ id: 'c2', config: { baseUrl: 'sklep2.shoparena.pl' } }),
        'ProductMaster',
        host,
      );

      const bucketKeys = (host.http.forConnection as jest.Mock).mock.calls.map(
        ([, , options]: [unknown, unknown, { bucketKey?: string }]) => options.bucketKey,
      );
      expect(bucketKeys).toEqual(['shoper:host:sklep1.shoparena.pl', 'shoper:host:sklep2.shoparena.pl']);
    });

    it('should declare the same bucket on the manifest the transport is handed, so the status read shows the shop bucket', () => {
      const resolve = shoperAdapterManifest.resolveRateLimitBucketKey;

      expect(resolve?.(connection({ config: { baseUrl: 'https://SKLEP1.shoparena.pl' } }))).toBe(
        'shoper:host:sklep1.shoparena.pl',
      );
    });

    it('should fall back to the connection bucket when the baseUrl is unusable', () => {
      expect(
        shoperAdapterManifest.resolveRateLimitBucketKey?.(connection({ config: { baseUrl: '10.0.0.1' } })),
      ).toBeUndefined();
    });
  });

  describe('an unsupported capability', () => {
    it('should fail with the SDK’s uniform error', async () => {
      const { host } = hostWithRegistries();

      await expect(
        createShoperPlugin().createCapabilityAdapter(connection(), 'OfferManager', host),
      ).rejects.toThrow(/does not support capability: OfferManager/);
    });

    it('should not decrypt the credentials or open a transport to say so', async () => {
      const { host, credentialsGet } = hostWithRegistries();

      await createShoperPlugin()
        .createCapabilityAdapter(connection(), 'OfferManager', host)
        .catch(() => undefined);

      expect(credentialsGet).not.toHaveBeenCalled();
      expect(host.http.forConnection).not.toHaveBeenCalled();
    });

    it('should report the unsupported capability even when the connection config is broken', async () => {
      const { host } = hostWithRegistries();

      await expect(
        createShoperPlugin().createCapabilityAdapter(
          connection({ config: {} }),
          'OfferManager',
          host,
        ),
      ).rejects.toThrow(/does not support capability/);
    });
  });

  it('should still surface a broken config for the capability it does support', async () => {
    const { host } = hostWithRegistries();

    await expect(
      createShoperPlugin().createCapabilityAdapter(connection({ config: {} }), 'ProductMaster', host),
    ).rejects.toThrow(/misconfigured/);
  });
});

describe('shoper order sync start declarations (#4265)', () => {
  // Declared statically so the UI reads them without constructing an adapter:
  // it filters by date and by placement window.
  // check-order-source-start-declarations.mjs ties them to the adapter's methods.
  it('should declare the start modes and window import exactly as the adapter supports them', () => {
    expect(shoperAdapterManifest.orderSyncStartModes).toEqual(['now', 'from', 'all']);
    expect(shoperAdapterManifest.orderWindowImport).toBe(true);
  });
});
