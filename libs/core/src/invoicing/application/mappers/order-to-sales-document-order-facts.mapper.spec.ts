/**
 * toSalesDocumentOrderFacts — unit spec (#2173)
 *
 * @module libs/core/src/invoicing/application/mappers
 */
import { toSalesDocumentOrderFacts } from './order-to-sales-document-order-facts.mapper';
import type { Order } from '@openlinker/core/orders';
import { PaymentMethodValues } from '@openlinker/core/orders';
import { SalesDocumentPaymentMethodValues } from '@openlinker/core/sales-documents';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-1',
    status: 'processing',
    items: [{ id: 'i1', productId: 'p1', quantity: 2, price: 10, name: 'Widget' }],
    totals: {
      subtotal: 20,
      tax: 0,
      shipping: 0,
      total: 20,
      currency: 'PLN',
      taxTreatment: 'inclusive',
    },
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('toSalesDocumentOrderFacts (#2173)', () => {
  it('should build facts from the delivery (shipping) address country, never billing', () => {
    const order = makeOrder({
      shippingAddress: {
        address1: 'ul. Testowa 1',
        city: 'Poznań',
        postalCode: '60-001',
        country: 'PL',
      },
      billingAddress: {
        address1: 'ul. Inna 2',
        city: 'Berlin',
        postalCode: '10115',
        country: 'DE',
      },
    });

    const facts = toSalesDocumentOrderFacts(order, null);

    expect(facts).toEqual({
      country: 'PL',
      totalGross: 20,
      currency: 'PLN',
      taxTreatment: 'inclusive',
      buyerHasTaxId: undefined,
      sourceConnectionId: null,
      // #4488: no placement time, so the record's own creation stands in.
      placedAt: order.createdAt,
    });
  });

  it('should read Rest of world when the order has no shipping address at all (never falls back to billing)', () => {
    const order = makeOrder({
      billingAddress: {
        address1: 'ul. Inna 2',
        city: 'Berlin',
        postalCode: '10115',
        country: 'DE',
      },
    });

    expect(toSalesDocumentOrderFacts(order, null).country).toBe('*');
  });

  it('should read Rest of world when the shipping address country is a blank string', () => {
    const order = makeOrder({
      shippingAddress: {
        address1: 'ul. Testowa 1',
        city: 'Poznań',
        postalCode: '60-001',
        country: '   ',
      },
    });

    expect(toSalesDocumentOrderFacts(order, null).country).toBe('*');
  });

  it('should leave buyerHasTaxId undefined when no address asserted a tax id, even for a company buyer (#2599)', () => {
    const order = makeOrder({
      shippingAddress: {
        company: 'Acme Sp. z o.o.',
        address1: 'ul. Testowa 1',
        city: 'Poznań',
        postalCode: '60-001',
        country: 'PL',
      },
    });

    const facts = toSalesDocumentOrderFacts(order, null);

    expect(facts?.buyerHasTaxId).toBeUndefined();
  });

  it('should report buyerHasTaxId true from the billing address tax id (#2599)', () => {
    const order = makeOrder({
      shippingAddress: {
        address1: 'ul. Testowa 1',
        city: 'Poznań',
        postalCode: '60-001',
        country: 'PL',
      },
      billingAddress: {
        address1: 'ul. Testowa 1',
        city: 'Poznań',
        postalCode: '60-001',
        country: 'PL',
        taxId: '1234567890',
      },
    });

    expect(toSalesDocumentOrderFacts(order, null)?.buyerHasTaxId).toBe(true);
  });

  it('should report buyerHasTaxId false only when the source asserted the buyer has none (#2599)', () => {
    const order = makeOrder({
      shippingAddress: {
        address1: 'ul. Testowa 1',
        city: 'Poznań',
        postalCode: '60-001',
        country: 'PL',
        taxId: null,
      },
    });

    expect(toSalesDocumentOrderFacts(order, null)?.buyerHasTaxId).toBe(false);
  });

  it('should carry taxTreatment verbatim, including absent (never re-derived)', () => {
    const order = makeOrder({
      shippingAddress: {
        address1: 'ul. Testowa 1',
        city: 'Poznań',
        postalCode: '60-001',
        country: 'PL',
      },
      totals: {
        subtotal: 100,
        tax: 0,
        shipping: 0,
        total: 100,
        currency: 'EUR',
        // taxTreatment intentionally absent
      },
    });

    const facts = toSalesDocumentOrderFacts(order, null);

    expect(facts?.taxTreatment).toBeUndefined();
    expect(facts?.currency).toBe('EUR');
    expect(facts?.totalGross).toBe(100);
  });

  it('should prefer totalTaxTreatment over taxTreatment when a source asserts total is gross despite net line prices (#2829)', () => {
    const order = makeOrder({
      shippingAddress: {
        address1: 'ul. Testowa 1',
        city: 'Poznań',
        postalCode: '60-001',
        country: 'PL',
      },
      totals: {
        subtotal: 83.32,
        tax: 16.67,
        shipping: 5,
        total: 99.99,
        currency: 'PLN',
        // PrestaShop-shaped: line prices/subtotal are net, but the order
        // total is genuinely gross.
        taxTreatment: 'exclusive',
        totalTaxTreatment: 'inclusive',
      },
    });

    const facts = toSalesDocumentOrderFacts(order, null);

    expect(facts?.taxTreatment).toBe('inclusive');
    expect(facts?.totalGross).toBe(99.99);
  });

  it('should fall back to taxTreatment when totalTaxTreatment is absent', () => {
    const order = makeOrder({
      shippingAddress: {
        address1: 'ul. Testowa 1',
        city: 'Poznań',
        postalCode: '60-001',
        country: 'PL',
      },
      totals: {
        subtotal: 20,
        tax: 0,
        shipping: 0,
        total: 20,
        currency: 'PLN',
        taxTreatment: 'exclusive',
      },
    });

    expect(toSalesDocumentOrderFacts(order, null)?.taxTreatment).toBe('exclusive');
  });

  it('should honour totalTaxTreatment even when it disagrees downward from taxTreatment', () => {
    // The fallback is `totalTaxTreatment ?? taxTreatment`, which must win in
    // BOTH directions — the sibling test above only proves the
    // exclusive→inclusive override; a regression to `||` or a truthiness
    // check would still pass that one but silently ignore an explicit
    // `'exclusive'` here (a falsy-looking-but-defined string is never the
    // failure mode of `??`, so this guards the direction `||` would break).
    const order = makeOrder({
      shippingAddress: {
        address1: 'ul. Testowa 1',
        city: 'Poznań',
        postalCode: '60-001',
        country: 'PL',
      },
      totals: {
        subtotal: 20,
        tax: 0,
        shipping: 0,
        total: 20,
        currency: 'PLN',
        taxTreatment: 'inclusive',
        totalTaxTreatment: 'exclusive',
      },
    });

    expect(toSalesDocumentOrderFacts(order, null)?.taxTreatment).toBe('exclusive');
  });

  describe('#4437 facts', () => {
    const shippingAddress = { address1: 'a', city: 'c', postalCode: 'p', country: 'PL' };

    it('fills source, payment, wants-invoice and placed date when known', () => {
      const placedAt = new Date('2026-11-30T10:00:00Z');
      const facts = toSalesDocumentOrderFacts(
        makeOrder({
          shippingAddress,
          paymentMethod: 'cash_on_delivery',
          buyerWantsInvoice: true,
          placedAt,
        }),
        'conn-allegro',
      );
      expect(facts).toMatchObject({
        sourceConnectionId: 'conn-allegro',
        paymentMethod: 'cash_on_delivery',
        buyerWantsInvoice: true,
        placedAt,
      });
    });

    it('leaves every unknown fact absent, never false', () => {
      const facts = toSalesDocumentOrderFacts(makeOrder({ shippingAddress, paymentMethod: 'unknown' }), 'conn-a');
      expect(facts).not.toHaveProperty('paymentMethod');
      expect(facts).not.toHaveProperty('buyerWantsInvoice');
    });

    it('falls back to the order creation time when the source reported no placement (#4488)', () => {
      const order = makeOrder({ shippingAddress });
      expect(toSalesDocumentOrderFacts(order, 'conn-a')?.placedAt).toBe(order.createdAt);
    });

    it('keeps a positive "does not want an invoice"', () => {
      expect(toSalesDocumentOrderFacts(makeOrder({ shippingAddress, buyerWantsInvoice: false }), null)?.buyerWantsInvoice).toBe(false);
    });

    it.each([null, '', '   ', '00000000-0000-0000-0000-000000000000'])(
      'reads source %p as unknown',
      (source) => {
        expect(toSalesDocumentOrderFacts(makeOrder({ shippingAddress }), source)?.sourceConnectionId).toBeNull();
      },
    );

    // The routing vocabulary is declared apart from the orders one; this is what keeps them in step.
    it('names every payment method the orders context knows, except unknown', () => {
      expect([...SalesDocumentPaymentMethodValues].sort()).toEqual(
        PaymentMethodValues.filter((value) => value !== 'unknown').sort(),
      );
    });
  });
});
