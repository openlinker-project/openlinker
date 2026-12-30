/**
 * Connection Infra Health Service — Unit Tests
 *
 * Covers #1619: the dashboard Infrastructure panel must list every
 * infra-bearing connection (ProductMaster/InventoryMaster capability),
 * skipping marketplace-only connections and connections with the
 * capability disabled via `enabledCapabilities`. Discovery goes through
 * `listCapabilityAdapters` (same seam as every other core consumer) rather
 * than a hand-rolled `metadata.supportedCapabilities` check, so these tests
 * mock that method directly instead of `resolveAdapterMetadata` +
 * `connectionService.list`.
 *
 * @module apps/api/src/health
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { ConnectionTestResult, IIntegrationsService } from '@openlinker/core/integrations';
import { HttpTransportFactory } from '@openlinker/shared/http';
import type { FetchLike } from '@openlinker/shared/http';
import {
  createRateLimiterRegistry,
  getCurrentPriority,
  runWithPriority,
} from '@openlinker/shared/rate-limit';
import { ConnectionInfraHealthService } from './connection-infra-health.service';
import type { IConnectionService } from '../integrations/application/interfaces/connection.service.interface';

function buildConnection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: 'conn-1',
    name: 'My WooCommerce Shop',
    platformType: 'woocommerce',
    status: 'active',
    config: {},
    credentialsBacked: true,
    adapterKey: 'woocommerce.restapi.v3',
    enabledCapabilities: ['ProductMaster', 'InventoryMaster'],
    supportedCapabilities: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  } as Connection;
}

type CapabilityAdapterEntry = {
  connectionId: string;
  connection: Connection;
  adapter: unknown;
  metadata: unknown;
};

/** Builds the `listCapabilityAdapters` mock implementation for a fixed connection→capabilities map. */
function mockCapabilityAdapters(
  integrationsService: jest.Mocked<Pick<IIntegrationsService, 'listCapabilityAdapters'>>,
  connectionsByCapability: Record<string, Connection[]>
): void {
  integrationsService.listCapabilityAdapters.mockImplementation(
    <T>(filters: { capability: string }) => {
      const connections = connectionsByCapability[filters.capability] ?? [];
      return Promise.resolve(
        connections.map(
          (connection): CapabilityAdapterEntry => ({
            connectionId: connection.id,
            connection,
            adapter: {} as T,
            metadata: {},
          })
        )
      ) as unknown as ReturnType<IIntegrationsService['listCapabilityAdapters']>;
    }
  );
}

describe('ConnectionInfraHealthService', () => {
  let service: ConnectionInfraHealthService;
  let connectionService: jest.Mocked<Pick<IConnectionService, 'list' | 'testConnection'>>;
  let integrationsService: jest.Mocked<Pick<IIntegrationsService, 'listCapabilityAdapters'>>;

  beforeEach(() => {
    jest.useFakeTimers();
    connectionService = {
      list: jest.fn(),
      testConnection: jest.fn(),
    };
    integrationsService = {
      listCapabilityAdapters: jest.fn(),
    };

    service = new ConnectionInfraHealthService(
      connectionService as unknown as IConnectionService,
      integrationsService as unknown as IIntegrationsService
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should return an empty array when no connection has an infra capability', async () => {
    mockCapabilityAdapters(integrationsService, {});

    const result = await service.checkInfraConnections();

    expect(result).toEqual([]);
    expect(integrationsService.listCapabilityAdapters).toHaveBeenCalledWith(
      expect.objectContaining({ capability: 'ProductMaster', lazy: true })
    );
    expect(integrationsService.listCapabilityAdapters).toHaveBeenCalledWith(
      expect.objectContaining({ capability: 'InventoryMaster', lazy: true })
    );
  });

  it('should include an infra-bearing connection (ProductMaster/InventoryMaster) and probe it', async () => {
    const connection = buildConnection();
    mockCapabilityAdapters(integrationsService, {
      ProductMaster: [connection],
      InventoryMaster: [connection],
    });
    connectionService.testConnection.mockResolvedValue({
      success: true,
      latencyMs: 42,
      message: 'OK',
    });

    const result = await service.checkInfraConnections();

    expect(result).toEqual([
      {
        connectionId: 'conn-1',
        name: 'My WooCommerce Shop',
        platformType: 'woocommerce',
        status: 'ok',
        message: undefined,
      },
    ]);
    // Deduped: appears in both capability lists but probed exactly once.
    expect(connectionService.testConnection).toHaveBeenCalledTimes(1);
    expect(connectionService.testConnection).toHaveBeenCalledWith('conn-1');
  });

  it('should exclude a connection whose adapter supports the capability but has it disabled via enabledCapabilities', async () => {
    // listCapabilityAdapters itself intersects supportedCapabilities with
    // enabledCapabilities, so a connection with InventoryMaster disabled
    // (e.g. WooCommerce's OfferManager/InventoryMaster mutual exclusion)
    // never appears in the entries this service receives.
    mockCapabilityAdapters(integrationsService, {});

    const result = await service.checkInfraConnections();

    expect(result).toEqual([]);
    expect(connectionService.testConnection).not.toHaveBeenCalled();
  });

  it('should exclude a marketplace-only connection (no ProductMaster/InventoryMaster)', async () => {
    mockCapabilityAdapters(integrationsService, {});

    const result = await service.checkInfraConnections();

    expect(result).toEqual([]);
    expect(connectionService.testConnection).not.toHaveBeenCalled();
  });

  it('should report an error entry when the connection probe fails', async () => {
    const connection = buildConnection();
    mockCapabilityAdapters(integrationsService, { ProductMaster: [connection] });
    connectionService.testConnection.mockResolvedValue({
      success: false,
      latencyMs: 12,
      message: 'Unauthorized (401)',
    });

    const result = await service.checkInfraConnections();

    expect(result).toEqual([
      {
        connectionId: 'conn-1',
        name: 'My WooCommerce Shop',
        platformType: 'woocommerce',
        status: 'error',
        message: 'Unauthorized (401)',
      },
    ]);
  });

  it('should report a warning entry when the probe itself throws (e.g. unsupported adapter)', async () => {
    const connection = buildConnection();
    mockCapabilityAdapters(integrationsService, { ProductMaster: [connection] });
    connectionService.testConnection.mockRejectedValue(
      new Error('Connection testing is not supported for adapter woocommerce.restapi.v3')
    );

    const result = await service.checkInfraConnections();

    expect(result).toEqual([
      {
        connectionId: 'conn-1',
        name: 'My WooCommerce Shop',
        platformType: 'woocommerce',
        status: 'warning',
        message: 'Connection testing is not supported for adapter woocommerce.restapi.v3',
      },
    ]);
  });

  it('should report an error entry with a timed-out message when the probe hangs past the timeout budget', async () => {
    const connection = buildConnection();
    mockCapabilityAdapters(integrationsService, { ProductMaster: [connection] });
    connectionService.testConnection.mockImplementation(() => new Promise(() => undefined));

    const resultPromise = service.checkInfraConnections();
    await jest.advanceTimersByTimeAsync(5000);
    const result = await resultPromise;

    expect(result).toEqual([
      {
        connectionId: 'conn-1',
        name: 'My WooCommerce Shop',
        platformType: 'woocommerce',
        status: 'error',
        message: expect.stringContaining('timed out'),
      },
    ]);
  });

  describe('when the connection is paced (#4611)', () => {
    // One request per 6 s, longer than the 5 s limit of a check.
    const connection = buildConnection({ config: { rateLimit: { requestsPerMinute: 10 } } });
    let shop: jest.Mock;
    let send: FetchLike;

    /** Reports a failure instead of throwing, as every connection tester does. */
    const testWith =
      (requests: number, clientTimeoutMs?: number) => async (): Promise<ConnectionTestResult> => {
        try {
          for (let i = 0; i < requests; i += 1) {
            const client = new AbortController();
            if (clientTimeoutMs) setTimeout(() => client.abort(), clientTimeoutMs);
            await send('https://shop.example/probe', { signal: client.signal });
          }
          return { success: true, latencyMs: 1, message: 'OK' };
        } catch (error) {
          return { success: false, latencyMs: 1, message: (error as Error).message };
        }
      };

    const answerAfter = (ms: number) => (_url: string, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        setTimeout(() => resolve(new Response('ok')), ms);
        init?.signal?.addEventListener('abort', () => reject(new Error('client timeout')));
      });

    const checkAfter = async (ms: number): Promise<unknown> => {
      const check = service.checkInfraConnections();
      await jest.advanceTimersByTimeAsync(ms);
      return (await check)[0];
    };

    beforeEach(() => {
      mockCapabilityAdapters(integrationsService, { ProductMaster: [connection] });
      shop = jest.fn().mockImplementation(answerAfter(100));
      send = new HttpTransportFactory({
        registry: createRateLimiterRegistry(),
        fetchImpl: shop as unknown as FetchLike,
      }).forConnection(connection);
    });

    it('should warn that the shop was not checked and never send the probe when it stays queued', async () => {
      connectionService.testConnection.mockImplementation(testWith(1));
      for (let i = 0; i < 3; i += 1) void send('https://shop.example/sync').catch(() => undefined);

      const entry = checkAfter(5_000);

      expect(await entry).toMatchObject({ status: 'warning', reason: 'held-in-own-queue' });
      await jest.advanceTimersByTimeAsync(60_000);
      expect(shop.mock.calls.filter(([url]) => url === 'https://shop.example/probe')).toEqual([]);
    });

    it('should never send the probe when the caller already went away before it started', async () => {
      connectionService.testConnection.mockImplementation(testWith(1));
      const caller = new AbortController();
      caller.abort();

      const entry = await runWithPriority({ priority: 'interactive', signal: caller.signal }, () =>
        checkAfter(0)
      );

      expect(entry).toMatchObject({ status: 'warning', reason: 'held-in-own-queue' });
      expect(shop).not.toHaveBeenCalled();
    });

    it('should run the test at the priority of the caller', async () => {
      let seen: string | undefined;
      connectionService.testConnection.mockImplementation(() => {
        seen = getCurrentPriority();
        return Promise.resolve({ success: true, latencyMs: 1, message: 'OK' });
      });

      await runWithPriority({ priority: 'background' }, () => checkAfter(0));

      expect(seen).toBe('background');
    });

    it('should warn when the shop answered but the next request of the test stays queued', async () => {
      connectionService.testConnection.mockImplementation(testWith(2));

      expect(await checkAfter(5_100)).toMatchObject({
        status: 'warning',
        reason: 'held-in-own-queue',
      });
      expect(shop).toHaveBeenCalledTimes(1);
    });

    it('should give a request that left the queue late its full time when the shop is slow', async () => {
      connectionService.testConnection.mockImplementation(testWith(1));
      shop.mockImplementation(answerAfter(3_000));
      void send('https://shop.example/sync');
      await jest.advanceTimersByTimeAsync(2_000);

      expect(await checkAfter(7_000)).toMatchObject({ status: 'ok' });
    });

    it('should report an error when the shop leaves a late request without an answer', async () => {
      connectionService.testConnection.mockImplementation(testWith(1));
      shop.mockImplementation(answerAfter(60_000));
      void send('https://shop.example/sync');
      await jest.advanceTimersByTimeAsync(2_000);

      expect(await checkAfter(9_000)).toMatchObject({
        status: 'error',
        message: expect.stringContaining('timed out') as string,
      });
    });

    it('should report an error when the shop is silent while another request stays queued', async () => {
      shop.mockImplementation(answerAfter(60_000));
      connectionService.testConnection.mockImplementation(async () => {
        await Promise.allSettled([send('https://shop.example/a'), send('https://shop.example/b')]);
        return { success: false, latencyMs: 1, message: 'failed' };
      });

      expect(await checkAfter(5_000)).toMatchObject({
        status: 'error',
        message: expect.stringContaining('timed out') as string,
      });
    });

    it('should report an error when a request failed at the network while another stays queued', async () => {
      shop.mockRejectedValue(new Error('ECONNRESET'));
      connectionService.testConnection.mockImplementation(async () => {
        await Promise.allSettled([send('https://shop.example/a'), send('https://shop.example/b')]);
        return { success: false, latencyMs: 1, message: 'failed' };
      });

      expect(await checkAfter(5_000)).toMatchObject({
        status: 'error',
        message: expect.stringContaining('failed at the network') as string,
      });
    });

    describe('and the test sends in parallel and reports the first failure', () => {
      const testInParallel = async (): Promise<ConnectionTestResult> => {
        try {
          await Promise.all([send('https://shop.example/a'), send('https://shop.example/b')]);
          return { success: true, latencyMs: 1, message: 'OK' };
        } catch (error) {
          return { success: false, latencyMs: 1, message: (error as Error).message };
        }
      };

      beforeEach(async () => {
        connectionService.testConnection.mockImplementation(testInParallel);
        // Takes the first slot, so request `a` leaves the queue 4 s into the check.
        void send('https://shop.example/sync');
        await jest.advanceTimersByTimeAsync(2_000);
      });

      it('should report an error when the request that was sent stays without an answer', async () => {
        shop.mockImplementation(answerAfter(60_000));

        expect(await checkAfter(9_000)).toMatchObject({
          status: 'error',
          message: expect.stringContaining('timed out') as string,
        });
      });

      it('should warn when the request that was sent is answered in its time', async () => {
        shop.mockImplementation(answerAfter(3_000));

        expect(await checkAfter(7_000)).toMatchObject({
          status: 'warning',
          reason: 'held-in-own-queue',
        });
      });

      it('should report an error when the request that was sent fails at the network later', async () => {
        shop.mockImplementation(
          () =>
            new Promise<Response>((_resolve, reject) => {
              setTimeout(() => reject(new Error('ECONNRESET')), 3_000);
            })
        );

        expect(await checkAfter(7_000)).toMatchObject({
          status: 'error',
          message: expect.stringContaining('failed at the network') as string,
        });
      });

      it('should report the network failure when the test throws on the dropped request first', async () => {
        connectionService.testConnection.mockImplementation(async () => {
          await Promise.all([send('https://shop.example/a'), send('https://shop.example/b')]);
          return { success: true, latencyMs: 1, message: 'OK' };
        });
        shop.mockImplementation(
          () =>
            new Promise<Response>((_resolve, reject) => {
              setTimeout(() => reject(new Error('ECONNRESET')), 3_000);
            })
        );

        expect(await checkAfter(7_000)).toMatchObject({
          status: 'error',
          message: expect.stringContaining('failed at the network') as string,
        });
      });

      it('should report the refusal when the shop refuses one request while another is queued', async () => {
        shop.mockRejectedValue(new Error('Unauthorized (401)'));

        expect(await checkAfter(4_000)).toMatchObject({
          status: 'error',
          message: 'Unauthorized (401)',
        });
      });
    });

    it('should warn when the client gave up after waiting longer in the queue than at the shop', async () => {
      connectionService.testConnection.mockImplementation(testWith(1, 4_500));
      shop.mockImplementation(answerAfter(3_000));
      void send('https://shop.example/sync');
      await jest.advanceTimersByTimeAsync(2_000);

      expect(await checkAfter(4_500)).toMatchObject({
        status: 'warning',
        reason: 'held-in-own-queue',
      });
    });

    it('should report an error when the client gave up on a shop that had its time', async () => {
      connectionService.testConnection.mockImplementation(testWith(1, 4_500));
      shop.mockImplementation(answerAfter(60_000));

      expect(await checkAfter(4_500)).toMatchObject({ status: 'error', message: 'client timeout' });
    });
  });
});
