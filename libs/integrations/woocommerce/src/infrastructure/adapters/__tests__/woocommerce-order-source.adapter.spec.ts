/**
 * @module libs/integrations/woocommerce/src/infrastructure/adapters/__tests__
 */
import { WooCommerceOrderSourceAdapter } from '../woocommerce-order-source.adapter';
import { WooCommerceHttpResponseException } from '../../http/woocommerce-http-response.exception';
import { WooCommerceResourceNotFoundException } from '../../../domain/exceptions/woocommerce-resource-not-found.exception';
import type { IWooCommerceHttpClient } from '../../http/woocommerce-http-client.interface';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { checkPaymentFactsConsistency, OrderSyncStartUnavailableError } from '@openlinker/core/orders';
import type { WooCommerceOrder } from '../order-source/woocommerce-order.types';

const makeConnection = (overrides: Partial<Connection> = {}): Connection =>
  ({
    id: 'conn-wc-1',
    platformType: 'woocommerce',
    name: 'Test WC',
    status: 'active',
    config: { siteUrl: 'https://myshop.example.com' },
    credentialsRef: 'cred-ref-001',
    enabledCapabilities: ['OrderSource'],
    adapterKey: 'woocommerce.restapi.v3',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }) as unknown as Connection;

const makeOrder = (overrides: Partial<WooCommerceOrder> = {}): WooCommerceOrder => ({
  id: 1,
  number: '1001',
  status: 'pending',
  date_created: '2024-01-15T10:00:00',
  date_created_gmt: '2024-01-15T10:00:00',
  date_modified: '2024-01-15T10:00:00',
  date_modified_gmt: '2024-01-15T10:00:00',
  customer_id: 5,
  billing: {
    first_name: 'John',
    last_name: 'Doe',
    company: '',
    address_1: '123 Main St',
    address_2: '',
    city: 'Warsaw',
    state: 'MZ',
    postcode: '00-001',
    country: 'PL',
    email: 'john@example.com',
    phone: '+48123456789',
  },
  shipping: {
    first_name: 'John',
    last_name: 'Doe',
    company: '',
    address_1: '123 Main St',
    address_2: '',
    city: 'Warsaw',
    state: 'MZ',
    postcode: '00-001',
    country: 'PL',
  },
  line_items: [
    {
      id: 10,
      name: 'Product A',
      product_id: 100,
      variation_id: 0,
      quantity: 2,
      sku: 'SKU-A',
      price: '49.99',
      subtotal: '99.98',
      total: '99.98',
      image: null,
    },
  ],
  shipping_lines: [
    { id: 1, method_id: 'flat_rate', method_title: 'Flat Rate', total: '5.00' },
  ],
  total: '109.98',
  total_tax: '5.00',
  shipping_total: '5.00',
  fee_lines: [],
  currency: 'PLN',
  ...overrides,
});

function makeHttpClient(impl: Partial<IWooCommerceHttpClient> = {}): jest.Mocked<IWooCommerceHttpClient> {
  return {
    get: jest.fn(),
    ...impl,
  } as unknown as jest.Mocked<IWooCommerceHttpClient>;
}

describe('WooCommerceOrderSourceAdapter', () => {
  describe('headCursor (#4228)', () => {
    it('should return the newest order modification time minus the safety margin', async () => {
      const get = jest.fn().mockResolvedValue([
        { id: 5, date_modified_gmt: '2024-06-01T10:00:10', date_modified: '2024-06-01T12:00:10' },
      ]);
      const adapter = new WooCommerceOrderSourceAdapter(makeHttpClient({ get }), makeConnection());

      await expect(adapter.headCursor()).resolves.toBe('2024-06-01T10:00:08.000Z');
      expect(get).toHaveBeenCalledWith('/wp-json/wc/v3/orders', {
        per_page: 1,
        orderby: 'modified',
        order: 'desc',
      });
    });

    it('should return null when the shop has no orders', async () => {
      const get = jest.fn().mockResolvedValue([]);
      const adapter = new WooCommerceOrderSourceAdapter(makeHttpClient({ get }), makeConnection());

      await expect(adapter.headCursor()).resolves.toBeNull();
    });

    it('should seed at the real head and ignore initialSyncFrom when the operator chose from now', async () => {
      const get = jest.fn().mockResolvedValue([
        { id: 5, date_modified_gmt: '2024-06-01T10:00:10', date_modified: '2024-06-01T12:00:10' },
      ]);
      const conn = makeConnection({
        config: { siteUrl: 'https://myshop.example.com', orders: { initialSyncFrom: '2024-01-01' } },
      });
      const adapter = new WooCommerceOrderSourceAdapter(makeHttpClient({ get }), conn);

      await expect(adapter.headCursor()).resolves.toBe('2024-06-01T10:00:08.000Z');
      expect(get).toHaveBeenCalledTimes(1);
    });

    it('should throw when the newest order has no readable modification time', async () => {
      const get = jest.fn().mockResolvedValue([{ id: 5 }]);
      const adapter = new WooCommerceOrderSourceAdapter(makeHttpClient({ get }), makeConnection());

      await expect(adapter.headCursor()).rejects.toThrow('readable');
    });
  });

  describe('cursorForDate (#4228)', () => {
    it('should read an instant without a timezone as UTC', async () => {
      const adapter = new WooCommerceOrderSourceAdapter(makeHttpClient({ get: jest.fn() }), makeConnection());

      await expect(adapter.cursorForDate('2026-05-01T10:00:00')).resolves.toBe('2026-05-01T10:00:00.000Z');
    });

    it('should return midnight GMT of a bare date without reading orders', async () => {
      const get = jest.fn();
      const adapter = new WooCommerceOrderSourceAdapter(makeHttpClient({ get }), makeConnection());

      await expect(adapter.cursorForDate('2026-10-01')).resolves.toBe('2026-10-01T00:00:00.000Z');
      expect(get).not.toHaveBeenCalled();
    });

    it('should normalise a full instant to GMT', async () => {
      const adapter = new WooCommerceOrderSourceAdapter(makeHttpClient(), makeConnection());

      await expect(adapter.cursorForDate('2026-10-01T10:00:00+02:00')).resolves.toBe(
        '2026-10-01T08:00:00.000Z'
      );
    });

    it('should let the explicit choice win over the configured initialSyncFrom', async () => {
      const conn = makeConnection({
        config: { siteUrl: 'https://myshop.example.com', orders: { initialSyncFrom: '2024-01-01' } },
      });
      const adapter = new WooCommerceOrderSourceAdapter(makeHttpClient(), conn);

      await expect(adapter.cursorForDate('2026-10-01')).resolves.toBe('2026-10-01T00:00:00.000Z');
    });

    it('should throw on an unreadable date', async () => {
      const adapter = new WooCommerceOrderSourceAdapter(makeHttpClient(), makeConnection());

      const failure = adapter.cursorForDate('soon');
      await expect(failure).rejects.toBeInstanceOf(OrderSyncStartUnavailableError);
      await expect(failure).rejects.toThrow('expected an ISO date');
    });

    it('should refuse a day that is not on the calendar', async () => {
      const adapter = new WooCommerceOrderSourceAdapter(makeHttpClient(), makeConnection());

      await expect(adapter.cursorForDate('2026-02-30')).rejects.toBeInstanceOf(OrderSyncStartUnavailableError);
      await expect(adapter.cursorForDate('2026-13-45')).rejects.toBeInstanceOf(OrderSyncStartUnavailableError);
    });
  });

  describe('listOrderFeed', () => {
    it('should not include modified_after when fromCursor is null and no initialSyncFrom', async () => {
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue([]) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

      const [, params] = (httpClient.get as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
      expect(params).not.toHaveProperty('modified_after');
      expect(params).not.toHaveProperty('dates_are_gmt');
    });

    it('should use initialSyncFrom when fromCursor is null and config has it', async () => {
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue([]) });
      const conn = makeConnection({
        config: { siteUrl: 'https://myshop.example.com', orders: { initialSyncFrom: '2024-01-01' } },
      } as Partial<Connection>);
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, conn);

      await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

      const [, params] = (httpClient.get as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
      expect(params.modified_after).toBe(new Date('2024-01-01').toISOString());
      // GMT watermark must be tagged so WC interprets it in UTC, not site-local.
      expect(params.dates_are_gmt).toBe(true);
    });

    it('should pass fromCursor as modified_after when set', async () => {
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue([]) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());
      const cursor = '2024-06-01T12:00:00Z';

      await adapter.listOrderFeed({ fromCursor: cursor, limit: 50 });

      const [, params] = (httpClient.get as jest.Mock).mock.calls[0] as [string, Record<string, unknown>];
      expect(params.modified_after).toBe(cursor);
      // The cursor is a GMT timestamp; WC must interpret modified_after in UTC.
      expect(params.dates_are_gmt).toBe(true);
    });

    it('should return empty items and preserve fromCursor on empty response', async () => {
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue([]) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());
      const cursor = '2024-06-01T12:00:00Z';

      const result = await adapter.listOrderFeed({ fromCursor: cursor, limit: 10 });

      expect(result.items).toHaveLength(0);
      expect(result.nextCursor).toBe(cursor);
    });

    it('should return null nextCursor when fromCursor was null and response is empty', async () => {
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue([]) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

      expect(result.nextCursor).toBeNull();
    });

    it('should step the cursor one second back when a full page ends in orders sharing one modified second', async () => {
      const orders = [
        makeOrder({ id: 1, date_modified_gmt: '2024-01-15T10:00:00', date_created_gmt: '2024-01-15T10:00:00' }),
        makeOrder({ id: 2, date_modified_gmt: '2024-01-15T12:00:00', date_created_gmt: '2024-01-15T10:00:00' }),
        makeOrder({ id: 3, date_modified_gmt: '2024-01-15T12:00:00', date_created_gmt: '2024-01-15T10:00:00' }),
      ];
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(orders) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.listOrderFeed({ fromCursor: null, limit: 3 });

      expect(result.nextCursor).toBe('2024-01-15T11:59:59Z');
    });

    it('should keep the cursor at the shared second when the page is not full', async () => {
      const orders = [
        makeOrder({ id: 2, date_modified_gmt: '2024-01-15T12:00:00', date_created_gmt: '2024-01-15T10:00:00' }),
        makeOrder({ id: 3, date_modified_gmt: '2024-01-15T12:00:00', date_created_gmt: '2024-01-15T10:00:00' }),
      ];
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(orders) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

      expect(result.nextCursor).toBe('2024-01-15T12:00:00Z');
    });

    it('should advance cursor to max date_modified_gmt across all orders before filtering', async () => {
      const orders = [
        makeOrder({ id: 1, status: 'pending', date_modified_gmt: '2024-01-15T10:00:00', date_created_gmt: '2024-01-15T10:00:00' }),
        makeOrder({ id: 2, status: 'completed', date_modified_gmt: '2024-01-15T12:00:00', date_created_gmt: '2024-01-10T08:00:00' }),
      ];
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(orders) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      // Only request 'created' events - order 2 (updated) would be filtered
      const result = await adapter.listOrderFeed({
        fromCursor: null,
        limit: 10,
        eventTypes: ['created'],
      });

      // Cursor must be max across ALL orders, not just filtered ones
      expect(result.nextCursor).toBe('2024-01-15T12:00:00Z');
      expect(result.items).toHaveLength(1);
      expect(result.items[0].externalOrderId).toBe('1');
    });

    it('should map terminal cancelled/refunded status to cancelled event type', async () => {
      for (const status of ['cancelled', 'refunded']) {
        const httpClient = makeHttpClient({
          get: jest.fn().mockResolvedValue([makeOrder({ id: 1, status, date_modified_gmt: '2024-01-15T11:00:00', date_created_gmt: '2024-01-10T08:00:00' })]),
        });
        const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());
        const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });
        expect(result.items[0].eventType).toBe('cancelled');
      }
    });

    it('should map a refund of an already completed order to updated, never a cancellation (#4624)', async () => {
      const httpClient = makeHttpClient({
        get: jest.fn().mockResolvedValue([
          makeOrder({
            id: 16,
            status: 'refunded',
            date_completed_gmt: '2024-01-12T09:00:00',
            date_modified_gmt: '2024-01-15T11:00:00',
            date_created_gmt: '2024-01-10T08:00:00',
          }),
        ]),
      });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());
      const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });
      expect(result.items[0].eventType).toBe('updated');
    });

    it('should map recoverable failed payment status to updated, not cancelled', async () => {
      // WC `failed` is a recoverable payment failure - mapping it to cancelled
      // would wrongly cancel the destination order on a transient payment hiccup.
      const httpClient = makeHttpClient({
        get: jest.fn().mockResolvedValue([
          makeOrder({ id: 1, status: 'failed', date_modified_gmt: '2024-01-15T11:00:00', date_created_gmt: '2024-01-10T08:00:00' }),
        ]),
      });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());
      const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });
      expect(result.items[0].eventType).toBe('updated');
    });

    it('should map processing status to paid even when order is new', async () => {
      const httpClient = makeHttpClient({
        get: jest.fn().mockResolvedValue([
          makeOrder({ id: 1, status: 'processing', date_modified_gmt: '2024-01-15T10:00:00', date_created_gmt: '2024-01-15T10:00:00' }),
        ]),
      });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

      expect(result.items[0].eventType).toBe('paid');
    });

    it('should map new pending order to created event type', async () => {
      const httpClient = makeHttpClient({
        get: jest.fn().mockResolvedValue([
          makeOrder({ id: 1, status: 'pending', date_modified_gmt: '2024-01-15T10:00:00', date_created_gmt: '2024-01-15T10:00:00' }),
        ]),
      });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

      expect(result.items[0].eventType).toBe('created');
    });

    it('should map existing completed order to updated event type', async () => {
      const httpClient = makeHttpClient({
        get: jest.fn().mockResolvedValue([
          makeOrder({ id: 1, status: 'completed', date_modified_gmt: '2024-01-15T12:00:00', date_created_gmt: '2024-01-10T08:00:00' }),
        ]),
      });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

      expect(result.items[0].eventType).toBe('updated');
    });

    it('should produce distinct eventKeys for two modifications without a status change', async () => {
      const order = (modifiedGmt: string): WooCommerceOrder =>
        makeOrder({
          id: 1,
          status: 'completed',
          date_modified_gmt: modifiedGmt,
          date_created_gmt: '2024-01-10T08:00:00',
        });
      const httpClient = makeHttpClient({
        get: jest
          .fn()
          .mockResolvedValueOnce([order('2024-01-15T12:00:00')])
          .mockResolvedValueOnce([order('2024-01-15T13:00:00')]),
      });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const first = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });
      const second = await adapter.listOrderFeed({ fromCursor: first.nextCursor, limit: 10 });

      expect(first.items[0].eventKey).toBe('1:completed:2024-01-15T12:00:00Z');
      expect(second.items[0].eventKey).toBe('1:completed:2024-01-15T13:00:00Z');
      expect(first.items[0].eventKey).not.toBe(second.items[0].eventKey);
    });
  });

  describe('getOrder', () => {
    it('should leave billingAddress.taxId undefined when meta_data carries no known VAT key (#2822)', async () => {
      const order = makeOrder({ meta_data: [{ key: 'some_other_meta', value: 'x' }] });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.billingAddress?.taxId).toBeUndefined();
    });

    it('should leave billingAddress.taxId undefined when meta_data is absent entirely (#2822)', async () => {
      const order = makeOrder({ meta_data: undefined });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.billingAddress?.taxId).toBeUndefined();
    });

    it('should read the buyer tax id from the Aelia "VAT Number" meta key (#2822)', async () => {
      const order = makeOrder({ meta_data: [{ key: 'VAT Number', value: 'PL5252674798' }] });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.billingAddress?.taxId).toBe('PL5252674798');
    });

    it('should read the buyer tax id from the _billing_eu_vat_number meta key (#2822)', async () => {
      const order = makeOrder({
        meta_data: [{ key: '_billing_eu_vat_number', value: 'PL5252674798' }],
      });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.billingAddress?.taxId).toBe('PL5252674798');
    });

    it('should read the buyer tax id from the _vat_number meta key (#2822)', async () => {
      const order = makeOrder({ meta_data: [{ key: '_vat_number', value: 'PL5252674798' }] });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.billingAddress?.taxId).toBe('PL5252674798');
    });

    it('should skip a blank VAT meta value rather than reporting an empty tax id (#2822)', async () => {
      const order = makeOrder({ meta_data: [{ key: 'VAT Number', value: '' }] });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.billingAddress?.taxId).toBeUndefined();
    });

    it('should read as unknown, not throw, when a plugin writes a non-string value under an allowlisted VAT key (#2824 review)', async () => {
      // WC REST `meta_data[].value` is arbitrary JSON - a plugin storing an
      // array/object under an allowlisted key must not fail the whole order
      // ingestion; the field must read as unknown (undefined), the same as
      // an unlisted plugin key.
      const order = makeOrder({
        meta_data: [{ key: 'VAT Number', value: { formatted: 'PL5252674798' } }],
      });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.billingAddress?.taxId).toBeUndefined();
    });

    it('should map placedAt from date_created_gmt, identical to createdAt (#2097)', async () => {
      const order = makeOrder({
        date_created_gmt: '2024-01-15T10:00:00',
        date_created: '2024-01-15T12:00:00',
      });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.placedAt).toBe('2024-01-15T10:00:00Z');
      expect(result.placedAt).toBe(result.createdAt);
    });

    it('should fall back to date_created for placedAt when date_created_gmt is absent (#2097)', async () => {
      const order = makeOrder({
        date_created_gmt: '',
        date_created: '2024-01-15T12:00:00',
      });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.placedAt).toBe('2024-01-15T12:00:00Z');
      expect(result.placedAt).toBe(result.createdAt);
    });

    it('should leave placedAt undefined (not the epoch sentinel) when both date fields are absent (#2114)', async () => {
      const order = makeOrder({
        date_created_gmt: '',
        date_created: '',
      });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.placedAt).toBeUndefined();
      // createdAt keeps normGmt's epoch sentinel - only placedAt (which feeds
      // invoicing's saleDate) must fail to empty rather than to 1970-01-01.
      expect(result.createdAt).toBe(new Date(0).toISOString());
    });

    it('should map variation_id > 0 to variant product ref', async () => {
      const order = makeOrder({
        line_items: [
          { id: 10, name: 'Variant Product', product_id: 100, variation_id: 55, quantity: 1, sku: 'VAR-A', price: '29.99', subtotal: '29.99', total: '29.99', image: null },
        ],
      });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.items[0].productRef).toEqual({ type: 'variant', externalId: '55' });
    });

    it.each([
      ['a text', '  Ring twice ', 'Ring twice'],
      ['the empty string core sends for none', '', null],
      ['an HTML-escaped text with a line break (N-26)', 'Tom &amp; Jerry<br>door 5', 'Tom & Jerry\ndoor 5'],
    ])('should report the buyer note from customer_note: %s (#3538)', async (_label, note, expected) => {
      const order = makeOrder({ customer_note: note });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.buyerNote).toBe(expected);
    });

    it('should leave the buyer note unknown when the payload omits customer_note (#3538)', async () => {
      const order = makeOrder({});
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.buyerNote).toBeUndefined();
      expect('buyerNote' in result).toBe(false);
    });

    it.each([
      ['cod', 'processing', 'cash_on_delivery', 'cod', { amount: '109.98', currency: 'PLN' }],
      ['cod', 'on-hold', 'cash_on_delivery', 'cod', { amount: '109.98', currency: 'PLN' }],
      ['bacs', 'on-hold', 'bank_transfer', undefined, undefined],
      ['przelewy24', 'processing', 'unknown', 'paid', undefined],
      [undefined, 'processing', 'unknown', 'paid', undefined],
      ['cod', 'cancelled', 'cash_on_delivery', undefined, undefined],
    ])(
      'should report method, status and COD amount together for gateway %s in status %s (#3294)',
      async (payment_method, status, expectedMethod, expectedStatus, expectedCod) => {
        const order = makeOrder({ status, payment_method });
        const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
        const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

        const result = await adapter.getOrder({ externalOrderId: '1' });

        expect(result.paymentMethod).toBe(expectedMethod);
        expect(result.paymentStatus).toBe(expectedStatus);
        // The collect amount is the gross `total` (tax and fees included), and
        // exists only while the order is reported cod. Everything else - paid,
        // unreported, dead - must carry none, or a label would pre-fill it.
        expect(result.codToCollect).toEqual(expectedCod);
        // The core-COD order is the one that used to read as paid and lose its
        // COD amount on the label; the facts must never disagree again.
        expect(checkPaymentFactsConsistency(result)).toEqual([]);
      },
    );

    describe('operator payment-method map (#3774)', () => {
      const adapterWithMap = (
        order: WooCommerceOrder,
        map: Record<string, string> | undefined
      ): WooCommerceOrderSourceAdapter =>
        new WooCommerceOrderSourceAdapter(
          makeHttpClient({ get: jest.fn().mockResolvedValue(order) }),
          makeConnection({
            config: {
              siteUrl: 'https://myshop.example.com',
              ...(map === undefined ? {} : { paymentMethodMap: map }),
            },
          })
        );

      it('should report the gateway id verbatim as the source payment method', async () => {
        const result = await adapterWithMap(
          makeOrder({ payment_method: 'Przelewy24' }),
          undefined
        ).getOrder({ externalOrderId: '1' });

        expect(result.sourcePaymentMethod).toBe('Przelewy24');
        expect(result.paymentMethod).toBe('unknown');
      });

      it('should omit the source payment method when the payload carries no gateway id', async () => {
        const result = await adapterWithMap(makeOrder({ payment_method: undefined }), {
          przelewy24: 'online',
        }).getOrder({ externalOrderId: '1' });

        expect(result).not.toHaveProperty('sourcePaymentMethod');
        expect(result.paymentMethod).toBe('unknown');
      });

      it('should fill an unknown gateway from the operator map, case-insensitively', async () => {
        const result = await adapterWithMap(
          makeOrder({ status: 'processing', payment_method: 'Przelewy24' }),
          { przelewy24: 'online' }
        ).getOrder({ externalOrderId: '1' });

        expect(result.paymentMethod).toBe('online');
        expect(result.paymentStatus).toBe('paid');
        expect(result).not.toHaveProperty('codToCollect');
        expect(checkPaymentFactsConsistency(result)).toEqual([]);
      });

      it('should give a gateway mapped to cash on delivery the COD status and the gross total', async () => {
        // `processing` is exactly the status a core COD order is created in, and
        // used to read as `paid`; a mapped gateway must not repeat that.
        const result = await adapterWithMap(
          makeOrder({ status: 'processing', payment_method: 'pobranie_plus' }),
          { pobranie_plus: 'cash_on_delivery' }
        ).getOrder({ externalOrderId: '1' });

        expect(result.paymentMethod).toBe('cash_on_delivery');
        expect(result.paymentStatus).toBe('cod');
        expect(result.codToCollect).toEqual({
          amount: expect.any(String),
          currency: expect.any(String),
        });
        expect(checkPaymentFactsConsistency(result)).toEqual([]);
      });

      it('should never override a gateway WooCommerce itself defines', async () => {
        const result = await adapterWithMap(
          makeOrder({ status: 'processing', payment_method: 'cod' }),
          { cod: 'online' }
        ).getOrder({ externalOrderId: '1' });

        expect(result.paymentMethod).toBe('cash_on_delivery');
        expect(result.paymentStatus).toBe('cod');
      });

      it('should classify only the gateways WooCommerce defines for the discovery read', () => {
        const adapter = adapterWithMap(makeOrder(), undefined);

        expect(adapter.classifyPlatformPaymentMethod('cod')).toBe('cash_on_delivery');
        expect(adapter.classifyPlatformPaymentMethod(' BACS ')).toBe('bank_transfer');
        expect(adapter.classifyPlatformPaymentMethod('przelewy24')).toBe('unknown');
      });
    });

    it('should map shipping.methodName from the shipping line method_title so the delivery-method label populates (#1776)', async () => {
      const order = makeOrder({
        shipping_lines: [{ id: 1, method_id: 'flat_rate', method_title: 'Flat Rate', total: '5.00' }],
      });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.shipping).toEqual({ methodId: 'flat_rate', methodName: 'Flat Rate' });
    });

    it('should leave shipping absent when the order carries no shipping line (#1776)', async () => {
      const order = makeOrder({ shipping_lines: [] });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.shipping).toBeUndefined();
    });

    it('should not map a per-order dispatch deadline - WooCommerce exposes none, ship-by stays blank (#1776)', async () => {
      const order = makeOrder({});
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.dispatchTime).toBeUndefined();
    });

    it('should map product_id > 0 with variation_id = 0 to product ref', async () => {
      const order = makeOrder({
        line_items: [
          { id: 10, name: 'Simple Product', product_id: 100, variation_id: 0, quantity: 1, sku: 'SKU-A', price: '29.99', subtotal: '29.99', total: '29.99', image: null },
        ],
      });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.items[0].productRef).toEqual({ type: 'product', externalId: '100' });
    });

    it('should fall back to sku when product_id = 0 and variation_id = 0', async () => {
      const order = makeOrder({
        line_items: [
          { id: 10, name: 'Manual Item', product_id: 0, variation_id: 0, quantity: 1, sku: 'SKU-X', price: '10.00', subtotal: '10.00', total: '10.00', image: null },
        ],
      });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.items[0].productRef).toEqual({ type: 'sku', externalId: 'SKU-X' });
    });

    it('should fall back to item id as sku when product_id = 0, variation_id = 0, and sku is absent', async () => {
      const order = makeOrder({
        line_items: [
          { id: 42, name: 'Unknown Item', product_id: 0, variation_id: 0, quantity: 1, sku: '', price: '5.00', subtotal: '5.00', total: '5.00', image: null },
        ],
      });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.items[0].productRef).toEqual({ type: 'sku', externalId: '42' });
    });

    it('should map customer_id = 0 to undefined customerExternalId (guest order)', async () => {
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(makeOrder({ customer_id: 0 })) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.customerExternalId).toBeUndefined();
    });

    it('should map empty billing email to undefined customerEmail', async () => {
      const order = makeOrder();
      order.billing.email = '';
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(order) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: '1' });

      expect(result.customerEmail).toBeUndefined();
    });

    it('should throw WooCommerceResourceNotFoundException for non-numeric externalOrderId', async () => {
      const httpClient = makeHttpClient({ get: jest.fn() });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      await expect(adapter.getOrder({ externalOrderId: '../etc/passwd' })).rejects.toBeInstanceOf(
        WooCommerceResourceNotFoundException,
      );
      expect(httpClient.get).not.toHaveBeenCalled();
    });

    it('should convert WooCommerceHttpResponseException(404) to WooCommerceResourceNotFoundException', async () => {
      const httpClient = makeHttpClient({
        get: jest.fn().mockRejectedValue(new WooCommerceHttpResponseException(404, 'not found')),
      });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      await expect(adapter.getOrder({ externalOrderId: '999' })).rejects.toBeInstanceOf(
        WooCommerceResourceNotFoundException,
      );
    });

    it('should propagate WooCommerceHttpResponseException(500) unchanged', async () => {
      const serverError = new WooCommerceHttpResponseException(500, 'server error');
      const httpClient = makeHttpClient({ get: jest.fn().mockRejectedValue(serverError) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      await expect(adapter.getOrder({ externalOrderId: '1' })).rejects.toBe(serverError);
    });

    describe('delivery VAT rate from tax_lines (#3910)', () => {
      const readRate = async (taxLines: unknown): Promise<string | undefined> => {
        const order = makeOrder({ tax_lines: taxLines } as never);
        const adapter = new WooCommerceOrderSourceAdapter(
          makeHttpClient({ get: jest.fn().mockResolvedValue(order) }),
          makeConnection(),
        );
        const result = await adapter.getOrder({ externalOrderId: String(order.id) });
        return result.totals.shippingTaxRate;
      };

      it('should carry the single rate that taxed shipping', async () => {
        await expect(
          readRate([
            { rate_id: 1, rate_percent: 23, shipping_tax_total: '2.30' },
            { rate_id: 2, rate_percent: 8, shipping_tax_total: '0.00' },
          ]),
        ).resolves.toBe('23');
      });

      it('should report unknown when several rates taxed shipping', async () => {
        await expect(
          readRate([
            { rate_id: 1, rate_percent: 23, shipping_tax_total: '1.00' },
            { rate_id: 2, rate_percent: 8, shipping_tax_total: '0.50' },
          ]),
        ).resolves.toBeUndefined();
      });

      it('should report unknown when no tax line carries shipping tax', async () => {
        await expect(
          readRate([{ rate_id: 1, rate_percent: 23, shipping_tax_total: '0.00' }]),
        ).resolves.toBeUndefined();
        await expect(readRate(undefined)).resolves.toBeUndefined();
      });
    });

    describe('gross amounts WooCommerce reports as components (#3365)', () => {
      // WC keeps line prices net and reports the tax beside them. Their sum is
      // what the buyer paid, which is what a fiscal document's gross line needs.
      // Summing two reported figures and dividing by the quantity is grouping
      // and division, not computing tax - no rate is read anywhere here.
      const grossOrder = (): ReturnType<typeof makeOrder> =>
        makeOrder({
          total: '135.30',
          total_tax: '25.30',
          shipping_total: '10.00',
          shipping_tax: '2.30',
          line_items: [
            { id: 10, name: 'Product A', product_id: 100, variation_id: 0, quantity: 2, sku: 'SKU-A', price: '50.00', subtotal: '100.00', total: '100.00', total_tax: '23.00', image: null },
          ],
        });

      it('should derive the gross UNIT price from total + total_tax over quantity', async () => {
        const order = grossOrder();
        const adapter = new WooCommerceOrderSourceAdapter(
          makeHttpClient({ get: jest.fn().mockResolvedValue(order) }),
          makeConnection(),
        );

        const result = await adapter.getOrder({ externalOrderId: String(order.id) });

        // (100.00 + 23.00) / 2 = 61.50
        expect(result.items[0].unitPriceGross).toBe(61.5);
        // `price` is untouched and still the net unit price.
        expect(result.items[0].price).toBe(50);
        expect(result.totals.taxTreatment).toBe('exclusive');
      });

      it('should sum shipping_total and shipping_tax into shippingGross', async () => {
        const order = grossOrder();
        const adapter = new WooCommerceOrderSourceAdapter(
          makeHttpClient({ get: jest.fn().mockResolvedValue(order) }),
          makeConnection(),
        );

        const result = await adapter.getOrder({ externalOrderId: String(order.id) });

        expect(result.totals.shipping).toBe(10);
        expect(result.totals.shippingGross).toBe(12.3);
      });

      it('should use the POST-discount line total, so a discounted line reproduces what was paid', async () => {
        const order = grossOrder();
        // subtotal 100 (pre-discount), total 80 (post-discount), tax on the 80.
        order.line_items[0].subtotal = '100.00';
        order.line_items[0].total = '80.00';
        order.line_items[0].total_tax = '18.40';
        const adapter = new WooCommerceOrderSourceAdapter(
          makeHttpClient({ get: jest.fn().mockResolvedValue(order) }),
          makeConnection(),
        );

        const result = await adapter.getOrder({ externalOrderId: String(order.id) });

        // (80.00 + 18.40) / 2 = 49.20 - the pre-discount `price` of 50.00 would
        // have over-charged the buyer on the document.
        expect(result.items[0].unitPriceGross).toBe(49.2);
      });

      it('should leave both fields ABSENT when the tax components are not reported', async () => {
        const order = makeOrder();
        const adapter = new WooCommerceOrderSourceAdapter(
          makeHttpClient({ get: jest.fn().mockResolvedValue(order) }),
          makeConnection(),
        );

        const result = await adapter.getOrder({ externalOrderId: String(order.id) });

        // Absent rather than zero: an unreported tax component read as zero
        // would label a net figure gross.
        expect('unitPriceGross' in result.items[0]).toBe(false);
        expect('shippingGross' in result.totals).toBe(false);
      });

      it('should report a zero-tax store honestly rather than skipping the field', async () => {
        const order = grossOrder();
        order.line_items[0].total_tax = '0';
        order.shipping_tax = '0';
        const adapter = new WooCommerceOrderSourceAdapter(
          makeHttpClient({ get: jest.fn().mockResolvedValue(order) }),
          makeConnection(),
        );

        const result = await adapter.getOrder({ externalOrderId: String(order.id) });

        // A store with no VAT configured has gross == net, and that is a real
        // answer the document gate must be allowed to accept.
        expect(result.items[0].unitPriceGross).toBe(50);
        expect(result.totals.shippingGross).toBe(10);
      });
    });

    it('should compute subtotal from line_items total when fee_lines are present', async () => {
      const feeOrder = makeOrder({
        total: '130.00',
        total_tax: '10.00',
        shipping_total: '5.00',
        line_items: [
          { id: 10, name: 'Product A', product_id: 100, variation_id: 0, quantity: 1, sku: 'SKU-A', price: '100.00', subtotal: '100.00', total: '100.00', image: null },
        ],
        fee_lines: [{ id: 1, name: 'COD fee', total: '15.00', total_tax: '0.00' }],
      });
      const httpClient = makeHttpClient({ get: jest.fn().mockResolvedValue(feeOrder) });
      const adapter = new WooCommerceOrderSourceAdapter(httpClient, makeConnection());

      const result = await adapter.getOrder({ externalOrderId: String(feeOrder.id) });

      // subtotal must equal sum(line_items[].total), NOT 130 - 10 - 5 = 115
      expect(result.totals.subtotal).toBe(100);
      expect(result.totals.tax).toBe(10);
      expect(result.totals.shipping).toBe(5);
      expect(result.totals.total).toBe(130);
      // `line_items[].price` is net (#2440).
      expect(result.totals.taxTreatment).toBe('exclusive');
      // `order.total` is genuinely gross, unlike the line prices (#2836).
      expect(result.totals.totalTaxTreatment).toBe('inclusive');
      // The whole point is that they disagree - pin the split itself, not
      // just the two literals, so collapsing both in one future edit fails.
      expect(result.totals.totalTaxTreatment).not.toBe(result.totals.taxTreatment);
    });
  });
});
