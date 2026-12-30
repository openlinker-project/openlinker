/**
 * Http Transport Factory Unit Tests
 *
 * @module libs/shared/src/http
 */
import { Logger } from '../../logging';
import { HttpTransportFactory } from '../http-transport-factory';
import {
  createRateLimiterRegistry,
  RateLimitAbortedError,
  runWithPriority,
} from '../../rate-limit';
import type { RateLimiterPort, RateLimiterRegistry } from '../../rate-limit';

/**
 * Poll until `predicate` holds, so assertions about the limiter synchronise on
 * its own observable state instead of a fixed sleep. Throws on timeout rather
 * than letting the test fall through to an assertion that would then fail for
 * a misleading reason.
 */
async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error(`waitFor: condition not met within ${timeoutMs}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

describe('HttpTransportFactory', () => {
  let registry: RateLimiterRegistry;

  beforeEach(() => {
    registry = createRateLimiterRegistry();
  });

  it('returns a stable FetchLike reference per connection, not a new closure per call', () => {
    const factory = new HttpTransportFactory({ registry });
    const connection = { id: 'conn-1' };

    const first = factory.forConnection(connection);
    const second = factory.forConnection(connection);

    expect(first).toBe(second);
  });

  it('delegates to the injected fetchImpl and releases the slot on success', async () => {
    const response = new Response(null, { status: 200 });
    const fetchImpl = jest.fn().mockResolvedValue(response);
    const factory = new HttpTransportFactory({ registry, fetchImpl });

    const connection = { id: 'conn-1', config: { rateLimit: { maxConcurrent: 1 } } };
    const boundFetch = factory.forConnection(connection);

    const result = await boundFetch('https://example.com');

    expect(fetchImpl).toHaveBeenCalledWith('https://example.com', undefined);
    expect(result).toBe(response);
    expect(registry.getStatus('conn-1')?.inFlight).toBe(0);
  });

  it('resolves globalThis.fetch per call when no fetchImpl is injected', async () => {
    const factory = new HttpTransportFactory({ registry });
    const boundFetch = factory.forConnection({ id: 'conn-1' });

    // Swapped AFTER construction — the factory is a boot-time singleton, so a
    // reference captured in the constructor would escape to the real network.
    const originalFetch = globalThis.fetch;
    const response = new Response(null, { status: 200 });
    const stub = jest.fn().mockResolvedValue(response);
    globalThis.fetch = stub as unknown as typeof fetch;
    try {
      await expect(boundFetch('https://example.com')).resolves.toBe(response);
      expect(stub).toHaveBeenCalledWith('https://example.com', undefined);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('releases the slot even when the underlying fetch throws', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('network down'));
    const factory = new HttpTransportFactory({ registry, fetchImpl });

    const connection = { id: 'conn-1', config: { rateLimit: { maxConcurrent: 1 } } };
    const boundFetch = factory.forConnection(connection);

    await expect(boundFetch('https://example.com')).rejects.toThrow('network down');
    expect(registry.getStatus('conn-1')?.inFlight).toBe(0);
  });

  it('passes a 429 response through unmodified while feeding Retry-After into the limiter', async () => {
    const response = new Response(null, {
      status: 429,
      headers: { 'Retry-After': '5' },
    });
    const fetchImpl = jest.fn().mockResolvedValue(response);
    const factory = new HttpTransportFactory({ registry, fetchImpl });

    const connection = { id: 'conn-1', config: { rateLimit: { requestsPerMinute: 60 } } };
    const boundFetch = factory.forConnection(connection);

    const result = await boundFetch('https://example.com');

    expect(result).toBe(response);
    expect(result.status).toBe(429);

    // A second acquire on the same connection is now gated by the 5s
    // Retry-After push, not just the ordinary 1s (60/min) spacing.
    const limiter = registry.get('conn-1', { requestsPerMinute: 60 });
    let resolved = false;
    void limiter.acquire({ requestsPerMinute: 60 }).then((release) => {
      resolved = true;
      release();
    });
    await Promise.resolve();
    expect(resolved).toBe(false);
  });

  describe('a throttling answer without a usable Retry-After (#4608)', () => {
    const SECOND = 1_000;
    const MINUTE = 60 * SECOND;
    const connection = { id: 'conn-1' };
    let warn: jest.SpyInstance;

    beforeEach(() => {
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
      warn.mockRestore();
    });

    /** A registry whose limiters record the pauses they are given and never wait. */
    function recordingRegistry(): { registry: RateLimiterRegistry; pauses: number[] } {
      const pauses: number[] = [];
      const limiter: RateLimiterPort = {
        acquire: jest.fn().mockResolvedValue(jest.fn()),
        noteRetryAfter: (delayMs) => pauses.push(delayMs),
        getStatus: jest.fn(),
      };
      return {
        pauses,
        registry: {
          get: () => limiter,
          getStatus: () => null,
          evict: jest.fn(),
          clear: jest.fn(),
        },
      };
    }

    function answering(...answers: Response[]): jest.Mock {
      const fetchImpl = jest.fn();
      for (const answer of answers) fetchImpl.mockResolvedValueOnce(answer);
      return fetchImpl;
    }

    const answer = (status: number, headers?: Record<string, string>): Response =>
      new Response(null, { status, headers });

    it.each([429, 503])(
      'should pause the bucket for 30 s when a %i has no header',
      async (status) => {
        const { registry: recording, pauses } = recordingRegistry();
        const factory = new HttpTransportFactory({
          registry: recording,
          fetchImpl: answering(answer(status)),
        });

        const result = await factory.forConnection(connection)('https://shop');

        expect(result.status).toBe(status);
        expect(pauses).toEqual([30 * SECOND]);
      }
    );

    it('should hold the next request back when the real limiter is paused', async () => {
      const fetchImpl = answering(answer(429), answer(200));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const boundFetch = factory.forConnection(connection);
      await boundFetch('https://shop');

      const controller = new AbortController();
      const next = boundFetch('https://shop', { signal: controller.signal });
      const settled = next.catch((error: unknown) => error);
      await waitFor(() => registry.getStatus('conn-1')?.queued === 1);

      expect(fetchImpl).toHaveBeenCalledTimes(1);

      controller.abort();
      expect(await settled).toBeInstanceOf(RateLimitAbortedError);
    });

    it('should pause when the header cannot be parsed', async () => {
      const { registry: recording, pauses } = recordingRegistry();
      const fetchImpl = answering(answer(429, { 'Retry-After': 'soon' }));
      const factory = new HttpTransportFactory({ registry: recording, fetchImpl });

      await factory.forConnection(connection)('https://shop');

      expect(pauses).toEqual([30 * SECOND]);
    });

    describe('and the header names an HTTP-date', () => {
      beforeEach(() => {
        jest.useFakeTimers({ now: Date.UTC(2026, 11, 28, 12, 0, 0) });
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      it('should pause until that date when it lies ahead', async () => {
        const { registry: recording, pauses } = recordingRegistry();
        const fetchImpl = answering(
          answer(429, { 'Retry-After': 'Mon, 28 Dec 2026 12:00:45 GMT' })
        );
        const factory = new HttpTransportFactory({ registry: recording, fetchImpl });

        await factory.forConnection(connection)('https://shop');

        expect(pauses).toEqual([45 * SECOND]);
      });

      it('should pause on its own when the date has passed', async () => {
        const { registry: recording, pauses } = recordingRegistry();
        const fetchImpl = answering(
          answer(429, { 'Retry-After': 'Mon, 28 Dec 2026 11:59:00 GMT' })
        );
        const factory = new HttpTransportFactory({ registry: recording, fetchImpl });

        await factory.forConnection(connection)('https://shop');

        expect(pauses).toEqual([30 * SECOND]);
      });
    });

    it.each(['0', '-5', 'Infinity'])(
      'should pause on its own and grow the streak when the header is %s',
      async (header) => {
        const { registry: recording, pauses } = recordingRegistry();
        const fetchImpl = answering(
          answer(429, { 'Retry-After': header }),
          answer(429, { 'Retry-After': header })
        );
        const factory = new HttpTransportFactory({ registry: recording, fetchImpl });
        const boundFetch = factory.forConnection(connection);

        await boundFetch('https://shop');
        await boundFetch('https://shop');

        expect(pauses).toEqual([30 * SECOND, 1 * MINUTE]);
      }
    );

    it('should keep the streak when a request in between fails without an answer', async () => {
      const { registry: recording, pauses } = recordingRegistry();
      const fetchImpl = jest
        .fn()
        .mockResolvedValueOnce(answer(429))
        .mockRejectedValueOnce(new Error('ECONNRESET'))
        .mockResolvedValueOnce(answer(429));
      const factory = new HttpTransportFactory({ registry: recording, fetchImpl });
      const boundFetch = factory.forConnection(connection);

      await boundFetch('https://shop');
      await expect(boundFetch('https://shop')).rejects.toThrow('ECONNRESET');
      await boundFetch('https://shop');

      expect(pauses).toEqual([30 * SECOND, 1 * MINUTE]);
    });

    it('should double the pause up to 15 min when the remote keeps throttling', async () => {
      const { registry: recording, pauses } = recordingRegistry();
      const fetchImpl = jest.fn().mockImplementation(() => Promise.resolve(answer(429)));
      const factory = new HttpTransportFactory({ registry: recording, fetchImpl });
      const boundFetch = factory.forConnection(connection);

      for (let i = 0; i < 7; i += 1) await boundFetch('https://shop');

      expect(pauses).toEqual([
        30 * SECOND,
        1 * MINUTE,
        2 * MINUTE,
        4 * MINUTE,
        8 * MINUTE,
        15 * MINUTE,
        15 * MINUTE,
      ]);
    });

    it('should start again from 30 s when a non-throttled answer came in between', async () => {
      const { registry: recording, pauses } = recordingRegistry();
      const fetchImpl = answering(answer(429), answer(429), answer(404), answer(429));
      const factory = new HttpTransportFactory({ registry: recording, fetchImpl });
      const boundFetch = factory.forConnection(connection);

      for (let i = 0; i < 4; i += 1) await boundFetch('https://shop');

      expect(pauses).toEqual([30 * SECOND, 1 * MINUTE, 30 * SECOND]);
    });

    it('should use the header alone when the remote sends one', async () => {
      const { registry: recording, pauses } = recordingRegistry();
      const fetchImpl = answering(answer(429, { 'Retry-After': '5' }));
      const factory = new HttpTransportFactory({ registry: recording, fetchImpl });

      await factory.forConnection(connection)('https://shop');

      expect(pauses).toEqual([5 * SECOND]);
    });

    it('should count one burst once when requests already in flight are all throttled', async () => {
      const { registry: recording, pauses } = recordingRegistry();
      const fetchImpl = jest.fn().mockImplementation(() => Promise.resolve(answer(429)));
      const factory = new HttpTransportFactory({ registry: recording, fetchImpl });
      const boundFetch = factory.forConnection(connection);

      await Promise.all([1, 2, 3, 4, 5].map(() => boundFetch('https://shop')));

      expect(pauses).toEqual([30 * SECOND]);
    });

    it('should keep the streak when a request sent before the throttle succeeds late', async () => {
      const { registry: recording, pauses } = recordingRegistry();
      let answerSlow: (response: Response) => void = () => undefined;
      const slow = new Promise<Response>((resolve) => {
        answerSlow = resolve;
      });
      const fetchImpl = jest
        .fn()
        .mockReturnValueOnce(slow)
        .mockResolvedValueOnce(answer(429))
        .mockResolvedValueOnce(answer(429));
      const factory = new HttpTransportFactory({ registry: recording, fetchImpl });
      const boundFetch = factory.forConnection(connection);

      const early = boundFetch('https://shop/slow');
      await waitFor(() => fetchImpl.mock.calls.length === 1);
      await boundFetch('https://shop');
      answerSlow(answer(200));
      await early;
      await boundFetch('https://shop');

      expect(pauses).toEqual([30 * SECOND, 1 * MINUTE]);
    });

    it('should share the streak between connections that name one bucket', async () => {
      const { registry: recording, pauses } = recordingRegistry();
      const fetchImpl = jest.fn().mockImplementation(() => Promise.resolve(answer(429)));
      const factory = new HttpTransportFactory({ registry: recording, fetchImpl });
      const options = { bucketKey: 'shop-a' };

      await factory.forConnection({ id: 'conn-1' }, undefined, options)('https://shop');
      await factory.forConnection({ id: 'conn-2' }, undefined, options)('https://shop');

      expect(pauses).toEqual([30 * SECOND, 1 * MINUTE]);
    });

    it('should keep separate streaks for separate connections', async () => {
      const { registry: recording, pauses } = recordingRegistry();
      const fetchImpl = jest.fn().mockImplementation(() => Promise.resolve(answer(429)));
      const factory = new HttpTransportFactory({ registry: recording, fetchImpl });

      await factory.forConnection({ id: 'conn-1' })('https://shop-1');
      await factory.forConnection({ id: 'conn-2' })('https://shop-2');

      expect(pauses).toEqual([30 * SECOND, 30 * SECOND]);
    });

    it('should forget the streak when the connection is evicted', async () => {
      const { registry: recording, pauses } = recordingRegistry();
      const fetchImpl = jest.fn().mockImplementation(() => Promise.resolve(answer(429)));
      const factory = new HttpTransportFactory({ registry: recording, fetchImpl });

      await factory.forConnection(connection)('https://shop');
      factory.evict(connection.id);
      await factory.forConnection(connection)('https://shop');

      expect(pauses).toEqual([30 * SECOND, 30 * SECOND]);
    });

    it('should log the bucket, streak and pause when it pauses on its own', async () => {
      const { registry: recording } = recordingRegistry();
      const factory = new HttpTransportFactory({
        registry: recording,
        fetchImpl: answering(answer(429)),
      });

      await factory.forConnection(connection)('https://shop');

      expect(warn).toHaveBeenCalledWith(
        'outbound_throttled_without_retry_after bucket=conn-1 status=429 streak=1 pauseMs=30000'
      );
    });
  });

  it('treats an absent config.rateLimit as unlimited', async () => {
    const response = new Response(null, { status: 200 });
    const fetchImpl = jest.fn().mockResolvedValue(response);
    const factory = new HttpTransportFactory({ registry, fetchImpl });

    const connection = { id: 'conn-1' };
    const boundFetch = factory.forConnection(connection);

    await Promise.all([boundFetch('a'), boundFetch('b'), boundFetch('c')]);

    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("falls back to the caller-supplied defaultRateLimit when config.rateLimit is absent (AdapterMetadata's manifest value)", async () => {
    const response = new Response(null, { status: 200 });
    const fetchImpl = jest.fn().mockResolvedValue(response);
    const factory = new HttpTransportFactory({ registry, fetchImpl });

    const connection = { id: 'conn-1' };
    const boundFetch = factory.forConnection(connection, { maxConcurrent: 1 });

    await boundFetch('https://example.com');

    expect(registry.getStatus('conn-1')?.maxConcurrent).toBe(1);
  });

  it("an explicit config.rateLimit always wins over the caller-supplied defaultRateLimit", async () => {
    const response = new Response(null, { status: 200 });
    const fetchImpl = jest.fn().mockResolvedValue(response);
    const factory = new HttpTransportFactory({ registry, fetchImpl });

    const connection = { id: 'conn-1', config: { rateLimit: { maxConcurrent: 5 } } };
    const boundFetch = factory.forConnection(connection, { maxConcurrent: 1 });

    await boundFetch('https://example.com');

    expect(registry.getStatus('conn-1')?.maxConcurrent).toBe(5);
  });

  it('does not let a defaultRateLimit-less for() call clobber a previously-established default for the same connection id', async () => {
    // Regression: the process-wide singleton is keyed only by connection.id,
    // so two independent call sites resolving the same connection must not
    // fight over `defaultRateLimit` — the second caller omitting it (e.g. a
    // connection tester that only passes `connection`) must not wipe out the
    // manifest default a prior caller already established.
    const response = new Response(null, { status: 200 });
    const fetchImpl = jest.fn().mockResolvedValue(response);
    const factory = new HttpTransportFactory({ registry, fetchImpl });

    const connection = { id: 'conn-1' };
    factory.forConnection(connection, { maxConcurrent: 1 });
    const boundFetch = factory.forConnection(connection);

    await boundFetch('https://example.com');

    expect(registry.getStatus('conn-1')?.maxConcurrent).toBe(1);
  });

  it('divides the configured cap when constructed with an explicit replicas count', async () => {
    const response = new Response(null, { status: 200 });
    const fetchImpl = jest.fn().mockResolvedValue(response);
    const factory = new HttpTransportFactory({ registry, fetchImpl, replicas: 4 });

    const connection = { id: 'conn-1', config: { rateLimit: { maxConcurrent: 4 } } };
    const boundFetch = factory.forConnection(connection);

    await boundFetch('https://example.com');

    // 4 replicas dividing a cap of 4 leaves each replica a cap of 1. The DI
    // wiring in `libs/plugin-sdk/src/rate-limit.module.ts` no longer passes
    // `replicas` (#2015 — the registry is Redis-shared already), but the
    // option itself still works for a caller that constructs its own
    // `HttpTransportFactory` directly.
    expect(registry.getStatus('conn-1')?.maxConcurrent).toBe(1);
  });

  it('re-reads config.rateLimit on every for() call, even through a cached FetchLike (no stale-connection cache)', async () => {
    const response = new Response(null, { status: 200 });
    const fetchImpl = jest.fn().mockResolvedValue(response);
    const factory = new HttpTransportFactory({ registry, fetchImpl });

    const stale = { id: 'conn-1', config: { rateLimit: { maxConcurrent: 5 } } };
    const boundFetch = factory.forConnection(stale);

    // Operator edits config.rateLimit — caller re-resolves the connection and
    // calls for() again with the SAME id but a fresh object. The cached
    // FetchLike reference must still pick up the new policy.
    const fresh = { id: 'conn-1', config: { rateLimit: { maxConcurrent: 1 } } };
    const sameFetch = factory.forConnection(fresh);
    expect(sameFetch).toBe(boundFetch);

    await boundFetch('https://example.com');

    expect(registry.getStatus('conn-1')?.maxConcurrent).toBe(1);
  });

  it('shares one bucket across every host a connection talks to (#1968 review)', async () => {
    // A plugin with several physical hosts per connection (Allegro serves REST
    // from api.allegro.pl and image uploads from upload.allegro.pl) resolves
    // ONE transport and hands it to every client — the bucket is keyed on the
    // connection id alone. See ADR-038 § "The cap is per connection" for why
    // hostname is not a quota axis.
    const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const factory = new HttpTransportFactory({ registry, fetchImpl });

    const connection = { id: 'conn-1', config: { rateLimit: { maxConcurrent: 1 } } };
    expect(factory.forConnection(connection)).toBe(factory.forConnection(connection));

    const boundFetch = factory.forConnection(connection);

    // Saturate the connection's single slot from outside the transport...
    const release = await registry
      .get('conn-1', { maxConcurrent: 1 })
      .acquire({ maxConcurrent: 1 }, 'background');

    // ...and traffic to the *other* host must queue rather than sail past on a
    // bucket of its own. Synchronise on the limiter's own observable state
    // rather than a fixed sleep: a timing-based assertion would pass for the
    // wrong reason on a loaded runner (nothing scheduled yet reads the same as
    // correctly blocked).
    const inFlight = boundFetch('https://upload.example.com');
    await waitFor(() => registry.getStatus('conn-1')?.queued === 1);

    expect(fetchImpl).not.toHaveBeenCalled();

    release();
    await inFlight;
    expect(fetchImpl).toHaveBeenCalledWith('https://upload.example.com', undefined);
  });

  it('forwards the active AsyncLocalStorage cancellation signal into acquire()', async () => {
    const response = new Response(null, { status: 200 });
    const fetchImpl = jest.fn().mockResolvedValue(response);
    const factory = new HttpTransportFactory({ registry, fetchImpl });
    const connection = { id: 'conn-1', config: { rateLimit: { maxConcurrent: 1 } } };
    const boundFetch = factory.forConnection(connection);

    // Hold the one available slot so a subsequent acquire() queues on the signal.
    const release = await registry
      .get('conn-1', { maxConcurrent: 1 })
      .acquire({ maxConcurrent: 1 }, 'background');

    const controller = new AbortController();
    const queuedCall = runWithPriority({ priority: 'background', signal: controller.signal }, () =>
      boundFetch('https://example.com')
    );

    let rejected = false;
    queuedCall.catch(() => {
      rejected = true;
    });

    controller.abort();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(rejected).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
    release();
  });

  describe("the request's own signal while queued", () => {
    // A plugin arms its request timeout before calling the transport. On a busy
    // bucket that timer can fire while the request is still queued; the wait
    // must end there, never claim the slot, and never call the network.
    const connection = { id: 'conn-1', config: { rateLimit: { maxConcurrent: 1 } } };

    it('should reject with RateLimitAbortedError and never call fetch when the request is aborted while queued', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const boundFetch = factory.forConnection(connection);
      const holder = await registry
        .get('conn-1', { maxConcurrent: 1 })
        .acquire({ maxConcurrent: 1 }, 'background');

      const controller = new AbortController();
      const queued = boundFetch('https://example.com', { signal: controller.signal });
      await waitFor(() => registry.getStatus('conn-1')?.queued === 1);
      controller.abort();

      await expect(queued).rejects.toBeInstanceOf(RateLimitAbortedError);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(registry.getStatus('conn-1')).toEqual(
        expect.objectContaining({ inFlight: 1, queued: 0 })
      );

      holder();
      expect(registry.getStatus('conn-1')?.inFlight).toBe(0);
    });

    it('should not claim a slot for a request whose signal is already aborted', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const boundFetch = factory.forConnection(connection);
      const controller = new AbortController();
      controller.abort();

      await expect(
        boundFetch('https://example.com', { signal: controller.signal })
      ).rejects.toBeInstanceOf(RateLimitAbortedError);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(registry.getStatus('conn-1')?.inFlight ?? 0).toBe(0);
    });

    it('should release the granted slot without calling fetch when the request aborts as the slot is granted', async () => {
      const controller = new AbortController();
      const release = jest.fn();
      const limiter: RateLimiterPort = {
        acquire: jest.fn(() => {
          // The grant and the abort land in the same tick.
          controller.abort();
          return Promise.resolve(release);
        }),
        noteRetryAfter: jest.fn(),
        getStatus: jest.fn(),
      };
      const stubRegistry: RateLimiterRegistry = {
        get: () => limiter,
        getStatus: () => null,
        evict: jest.fn(),
        clear: jest.fn(),
      };
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry: stubRegistry, fetchImpl });

      await expect(
        factory.forConnection(connection)('https://example.com', { signal: controller.signal })
      ).rejects.toBeInstanceOf(RateLimitAbortedError);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(release).toHaveBeenCalledTimes(1);
    });

    it('should honour both the context signal and the request signal, and detach from both once the wait settles', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const boundFetch = factory.forConnection(connection);
      const contextController = new AbortController();
      const requestController = new AbortController();
      const contextRemove = jest.spyOn(contextController.signal, 'removeEventListener');
      const requestRemove = jest.spyOn(requestController.signal, 'removeEventListener');

      await runWithPriority({ priority: 'background', signal: contextController.signal }, () =>
        boundFetch('https://example.com', { signal: requestController.signal })
      );

      expect(fetchImpl).toHaveBeenCalledWith('https://example.com', {
        signal: requestController.signal,
      });
      // The context signal is typically the runner's, alive for the whole
      // process; a listener left on it per request would accumulate for ever.
      expect(contextRemove).toHaveBeenCalledWith('abort', expect.any(Function));
      expect(requestRemove).toHaveBeenCalledWith('abort', expect.any(Function));
    });

    it('should still end the wait on the context signal when the request carries its own', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const boundFetch = factory.forConnection(connection);
      const holder = await registry
        .get('conn-1', { maxConcurrent: 1 })
        .acquire({ maxConcurrent: 1 }, 'background');
      const contextController = new AbortController();

      const queued = runWithPriority(
        { priority: 'background', signal: contextController.signal },
        () => boundFetch('https://example.com', { signal: new AbortController().signal })
      );
      await waitFor(() => registry.getStatus('conn-1')?.queued === 1);
      contextController.abort();

      await expect(queued).rejects.toBeInstanceOf(RateLimitAbortedError);
      expect(fetchImpl).not.toHaveBeenCalled();
      holder();
    });
  });

  describe('request observer of the context (#4611)', () => {
    const observe = (events: string[]) => ({
      queued: () => {
        events.push('queued');
        return {
          sent: () => events.push('sent'),
          answered: () => events.push('answered'),
          ended: (cancelled: boolean) => events.push(`ended cancelled=${String(cancelled)}`),
        };
      },
    });

    it('should report a request from the queue to its answer', async () => {
      const events: string[] = [];
      const factory = new HttpTransportFactory({
        registry,
        fetchImpl: jest.fn().mockImplementation(() => {
          events.push('fetch');
          return Promise.resolve(new Response(null));
        }),
      });

      await runWithPriority({ priority: 'interactive', observer: observe(events) }, () =>
        factory.forConnection({ id: 'conn-1' })('https://example.com')
      );

      expect(events).toEqual(['queued', 'sent', 'fetch', 'answered', 'ended cancelled=false']);
    });

    it('should report no send when the request is cancelled in the queue', async () => {
      const events: string[] = [];
      const request = new AbortController();
      request.abort();
      const send = new HttpTransportFactory({ registry, fetchImpl: jest.fn() }).forConnection({
        id: 'conn-1',
      });

      await expect(
        runWithPriority({ priority: 'interactive', observer: observe(events) }, () =>
          send('https://example.com', { signal: request.signal })
        )
      ).rejects.toBeInstanceOf(RateLimitAbortedError);

      expect(events).toEqual(['queued', 'ended cancelled=true']);
    });

    it('should report a sent request that failed at the network as not cancelled and not answered', async () => {
      const events: string[] = [];
      const send = new HttpTransportFactory({
        registry,
        fetchImpl: jest.fn().mockRejectedValue(new Error('ECONNRESET')),
      }).forConnection({ id: 'conn-1' });

      await expect(
        runWithPriority({ priority: 'interactive', observer: observe(events) }, () =>
          send('https://example.com')
        )
      ).rejects.toThrow('ECONNRESET');

      expect(events).toEqual(['queued', 'sent', 'ended cancelled=false']);
    });

    it('should report a sent request as cancelled when its client gives up during the fetch', async () => {
      const events: string[] = [];
      const request = new AbortController();
      const send = new HttpTransportFactory({
        registry,
        fetchImpl: jest.fn().mockImplementation(
          (_input: unknown, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
              request.abort();
            })
        ),
      }).forConnection({ id: 'conn-1' });

      await expect(
        runWithPriority({ priority: 'interactive', observer: observe(events) }, () =>
          send('https://example.com', { signal: request.signal })
        )
      ).rejects.toThrow('aborted');

      expect(events).toEqual(['queued', 'sent', 'ended cancelled=true']);
    });
  });

  it('evict() drops the cached FetchLike, connection ref, and underlying limiter for a connection', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const factory = new HttpTransportFactory({ registry, fetchImpl });
    const connection = { id: 'conn-1', config: { rateLimit: { requestsPerMinute: 60 } } };

    const boundFetch = factory.forConnection(connection);
    await boundFetch('https://example.com');
    expect(registry.getStatus('conn-1')).not.toBeNull();

    factory.evict('conn-1');

    expect(registry.getStatus('conn-1')).toBeNull();
    expect(factory.forConnection(connection)).not.toBe(boundFetch);
  });

  it('evict() on a connection id never resolved via forConnection() is a safe no-op', () => {
    const factory = new HttpTransportFactory({ registry });

    expect(() => factory.evict('never-seen')).not.toThrow();
  });
  describe('shared bucket (options.bucketKey, ADR-038 § Amendment)', () => {
    const SHOP_CEILING = { requestsPerMinute: 300, maxConcurrent: 4 };

    it('should draw from the connection-id bucket when no bucketKey is given', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const getSpy = jest.spyOn(registry, 'get');

      await factory.forConnection({ id: 'conn-1' }, SHOP_CEILING)('https://example.com');

      expect(getSpy).toHaveBeenCalledWith('conn-1', SHOP_CEILING);
    });

    it('should pace two connections against ONE registry bucket when they name the same bucketKey', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const getSpy = jest.spyOn(registry, 'get');
      const options = { bucketKey: 'shoper:host:sklep1.shoparena.pl' };

      await factory.forConnection({ id: 'conn-1' }, SHOP_CEILING, options)('a');
      await factory.forConnection({ id: 'conn-2' }, SHOP_CEILING, options)('b');

      expect(getSpy.mock.calls.map(([key]) => key)).toEqual([
        'shoper:host:sklep1.shoparena.pl',
        'shoper:host:sklep1.shoparena.pl',
      ]);
      expect(registry.getStatus('conn-1')).toBeNull();
      expect(registry.getStatus('conn-2')).toBeNull();
    });

    it('should queue a second connection behind the first when they share a bucket', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const options = { bucketKey: 'shop-a' };
      const ceiling = { maxConcurrent: 1 };

      const release = await registry.get('shop-a', ceiling).acquire(ceiling, 'background');
      const sibling = factory.forConnection({ id: 'conn-2' }, ceiling, options)('https://shop-a');
      await waitFor(() => registry.getStatus('shop-a')?.queued === 1);

      expect(fetchImpl).not.toHaveBeenCalled();

      release();
      await sibling;
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('should use separate buckets when connections name different bucketKeys', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const getSpy = jest.spyOn(registry, 'get');

      await factory.forConnection({ id: 'conn-1' }, SHOP_CEILING, { bucketKey: 'shop-a' })('a');
      await factory.forConnection({ id: 'conn-2' }, SHOP_CEILING, { bucketKey: 'shop-b' })('b');

      expect(getSpy.mock.calls.map(([key]) => key)).toEqual(['shop-a', 'shop-b']);
    });

    it('should not hand back a fetch bound to a different bucket when the same connection asks with and without a bucketKey', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const getSpy = jest.spyOn(registry, 'get');
      const connection = { id: 'conn-1' };

      const own = factory.forConnection(connection, SHOP_CEILING);
      const shared = factory.forConnection(connection, SHOP_CEILING, { bucketKey: 'shop-a' });
      const otherShared = factory.forConnection(connection, SHOP_CEILING, { bucketKey: 'shop-b' });

      expect(shared).not.toBe(own);
      expect(otherShared).not.toBe(shared);
      expect(factory.forConnection(connection, SHOP_CEILING, { bucketKey: 'shop-a' })).toBe(shared);
      expect(factory.forConnection(connection, SHOP_CEILING)).toBe(own);

      await own('x');
      await shared('y');
      await otherShared('z');
      expect(getSpy.mock.calls.map(([key]) => key)).toEqual(['conn-1', 'shop-a', 'shop-b']);
    });

    it('should treat an empty bucketKey as no bucket when one is passed by mistake', () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const connection = { id: 'conn-1' };

      expect(factory.forConnection(connection, undefined, { bucketKey: '' })).toBe(
        factory.forConnection(connection)
      );
    });

    it('should keep each bucket ceiling when one connection paces several operations on separate bucketKeys', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const getSpy = jest.spyOn(registry, 'get');
      const connection = { id: 'conn-1' };
      const catalog = factory.forConnection(
        connection,
        { requestsPerMinute: 120, maxConcurrent: 2 },
        { bucketKey: 'conn-1:catalog' }
      );
      const listings = factory.forConnection(
        connection,
        { requestsPerMinute: 300, maxConcurrent: 5 },
        { bucketKey: 'conn-1:listings' }
      );

      await catalog('a');
      await listings('b');

      expect(getSpy).toHaveBeenCalledWith('conn-1:catalog', {
        requestsPerMinute: 120,
        maxConcurrent: 2,
      });
      expect(getSpy).toHaveBeenCalledWith('conn-1:listings', {
        requestsPerMinute: 300,
        maxConcurrent: 5,
      });
    });

    it('should let a connection config only tighten the shared ceiling when it sets a stricter limit', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const getSpy = jest.spyOn(registry, 'get');
      const connection = {
        id: 'conn-1',
        config: { rateLimit: { requestsPerMinute: 60, maxConcurrent: 10 } },
      };

      await factory.forConnection(connection, SHOP_CEILING, { bucketKey: 'shop-a' })('a');

      // rpm 60 < 300 tightens; maxConcurrent 10 > 4 must NOT loosen the ceiling.
      expect(getSpy).toHaveBeenCalledWith('shop-a', { requestsPerMinute: 60, maxConcurrent: 4 });
    });

    it('should keep the shared ceiling when a connection config is looser in every knob', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const getSpy = jest.spyOn(registry, 'get');
      const connection = {
        id: 'conn-1',
        config: { rateLimit: { requestsPerMinute: 6000, maxConcurrent: 50 } },
      };

      await factory.forConnection(connection, SHOP_CEILING, { bucketKey: 'shop-a' })('a');

      expect(getSpy).toHaveBeenCalledWith('shop-a', SHOP_CEILING);
    });

    it('should still let an explicit config win outright on the default bucket', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const getSpy = jest.spyOn(registry, 'get');
      const loose = { requestsPerMinute: 6000, maxConcurrent: 50 };

      await factory.forConnection(
        { id: 'conn-1', config: { rateLimit: loose } },
        SHOP_CEILING
      )('a');

      expect(getSpy).toHaveBeenCalledWith('conn-1', loose);
    });

    it('should keep a shared bucket alive when one of two connections using it is evicted', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const evictSpy = jest.spyOn(registry, 'evict');
      const options = { bucketKey: 'shop-a' };

      const first = factory.forConnection({ id: 'conn-1' }, SHOP_CEILING, options);
      await first('a');
      await factory.forConnection({ id: 'conn-2' }, SHOP_CEILING, options)('b');

      factory.evict('conn-1');

      expect(evictSpy).toHaveBeenCalledWith('conn-1');
      expect(evictSpy).not.toHaveBeenCalledWith('shop-a');
      expect(registry.getStatus('shop-a')).not.toBeNull();
      // The evicted connection's cached shared-bucket fetch is gone too.
      expect(factory.forConnection({ id: 'conn-1' }, SHOP_CEILING, options)).not.toBe(first);
    });

    it('should evict the shared bucket when the last connection using it is evicted', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
      const factory = new HttpTransportFactory({ registry, fetchImpl });
      const options = { bucketKey: 'shop-a' };

      await factory.forConnection({ id: 'conn-1' }, SHOP_CEILING, options)('a');
      await factory.forConnection({ id: 'conn-2' }, SHOP_CEILING, options)('b');

      factory.evict('conn-1');
      factory.evict('conn-2');

      expect(registry.getStatus('shop-a')).toBeNull();
    });
  });
});
