/**
 * An in-memory Shoper shop for the variant publisher specs: products, stock rows,
 * option groups, options and option values, answered the way the REST API answers
 * them (bare ids on create, page envelopes on lists, Shoper's own 404 envelope).
 * It records every call, so a spec can assert what was written and in which order.
 *
 * Only what the publisher calls is modelled. Behaviour the docs do not settle is
 * a switch (`keepOptionsOnInsert`, `refuse`), so a spec can show the publisher
 * fails safely when a live shop behaves differently.
 */
import { ShoperApiError } from '../../../../domain/exceptions/shoper-api.error';
import type { ShoperHttpClient } from '../../../http/shoper-http-client';

type Row = Record<string, unknown>;

export interface FakeCall {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly path: string;
  readonly body?: unknown;
}

const ID_KEYS: Record<string, string> = {
  products: 'product_id',
  'product-stocks': 'stock_id',
  'option-groups': 'group_id',
  options: 'option_id',
  'option-values': 'ovalue_id',
};

const NOT_FOUND = (): ShoperApiError => new ShoperApiError(404, 'invalid_request', 'Resource not found');

export class FakeShoperShop {
  readonly calls: FakeCall[] = [];
  readonly products = new Map<string, Row>();
  readonly stocks = new Map<string, Row>();
  readonly groups = new Map<string, Row>();
  readonly options = new Map<string, Row>();
  readonly values = new Map<string, Row>();
  /** Set to `false` to model a shop that drops `options` from a stock insert. */
  keepOptionsOnInsert = true;
  /** Paths (prefix match, by method) the shop refuses with a 400. */
  readonly refuse = new Map<string, ShoperApiError>();
  private nextId = 500;

  /** The client the publisher talks to. */
  client(): ShoperHttpClient {
    return {
      get: (path: string, query?: Record<string, unknown>) => this.handle('GET', path, undefined, query),
      post: (path: string, body: unknown) => this.handle('POST', path, body),
      put: (path: string, body: unknown) => this.handle('PUT', path, body),
      delete: (path: string) => this.handle('DELETE', path),
    } as unknown as ShoperHttpClient;
  }

  addGroup(name: string): string {
    const id = this.id();
    this.groups.set(id, { group_id: id, translations: { pl_PL: { name } } });
    return id;
  }

  addOption(groupId: string, name: string, extra: Row = {}): string {
    const id = this.id();
    this.options.set(id, {
      option_id: id,
      group_id: groupId,
      type: 'select',
      stock: '1',
      translations: { pl_PL: { name } },
      ...extra,
    });
    return id;
  }

  addValue(optionId: string, value: string): string {
    const id = this.id();
    this.values.set(id, { ovalue_id: id, option_id: optionId, translations: { pl_PL: { value } } });
    return id;
  }

  addProduct(row: Row = {}): string {
    const id = this.id();
    const baseStock = this.id();
    this.stocks.set(baseStock, { stock_id: baseStock, product_id: id, extended: '0', options: [], active: '1' });
    this.products.set(id, {
      product_id: id,
      group_id: '0',
      translations: { pl_PL: { name: 'P', active: '1' } },
      main_image: null,
      stock: { stock_id: baseStock },
      ...row,
    });
    return id;
  }

  addStock(productId: string, options: Record<string, string>, extra: Row = {}): string {
    const id = this.id();
    this.stocks.set(id, { stock_id: id, product_id: productId, extended: '1', options, active: '1', ...extra });
    return id;
  }

  writes(): FakeCall[] {
    return this.calls.filter((c) => c.method !== 'GET');
  }

  private id(): string {
    this.nextId += 1;
    return String(this.nextId);
  }

  private handle(
    method: FakeCall['method'],
    path: string,
    body?: unknown,
    query?: Record<string, unknown>,
  ): Promise<{ status: number; data: unknown }> {
    // A copy, so a later write to the stored record cannot change what this call sent.
    this.calls.push({ method, path, ...(body === undefined ? {} : { body: structuredClone(body) }) });
    for (const [key, error] of this.refuse) {
      const [refusedMethod, refusedPath] = key.split(' ');
      if (refusedMethod === method && path.startsWith(refusedPath)) {
        return Promise.reject(error);
      }
    }
    try {
      return Promise.resolve({ status: 200, data: this.route(method, path, body as Row, query ?? {}) });
    } catch (error) {
      return Promise.reject(error);
    }
  }

  private route(method: FakeCall['method'], path: string, body: Row, query: Record<string, unknown>): unknown {
    const [, resource, id] = path.split('/');
    if (resource === 'product-images' && method === 'POST' && id === undefined) {
      return this.insertImage(body);
    }
    const table = this.table(resource);
    if (id === undefined) {
      if (method === 'GET') {
        return this.list(resource, table, query);
      }
      if (method === 'POST') {
        return this.insert(resource, table, body);
      }
    }
    const row = table.get(String(id));
    if (row === undefined) {
      throw NOT_FOUND();
    }
    if (method === 'GET') {
      return resource === 'products' ? this.productView(row) : row;
    }
    if (method === 'PUT') {
      this.merge(row, body);
      return 1;
    }
    table.delete(String(id));
    return 1;
  }

  private table(resource: string): Map<string, Row> {
    switch (resource) {
      case 'products':
        return this.products;
      case 'product-stocks':
        return this.stocks;
      case 'option-groups':
        return this.groups;
      case 'options':
        return this.options;
      case 'option-values':
        return this.values;
      default:
        throw new Error(`fake shop: no resource ${resource}`);
    }
  }

  private list(resource: string, table: Map<string, Row>, query: Record<string, unknown>): Row {
    let rows = [...table.values()];
    if (resource === 'option-values' && query['filters[option_id]'] !== undefined) {
      rows = rows.filter((r) => String(r.option_id) === String(query['filters[option_id]']));
    }
    if (resource === 'product-stocks' && query['filters[product_id]'] !== undefined) {
      rows = rows.filter((r) => String(r.product_id) === String(query['filters[product_id]']));
    }
    const idKey = ID_KEYS[resource] ?? 'id';
    rows.sort((a, b) => Number(a[idKey]) - Number(b[idKey]));
    return { count: String(rows.length), pages: 1, page: 1, list: rows };
  }

  private insert(resource: string, table: Map<string, Row>, body: Row): string {
    const id = this.id();
    if (resource === 'products') {
      const baseStock = this.id();
      const stock = (body.stock as Row | undefined) ?? {};
      this.stocks.set(baseStock, { stock_id: baseStock, product_id: id, extended: '0', options: [], active: '1', ...stock });
      table.set(id, {
        product_id: id,
        main_image: null,
        ...structuredClone(body),
        group_id: String(body.group_id ?? '0'),
        stock: { stock_id: baseStock },
      });
      return id;
    }
    if (resource === 'product-stocks') {
      const options = this.keepOptionsOnInsert ? stringIds(body.options as Record<string, number>) : [];
      table.set(id, { ...body, stock_id: id, product_id: String(body.product_id), active: '0', options });
      return id;
    }
    if (resource === 'options') {
      table.set(id, {
        option_id: id,
        group_id: String(body.group_id),
        type: body.type,
        stock: body.stock === true ? '1' : '0',
        translations: body.translations,
      });
      return id;
    }
    if (resource === 'option-values') {
      table.set(id, { ovalue_id: id, option_id: String(body.option_id), translations: body.translations });
      return id;
    }
    table.set(id, { group_id: id, ...body });
    return id;
  }

  /** Shoper fetches the image by its url; the first image of a product becomes its main image. */
  private insertImage(body: Row): string {
    const product = this.products.get(String(body.product_id));
    if (product === undefined) {
      throw NOT_FOUND();
    }
    const id = this.id();
    if (product.main_image === null || product.main_image === undefined) {
      product.main_image = { gfx_id: id };
    }
    return id;
  }

  private merge(row: Row, body: Row): void {
    for (const [key, value] of Object.entries(body ?? {})) {
      if (key === 'translations' && typeof value === 'object' && value !== null) {
        const current = (row.translations as Record<string, Row> | undefined) ?? {};
        for (const [lang, fields] of Object.entries(value as Record<string, Row>)) {
          current[lang] = { ...(current[lang] ?? {}), ...fields };
        }
        row.translations = current;
      } else if (key === 'options' && typeof value === 'object' && value !== null && !Array.isArray(value)) {
        row.options = stringIds(value as Record<string, number>);
      } else if (key === 'group_id') {
        row.group_id = String(value);
      } else {
        row[key] = value;
      }
    }
  }

  private productView(row: Row): Row {
    const ownStocks = [...this.stocks.values()]
      .filter((s) => String(s.product_id) === String(row.product_id) && s.extended === '1')
      .map((s) => Number(s.stock_id));
    return { ...row, options: ownStocks };
  }
}

function stringIds(options: Record<string, number> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(options ?? {}).map(([o, v]) => [o, String(v)]));
}
