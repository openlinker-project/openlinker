/**
 * Product image proxy - load on the shop (#4612)
 *
 * Runs the proxy against a real local HTTP server through the real transport
 * factory (in-memory registry), so the assertions are about requests that
 * reached the shop, not about calls on a mock.
 *
 * @module apps/api/src/products/application/services
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { IProductsService, Product } from '@openlinker/core/products';
import { HttpTransportFactory } from '@openlinker/shared/http';
import { createRateLimiterRegistry } from '@openlinker/shared/rate-limit';
import { ProductImageProxyService } from './product-image-proxy.service';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

interface ShopAnswer {
  status: number;
  headers?: Record<string, string>;
  afterMs?: number;
}

/** Runs the proxy's own time limits `factor` times faster. */
const speedUpTimeouts = (factor: number): void => {
  jest.spyOn(AbortSignal, 'timeout').mockImplementation((ms): AbortSignal => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms / factor).unref();
    return controller.signal;
  });
};

describe('ProductImageProxyService load on the shop', () => {
  let shop: Server;
  let origin: string;
  let hits: { path: string; at: number }[];
  let respond: (path: string) => ShopAnswer;
  let service: ProductImageProxyService;
  const env = { ...process.env };

  const createService = (perMinute: number): ProductImageProxyService => {
    process.env.OL_PRODUCT_IMAGE_FETCH_PER_MINUTE = String(perMinute);
    const products = {
      getProduct: (id: string) =>
        Promise.resolve({ id, images: [`${origin}/${id}.jpg`] } as unknown as Product),
    } as unknown as IProductsService;
    return new ProductImageProxyService(
      products,
      new HttpTransportFactory({ registry: createRateLimiterRegistry() })
    );
  };

  beforeEach(async () => {
    hits = [];
    respond = (): ShopAnswer => ({ status: 200, headers: { 'content-type': 'image/jpeg' } });
    shop = createServer((req, res) => {
      const path = req.url ?? '';
      hits.push({ path, at: Date.now() });
      const { status, headers, afterMs = 0 } = respond(path);
      setTimeout(() => {
        res.writeHead(status, headers).end(status === 200 ? JPEG : undefined);
      }, afterMs);
    });
    await new Promise<void>((resolve) => shop.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${String((shop.address() as AddressInfo).port)}`;
    // 200 ms between requests.
    service = createService(300);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    process.env = { ...env };
    shop.closeAllConnections();
    await new Promise((resolve) => shop.close(resolve));
  });

  it('should space requests to one shop when a page of thumbnails is asked for at once', async () => {
    // Measured from the call: a slow connection can only make a hit later.
    const startedAt = Date.now();
    const results = await Promise.all(
      ['a', 'b', 'c', 'd', 'e'].map((id) => service.getImage(id, 0))
    );

    expect(results.every((result) => result.kind === 'image')).toBe(true);
    expect(hits).toHaveLength(5);
    expect(hits[4].at - startedAt).toBeGreaterThanOrEqual(790);
  });

  it('should not contact the shop again when a picture was already fetched', async () => {
    await service.getImage('a', 0);
    const again = await service.getImage('a', 0);

    expect(again).toEqual({ kind: 'image', image: { bytes: JPEG, contentType: 'image/jpeg' } });
    expect(hits).toHaveLength(1);
  });

  it('should send one request when the same picture is asked for concurrently', async () => {
    await Promise.all([service.getImage('a', 0), service.getImage('a', 0)]);

    expect(hits).toHaveLength(1);
  });

  it('should pace a redirect hop as well', async () => {
    respond = (path): ShopAnswer =>
      path === '/a.jpg'
        ? { status: 302, headers: { location: '/real.jpg' } }
        : { status: 200, headers: { 'content-type': 'image/jpeg' } };

    const startedAt = Date.now();
    const result = await service.getImage('a', 0);

    expect(result.kind).toBe('image');
    expect(hits.map((hit) => hit.path)).toEqual(['/a.jpg', '/real.jpg']);
    expect(hits[1].at - startedAt).toBeGreaterThanOrEqual(190);
  });

  it('should stop contacting the shop when it answered 429 with Retry-After', async () => {
    speedUpTimeouts(40);
    respond = (): ShopAnswer => ({ status: 429, headers: { 'retry-after': '60' } });

    const throttled = await service.getImage('a', 0);
    const paused = await service.getImage('b', 0);

    expect(throttled).toEqual({ kind: 'failure', reason: 'not-ready' });
    expect(paused).toEqual({ kind: 'failure', reason: 'not-ready' });
    expect(hits).toHaveLength(1);
  });

  it('should give up at one shared time limit when every redirect hop is slow', async () => {
    // The 16 s limit becomes 800 ms, so one 500 ms hop fits and two do not.
    speedUpTimeouts(20);
    service = createService(60_000);
    respond = (path): ShopAnswer =>
      path === '/a.jpg'
        ? { status: 302, headers: { location: '/real.jpg' }, afterMs: 500 }
        : { status: 200, headers: { 'content-type': 'image/jpeg' }, afterMs: 500 };

    const result = await service.getImage('a', 0);

    expect(result).toEqual({ kind: 'failure', reason: 'upstream-unavailable' });
    expect(hits.map((hit) => hit.path)).toEqual(['/a.jpg', '/real.jpg']);
  });

  it('should not cache a failure', async () => {
    respond = (): ShopAnswer => ({ status: 500 });
    await expect(service.getImage('a', 0)).resolves.toEqual({
      kind: 'failure',
      reason: 'upstream-unavailable',
    });

    respond = (): ShopAnswer => ({ status: 200, headers: { 'content-type': 'image/jpeg' } });
    await expect(service.getImage('a', 0)).resolves.toMatchObject({ kind: 'image' });
    expect(hits).toHaveLength(2);
  });
});
