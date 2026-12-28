/**
 * Fake Shoper Shop
 *
 * An in-memory Shoper REST API placed under `globalThis.fetch`, holding just
 * enough state for an order create: users, orders and order lines. Requests to
 * any other host are refused, so a spec never reaches the real network.
 *
 * `throttleNext` makes the shop answer the next matching request the way a live
 * shop does (measured, see `SHOPER_DEFAULT_RATE_LIMIT`): `429`, an HTML page and
 * no `Retry-After`.
 *
 * @module apps/worker/test/integration/helpers
 */
interface FakeShoperOrder {
  order_id: number;
  notes_priv: string;
  status_id: number;
}

interface FakeShoperOrderLine {
  order_id: number;
  stock_id: number;
  quantity: number;
}

const API_PREFIX = '/webapi/rest';

export class FakeShoperShop {
  /** Every request that reached the shop, as `METHOD /path`. */
  readonly requests: string[] = [];
  orders: FakeShoperOrder[] = [];
  lines: FakeShoperOrderLine[] = [];

  private nextId = 100;
  private throttled: string | null = null;
  private originalFetch: typeof globalThis.fetch | null = null;

  constructor(readonly host: string) {}

  install(): void {
    this.originalFetch = globalThis.fetch;
    globalThis.fetch = (input, init): Promise<Response> =>
      Promise.resolve().then(() => this.handle(input, init));
  }

  uninstall(): void {
    if (this.originalFetch) {
      globalThis.fetch = this.originalFetch;
      this.originalFetch = null;
    }
  }

  /** Answer the next `METHOD /path` with `429`; without an argument, the next request of any kind. */
  throttleNext(request = '*'): void {
    this.throttled = request;
  }

  countRequests(request: string): number {
    return this.requests.filter((seen) => seen === request).length;
  }

  private handle(input: RequestInfo | URL, init?: RequestInit): Response {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host !== this.host) {
      throw new Error(`Unexpected outbound request to ${url.host}`);
    }
    const path = url.pathname.slice(API_PREFIX.length);
    const request = `${init?.method ?? 'GET'} ${path}`;
    this.requests.push(request);

    if (this.throttled === '*' || this.throttled === request) {
      this.throttled = null;
      return new Response('<html><body><h1>429 Too Many Requests</h1></body></html>', {
        status: 429,
        headers: { 'Content-Type': 'text/html' },
      });
    }
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    return this.answer(request, url.searchParams, body);
  }

  private answer(request: string, query: URLSearchParams, body: Record<string, unknown>): Response {
    switch (request) {
      case 'GET /application-config':
        return json({
          default_language_name: 'pl_PL',
          default_currency_name: 'PLN',
          locale_default_weight: 'KILOGRAM',
          locale_timezone: 'Europe/Warsaw',
          warehouses_enabled: false,
          shopping_update_stock_on_buy: '1',
        });
      case 'GET /taxes':
        return page([{ tax_id: '1', name: '23%', value: '23' }]);
      case 'GET /currencies':
        return page([{ currency_id: '1', name: 'PLN' }]);
      case 'GET /shippings/8':
        return json({ shipping_id: '8', tax_id: '1' });
      case 'POST /users':
        return json(this.nextId++);
      case 'GET /orders': {
        const marker = query.get('filters[notes_priv]');
        return page(this.orders.filter((order) => order.notes_priv === marker));
      }
      case 'POST /orders': {
        const order = {
          order_id: this.nextId++,
          notes_priv: String(body.notes_priv),
          status_id: Number(body.status_id),
        };
        this.orders.push(order);
        return json(order.order_id);
      }
      case 'GET /order-products': {
        const orderId = Number(query.get('filters[order_id]'));
        return page(this.lines.filter((line) => line.order_id === orderId));
      }
      case 'POST /order-products':
        this.lines.push({
          order_id: Number(body.order_id),
          stock_id: Number(body.stock_id),
          quantity: Number(body.quantity),
        });
        return json(this.nextId++);
    }

    const deleted = /^DELETE \/orders\/(\d+)$/.exec(request);
    if (deleted) {
      const orderId = Number(deleted[1]);
      this.orders = this.orders.filter((order) => order.order_id !== orderId);
      this.lines = this.lines.filter((line) => line.order_id !== orderId);
      return json(1);
    }
    throw new Error(`The fake Shoper shop does not serve ${request}`);
  }
}

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function page(list: readonly unknown[]): Response {
  return json({ count: String(list.length), pages: 1, page: 1, list });
}
