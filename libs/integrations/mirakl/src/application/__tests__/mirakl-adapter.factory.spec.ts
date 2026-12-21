/**
 * Mirakl Adapter Factory: unit tests
 *
 * The factory resolves the key, picks the profile's base URL by environment,
 * and threads the shop id; a bad row fails before any request.
 *
 * @module libs/integrations/mirakl/src/application
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import { isRefundExecutor, isRefundSourceReader } from '@openlinker/core/orders';
import type { CredentialsResolverPort } from '@openlinker/core/integrations';
import { MiraklConfigException } from '../../domain/exceptions/mirakl-config.exception';
import type { MiraklOfferWriteRepositoryPort } from '../../domain/ports/mirakl-offer-write-repository.port';
import { empikOperatorProfile } from '../../operators/empik.profile';
import type { IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import type { MiraklMasterServices } from '../interfaces/mirakl-adapter.factory.interface';
import { MiraklAdapterFactory } from '../mirakl-adapter.factory';

function connection(config: Record<string, unknown>, credentialsRef = 'ref-1'): Connection {
  return {
    id: 'conn-1',
    platformType: 'empik',
    name: 'Empik',
    status: 'active',
    config,
    credentialsRef,
    enabledCapabilities: [],
    adapterKey: 'empik.mirakl.v1',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function resolver(credentials: unknown): CredentialsResolverPort {
  return { get: jest.fn().mockResolvedValue(credentials) } as unknown as CredentialsResolverPort;
}

function okFetch(): jest.Mock {
  return jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    body: null,
    headers: { get: () => null },
    text: () => Promise.resolve('{}'),
  });
}

/** Host services for the catalogue and stock masters; unused by these tests. */
const MASTER: MiraklMasterServices = {
  identifierMapping: {} as unknown as IdentifierMappingPort,
};

describe('MiraklAdapterFactory', () => {
  const factory = new MiraklAdapterFactory(empikOperatorProfile);

  it('should call the staging host with the key and shop id when configured for staging', async () => {
    const fetchMock = okFetch();
    const { httpClient } = await factory.createClients(
      connection({ environment: 'staging', shopId: 6881 }),
      resolver({ apiKey: ' key-1 ' }),
      fetchMock as unknown as typeof fetch
    );

    await httpClient.get('/api/account');

    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(url).toBe('https://stg1.marketplace.empik.com/api/account?shop_id=6881');
    expect(init.headers.Authorization).toBe('key-1');
  });

  it('should call the production host when no environment is configured', async () => {
    const fetchMock = okFetch();
    const { httpClient } = await factory.createClients(
      connection({}),
      resolver({ apiKey: 'key-1' }),
      fetchMock as unknown as typeof fetch
    );

    await httpClient.get('/api/account');

    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe(
      'https://marketplace.empik.com/api/account'
    );
  });

  it('should build an import tracker on the same client', async () => {
    const { importTracker } = await factory.createClients(
      connection({}),
      resolver({ apiKey: 'key-1' }),
      okFetch() as unknown as typeof fetch
    );

    expect(importTracker).toBeDefined();
  });

  it('should refuse a connection without a credentials reference', async () => {
    await expect(
      factory.createClients(
        connection({}, ''),
        resolver({ apiKey: 'k' }),
        okFetch() as unknown as typeof fetch
      )
    ).rejects.toBeInstanceOf(MiraklConfigException);
  });

  it('should refuse credentials without an API key', async () => {
    await expect(
      factory.createClients(
        connection({}),
        resolver({ apiKey: '  ' }),
        okFetch() as unknown as typeof fetch
      )
    ).rejects.toBeInstanceOf(MiraklConfigException);
  });

  it('should refuse an invalid shop id instead of falling back to the default shop', async () => {
    await expect(
      factory.createClients(
        connection({ shopId: '6881&shop_id=1' }),
        resolver({ apiKey: 'k' }),
        okFetch() as unknown as typeof fetch
      )
    ).rejects.toBeInstanceOf(MiraklConfigException);
  });

  describe('createAdapters', () => {
    function ordersFetch(): jest.Mock {
      return jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        body: null,
        headers: { get: () => null },
        text: () => Promise.resolve('{"orders":[],"total_count":0}'),
      });
    }

    function requestedUrls(fetchMock: jest.Mock): string[] {
      return fetchMock.mock.calls.map((call) => (call as unknown[])[0] as string);
    }

    it('should build an order source that accepts waiting orders when acceptance is auto', async () => {
      const fetchMock = ordersFetch();
      const { orderSource } = await factory.createAdapters(
        connection({ orderAcceptance: 'auto' }),
        resolver({ apiKey: 'k' }),
        fetchMock as unknown as typeof fetch,
        MASTER
      );

      await orderSource.listOrderFeed({ fromCursor: null, limit: 100 });

      expect(requestedUrls(fetchMock)[0]).toContain('order_state_codes=WAITING_ACCEPTANCE');
    });

    it.each([{}, { orderAcceptance: 'off' }])(
      'should build an order source that leaves waiting orders alone for config %p',
      async (config) => {
        const fetchMock = ordersFetch();
        const { orderSource } = await factory.createAdapters(
          connection(config),
          resolver({ apiKey: 'k' }),
          fetchMock as unknown as typeof fetch,
          MASTER
        );

        await orderSource.listOrderFeed({ fromCursor: null, limit: 100 });

        expect(requestedUrls(fetchMock).some((url) => url.includes('=WAITING_ACCEPTANCE&'))).toBe(
          false
        );
        expect(requestedUrls(fetchMock)).toHaveLength(1);
      }
    );

    it('should read refunds but send none unless the connection opted in', async () => {
      const { orderSource } = await factory.createAdapters(
        connection({}),
        resolver({ apiKey: 'k' }),
        ordersFetch() as unknown as typeof fetch,
        MASTER
      );

      expect(isRefundSourceReader(orderSource)).toBe(true);
      expect(isRefundExecutor(orderSource)).toBe(false);
    });

    it('should send refunds when the connection opted in', async () => {
      const { orderSource } = await factory.createAdapters(
        connection({ refundsThroughMarketplace: true }),
        resolver({ apiKey: 'k' }),
        ordersFetch() as unknown as typeof fetch,
        MASTER
      );

      expect(isRefundExecutor(orderSource)).toBe(true);
    });
  });
});

describe('MiraklAdapterFactory offer manager (#4277)', () => {
  it('should record stock through the store the host provides', async () => {
    const recordPending = jest.fn().mockResolvedValue(undefined);
    const store = { recordPending } as unknown as MiraklOfferWriteRepositoryPort;
    const { offerManager } = await new MiraklAdapterFactory(empikOperatorProfile, {
      offerWrites: (): MiraklOfferWriteRepositoryPort => store,
    }).createAdapters(
      connection({}),
      resolver({ apiKey: 'k' }),
      okFetch() as unknown as typeof fetch,
      MASTER
    );

    await offerManager.updateOfferQuantity({ offerId: 'SKU-1', quantity: 4 });

    expect(recordPending).toHaveBeenCalledWith('conn-1', 'stock', [
      { offerSku: 'SKU-1', value: '4' },
    ]);
  });

  it('should refuse a stock write when the host provides no store', async () => {
    const { offerManager } = await new MiraklAdapterFactory(empikOperatorProfile).createAdapters(
      connection({}),
      resolver({ apiKey: 'k' }),
      okFetch() as unknown as typeof fetch,
      MASTER
    );

    await expect(
      offerManager.updateOfferQuantity({ offerId: 'SKU-1', quantity: 4 })
    ).rejects.toBeInstanceOf(MiraklConfigException);
  });
});
