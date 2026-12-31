/**
 * Allegro Order Source Adapter Tests
 *
 * Unit tests for AllegroOrderSourceAdapter (split out of the legacy
 * AllegroMarketplaceAdapter as part of #328). Covers the two OrderSourcePort
 * methods: `listOrderFeed` (event-journal cursor) and
 * `getOrder({ externalOrderId })` (checkout-form hydration).
 *
 * @module libs/integrations/allegro/src/infrastructure/adapters/__tests__
 */
import { AllegroOrderSourceAdapter } from '../allegro-order-source.adapter';
import type { IAllegroHttpClient } from '../../http/allegro-http-client.interface';
import { Connection } from '@openlinker/core/identifier-mapping';
import type {
  AllegroCheckoutForm,
  AllegroOrderEventsResponse,
} from '../../../domain/types/allegro-api.types';
import { AllegroApiException } from '../../../domain/exceptions/allegro-api.exception';
import { checkPaymentFactsConsistency } from '@openlinker/core/orders';
import type { OrderLifecycleEvent } from '@openlinker/core/orders';

describe('AllegroOrderSourceAdapter', () => {
  let adapter: AllegroOrderSourceAdapter;
  let httpClient: jest.Mocked<IAllegroHttpClient>;
  let connection: Connection;

  const connectionId = 'connection-123';

  beforeEach(() => {
    httpClient = {
      get: jest.fn(),
      post: jest.fn(),
      put: jest.fn(),
      patch: jest.fn(),
    } as unknown as jest.Mocked<IAllegroHttpClient>;

    connection = new Connection(
      connectionId,
      'allegro',
      'Test Allegro',
      'active',
      { environment: 'sandbox' },
      'credentials-ref',
      new Date(),
      new Date(),
      undefined,
      ['OrderSource', 'OfferManager']
    );

    adapter = new AllegroOrderSourceAdapter(connectionId, httpClient, connection);
  });

  // The read half of `write`. Nothing in this repository could assert what
  // Allegro itself says about an order - the relay is fire-and-forget by
  // ADR-027, so every "the marketplace was told" check asserts an OpenLinker
  // row or a mock. `GET /order/checkout-forms/{id}` returns the very
  // `fulfillment.status` field `PUT .../fulfillment` writes.
  // The refusal that blocked these orders was correct and it named no cause,
  // because nothing here ever populated the field `describeDiscountCause`
  // reads. Allegro composes `total` from `summary.totalToPay` while `subtotal`
  // is summed from the lines - so any whole-order coupon moves one and not the
  // other.
  // #3929. Shape follows Allegro's `OfferProductSetReference` and the tutorial's
  // product-set line (spike verify/allegro-line-price.md Q2): `quantity` counts
  // sets sold, `productSet.products[].quantity` counts a product inside ONE set.
  describe('packQuantity from offer.productSet (#3929)', () => {
    function form(productSet: unknown): unknown {
      return {
        id: 'cf-1',
        status: 'READY_FOR_PROCESSING',
        buyer: { id: 'b1', email: 'b@example.com', login: 'b' },
        payment: { type: 'ONLINE', finishedAt: '2026-09-01T10:00:00Z' },
        lineItems: [
          {
            id: 'li-1',
            offer: { id: 'off-1', name: 'Coffee 3-pack', ...(productSet ? { productSet } : {}) },
            quantity: 2,
            price: { amount: '76.00', currency: 'PLN' },
            boughtAt: '2026-09-01T09:00:00Z',
          },
        ],
        summary: { totalToPay: { amount: '152.00', currency: 'PLN' } },
      };
    }

    it('sets packQuantity for a multipack offer and leaves quantity as sets sold', async () => {
      (httpClient.get as jest.Mock).mockResolvedValue({
        data: form({ products: [{ id: '9d689aa5-1111-4222-8333-444455556666', quantity: 3 }] }),
      });
      const order = await adapter.getOrder({ externalOrderId: 'cf-1' });
      expect(order.items[0].packQuantity).toBe(3);
      expect(order.items[0].quantity).toBe(2);
    });

    it('leaves the key absent for an offer with no product set', async () => {
      (httpClient.get as jest.Mock).mockResolvedValue({ data: form(undefined) });
      const order = await adapter.getOrder({ externalOrderId: 'cf-1' });
      expect('packQuantity' in order.items[0]).toBe(false);
    });
  });

  describe('totals.discountTotal - naming the cause of a line-vs-total gap (#3365)', () => {
    function checkoutForm(overrides: Record<string, unknown>): unknown {
      return {
        id: 'cf-1',
        status: 'READY_FOR_PROCESSING',
        buyer: { id: 'b1', email: 'b@example.com', login: 'b' },
        payment: { type: 'ONLINE', finishedAt: '2026-09-01T10:00:00Z' },
        lineItems: [
          {
            id: 'li-1',
            offer: { id: 'off-1', name: 'Widget' },
            quantity: 2,
            price: { amount: '50.00', currency: 'PLN' },
            boughtAt: '2026-09-01T09:00:00Z',
          },
        ],
        summary: { totalToPay: { amount: '100.00', currency: 'PLN' } },
        ...overrides,
      };
    }

    async function totalsOf(overrides: Record<string, unknown>): Promise<Record<string, number>> {
      (httpClient.get as jest.Mock).mockResolvedValue({ data: checkoutForm(overrides) });
      const order = await adapter.getOrder({ externalOrderId: 'cf-1' });
      return order.totals as unknown as Record<string, number>;
    }

    it('reports the discount a whole-order coupon left behind', async () => {
      // 2 x 50 = 100 of lines, 15 of shipping, but the buyer paid 95.
      const totals = await totalsOf({
        delivery: { cost: { amount: '15.00', currency: 'PLN' } },
        summary: { totalToPay: { amount: '95.00', currency: 'PLN' } },
      });

      expect(totals.subtotal).toBe(100);
      expect(totals.shipping).toBe(15);
      expect(totals.total).toBe(95);
      expect(totals.discountTotal).toBe(20);
    });

    // An order that adds up must not grow a field, or every order on every
    // install starts carrying a `0` that reads as "a discount of nothing".
    it('reports NO discount when the lines already add up', async () => {
      const totals = await totalsOf({
        delivery: { cost: { amount: '15.00', currency: 'PLN' } },
        summary: { totalToPay: { amount: '115.00', currency: 'PLN' } },
      });

      expect(totals.total).toBe(115);
      expect(totals).not.toHaveProperty('discountTotal');
    });

    // A negative gap is a surcharge, not a discount. Filing it as one would be
    // a false statement about the order rather than a missing one.
    it('reports NO discount when the buyer paid MORE than the lines', async () => {
      const totals = await totalsOf({
        delivery: { cost: { amount: '15.00', currency: 'PLN' } },
        summary: { totalToPay: { amount: '130.00', currency: 'PLN' } },
      });

      expect(totals).not.toHaveProperty('discountTotal');
    });

    // Without `delivery.cost` the adapter derives shipping as
    // `max(0, total - subtotal)`, which clamps to 0 under a discount - so the
    // whole gap is attributable and must be reported.
    it('reports the discount when Allegro names no delivery cost', async () => {
      const totals = await totalsOf({
        summary: { totalToPay: { amount: '80.00', currency: 'PLN' } },
      });

      expect(totals.shipping).toBe(0);
      expect(totals.discountTotal).toBe(20);
    });
  });

  describe('readFulfillment - OrderFulfillmentReadback (#3365)', () => {
    // Two different resources now: the checkout form carries the status, the
    // shipments resource carries the waybills.
    function answerWith(fulfillment: unknown, shipments?: unknown): void {
      (httpClient.get as jest.Mock).mockImplementation((path: string) =>
        path.endsWith('/shipments')
          ? shipments === undefined
            ? Promise.reject(new Error('no shipments fixture'))
            : Promise.resolve({ data: { shipments } })
          : Promise.resolve({ data: { fulfillment } })
      );
    }

    it('reports what Allegro said, verbatim, from the order read it already makes', async () => {
      answerWith({ status: 'SENT' });

      const result = await adapter.readFulfillment({ externalOrderId: 'cf-1' });

      expect(httpClient.get).toHaveBeenCalledWith('/order/checkout-forms/cf-1');
      expect(result.outcome).toBe('read');
      expect(result.rawStatus).toBe('SENT');
      expect(result.dispatched).toBe(true);
    });

    // The seller panel documents this field with a Polish vocabulary while the
    // write path sends `SENT`. Which spelling a READ returns is unestablished,
    // so both are accepted rather than one being guessed at.
    it('accepts the Polish spelling the seller panel sets', async () => {
      answerWith({ status: 'WYSLANE' });
      await expect(adapter.readFulfillment({ externalOrderId: 'cf-1' })).resolves.toMatchObject({
        rawStatus: 'WYSLANE',
        dispatched: true,
      });
    });

    it('reports a not-yet-sent order as not dispatched', async () => {
      answerWith({ status: 'NEW' });
      await expect(adapter.readFulfillment({ externalOrderId: 'cf-1' })).resolves.toMatchObject({
        rawStatus: 'NEW',
        dispatched: false,
      });
    });

    // The one that matters: an unknown word must never be read as "not sent",
    // or an operator is told their parcel never went out on the strength of a
    // vocabulary this build has never seen.
    it('answers UNKNOWN, never false, for a status it does not recognise', async () => {
      answerWith({ status: 'SOME_FUTURE_STATUS' });

      const result = await adapter.readFulfillment({ externalOrderId: 'cf-1' });

      expect(result.rawStatus).toBe('SOME_FUTURE_STATUS');
      expect(result.dispatched).toBeNull();
      expect(result.outcome).toBe('read');
    });

    it('carries the answer when Allegro names no status at all', async () => {
      answerWith(undefined);
      await expect(adapter.readFulfillment({ externalOrderId: 'cf-1' })).resolves.toMatchObject({
        outcome: 'read',
        rawStatus: null,
        dispatched: null,
      });
    });

    // The read was PROBED live on the sandbox (#3365) before this was written:
    // two orders OpenLinker had dispatched itself answered 200 with both
    // tracking numbers under carrierId INPOST. The repository had previously
    // struck down ASSUMING this endpoint exists, which was the right call then.
    it('reports the waybills Allegro says are attached', async () => {
      answerWith({ status: 'SENT' }, [
        { waybill: '602222927611300011874668', carrierId: 'INPOST' },
      ]);

      const result = await adapter.readFulfillment({ externalOrderId: 'cf-1' });

      expect(result.waybills).toEqual([
        { waybill: '602222927611300011874668', carrierId: 'INPOST' },
      ]);
    });

    // An order the seller has not shipped yet: the source ANSWERED and listed
    // none. That is a different and stronger claim than "not reported".
    it('distinguishes an answered-and-empty list from not reported', async () => {
      answerWith({ status: 'NEW' }, []);
      await expect(adapter.readFulfillment({ externalOrderId: 'cf-1' })).resolves.toMatchObject({
        waybills: [],
      });
    });

    // The one that keeps the second call from costing the first: a status that
    // WAS read must survive a waybill read that was not.
    it('still reports the status when the waybill read fails', async () => {
      answerWith({ status: 'SENT' }); // no shipments fixture -> that call rejects

      const result = await adapter.readFulfillment({ externalOrderId: 'cf-1' });

      expect(result.outcome).toBe('read');
      expect(result.rawStatus).toBe('SENT');
      expect(result.dispatched).toBe(true);
      expect(result.waybills).toBeNull();
    });

    // A blank tracking number rendered on an operator's screen is worse than
    // an absent one, and Allegro's own model permits a shipment without one.
    it('skips a shipment carrying no waybill rather than reporting an empty string', async () => {
      answerWith({ status: 'SENT' }, [
        { carrierId: 'INPOST' },
        { waybill: '   ' },
        { waybill: '602222927611300019379731', carrierId: 'INPOST' },
      ]);

      await expect(adapter.readFulfillment({ externalOrderId: 'cf-1' })).resolves.toMatchObject({
        waybills: [{ waybill: '602222927611300019379731', carrierId: 'INPOST' }],
      });
    });

    // The caller is a read surface: a momentarily unreachable marketplace must
    // not become a 500 an operator cannot act on.
    it('reports an unreachable Allegro as an outcome rather than throwing', async () => {
      (httpClient.get as jest.Mock).mockRejectedValue(new Error('ECONNRESET'));

      const result = await adapter.readFulfillment({ externalOrderId: 'cf-1' });

      expect(result.outcome).toBe('unavailable');
      expect(result.rawStatus).toBeNull();
      expect(result.dispatched).toBeNull();
    });
  });

  describe('write — OrderStatusWriteback (#1159 / #1168)', () => {
    it('dispatched: marks sent + attaches the waybill and returns applied', async () => {
      const result = await adapter.write({
        type: 'dispatched',
        externalOrderId: 'cf-1',
        trackingNumber: '680',
        carrier: { platformType: 'inpost' },
      });
      expect(httpClient.put).toHaveBeenCalledWith('/order/checkout-forms/cf-1/fulfillment', {
        status: 'SENT',
      });
      expect(httpClient.post).toHaveBeenCalledWith('/order/checkout-forms/cf-1/shipments', {
        carrierId: 'INPOST',
        waybill: '680',
      });
      expect(result).toEqual({ outcome: 'applied' });
    });

    it('dispatched: marks sent only (no waybill) for the source-brokered branch', async () => {
      const result = await adapter.write({ type: 'dispatched', externalOrderId: 'cf-1' });
      expect(httpClient.put).toHaveBeenCalledWith('/order/checkout-forms/cf-1/fulfillment', {
        status: 'SENT',
      });
      expect(httpClient.post).not.toHaveBeenCalled();
      expect(result).toEqual({ outcome: 'applied' });
    });

    it('dispatched: falls back to OTHER + carrierName for an unmapped carrier', async () => {
      await adapter.write({
        type: 'dispatched',
        externalOrderId: 'cf-1',
        trackingNumber: '680',
        carrier: { platformType: 'wackycarrier' },
      });
      expect(httpClient.post).toHaveBeenCalledWith('/order/checkout-forms/cf-1/shipments', {
        carrierId: 'OTHER',
        waybill: '680',
        carrierName: 'wackycarrier',
      });
    });

    it.each([
      ['ups', 'UPS'],
      ['gls', 'GLS'],
      ['fedex', 'FEDEX'],
      ['poczta-polska', 'POCZTA_POLSKA'],
      ['orlen', 'ORLEN'],
      ['allegro-one-box', 'ALLEGRO'],
      ['ambro-express', 'AMBRO_EXPRESS'],
      ['meest', 'MEEST'],
      ['packeta', 'PACKETA'],
    ])(
      'dispatched: a broker shipment with carrier %s reaches Allegro as %s, not OTHER (#4496)',
      async (carrier, carrierId) => {
        await adapter.write({
          type: 'dispatched',
          externalOrderId: 'cf-1',
          trackingNumber: '680',
          carrier: { platformType: 'furgonetka', carrier },
        });
        expect(httpClient.post).toHaveBeenCalledWith('/order/checkout-forms/cf-1/shipments', {
          carrierId,
          waybill: '680',
        });
      },
    );

    it('dispatched: names a known carrier Allegro has no id for instead of the broker (#4496)', async () => {
      await adapter.write({
        type: 'dispatched',
        externalOrderId: 'cf-1',
        trackingNumber: '680',
        carrier: { platformType: 'furgonetka', carrier: 'novapost' },
      });
      expect(httpClient.post).toHaveBeenCalledWith('/order/checkout-forms/cf-1/shipments', {
        carrierId: 'OTHER',
        waybill: '680',
        carrierName: 'Nova Post',
      });
    });

    it('dispatched: falls back to the platformType map when the carrier is unmapped (#4496)', async () => {
      await adapter.write({
        type: 'dispatched',
        externalOrderId: 'cf-1',
        trackingNumber: '680',
        carrier: { platformType: 'inpost', carrier: 'some-new-carrier' },
      });
      expect(httpClient.post).toHaveBeenCalledWith('/order/checkout-forms/cf-1/shipments', {
        carrierId: 'INPOST',
        waybill: '680',
      });
    });

    it('dispatched: treats a 409 on fulfillment as already-sent (applied) and still attaches the waybill', async () => {
      httpClient.put.mockRejectedValueOnce(new AllegroApiException('conflict', 409));
      const result = await adapter.write({
        type: 'dispatched',
        externalOrderId: 'cf-1',
        trackingNumber: '680',
        carrier: { platformType: 'inpost' },
      });
      expect(httpClient.post).toHaveBeenCalled();
      expect(result).toEqual({ outcome: 'applied' });
    });

    it('dispatched: returns rejected (never throws) when the waybill POST fails', async () => {
      httpClient.post.mockRejectedValueOnce(new AllegroApiException('bad carrier', 400));
      const result = await adapter.write({
        type: 'dispatched',
        externalOrderId: 'cf-1',
        trackingNumber: '680',
        carrier: { platformType: 'inpost' },
      });
      expect(result.outcome).toBe('rejected');
      expect(result.detail).toContain('bad carrier');
    });

    it('dispatched: treats a 409 on the waybill POST as already-attached (applied) (#1947)', async () => {
      // A retry after a partial success — the fulfillment PUT landed but this
      // POST's response was lost — must converge, not report a failure while the
      // waybill is in fact attached.
      httpClient.post.mockRejectedValueOnce(new AllegroApiException('conflict', 409));
      const result = await adapter.write({
        type: 'dispatched',
        externalOrderId: 'cf-1',
        trackingNumber: '680',
        carrier: { platformType: 'inpost' },
      });
      expect(result).toEqual({ outcome: 'applied' });
    });

    it('dispatched: does NOT swallow a non-409 waybill failure whose message mentions "already" (#1947)', async () => {
      // The waybill POST creates a resource, so its idempotency check is keyed
      // strictly on the 409 status — a message-text match would silently report
      // an unattached waybill as `applied`, which is the defect class #1947 fixes.
      httpClient.post.mockRejectedValueOnce(
        new AllegroApiException('carrier already deactivated for this account', 400),
      );
      const result = await adapter.write({
        type: 'dispatched',
        externalOrderId: 'cf-1',
        trackingNumber: '680',
        carrier: { platformType: 'inpost' },
      });
      expect(result.outcome).toBe('rejected');
    });

    it('cancelled: sets the Allegro fulfillment status to CANCELLED and returns applied', async () => {
      const result = await adapter.write({ type: 'cancelled', externalOrderId: 'cf-1' });
      expect(httpClient.put).toHaveBeenCalledWith(
        '/order/checkout-forms/cf-1/fulfillment',
        { status: 'CANCELLED' },
        { maxRetries: 0 }
      );
      expect(result).toEqual({ outcome: 'applied' });
    });

    it.each([
      ['a 5xx', new AllegroApiException('Allegro API server error (500)', 500)],
      ['a timeout', new AllegroApiException('Request timeout after 30000ms', undefined)],
    ])('cancelled: flags %s as transient so the relay treats it as no answer (C-28)', async (_n, err) => {
      httpClient.put.mockRejectedValueOnce(err);
      const result = await adapter.write({ type: 'cancelled', externalOrderId: 'cf-1' });
      expect(result.outcome).toBe('rejected');
      expect(result.transient).toBe(true);
    });

    it('cancelled: a 4xx refusal is not transient (C-28)', async () => {
      httpClient.put.mockRejectedValueOnce(new AllegroApiException('not allowed', 422));
      const result = await adapter.write({ type: 'cancelled', externalOrderId: 'cf-1' });
      expect(result.transient).toBeUndefined();
    });

    it('cancelled: returns rejected on a 4xx (e.g. forbidden transition)', async () => {
      httpClient.put.mockRejectedValueOnce(new AllegroApiException('not allowed', 422));
      const result = await adapter.write({ type: 'cancelled', externalOrderId: 'cf-1' });
      expect(result.outcome).toBe('rejected');
      expect(result.detail).toContain('not allowed');
    });

    it('cancelled: a 409 is rejected, NOT swallowed as applied (cancel ≠ mark-sent idempotency)', async () => {
      httpClient.put.mockRejectedValueOnce(new AllegroApiException('conflict: already sent', 409));
      const result = await adapter.write({ type: 'cancelled', externalOrderId: 'cf-1' });
      expect(result.outcome).toBe('rejected');
      expect(result.detail).toContain('conflict');
    });

    it.each(['delivered', 'in-progress'] as const)(
      '%s: declines rather than writing to an unverified endpoint (#3526)',
      async (type) => {
        const result = await adapter.write({ type, externalOrderId: 'cf-1' });

        expect(result.outcome).toBe('unsupported');
        expect(httpClient.put).not.toHaveBeenCalled();
        expect(httpClient.post).not.toHaveBeenCalled();
      }
    );

    // #2286 — the runtime half of the exhaustiveness guard. Before the switch
    // conversion an unrecognised member fell through to the cancel path and was
    // reported `applied`; the regression to defend against is someone "fixing"
    // the default arm back into that branch.
    it('unknown member: returns unsupported without writing anything (never-default, #2286)', async () => {
      const result = await adapter.write({
        type: 'amended',
        externalOrderId: 'cf-1',
      } as unknown as OrderLifecycleEvent);

      expect(result.outcome).toBe('unsupported');
      expect(result.detail).toContain('amended');
      expect(httpClient.put).not.toHaveBeenCalled();
      expect(httpClient.post).not.toHaveBeenCalled();
    });
  });

  describe('headCursor (#4228)', () => {
    it('should return the id of the latest order event', async () => {
      httpClient.get.mockResolvedValueOnce({
        data: { latestEvent: { id: 'evt-9', occurredAt: '2024-01-01T00:00:00Z' } },
        status: 200,
        headers: {},
      });

      await expect(adapter.headCursor()).resolves.toBe('evt-9');
      expect(httpClient.get).toHaveBeenCalledWith('/order/event-stats');
    });

    it('should return null when the seller has no order events', async () => {
      httpClient.get.mockResolvedValueOnce({ data: {}, status: 200, headers: {} });

      await expect(adapter.headCursor()).resolves.toBeNull();
    });

    it('should propagate a read failure', async () => {
      httpClient.get.mockRejectedValueOnce(new Error('boom'));

      await expect(adapter.headCursor()).rejects.toThrow('boom');
    });
  });

  describe('listOrderFeed', () => {
    it('should deduplicate events by checkoutFormId, map Allegro event types, and surface lastEventId as nextCursor', async () => {
      const mockResponse: AllegroOrderEventsResponse = {
        events: [
          {
            id: 'event-1',
            order: { id: 'order-1', checkoutForm: { id: 'checkout-1' } },
            occurredAt: '2024-01-01T00:00:00Z',
            type: 'BOUGHT',
          },
          {
            id: 'event-2',
            order: { id: 'order-2', checkoutForm: { id: 'checkout-1' } },
            occurredAt: '2024-01-01T01:00:00Z',
            type: 'FILLED_IN',
          },
        ],
        lastEventId: 'event-2',
      };
      httpClient.get.mockResolvedValueOnce({ data: mockResponse, status: 200, headers: {} });

      const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

      expect(httpClient.get).toHaveBeenCalledWith('/order/events', {
        queryParams: { limit: 10 },
      });
      expect(result.items).toHaveLength(1);
      // The latest event for checkout-1 is event-2 (FILLED_IN) — maps to 'updated'
      // because the Allegro type does not contain BOUGHT/PAID/CANCEL.
      expect(result.items[0]).toMatchObject({
        externalOrderId: 'checkout-1',
        eventKey: 'event-2',
        eventType: 'updated',
      });
      expect(result.nextCursor).toBe('event-2');
    });

    it('should map Allegro event types to the neutral OrderFeedEventType union', async () => {
      const mockResponse: AllegroOrderEventsResponse = {
        events: [
          {
            id: 'e-bought',
            order: { id: 'o-1', checkoutForm: { id: 'c-bought' } },
            occurredAt: '2024-01-01T00:00:00Z',
            type: 'BOUGHT',
          },
          {
            id: 'e-paid',
            order: { id: 'o-2', checkoutForm: { id: 'c-paid' } },
            occurredAt: '2024-01-01T00:01:00Z',
            type: 'PAID',
          },
          {
            id: 'e-cancel',
            order: { id: 'o-3', checkoutForm: { id: 'c-cancel' } },
            occurredAt: '2024-01-01T00:02:00Z',
            type: 'BUYER_CANCELLED',
          },
          {
            id: 'e-other',
            order: { id: 'o-4', checkoutForm: { id: 'c-other' } },
            occurredAt: '2024-01-01T00:03:00Z',
            type: 'READY_FOR_PROCESSING',
          },
        ],
        lastEventId: 'e-other',
      };
      httpClient.get.mockResolvedValueOnce({ data: mockResponse, status: 200, headers: {} });

      const result = await adapter.listOrderFeed({ fromCursor: null, limit: 10 });

      const byExternalOrderId = new Map(result.items.map((i) => [i.externalOrderId, i.eventType]));
      expect(byExternalOrderId.get('c-bought')).toBe('created');
      expect(byExternalOrderId.get('c-paid')).toBe('paid');
      expect(byExternalOrderId.get('c-cancel')).toBe('cancelled');
      expect(byExternalOrderId.get('c-other')).toBe('updated');
    });

    it('should keep the input cursor when the event journal returns no events', async () => {
      httpClient.get.mockResolvedValueOnce({
        data: { events: [] },
        status: 200,
        headers: {},
      });

      const result = await adapter.listOrderFeed({ fromCursor: 'event-99', limit: 5 });

      expect(result.items).toHaveLength(0);
      expect(result.nextCursor).toBe('event-99');
    });

    it('should filter items by requested eventTypes', async () => {
      const mockResponse: AllegroOrderEventsResponse = {
        events: [
          {
            id: 'e1',
            order: { id: 'o1', checkoutForm: { id: 'c1' } },
            occurredAt: '2024-01-01T00:00:00Z',
            type: 'BUYER_CANCELLED',
          },
          {
            id: 'e2',
            order: { id: 'o2', checkoutForm: { id: 'c2' } },
            occurredAt: '2024-01-01T01:00:00Z',
            type: 'FILLED_IN',
          },
        ],
      };
      httpClient.get.mockResolvedValueOnce({ data: mockResponse, status: 200, headers: {} });

      const result = await adapter.listOrderFeed({
        fromCursor: null,
        limit: 10,
        eventTypes: ['cancelled'],
      });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].externalOrderId).toBe('c1');
    });

    it('should pass fromCursor through as the Allegro `from` query param', async () => {
      httpClient.get.mockResolvedValueOnce({
        data: { events: [], lastEventId: 'event-42' },
        status: 200,
        headers: {},
      });

      await adapter.listOrderFeed({ fromCursor: 'event-10', limit: 20 });

      expect(httpClient.get).toHaveBeenCalledWith('/order/events', {
        queryParams: { from: 'event-10', limit: 20 },
      });
    });
  });

  describe('getOrder', () => {
    it('should hydrate a full IncomingOrder from the checkout-form endpoint', async () => {
      const checkoutForm: AllegroCheckoutForm = {
        id: 'checkout-form-1',
        updatedAt: '2024-01-01T01:00:00Z',
        buyer: {
          id: 'buyer-1',
          email: 'buyer@example.com',
          login: 'buyer1',
          firstName: 'Jan',
          lastName: 'Kowalski',
          phoneNumber: '+48123456789',
          address: {
            street: 'ul. Testowa 1',
            city: 'Warsaw',
            zipCode: '00-001',
            countryCode: 'PL',
          },
        },
        lineItems: [
          {
            id: 'line-1',
            offer: { id: 'offer-1', name: 'Offer 1' },
            quantity: 2,
            price: { amount: '19.99', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '39.98', currency: 'PLN' } },
        payment: {
          type: 'ONLINE',
          finishedAt: '2024-01-01T01:00:00Z',
          paidAmount: { amount: '39.98', currency: 'PLN' },
        },
      };
      httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

      const incoming = await adapter.getOrder({ externalOrderId: 'checkout-form-1' });

      expect(httpClient.get).toHaveBeenCalledWith('/order/checkout-forms/checkout-form-1');
      expect(incoming.externalOrderId).toBe('checkout-form-1');
      expect(incoming.status).toBe('processing');
      expect(incoming.customerExternalId).toBe('buyer-1');
      expect(incoming.customerEmail).toBe('buyer@example.com');
      expect(incoming.items).toHaveLength(1);
      expect(incoming.items[0]).toMatchObject({
        productRef: { type: 'offer', externalId: 'offer-1' },
        quantity: 2,
        price: 19.99,
        name: 'Offer 1',
      });
      // No `delivery` block — totals split with shipping=0, subtotal == total.
      expect(incoming.totals).toEqual({
        subtotal: 39.98,
        tax: 0,
        shipping: 0,
        total: 39.98,
        currency: 'PLN',
        taxTreatment: 'inclusive',
      });
      expect(incoming.shippingAddress?.city).toBe('Warsaw');
      // #928 / E2E-22 — prepaid ONLINE order with money received → paid (dispatch permitted).
      expect(incoming.paymentStatus).toBe('paid');
      // #1435 — a prepaid (non-COD) order carries no sourced COD amount.
      expect(incoming.codToCollect).toBeUndefined();
      // #3474 — Allegro's own payment type rides along as the payment-mapping key.
      expect(incoming.sourcePaymentMethod).toBe('ONLINE');
      // #3294 - the neutral method beside it, consistent with the status.
      expect(incoming.paymentMethod).toBe('online');
    });

    it.each([
      ['a text', '  Please leave at the door  ', 'Please leave at the door'],
      ['an absent field', undefined, null],
      ['a blank field', '   ', null],
    ])(
      'should report the buyer note from messageToSeller: %s (#3538)',
      async (_label, messageToSeller, expected) => {
        const checkoutForm: AllegroCheckoutForm = {
          id: 'checkout-note',
          status: 'READY_FOR_PROCESSING',
          updatedAt: '2024-01-02T00:00:00Z',
          buyer: { id: 'b9', email: 'b9@example.com', login: 'b9' },
          lineItems: [
            {
              id: 'l1',
              offer: { id: 'o1', name: 'O1' },
              quantity: 1,
              price: { amount: '10.00', currency: 'PLN' },
            },
          ],
          summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
          payment: { type: 'ONLINE', finishedAt: '2024-01-02T00:00:00Z' },
          ...(messageToSeller === undefined ? {} : { messageToSeller }),
        };
        httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'checkout-note' });

        expect(incoming.buyerNote).toBe(expected);
      }
    );

    it.each([
      ['asked for one', { required: true }, true],
      ['declined one', { required: false }, false],
      ['said nothing', undefined, undefined],
      ['sent an address but no flag', { address: { company: { name: 'Acme' } } }, undefined],
    ])(
      'should report whether the buyer wants an invoice when the buyer %s (#4437)',
      async (_label, invoice, expected) => {
        const checkoutForm: AllegroCheckoutForm = {
          id: 'checkout-wants-invoice',
          status: 'READY_FOR_PROCESSING',
          updatedAt: '2024-01-02T00:00:00Z',
          buyer: { id: 'b7', email: 'b7@example.com', login: 'b7' },
          lineItems: [
            {
              id: 'l1',
              offer: { id: 'o1', name: 'O1' },
              quantity: 1,
              price: { amount: '10.00', currency: 'PLN' },
            },
          ],
          summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
          payment: { type: 'ONLINE', finishedAt: '2024-01-02T00:00:00Z' },
          ...(invoice === undefined ? {} : { invoice }),
        };
        httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'checkout-wants-invoice' });

        expect(incoming.buyerWantsInvoice).toBe(expected);
        expect('buyerWantsInvoice' in incoming).toBe(expected !== undefined);
      }
    );

    it('should report an unmapped payment type as unknown, never a guess (#3294)', async () => {
      const checkoutForm: AllegroCheckoutForm = {
        id: 'checkout-wallet',
        status: 'READY_FOR_PROCESSING',
        updatedAt: '2024-01-02T00:00:00Z',
        buyer: { id: 'b8', email: 'b8@example.com', login: 'b8' },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'WALLET', finishedAt: '2024-01-02T00:00:00Z' },
      };
      httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

      const incoming = await adapter.getOrder({ externalOrderId: 'checkout-wallet' });

      expect(incoming.paymentMethod).toBe('unknown');
      expect(incoming.codToCollect).toBeUndefined();
    });

    it('should omit sourcePaymentMethod when the checkout carries no payment type (#3474)', async () => {
      const checkoutForm: AllegroCheckoutForm = {
        id: 'checkout-no-payment-type',
        status: 'READY_FOR_PROCESSING',
        updatedAt: '2024-01-02T00:00:00Z',
        buyer: { id: 'b9', email: 'b9@example.com', login: 'b9' },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: '' },
      };
      httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

      const incoming = await adapter.getOrder({ externalOrderId: 'checkout-no-payment-type' });

      expect('sourcePaymentMethod' in incoming).toBe(false);
    });

    it('should leave billingAddress undefined when the checkout carries no VAT invoice block (#2822)', async () => {
      const checkoutForm: AllegroCheckoutForm = {
        id: 'checkout-no-invoice',
        updatedAt: '2024-01-01T01:00:00Z',
        buyer: { id: 'b1', email: 'b1@example.com', login: 'b1' },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE' },
      };
      httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

      const incoming = await adapter.getOrder({ externalOrderId: 'checkout-no-invoice' });

      expect(incoming.billingAddress).toBeUndefined();
    });

    it('should read the buyer tax id from invoice.address.company.ids[] when present (#2822)', async () => {
      const checkoutForm: AllegroCheckoutForm = {
        id: 'checkout-invoice-ids',
        updatedAt: '2024-01-01T01:00:00Z',
        buyer: {
          id: 'b1',
          email: 'b1@example.com',
          login: 'b1',
          address: { street: 'Marszalkowska 1', city: 'Warszawa', zipCode: '00-001', countryCode: 'PL' },
        },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE' },
        invoice: {
          address: {
            company: {
              name: 'Acme Sp. z o.o.',
              ids: [{ type: 'PL_NIP', value: '5252674798' }],
              vatPayerStatus: 'ACTIVE',
              taxId: '525-26-74-798',
            },
          },
        },
      };
      httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

      const incoming = await adapter.getOrder({ externalOrderId: 'checkout-invoice-ids' });

      expect(incoming.billingAddress?.taxId).toBe('5252674798');
      expect(incoming.billingAddress?.company).toBe('Acme Sp. z o.o.');
    });

    it('should fall back to the deprecated flat taxId when ids[] is absent (#2822)', async () => {
      const checkoutForm: AllegroCheckoutForm = {
        id: 'checkout-invoice-deprecated',
        updatedAt: '2024-01-01T01:00:00Z',
        buyer: {
          id: 'b1',
          email: 'b1@example.com',
          login: 'b1',
          address: { street: 'Marszalkowska 1', city: 'Warszawa', zipCode: '00-001', countryCode: 'PL' },
        },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE' },
        invoice: {
          address: {
            company: { name: 'Acme Sp. z o.o.', taxId: '525-26-74-798' },
          },
        },
      };
      httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

      const incoming = await adapter.getOrder({ externalOrderId: 'checkout-invoice-deprecated' });

      expect(incoming.billingAddress?.taxId).toBe('525-26-74-798');
    });

    it('should leave billingAddress undefined when a VAT invoice was requested but no address resolves anywhere (#2824 review)', async () => {
      // Regression: delivery.address, delivery.pickupPoint.address, and
      // buyer.address are all absent, so resolveShippingAddress() returns
      // undefined. Without a real address to overlay the company/tax-id
      // onto, resolveBillingAddress() must not fall back to a standalone
      // blank-but-truthy stub — that would defeat a caller's
      // `billingAddress ?? shippingAddress` fallback with an address that
      // has no real street data (the exact failure mode #2822's docblock
      // describes resolveBillingAddress as designed to avoid).
      const checkoutForm: AllegroCheckoutForm = {
        id: 'checkout-invoice-no-address',
        updatedAt: '2024-01-01T01:00:00Z',
        buyer: { id: 'b1', email: 'b1@example.com', login: 'b1' },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE' },
        invoice: {
          address: {
            company: { name: 'Acme Sp. z o.o.', taxId: '525-26-74-798' },
          },
        },
      };
      httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

      const incoming = await adapter.getOrder({ externalOrderId: 'checkout-invoice-no-address' });

      expect(incoming.shippingAddress).toBeUndefined();
      expect(incoming.billingAddress).toBeUndefined();
    });

    it('should hydrate a BOUGHT checkout with payment null as pending and awaiting (#4454)', async () => {
      // Allegro sends `payment: null` until the buyer fills in the checkout
      // form. Every read of `payment.*` used to throw here, so the order sync
      // job died ten times and the order never reached OpenLinker.
      const checkoutForm: AllegroCheckoutForm = {
        id: 'e01a5111-eead-11f1-bdba-a97fa060b581',
        status: 'BOUGHT',
        updatedAt: '2026-12-03T00:06:45.890Z',
        buyer: { id: 'b-null', email: 'b-null@example.com', login: 'bnull' },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: null,
      };
      httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

      const incoming = await adapter.getOrder({ externalOrderId: checkoutForm.id });

      expect(incoming.status).toBe('pending');
      expect(incoming.paymentStatus).toBe('awaiting');
      expect(incoming.paymentMethod).toBe('unknown');
      expect(incoming.codToCollect).toBeUndefined();
      expect(incoming).not.toHaveProperty('sourcePaymentMethod');
      expect(checkPaymentFactsConsistency(incoming)).toEqual([]);
    });

    it('should report pending status when the buyer has not yet completed payment', async () => {
      const checkoutForm: AllegroCheckoutForm = {
        id: 'checkout-2',
        updatedAt: '2024-01-02T00:00:00Z',
        buyer: { id: 'b2', email: 'b2@example.com', login: 'b2' },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'CASH_ON_DELIVERY' },
      };
      httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

      const incoming = await adapter.getOrder({ externalOrderId: 'checkout-2' });

      expect(incoming.status).toBe('pending');
      // #928 — CASH_ON_DELIVERY → cod regardless of order-lifecycle status
      // (dispatch is permitted for COD; the order ships and is paid on receipt).
      expect(incoming.paymentStatus).toBe('cod');
      // #1435 — a COD order carries the sourced collect amount (the full
      // order total the buyer pays on delivery) from summary.totalToPay.
      expect(incoming.codToCollect).toEqual({ amount: '10.00', currency: 'PLN' });
      // #3474 — the native type, verbatim, so an operator's mapping row for
      // CASH_ON_DELIVERY matches.
      expect(incoming.sourcePaymentMethod).toBe('CASH_ON_DELIVERY');
      // #3294 - cash on delivery is reported as such, with the sourced amount.
      expect(incoming.paymentMethod).toBe('cash_on_delivery');
      expect(checkPaymentFactsConsistency(incoming)).toEqual([]);
    });

    it('should report cancelled status when the checkout-form transaction was voided on Allegro (#1322 manual E2E)', async () => {
      // Even though payment.finishedAt is set (the order WAS paid before the
      // buyer/seller cancelled it), status must be 'cancelled', not
      // 'processing' — this is exactly the live bug: a cancelled-but-paid
      // order silently kept reporting 'processing' forever.
      const checkoutForm: AllegroCheckoutForm = {
        id: 'checkout-3',
        status: 'CANCELLED',
        updatedAt: '2024-01-03T00:00:00Z',
        buyer: { id: 'b3', email: 'b3@example.com', login: 'b3' },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE', finishedAt: '2024-01-03T00:00:00Z' },
      };
      httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

      const incoming = await adapter.getOrder({ externalOrderId: 'checkout-3' });

      expect(incoming.status).toBe('cancelled');
    });

    it('should report cancelled status when the seller cancelled via the panel dropdown (fulfillment.status, #1322 manual E2E)', async () => {
      // The real live bug the manual test hit: the seller used the "Status
      // zamówienia" dropdown's ANULOWANE option, which sets
      // fulfillment.status — NOT the transaction-level `status` field.
      const checkoutForm: AllegroCheckoutForm = {
        id: 'checkout-4',
        fulfillment: { status: 'CANCELLED' },
        updatedAt: '2024-01-04T00:00:00Z',
        buyer: { id: 'b4', email: 'b4@example.com', login: 'b4' },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE', finishedAt: '2024-01-04T00:00:00Z' },
      };
      httpClient.get.mockResolvedValueOnce({ data: checkoutForm, status: 200, headers: {} });

      const incoming = await adapter.getOrder({ externalOrderId: 'checkout-4' });

      expect(incoming.status).toBe('cancelled');
    });

    describe('dispatch time / ship-by (#927)', () => {
      const formWithDelivery = (
        delivery: NonNullable<AllegroCheckoutForm['delivery']>
      ): AllegroCheckoutForm => ({
        id: 'cf',
        updatedAt: '2024-01-01T00:00:00Z',
        buyer: { id: 'b', email: 'b@e.com', login: 'b' },
        lineItems: [
          { id: 'l1', offer: { id: 'o1', name: 'O1' }, quantity: 1, price: { amount: '10.00', currency: 'PLN' } },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE', finishedAt: '2024-01-01T01:00:00Z' },
        delivery,
      });

      it('maps delivery.time.dispatch to the neutral dispatchTime window', async () => {
        httpClient.get.mockResolvedValueOnce({
          data: formWithDelivery({
            time: {
              from: '2024-01-03T10:00:00Z',
              to: '2024-01-03T12:00:00Z',
              dispatch: { from: '2024-01-02T08:00:00Z', to: '2024-01-02T16:00:00Z' },
            },
          }),
          status: 200,
          headers: {},
        });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.dispatchTime).toEqual({
          from: '2024-01-02T08:00:00Z',
          to: '2024-01-02T16:00:00Z',
        });
        expect(incoming.deliveryTime).toEqual({
          from: '2024-01-03T10:00:00Z',
          to: '2024-01-03T12:00:00Z',
        });
      });

      it('ignores the deprecated guaranteed window and leaves dispatchTime undefined when no dispatch', async () => {
        httpClient.get.mockResolvedValueOnce({
          data: formWithDelivery({
            time: { guaranteed: { from: '2024-01-03T10:00:00Z', to: '2024-01-03T12:00:00Z' } },
          }),
          status: 200,
          headers: {},
        });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.dispatchTime).toBeUndefined();
        expect(incoming.deliveryTime).toBeUndefined();
      });

      it('leaves dispatchTime undefined when the delivery block has no time', async () => {
        httpClient.get.mockResolvedValueOnce({
          data: formWithDelivery({ method: { id: 'm1', name: 'Courier' } }),
          status: 200,
          headers: {},
        });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.dispatchTime).toBeUndefined();
      });
    });

    describe('totals — shipping cost (#454)', () => {
      const baseForm = (): AllegroCheckoutForm => ({
        id: 'cf',
        updatedAt: '2024-01-01T00:00:00Z',
        buyer: { id: 'b', email: 'b@e.com', login: 'b' },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '22.49', currency: 'PLN' } },
        payment: { type: 'ONLINE' },
      });

      it('should compute subtotal and shipping correctly when delivery.cost is present', async () => {
        const form = baseForm();
        form.delivery = { cost: { amount: '12.49', currency: 'PLN' } };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.totals).toEqual({
          subtotal: 10,
          tax: 0,
          shipping: 12.49,
          total: 22.49,
          currency: 'PLN',
          taxTreatment: 'inclusive',
        });
      });

      it('should fall back to total - subtotal when delivery.cost is absent', async () => {
        const form = baseForm();
        // No `delivery` block — fallback path.
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.totals.shipping).toBe(12.49);
      });

      it('should clamp shipping to 0 when subtotal exceeds total (defensive)', async () => {
        const form = baseForm();
        form.lineItems = [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 5,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ];
        form.summary = { totalToPay: { amount: '30.00', currency: 'PLN' } };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.totals.subtotal).toBe(50);
        expect(incoming.totals.shipping).toBe(0);
        expect(incoming.totals.total).toBe(30);
      });

      it('should report shipping=0 when delivery.cost is explicitly 0.00 (free delivery)', async () => {
        // Locks in the right code path: a `||` regression would pass this test
        // accidentally because subtotal == total, but the assertion that
        // `delivery.cost` was the source still belongs in the suite — future
        // edits that diverge the two paths (e.g. tax handling) will catch it.
        const form = baseForm();
        form.delivery = { cost: { amount: '0.00', currency: 'PLN' } };
        form.summary = { totalToPay: { amount: '10.00', currency: 'PLN' } };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.totals).toEqual({
          subtotal: 10,
          tax: 0,
          shipping: 0,
          total: 10,
          currency: 'PLN',
          taxTreatment: 'inclusive',
        });
      });
    });

    describe('placedAt — buyer-placed time from lineItems[].boughtAt (#926)', () => {
      const formWithBoughtAt = (boughtAts: Array<string | undefined>): AllegroCheckoutForm => ({
        id: 'cf',
        updatedAt: '2024-01-01T00:00:00Z',
        buyer: { id: 'b', email: 'b@e.com', login: 'b' },
        lineItems: boughtAts.map((boughtAt, i) => ({
          id: `l${i}`,
          offer: { id: `o${i}`, name: `O${i}` },
          quantity: 1,
          price: { amount: '10.00', currency: 'PLN' },
          ...(boughtAt !== undefined && { boughtAt }),
        })),
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE' },
      });

      it('should surface a single boughtAt as placedAt', async () => {
        httpClient.get.mockResolvedValueOnce({
          data: formWithBoughtAt(['2026-05-31T16:00:00.000Z']),
          status: 200,
          headers: {},
        });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.placedAt).toBe('2026-05-31T16:00:00.000Z');
      });

      it('should pick the earliest boughtAt across line items', async () => {
        httpClient.get.mockResolvedValueOnce({
          data: formWithBoughtAt([
            '2026-05-31T18:00:00.000Z',
            '2026-05-31T16:00:00.000Z',
            '2026-05-31T17:00:00.000Z',
          ]),
          status: 200,
          headers: {},
        });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.placedAt).toBe('2026-05-31T16:00:00.000Z');
      });

      it('should leave placedAt undefined when no line item carries boughtAt', async () => {
        httpClient.get.mockResolvedValueOnce({
          data: formWithBoughtAt([undefined, undefined]),
          status: 200,
          headers: {},
        });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.placedAt).toBeUndefined();
      });

      it('should skip an unparseable boughtAt and use the earliest valid one', async () => {
        httpClient.get.mockResolvedValueOnce({
          data: formWithBoughtAt(['not-a-date', '2026-05-31T16:00:00.000Z']),
          status: 200,
          headers: {},
        });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.placedAt).toBe('2026-05-31T16:00:00.000Z');
      });

      it('should leave placedAt undefined when every boughtAt is unparseable (no ingestion throw)', async () => {
        httpClient.get.mockResolvedValueOnce({
          data: formWithBoughtAt(['not-a-date', 'also-bad']),
          status: 200,
          headers: {},
        });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.placedAt).toBeUndefined();
      });
    });

    describe('shippingAddress — delivery.address preference (#457)', () => {
      const baseForm = (): AllegroCheckoutForm => ({
        id: 'cf',
        updatedAt: '2024-01-01T00:00:00Z',
        buyer: {
          id: 'b',
          email: 'b@e.com',
          login: 'b',
          firstName: 'Buyer',
          lastName: 'Profile',
          phoneNumber: '+48000000000',
          address: {
            street: 'Profile Street 1',
            city: 'BuyerCity',
            zipCode: '00-001',
            countryCode: 'PL',
          },
        },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE' },
      });

      it('should prefer delivery.address over buyer.address for shippingAddress', async () => {
        const form = baseForm();
        form.delivery = {
          address: {
            firstName: 'Recipient',
            lastName: 'Different',
            companyName: 'Acme Sp. z o.o.',
            street: 'Delivery Street 99',
            city: 'DeliveryCity',
            zipCode: '99-999',
            countryCode: 'PL',
            phoneNumber: '+48999999999',
          },
        };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.shippingAddress).toEqual({
          firstName: 'Recipient',
          lastName: 'Different',
          company: 'Acme Sp. z o.o.',
          address1: 'Delivery Street 99',
          city: 'DeliveryCity',
          postalCode: '99-999',
          country: 'PL',
          phone: '+48999999999',
        });
      });

      it('should carry the resolved shipping street data onto billingAddress when a VAT invoice was requested (#2822)', async () => {
        // Regression: billingAddress must never be a standalone object with
        // blank address1/city/postalCode/country — such an object is truthy
        // and defeats a caller's `billingAddress ?? shippingAddress` fallback
        // (e.g. invoice-issuance buyer-profile resolution) with an address
        // that has no real street data, even though a real one exists.
        const form = baseForm();
        form.delivery = {
          address: {
            firstName: 'Recipient',
            lastName: 'Different',
            street: 'Delivery Street 99',
            city: 'DeliveryCity',
            zipCode: '99-999',
            countryCode: 'PL',
            phoneNumber: '+48999999999',
          },
        };
        form.invoice = {
          address: {
            company: {
              name: 'Acme Sp. z o.o.',
              ids: [{ type: 'PL_NIP', value: '5252674798' }],
            },
          },
        };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.billingAddress).toMatchObject({
          address1: 'Delivery Street 99',
          city: 'DeliveryCity',
          postalCode: '99-999',
          country: 'PL',
          company: 'Acme Sp. z o.o.',
          taxId: '5252674798',
        });
      });

      it('should fall back to buyer.address when delivery.address is undefined', async () => {
        const form = baseForm();
        // No `delivery` block at all.
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.shippingAddress).toMatchObject({
          firstName: 'Buyer',
          lastName: 'Profile',
          address1: 'Profile Street 1',
          city: 'BuyerCity',
          postalCode: '00-001',
          country: 'PL',
          phone: '+48000000000',
        });
      });

      it('should fall back to buyer.address when delivery.address is an empty object', async () => {
        // Pickup-point order: parcel goes to delivery.pickupPoint (#458 scope),
        // delivery.address is empty {}. Without the empty-guard, we'd emit
        // empty strings — worse than today's buyer.address fallback.
        const form = baseForm();
        form.delivery = { address: {} };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.shippingAddress?.city).toBe('BuyerCity');
        expect(incoming.shippingAddress?.address1).toBe('Profile Street 1');
      });

      it('should fall back to buyer.address when delivery.address has only name fields (no geography)', async () => {
        // Defensive: a delivery.address with firstName/lastName but no
        // street/city/zipCode is geographically meaningless — the empty-guard
        // pushes it to the buyer.address fallback rather than emitting empty
        // strings. This case is exotic but cheap to lock in.
        const form = baseForm();
        form.delivery = {
          address: {
            firstName: 'Recipient',
            lastName: 'NoGeography',
          },
        };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.shippingAddress?.firstName).toBe('Buyer'); // from buyer.address
        expect(incoming.shippingAddress?.address1).toBe('Profile Street 1');
      });
    });

    describe('shipping (#455)', () => {
      const baseForm = (): AllegroCheckoutForm => ({
        id: 'cf',
        updatedAt: '2024-01-01T00:00:00Z',
        buyer: {
          id: 'b',
          email: 'b@e.com',
          login: 'b',
        },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE' },
      });

      it('should populate shipping.methodId and methodName from delivery.method', async () => {
        const form = baseForm();
        form.delivery = {
          method: { id: '1fa56f79-aaa', name: 'InPost Paczkomat' },
        };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.shipping).toEqual({
          methodId: '1fa56f79-aaa',
          methodName: 'InPost Paczkomat',
        });
      });

      it('should leave shipping undefined when delivery.method.id is absent', async () => {
        const form = baseForm();
        form.delivery = { cost: { amount: '12.49', currency: 'PLN' } };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.shipping).toBeUndefined();
      });
    });

    describe('pickupPoint (#458)', () => {
      const baseForm = (): AllegroCheckoutForm => ({
        id: 'cf',
        updatedAt: '2024-01-01T00:00:00Z',
        buyer: {
          id: 'b',
          email: 'b@e.com',
          login: 'b',
          firstName: 'Buyer',
          lastName: 'Profile',
          phoneNumber: '+48000000000',
          address: {
            street: 'Profile Street 1',
            city: 'BuyerCity',
            zipCode: '00-001',
            countryCode: 'PL',
          },
        },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE' },
      });

      it('should populate pickupPoint and synthesize shippingAddress from pickupPoint.address', async () => {
        const form = baseForm();
        // Allegro returns delivery.address as `{}` for pickup-point orders.
        form.delivery = {
          address: {},
          pickupPoint: {
            id: 'POZ08A',
            name: 'Paczkomat POZ08A',
            description: 'Stacja paliw BP',
            address: {
              street: 'ul. Lockerowa 1',
              city: 'Poznań',
              zipCode: '60-001',
              countryCode: 'PL',
            },
          },
        };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.pickupPoint).toEqual({
          id: 'POZ08A',
          name: 'Paczkomat POZ08A',
          description: 'Stacja paliw BP',
          // No POP signal in id/name — Allegro exposes no apm discriminator,
          // so the classifier stays truthfully undefined (#1433).
          pointType: undefined,
        });
        // shippingAddress geography comes from the locker; recipient name+phone
        // remain the buyer's (the parcel is collected by the buyer).
        expect(incoming.shippingAddress).toEqual({
          firstName: 'Buyer',
          lastName: 'Profile',
          address1: 'ul. Lockerowa 1',
          city: 'Poznań',
          postalCode: '60-001',
          country: 'PL',
          phone: '+48000000000',
        });
      });

      it('should leave pickupPoint undefined when delivery.pickupPoint is absent', async () => {
        const form = baseForm();
        form.delivery = { cost: { amount: '12.49', currency: 'PLN' } };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.pickupPoint).toBeUndefined();
      });

      it('should fall back to buyer.address when pickupPoint.address has no geography', async () => {
        const form = baseForm();
        form.delivery = {
          address: {},
          pickupPoint: {
            id: 'POZ08A',
            name: 'Paczkomat POZ08A',
            // No geography on the locker — defensive fallback.
          },
        };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.pickupPoint).toEqual({
          id: 'POZ08A',
          name: 'Paczkomat POZ08A',
          description: undefined,
          pointType: undefined,
        });
        // Falls back to buyer.address since neither delivery.address nor
        // pickupPoint.address has geography.
        expect(incoming.shippingAddress?.address1).toBe('Profile Street 1');
        expect(incoming.shippingAddress?.city).toBe('BuyerCity');
      });

      it('should infer pointType pop for a POP- prefixed pickup-point id (#1433)', async () => {
        const form = baseForm();
        form.delivery = {
          address: {},
          pickupPoint: { id: 'POP-OLS19', name: 'PaczkoPunkt POP-OLS19' },
        };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.pickupPoint?.pointType).toBe('pop');
      });

      it('should infer pointType pop from a PaczkoPunkt name without a POP- id (#1433)', async () => {
        const form = baseForm();
        form.delivery = {
          address: {},
          pickupPoint: { id: 'OLS19X', name: 'InPost PaczkoPunkt at OLS19X' },
        };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.pickupPoint?.pointType).toBe('pop');
      });

      it('should leave pointType undefined for a plain locker id with no POP signal (#1433)', async () => {
        const form = baseForm();
        form.delivery = {
          address: {},
          pickupPoint: { id: 'OLS06A', name: 'InPost Paczkomat OLS06A' },
        };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.pickupPoint?.pointType).toBeUndefined();
      });
    });

    describe('fulfilledBySource (#3636)', () => {
      const form = (fulfillment?: AllegroCheckoutForm['fulfillment']): AllegroCheckoutForm => ({
        id: 'cf',
        updatedAt: '2024-01-01T00:00:00Z',
        buyer: { id: 'b', email: 'b@e.com', login: 'b' },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE' },
        ...(fulfillment && { fulfillment }),
      });

      const read = async (
        fulfillment?: AllegroCheckoutForm['fulfillment']
      ): Promise<Awaited<ReturnType<typeof adapter.getOrder>>> => {
        httpClient.get.mockResolvedValueOnce({ data: form(fulfillment), status: 200, headers: {} });
        return adapter.getOrder({ externalOrderId: 'cf' });
      };

      it('should assert fulfilledBySource for a One Fulfillment (ALLEGRO) order', async () => {
        const incoming = await read({ status: 'NEW', provider: { id: 'ALLEGRO' } });
        expect(incoming.fulfilledBySource).toBe(true);
      });

      it('should leave fulfilledBySource unset when the seller manages the order', async () => {
        const incoming = await read({ status: 'NEW', provider: { id: 'SELLER' } });
        expect(incoming.fulfilledBySource).toBeUndefined();
        expect('fulfilledBySource' in incoming).toBe(false);
      });

      it('should leave fulfilledBySource unset when no provider is reported', async () => {
        expect((await read({ status: 'NEW' })).fulfilledBySource).toBeUndefined();
        expect((await read()).fulfilledBySource).toBeUndefined();
      });
    });

    describe('deliverySmart (#738)', () => {
      const baseForm = (): AllegroCheckoutForm => ({
        id: 'cf',
        updatedAt: '2024-01-01T00:00:00Z',
        buyer: {
          id: 'b',
          email: 'b@e.com',
          login: 'b',
          firstName: 'Buyer',
          lastName: 'Profile',
          phoneNumber: '+48000000000',
          address: {
            street: 'Profile Street 1',
            city: 'BuyerCity',
            zipCode: '00-001',
            countryCode: 'PL',
          },
        },
        lineItems: [
          {
            id: 'l1',
            offer: { id: 'o1', name: 'O1' },
            quantity: 1,
            price: { amount: '10.00', currency: 'PLN' },
          },
        ],
        summary: { totalToPay: { amount: '10.00', currency: 'PLN' } },
        payment: { type: 'ONLINE' },
      });

      it('should populate deliverySmart=true when delivery.smart is true', async () => {
        const form = baseForm();
        form.delivery = { smart: true };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.deliverySmart).toBe(true);
      });

      it('should populate deliverySmart=false when delivery.smart is false', async () => {
        const form = baseForm();
        form.delivery = { smart: false };
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.deliverySmart).toBe(false);
      });

      it('should leave deliverySmart undefined when delivery block is absent', async () => {
        const form = baseForm();
        // No `delivery` block at all — covers `delivery === undefined`.
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.deliverySmart).toBeUndefined();
      });

      it('should leave deliverySmart undefined when delivery block is present but smart key is missing', async () => {
        const form = baseForm();
        // `delivery` present but no `smart` — guards the `?.smart` optional
        // chain's "present-but-missing-key" branch explicitly.
        form.delivery = {};
        httpClient.get.mockResolvedValueOnce({ data: form, status: 200, headers: {} });

        const incoming = await adapter.getOrder({ externalOrderId: 'cf' });

        expect(incoming.deliverySmart).toBeUndefined();
      });
    });
  });

  describe('SourceOptionsReader (#472 / #474)', () => {
    describe('listOrderStatuses', () => {
      it('returns the documented Allegro order-status enum', async () => {
        const result = await adapter.listOrderStatuses();
        expect(result).toEqual(
          expect.arrayContaining([
            { value: 'BOUGHT', label: 'Bought (awaiting payment)' },
            { value: 'READY_FOR_PROCESSING', label: 'Ready for processing (paid)' },
            { value: 'CANCELLED', label: 'Cancelled' },
          ])
        );
        expect(result).toHaveLength(4);
      });

      it('does not call the Allegro HTTP client', async () => {
        await adapter.listOrderStatuses();
        expect(httpClient.get).not.toHaveBeenCalled();
      });
    });

    describe('listPaymentMethods', () => {
      it('returns the documented Allegro payment-type enum', async () => {
        const result = await adapter.listPaymentMethods();
        expect(result).toEqual(
          expect.arrayContaining([
            { value: 'ONLINE', label: 'Online payment (Allegro Pay / card / instant transfer)' },
            { value: 'CASH_ON_DELIVERY', label: 'Cash on delivery' },
            { value: 'WIRE_TRANSFER', label: 'Bank transfer outside Allegro Finance' },
          ])
        );
        expect(result).toHaveLength(5);
      });

      it('does not call the Allegro HTTP client', async () => {
        await adapter.listPaymentMethods();
        expect(httpClient.get).not.toHaveBeenCalled();
      });
    });

    describe('listDeliveryMethods', () => {
      const PACZKOMAT_ID = '1fa56f79-aaa1-aaaa-aaaa-aaaaaaaaaaaa';
      const KURIER_ID = '2bc67g80-bbb2-bbbb-bbbb-bbbbbbbbbbbb';
      const DPD_ID = '3cd78h91-ccc3-cccc-cccc-cccccccccccc';

      // Helper: queue the canonical method-catalogue mocks. The adapter
      // queries `/sale/delivery-methods` once per seller-marketplace
      // (allegro-pl, allegro-cz, allegro-sk, allegro-hu) in parallel, so we
      // queue four responses. The default behavior — same content for every
      // marketplace — is fine for tests that don't care about cross-marketplace
      // overlap; tests that DO care pass `perMarketplace` to vary by index.
      // Dispatched in Promise.all order with `/sale/shipping-rates`.
      function mockDeliveryMethodsCatalogue(
        entries: Array<{ id: string; name: string }>,
        perMarketplace?: {
          [K in 'allegro-pl' | 'allegro-cz' | 'allegro-sk' | 'allegro-hu']?: Array<{
            id: string;
            name: string;
          }>;
        }
      ): void {
        const marketplaces = ['allegro-pl', 'allegro-cz', 'allegro-sk', 'allegro-hu'] as const;
        for (const marketplace of marketplaces) {
          const methods = perMarketplace?.[marketplace] ?? entries;
          httpClient.get.mockResolvedValueOnce({
            data: {
              deliveryMethods: methods.map((e) => ({
                id: e.id,
                name: e.name,
                marketplaces: [marketplace],
                dispatchCountry: 'PL',
                destinationCountry:
                  marketplace === 'allegro-pl' ? 'PL' : marketplace.split('-')[1].toUpperCase(),
              })),
            },
            status: 200,
            headers: {},
          });
        }
      }

      it('flattens carrier methods across rate-tables, deduped by methodId, with names resolved from the catalogue', async () => {
        // Step 1 fires `/sale/shipping-rates` and `/sale/delivery-methods` in
        // parallel; jest's mockResolvedValueOnce queue dequeues in call order.
        httpClient.get.mockResolvedValueOnce({
          data: {
            shippingRates: [
              { id: 'rate-set-1', name: 'Cennik główny' },
              { id: 'rate-set-2', name: 'Cennik premium' },
            ],
          },
          status: 200,
          headers: {},
        });
        mockDeliveryMethodsCatalogue([
          { id: PACZKOMAT_ID, name: 'Allegro Paczkomaty InPost' },
          { id: KURIER_ID, name: 'Allegro Kurier24 InPost' },
          { id: DPD_ID, name: 'DPD' },
        ]);
        // Rate-table response carries only `id` on each rate's deliveryMethod
        // — names live on the catalogue. Mirrors the live API shape (#496).
        httpClient.get.mockResolvedValueOnce({
          data: {
            id: 'rate-set-1',
            name: 'Cennik główny',
            rates: [
              { deliveryMethod: { id: PACZKOMAT_ID } },
              { deliveryMethod: { id: KURIER_ID } },
            ],
          },
          status: 200,
          headers: {},
        });
        httpClient.get.mockResolvedValueOnce({
          data: {
            id: 'rate-set-2',
            name: 'Cennik premium',
            rates: [
              { deliveryMethod: { id: PACZKOMAT_ID } }, // dup
              { deliveryMethod: { id: DPD_ID } },
            ],
          },
          status: 200,
          headers: {},
        });

        const result = await adapter.listDeliveryMethods();

        expect(httpClient.get).toHaveBeenNthCalledWith(1, '/sale/shipping-rates');
        // Catalogue is fanned out across PL + CZ + SK + HU because PL-seller
        // cenniki carry method ids belonging to destination marketplaces too
        // (the buyer-side "do Czech / do Słowacji / do Węgier" variants live
        // under their own marketplace catalogue, not allegro-pl).
        expect(httpClient.get).toHaveBeenNthCalledWith(2, '/sale/delivery-methods', {
          queryParams: { marketplace: 'allegro-pl' },
        });
        expect(httpClient.get).toHaveBeenNthCalledWith(3, '/sale/delivery-methods', {
          queryParams: { marketplace: 'allegro-cz' },
        });
        expect(httpClient.get).toHaveBeenNthCalledWith(4, '/sale/delivery-methods', {
          queryParams: { marketplace: 'allegro-sk' },
        });
        expect(httpClient.get).toHaveBeenNthCalledWith(5, '/sale/delivery-methods', {
          queryParams: { marketplace: 'allegro-hu' },
        });
        expect(httpClient.get).toHaveBeenNthCalledWith(6, '/sale/shipping-rates/rate-set-1');
        expect(httpClient.get).toHaveBeenNthCalledWith(7, '/sale/shipping-rates/rate-set-2');
        expect(result).toEqual([
          { value: PACZKOMAT_ID, label: 'Allegro Paczkomaty InPost' },
          { value: KURIER_ID, label: 'Allegro Kurier24 InPost' },
          { value: DPD_ID, label: 'DPD' },
        ]);
      });

      it('falls back to the id as label when a method is absent from the catalogue (#496 defensive)', async () => {
        const ORPHAN_ID = '99999999-aaaa-bbbb-cccc-dddddddddddd';
        httpClient.get.mockResolvedValueOnce({
          data: { shippingRates: [{ id: 'rate-set-1', name: 'Cennik' }] },
          status: 200,
          headers: {},
        });
        // Catalogue only knows about PACZKOMAT — the rate-table also references
        // ORPHAN_ID, which should fall through to id-as-label.
        mockDeliveryMethodsCatalogue([{ id: PACZKOMAT_ID, name: 'Allegro Paczkomaty InPost' }]);
        httpClient.get.mockResolvedValueOnce({
          data: {
            id: 'rate-set-1',
            name: 'Cennik',
            rates: [
              { deliveryMethod: { id: PACZKOMAT_ID } },
              { deliveryMethod: { id: ORPHAN_ID } },
            ],
          },
          status: 200,
          headers: {},
        });

        const result = await adapter.listDeliveryMethods();
        expect(result).toEqual([
          { value: PACZKOMAT_ID, label: 'Allegro Paczkomaty InPost' },
          { value: ORPHAN_ID, label: ORPHAN_ID },
        ]);
      });

      it('prefers the catalogue name over a name carried on the rate itself', async () => {
        // Edge case: if Allegro ever does inline a name on the rate (legacy
        // shape, or a future-shape change), the canonical catalogue still
        // wins — single source of truth.
        httpClient.get.mockResolvedValueOnce({
          data: { shippingRates: [{ id: 'rate-set-1', name: 'Cennik' }] },
          status: 200,
          headers: {},
        });
        mockDeliveryMethodsCatalogue([{ id: PACZKOMAT_ID, name: 'Allegro Paczkomaty InPost' }]);
        httpClient.get.mockResolvedValueOnce({
          data: {
            id: 'rate-set-1',
            name: 'Cennik',
            rates: [{ deliveryMethod: { id: PACZKOMAT_ID, name: 'Stale name from rate' } }],
          },
          status: 200,
          headers: {},
        });

        const result = await adapter.listDeliveryMethods();
        expect(result).toEqual([{ value: PACZKOMAT_ID, label: 'Allegro Paczkomaty InPost' }]);
      });

      it('unions catalogues across PL/CZ/SK/HU marketplaces so cross-border ids resolve', async () => {
        // PL-seller cennik referencing one PL-side method (Paczkomat) and
        // one CZ-side method (the buyer-facing Czech variant) — if we only
        // queried allegro-pl the CZ id would fall back to a UUID label.
        httpClient.get.mockResolvedValueOnce({
          data: { shippingRates: [{ id: 'rate-set-1', name: 'Cennik' }] },
          status: 200,
          headers: {},
        });
        mockDeliveryMethodsCatalogue(
          [], // unused fallback
          {
            'allegro-pl': [{ id: PACZKOMAT_ID, name: 'Allegro Paczkomaty InPost' }],
            'allegro-cz': [{ id: KURIER_ID, name: 'Allegro International Kurier Czechy, InPost' }],
            'allegro-sk': [],
            'allegro-hu': [],
          }
        );
        httpClient.get.mockResolvedValueOnce({
          data: {
            id: 'rate-set-1',
            name: 'Cennik',
            rates: [
              { deliveryMethod: { id: PACZKOMAT_ID } },
              { deliveryMethod: { id: KURIER_ID } },
            ],
          },
          status: 200,
          headers: {},
        });

        const result = await adapter.listDeliveryMethods();
        expect(result).toEqual([
          { value: PACZKOMAT_ID, label: 'Allegro Paczkomaty InPost' },
          { value: KURIER_ID, label: 'Allegro International Kurier Czechy, InPost' },
        ]);
      });

      it('returns empty list when seller has no rate-tables', async () => {
        // Step 1 still fires the shipping-rates call AND the four
        // catalogue calls (PL + CZ + SK + HU) in parallel; the catalogue
        // loads are wasted work in this branch but the early-return on
        // empty rate-set ids prevents any per-id detail fetches.
        httpClient.get.mockResolvedValueOnce({
          data: { shippingRates: [] },
          status: 200,
          headers: {},
        });
        mockDeliveryMethodsCatalogue([]);

        const result = await adapter.listDeliveryMethods();
        expect(result).toEqual([]);
        expect(httpClient.get).toHaveBeenCalledTimes(5);
      });

      it('falls back to deliveryMethod.id as label when name is missing from both catalogue and rate', async () => {
        httpClient.get.mockResolvedValueOnce({
          data: { shippingRates: [{ id: 'rate-set-1', name: 'Cennik główny' }] },
          status: 200,
          headers: {},
        });
        // Catalogue empty — forces the chain to fall through to the
        // rate-inline name (also missing here), then to the id.
        mockDeliveryMethodsCatalogue([]);
        httpClient.get.mockResolvedValueOnce({
          data: {
            id: 'rate-set-1',
            name: 'Cennik główny',
            rates: [{ deliveryMethod: { id: PACZKOMAT_ID } }],
          },
          status: 200,
          headers: {},
        });

        const result = await adapter.listDeliveryMethods();
        expect(result).toEqual([{ value: PACZKOMAT_ID, label: PACZKOMAT_ID }]);
      });

      it('skips rate entries without deliveryMethod.id', async () => {
        httpClient.get.mockResolvedValueOnce({
          data: { shippingRates: [{ id: 'rate-set-1', name: 'Cennik główny' }] },
          status: 200,
          headers: {},
        });
        // Catalogue empty here so the rate-inline 'Paczkomat' name is the one
        // that lands as the label — covers the legacy fallback path.
        mockDeliveryMethodsCatalogue([]);
        httpClient.get.mockResolvedValueOnce({
          data: {
            id: 'rate-set-1',
            name: 'Cennik główny',
            rates: [
              { deliveryMethod: { id: PACZKOMAT_ID, name: 'Paczkomat' } },
              {}, // malformed entry
              { deliveryMethod: { name: 'No id' } },
            ],
          },
          status: 200,
          headers: {},
        });

        const result = await adapter.listDeliveryMethods();
        expect(result).toEqual([{ value: PACZKOMAT_ID, label: 'Paczkomat' }]);
      });

      // Defensive coverage for the #494 failure mode: rate-tables exist and
      // contain rates, but the parser recognises zero of them. Asserts the
      // operator-visible warn fires so the next API-shape regression is loud,
      // not silent.
      it('warns when rate-tables have rates but parser yields zero methods', async () => {
        const warnSpy = jest
          .spyOn((adapter as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn')
          .mockImplementation(() => {});

        httpClient.get.mockResolvedValueOnce({
          data: { shippingRates: [{ id: 'rate-set-1', name: 'Cennik' }] },
          status: 200,
          headers: {},
        });
        mockDeliveryMethodsCatalogue([]);
        httpClient.get.mockResolvedValueOnce({
          data: {
            id: 'rate-set-1',
            name: 'Cennik',
            // Two rates, neither has a recognised `deliveryMethod.id` — mirrors
            // the live shape we'd see if Allegro renamed the field again.
            rates: [{}, { deliveryMethod: { name: 'No id' } }],
          },
          status: 200,
          headers: {},
        });

        const result = await adapter.listDeliveryMethods();

        expect(result).toEqual([]);
        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringMatching(/produced 0 delivery methods.*possible API shape regression/i)
        );

        warnSpy.mockRestore();
      });

      // Diagnostic for the bug surfaced live on #496/PR #497: if the
      // catalogue is empty (or scoped to the wrong marketplace), every
      // method id misses the lookup and the dropdown shows UUIDs. Asserts
      // the operator-visible warn fires so the cause is loud, not silent.
      it('warns when method ids cannot be resolved from the catalogue', async () => {
        const warnSpy = jest
          .spyOn((adapter as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn')
          .mockImplementation(() => {});

        httpClient.get.mockResolvedValueOnce({
          data: { shippingRates: [{ id: 'rate-set-1', name: 'Cennik' }] },
          status: 200,
          headers: {},
        });
        // Catalogue empty — simulates a scope mismatch (wrong marketplace,
        // pagination cut, namespace drift, etc).
        mockDeliveryMethodsCatalogue([]);
        httpClient.get.mockResolvedValueOnce({
          data: {
            id: 'rate-set-1',
            name: 'Cennik',
            rates: [
              { deliveryMethod: { id: PACZKOMAT_ID } },
              { deliveryMethod: { id: KURIER_ID } },
            ],
          },
          status: 200,
          headers: {},
        });

        const result = await adapter.listDeliveryMethods();

        // Result is non-empty (parser worked), but every label is the id
        // — the unresolved diagnostic must fire.
        expect(result).toEqual([
          { value: PACZKOMAT_ID, label: PACZKOMAT_ID },
          { value: KURIER_ID, label: KURIER_ID },
        ]);
        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringMatching(/2\/2 method ids could not be resolved.*falling back to UUIDs/i)
        );

        warnSpy.mockRestore();
      });
    });
  });

  describe('listRefunds (#4100)', () => {
    const refund = (id: string, orderId: string, status = 'SUCCESS'): unknown => ({
      id,
      status,
      order: { id: orderId },
      totalValue: { amount: '12.50', currency: 'PLN' },
      createdAt: '2026-11-16T20:44:36.650Z',
    });

    it('should filter by order.id and page with limit and offset', async () => {
      httpClient.get.mockResolvedValue({ data: { refunds: [refund('r1', 'cf-1')] } } as never);

      const result = await adapter.listRefunds({ externalOrderId: 'cf-1' });

      expect(httpClient.get).toHaveBeenCalledWith('/payments/refunds', {
        queryParams: { 'order.id': 'cf-1', limit: 100, offset: 0 },
      });
      expect(result).toEqual([
        {
          externalRefundId: 'r1',
          amount: '12.50',
          currency: 'PLN',
          occurredAt: new Date('2026-11-16T20:44:36.650Z'),
        },
      ]);
    });

    it('should drop refunds that name another order and unsettled ones', async () => {
      httpClient.get.mockResolvedValue({
        data: {
          refunds: [
            refund('mine', 'cf-1'),
            refund('other', 'cf-2'),
            refund('pending', 'cf-1', 'PENDING'),
          ],
        },
      } as never);

      const result = await adapter.listRefunds({ externalOrderId: 'cf-1' });

      expect(result.map((r) => r.externalRefundId)).toEqual(['mine']);
    });

    it('should return an empty list when the order has no refunds', async () => {
      httpClient.get.mockResolvedValue({ data: {} } as never);

      await expect(adapter.listRefunds({ externalOrderId: 'cf-1' })).resolves.toEqual([]);
      expect(httpClient.get).toHaveBeenCalledTimes(1);
    });

    it('should propagate a 4xx so the caller decides how to report it', async () => {
      httpClient.get.mockRejectedValue(new AllegroApiException('Forbidden', 403));

      await expect(adapter.listRefunds({ externalOrderId: 'cf-1' })).rejects.toThrow('Forbidden');
    });

    it('should stop after the page bound even when every page is full', async () => {
      const fullPage = Array.from({ length: 100 }, (_, i) => refund(`r${i}`, 'cf-1'));
      httpClient.get.mockResolvedValue({ data: { refunds: fullPage } } as never);

      await adapter.listRefunds({ externalOrderId: 'cf-1' });

      expect(httpClient.get).toHaveBeenCalledTimes(10);
    });

    it('should stop paging at the first short page', async () => {
      httpClient.get
        .mockResolvedValueOnce({
          data: { refunds: Array.from({ length: 100 }, (_, i) => refund(`a${i}`, 'cf-1')) },
        } as never)
        .mockResolvedValueOnce({ data: { refunds: [refund('b1', 'cf-1')] } } as never);

      const result = await adapter.listRefunds({ externalOrderId: 'cf-1' });

      expect(httpClient.get).toHaveBeenCalledTimes(2);
      expect(result).toHaveLength(101);
    });
  });
});
