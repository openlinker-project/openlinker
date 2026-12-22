/**
 * toIssueInvoiceCommand mapper — unit tests
 *
 * Pure function; Order fixtures only. Covers B2B/B2C derivation, multi-line
 * mapping, name/address fallbacks, PII-clean errors, documentType pass-through,
 * and the gross-only price-treatment guard.
 *
 * @module libs/core/src/invoicing/application/mappers
 */
import { addedLineToOrderItem, type Address, type Order, type OrderItem } from '@openlinker/core/orders';

import { InvalidBuyerProfileError } from './errors/invalid-buyer-profile.error';
import { InvalidInvoiceLineError } from './errors/invalid-invoice-line.error';
import { UnsupportedPriceTreatmentError } from './errors/unsupported-price-treatment.error';
import { toIssueInvoiceCommand } from './order-to-issue-invoice-command.mapper';
import type { ResolvedDeliveryLine } from '@openlinker/core/sales-documents';

function makeAddress(overrides: Partial<Address> = {}): Address {
  return {
    firstName: 'Jan',
    lastName: 'Kowalski',
    address1: 'ul. Testowa 1',
    city: 'Poznań',
    postalCode: '60-001',
    country: 'PL',
    ...overrides,
  };
}

function makeItem(overrides: Partial<OrderItem> = {}): OrderItem {
  return {
    id: 'item-1',
    productId: 'prod-1',
    quantity: 1,
    price: 100,
    name: 'Widget',
    ...overrides,
  };
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-1',
    status: 'processing',
    items: [makeItem()],
    // Internally consistent, and it has to be: the mapper refuses an order
    // whose lines contradict its own total. `taxTreatment: 'inclusive'` makes
    // the line's 100 a GROSS figure, so the total is 100 - of which 18.70 is
    // the tax already inside it, not 23 on top.
    totals: {
      subtotal: 81.3,
      tax: 18.7,
      shipping: 0,
      total: 100,
      currency: 'PLN',
      taxTreatment: 'inclusive',
    },
    billingAddress: makeAddress(),
    createdAt: new Date('2026-06-22T10:00:00.000Z'),
    updatedAt: new Date('2026-06-22T10:00:00.000Z'),
    ...overrides,
  };
}

describe('toIssueInvoiceCommand', () => {
  // The realistic cause is a whole-order discount: PrestaShop applies a
  // `CartRule` outside `OrderDetail::setSpecificPrice()`, so the line prices
  // are the pre-discount ones while `total` is net of it. Without this guard
  // the invoice asks the buyer for more than they were charged, with every
  // figure on it internally consistent.
  describe('lines must add up to the order total', () => {
    it('should split a multi-unit line so the document equals the discounted total when the line total is not divisible by its quantity (E-45)', () => {
      // 3 x 60.00 = 180.00 less a 9.19 discount -> 170.81, which 3 units cannot carry evenly.
      const command = toIssueInvoiceCommand({
        order: makeOrder({
          items: [makeItem({ quantity: 3, price: 56.94 })],
          totals: {
            subtotal: 170.81,
            tax: 0,
            shipping: 0,
            total: 170.81,
            discountTotal: 9.19,
            currency: 'PLN',
            taxTreatment: 'inclusive',
          },
        }),
        connectionId: 'conn-1',
      });
      const sum = command.lines.reduce((s, l) => s + Math.round(l.quantity * l.unitPriceGross * 100), 0);
      expect(sum).toBe(17081);
      expect(command.lines.map((l) => [l.quantity, l.unitPriceGross])).toEqual([
        [2, 56.94],
        [1, 56.93],
      ]);
    });

    it('should leave the shipping line untouched and split the goods line when Woo rounds 3 x 55.34 + 12.30 above the total (E-45)', () => {
      const command = toIssueInvoiceCommand({
        order: makeOrder({
          items: [makeItem({ quantity: 3, price: 55.34 })],
          totals: {
            subtotal: 166.01,
            tax: 0,
            shipping: 12.3,
            total: 178.31,
            discountTotal: 5,
            currency: 'PLN',
            taxTreatment: 'inclusive',
          },
        }),
        connectionId: 'conn-1',
      });
      const sum = command.lines.reduce((s, l) => s + Math.round(l.quantity * l.unitPriceGross * 100), 0);
      expect(sum).toBe(17831);
      expect(command.lines[command.lines.length - 1]).toMatchObject({ quantity: 1, unitPriceGross: 12.3 });
    });

    it('should mark the delivery line and every product line so a correction can find delivery without its name (#3290)', () => {
      const command = toIssueInvoiceCommand({
        order: makeOrder({
          items: [makeItem({ quantity: 3, price: 55.34 })],
          totals: {
            subtotal: 166.01,
            tax: 0,
            shipping: 12.3,
            total: 178.31,
            discountTotal: 5,
            currency: 'PLN',
            taxTreatment: 'inclusive',
          },
        }),
        connectionId: 'conn-1',
      });
      const kinds = command.lines.map((line) => line.lineKind);
      expect(kinds[kinds.length - 1]).toBe('delivery');
      expect(kinds.slice(0, -1).every((kind) => kind === 'product')).toBe(true);
    });

    it('should absorb the gap on a single-unit goods line without adding a document line when one exists (E-45)', () => {
      const command = toIssueInvoiceCommand({
        order: makeOrder({
          items: [
            makeItem({ id: 'a', quantity: 3, price: 56.94 }),
            makeItem({ id: 'b', quantity: 1, price: 10 }),
          ],
          totals: {
            subtotal: 180.81,
            tax: 0,
            shipping: 0,
            total: 180.81,
            discountTotal: 1,
            currency: 'PLN',
            taxTreatment: 'inclusive',
          },
        }),
        connectionId: 'conn-1',
      });
      expect(command.lines).toHaveLength(2);
      expect(command.lines[1].unitPriceGross).toBe(9.99);
    });

    it('refuses an order whose total is below what its own lines sum to', () => {
      expect(() =>
        toIssueInvoiceCommand({
          order: makeOrder({
            items: [makeItem({ price: 100, quantity: 1 })],
            totals: {
              subtotal: 100,
              tax: 0,
              shipping: 0,
              // A 10.00 whole-order discount that never reached a line.
              total: 90,
              currency: 'PLN',
              taxTreatment: 'inclusive',
            },
          }),
          connectionId: 'conn-1',
        })
      ).toThrow(InvalidInvoiceLineError);
    });

    it('names both figures so an operator can see which side is wrong', () => {
      try {
        toIssueInvoiceCommand({
          order: makeOrder({
            items: [makeItem({ price: 100, quantity: 1 })],
            totals: {
              subtotal: 100,
              tax: 0,
              shipping: 0,
              total: 90,
              currency: 'PLN',
              taxTreatment: 'inclusive',
            },
          }),
          connectionId: 'conn-1',
        });
        throw new Error('expected the mapper to refuse');
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toContain('100.00');
        expect(message).toContain('90.00');
        // PII-clean, like every other refusal this mapper raises.
        expect(message).not.toContain('Kowalski');
      }
    });

    // The whole point of carrying `discountTotal` (#3365): turn the arithmetic
    // complaint into a diagnosis an operator can act on.
    it('names a whole-order discount that exactly accounts for the difference', () => {
      try {
        toIssueInvoiceCommand({
          order: makeOrder({
            items: [makeItem({ price: 100, quantity: 1 })],
            totals: {
              subtotal: 100,
              tax: 0,
              shipping: 0,
              total: 90,
              discountTotal: 10,
              currency: 'PLN',
              taxTreatment: 'inclusive',
            },
          }),
          connectionId: 'conn-1',
        });
        throw new Error('expected the mapper to refuse');
      } catch (error) {
        expect((error as Error).message).toContain('whole-order discount of 10.00');
        expect((error as Error).message).toContain('exactly the difference');
      }
    });

    // A cause is attributed only when it accounts for the gap. Naming one on a
    // coincidence would send an operator after the wrong thing.
    it('does not attribute the difference to a discount that fails to explain it', () => {
      try {
        toIssueInvoiceCommand({
          order: makeOrder({
            items: [makeItem({ price: 100, quantity: 1 })],
            totals: {
              subtotal: 100,
              tax: 0,
              shipping: 0,
              total: 90,
              discountTotal: 3,
              currency: 'PLN',
              taxTreatment: 'inclusive',
            },
          }),
          connectionId: 'conn-1',
        });
        throw new Error('expected the mapper to refuse');
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toContain('does not by itself account for the difference');
        expect(message).not.toContain('exactly the difference');
      }
    });

    it('says nothing about a discount when the source reported none', () => {
      try {
        toIssueInvoiceCommand({
          order: makeOrder({
            items: [makeItem({ price: 100, quantity: 1 })],
            totals: {
              subtotal: 100,
              tax: 0,
              shipping: 0,
              total: 90,
              currency: 'PLN',
              taxTreatment: 'inclusive',
            },
          }),
          connectionId: 'conn-1',
        });
        throw new Error('expected the mapper to refuse');
      } catch (error) {
        expect((error as Error).message).not.toContain('discount');
      }
    });

    // Float dust from a normal basket is not a discount: 10.10 three times is
    // 30.299999999999997, not 30.30. That is what the tolerance exists for.
    //
    // Note the boundary is `> epsilon`, so a discrepancy of NOMINALLY one whole
    // minor unit sits exactly on it and IEEE-754 decides which side it lands -
    // a 33.33 x 3 basket against a 100.00 total is refused, by 5e-15. Both
    // document mappers share that property. It is not tested here because
    // asserting a coin flip proves nothing; it is written down so nobody reads
    // the tolerance as "a grosz of unexplained difference is fine".
    it('tolerates float dust from a normal basket', () => {
      expect(() =>
        toIssueInvoiceCommand({
          order: makeOrder({
            items: [
              makeItem({ id: 'a', price: 10.1, quantity: 1 }),
              makeItem({ id: 'b', price: 10.1, quantity: 1 }),
              makeItem({ id: 'c', price: 10.1, quantity: 1 }),
            ],
            totals: {
              subtotal: 30.3,
              tax: 0,
              shipping: 0,
              total: 30.3,
              currency: 'PLN',
              taxTreatment: 'inclusive',
            },
          }),
          connectionId: 'conn-1',
        })
      ).not.toThrow();
    });

    it('counts the shipping line, so a shipped order is not refused for carrying one', () => {
      const cmd = toIssueInvoiceCommand({
        order: makeOrder({
          items: [makeItem({ price: 100, quantity: 1 })],
          totals: {
            subtotal: 100,
            tax: 0,
            shipping: 15,
            total: 115,
            currency: 'PLN',
            taxTreatment: 'inclusive',
          },
        }),
        connectionId: 'conn-1',
      });

      expect(cmd.lines).toHaveLength(2);
    });
  });

  // The shipping split weights each rate by its share of the basket's GROSS
  // value. On a net-priced source reporting its own gross figures (#3365),
  // weighting by `price` weights by NET - which is only visible on a
  // MIXED-rate basket, because net scales to gross by a different factor per
  // rate. Net weights here would give 11.40/11.40; gross weights give
  // 12.30/10.50, which is where the buyer's shipping actually sat.
  it('weights the shipping split by gross, not by net, on a mixed-rate net-priced order', () => {
    const cmd = toIssueInvoiceCommand({
      order: makeOrder({
        items: [
          makeItem({ id: 'a', price: 100, unitPriceGross: 123, taxRate: '23' }),
          makeItem({ id: 'b', price: 100, unitPriceGross: 105, taxRate: '5' }),
        ],
        totals: {
          subtotal: 200,
          tax: 28,
          shipping: 18.54,
          shippingGross: 22.8,
          total: 250.8,
          currency: 'PLN',
          taxTreatment: 'exclusive',
        },
      }),
      connectionId: 'conn-1',
    });

    const shippingLines = cmd.lines.filter((line) => line.name === 'Shipping');
    expect(
      shippingLines.map((line) => ({ taxRate: line.taxRate, amount: line.unitPriceGross }))
    ).toEqual([
      { taxRate: '23', amount: 12.3 },
      { taxRate: '5', amount: 10.5 },
    ]);
    // Whatever the weights, the parts still sum to exactly what was charged.
    expect(shippingLines.reduce((sum, line) => sum + line.unitPriceGross, 0)).toBeCloseTo(22.8, 2);
  });

  it('B2B: buyerTaxId present -> buyer.type "company", scheme-tagged taxId carried through', () => {
    const taxId = { scheme: 'pl-nip', value: '1234567890' };
    const cmd = toIssueInvoiceCommand({
      order: makeOrder({ billingAddress: makeAddress({ company: 'ACME Sp. z o.o.' }) }),
      connectionId: 'conn-1',
      buyerTaxId: taxId,
    });

    expect(cmd.buyer.type).toBe('company');
    expect(cmd.buyer.taxId).toEqual(taxId);
    expect(cmd.connectionId).toBe('conn-1');
    expect(cmd.orderId).toBe('order-1');
  });

  it('B2C: no buyerTaxId, no company -> buyer.type "private", buyer.taxId null', () => {
    const cmd = toIssueInvoiceCommand({ order: makeOrder(), connectionId: 'conn-1' });

    expect(cmd.buyer.type).toBe('private');
    expect(cmd.buyer.taxId).toBeNull();
    expect(cmd.buyer.name).toBe('Jan Kowalski');
  });

  // #3224 — the auto-issue path holds a bare number from
  // `order_records.buyerTaxId` and may not mint a `scheme` (ADR-073 decision
  // 1), so an UNTAGGED identifier has to be a first-class shape here.
  it('B2B untagged: an identifier with no scheme still yields "company" and carries through verbatim (#3224)', () => {
    const taxId = { value: '5213796333' };
    const cmd = toIssueInvoiceCommand({
      order: makeOrder({ billingAddress: makeAddress({ company: 'ACME Sp. z o.o.' }) }),
      connectionId: 'conn-1',
      buyerTaxId: taxId,
    });

    expect(cmd.buyer.type).toBe('company');
    expect(cmd.buyer.taxId).toEqual(taxId);
    // Core mints no tag: the adapter that issues the document supplies one.
    expect(cmd.buyer.taxId?.scheme).toBeUndefined();
  });

  // Guards the reason the buyer-type test is presence-of-a-value rather than
  // object truthiness: an untagged identifier makes `{ value: '' }` a
  // representable shape, and a bare `buyerTaxId ? ...` would read it as a
  // company carrying no tax number at all.
  it('B2B untagged: an empty value is not a company (#3224)', () => {
    const cmd = toIssueInvoiceCommand({
      order: makeOrder(),
      connectionId: 'conn-1',
      buyerTaxId: { value: '   ' },
    });

    expect(cmd.buyer.type).toBe('private');
  });

  it('carries order.customerEmail into buyer.email (#1797)', () => {
    const cmd = toIssueInvoiceCommand({
      order: makeOrder({ customerEmail: 'buyer@example.com' }),
      connectionId: 'conn-1',
    });

    expect(cmd.buyer.email).toBe('buyer@example.com');
  });

  it('buyer.email is null when the order has no customerEmail (#1797)', () => {
    const cmd = toIssueInvoiceCommand({ order: makeOrder(), connectionId: 'conn-1' });

    expect(cmd.buyer.email).toBeNull();
  });

  it('multi-line: items -> lines, currency from totals.currency, name fallback to sku then productId', () => {
    const order = makeOrder({
      totals: {
        subtotal: 130,
        tax: 0,
        shipping: 0,
        // The lines' own sum. A placeholder 0 here used to be harmless; it is
        // now a statement the mapper checks.
        total: 130,
        currency: 'EUR',
        taxTreatment: 'inclusive',
      },
      items: [
        makeItem({ id: 'a', name: 'Named', price: 10, quantity: 2 }),
        makeItem({ id: 'b', name: undefined, sku: 'SKU-9', price: 20, quantity: 1 }),
        makeItem({
          id: 'c',
          name: undefined,
          sku: undefined,
          productId: 'PID-5',
          price: 30,
          quantity: 3,
        }),
      ],
    });

    const cmd = toIssueInvoiceCommand({ order, connectionId: 'conn-1' });

    expect(cmd.currency).toBe('EUR');
    expect(cmd.lines).toHaveLength(3);
    // An empty rate here is the honest passthrough of an order line that never
    // got one, NOT a default (#2257): the mapper names no rate of its own, and
    // the gate refuses such an order before it reaches a provider.
    // `productId` rides along so a destination that keeps a catalogue can link
    // the line to a real product instead of emitting free text - a free-text
    // line moves no stock, so no warehouse release can be issued for it
    // (#3445). It is carried, never invented: a line without one omits it.
    // `orderLineId` (#3312) is the other half of the same idea one grain down -
    // which ORDER line this document line was built from.
    expect(cmd.lines[0]).toEqual({
      name: 'Named',
      productId: 'prod-1',
      quantity: 2,
      unitPriceGross: 10,
      taxRate: '',
      orderLineId: 'a',
      lineKind: 'product',
    });
    expect(cmd.lines[1].name).toBe('SKU-9');
    expect(cmd.lines[2].name).toBe('PID-5');
  });

  it('should fill saleDate from placedAt (ISO YYYY-MM-DD) when the order carries one', () => {
    const cmd = toIssueInvoiceCommand({
      order: makeOrder({ placedAt: new Date('2026-06-20T14:30:00.000Z') }),
      connectionId: 'conn-1',
    });

    expect(cmd.saleDate).toBe('2026-06-20');
  });

  it.each([
    ['zero', 0],
    ['negative', -2],
    ['NaN', Number.NaN],
  ])(
    'should throw InvalidInvoiceLineError for a %s item quantity (#1525 review)',
    (_label, quantity) => {
      const order = makeOrder({ items: [makeItem({ quantity })] });
      expect(() => toIssueInvoiceCommand({ order, connectionId: 'conn-1' })).toThrow(
        InvalidInvoiceLineError
      );
    }
  );

  it('InvalidInvoiceLineError is PII-clean: cites only the order id', () => {
    const order = makeOrder({ items: [makeItem({ quantity: 0, name: 'SECRET_ITEM' })] });
    try {
      toIssueInvoiceCommand({ order, connectionId: 'conn-1' });
      fail('expected InvalidInvoiceLineError');
    } catch (error) {
      expect((error as Error).message).toContain('order-1');
      expect((error as Error).message).not.toContain('SECRET_ITEM');
    }
  });

  it('should leave saleDate undefined when placedAt is absent (never substitute createdAt)', () => {
    const cmd = toIssueInvoiceCommand({ order: makeOrder(), connectionId: 'conn-1' });

    // createdAt is set on the fixture; it must NOT leak into saleDate.
    expect(cmd.saleDate).toBeUndefined();
  });

  it('documentType pass-through: undefined stays undefined; supplied value verbatim; NO derivation', () => {
    const noDoc = toIssueInvoiceCommand({ order: makeOrder(), connectionId: 'conn-1' });
    expect(noDoc.documentType).toBeUndefined();

    const withDoc = toIssueInvoiceCommand({
      order: makeOrder(),
      connectionId: 'conn-1',
      documentType: 'proforma',
    });
    expect(withDoc.documentType).toBe('proforma');

    const idem = toIssueInvoiceCommand({
      order: makeOrder(),
      connectionId: 'conn-1',
      idempotencyKey: 'k1',
    });
    expect(idem.idempotencyKey).toBe('k1');
  });

  it('name derivation: firstName+lastName absent AND no company -> throws InvalidBuyerProfileError (no "undefined undefined")', () => {
    const order = makeOrder({
      billingAddress: makeAddress({
        firstName: undefined,
        lastName: undefined,
        company: undefined,
      }),
    });

    expect(() => toIssueInvoiceCommand({ order, connectionId: 'conn-1' })).toThrow(
      InvalidBuyerProfileError
    );
  });

  it.each(['cash_on_delivery', 'bank_transfer', 'online'] as const)(
    'carries the order payment method %s onto the command (#3294)',
    (paymentMethod) => {
      const cmd = toIssueInvoiceCommand({
        order: makeOrder({ paymentMethod }),
        connectionId: 'conn-1',
      });
      expect(cmd.paymentMethod).toBe(paymentMethod);
    },
  );

  it.each(['unknown', undefined] as const)(
    'leaves paymentMethod off the command for %s (#3294)',
    (paymentMethod) => {
      const cmd = toIssueInvoiceCommand({
        order: makeOrder({ paymentMethod }),
        connectionId: 'conn-1',
      });
      expect('paymentMethod' in cmd).toBe(false);
    },
  );

  it('name derivation: only firstName -> name is just that token (no trailing undefined)', () => {
    const order = makeOrder({
      billingAddress: makeAddress({ firstName: 'Solo', lastName: undefined }),
    });

    const cmd = toIssueInvoiceCommand({ order, connectionId: 'conn-1' });
    expect(cmd.buyer.name).toBe('Solo');
  });

  it('name derivation: company set -> company wins over person name', () => {
    const order = makeOrder({
      billingAddress: makeAddress({ firstName: 'Jan', lastName: 'Kowalski', company: 'Big Corp' }),
    });

    const cmd = toIssueInvoiceCommand({
      order,
      connectionId: 'conn-1',
      buyerTaxId: { scheme: 'eu-vat', value: 'PL1' },
    });
    expect(cmd.buyer.name).toBe('Big Corp');
  });

  it('missing address: no billingAddress and no shippingAddress -> throws InvalidBuyerProfileError (NOT a raw TypeError)', () => {
    const order = makeOrder({ billingAddress: undefined, shippingAddress: undefined });

    expect(() => toIssueInvoiceCommand({ order, connectionId: 'conn-1' })).toThrow(
      InvalidBuyerProfileError
    );
  });

  it('address fallback: only shippingAddress (no billing) -> maps via the shipping fallback', () => {
    const order = makeOrder({
      billingAddress: undefined,
      shippingAddress: makeAddress({ address1: 'ul. Shipping 9', city: 'Kraków', country: 'PL' }),
    });

    const cmd = toIssueInvoiceCommand({ order, connectionId: 'conn-1' });
    expect(cmd.buyer.address.line1).toBe('ul. Shipping 9');
    expect(cmd.buyer.address.city).toBe('Kraków');
    expect(cmd.buyer.address.countryIso2).toBe('PL');
  });

  it('mapper errors are PII-clean: thrown message contains order.id and does NOT echo buyer name/address/tax-id', () => {
    const order = makeOrder({
      id: 'order-pii',
      billingAddress: makeAddress({
        firstName: 'SecretFirst',
        lastName: 'SecretLast',
        company: undefined,
        address1: 'SecretStreet 42',
      }),
      shippingAddress: undefined,
    });
    // Force the name-derivation failure path.
    order.billingAddress = makeAddress({
      firstName: undefined,
      lastName: undefined,
      address1: 'SecretStreet 42',
    });

    try {
      toIssueInvoiceCommand({ order, connectionId: 'conn-1' });
      fail('expected throw');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('order-pii');
      expect(message).not.toContain('SecretStreet');
    }
  });

  it('price treatment: totals.taxTreatment "inclusive" -> unitPriceGross = item.price', () => {
    const order = makeOrder({
      items: [makeItem({ price: 49.99 })],
      totals: {
        subtotal: 49.99,
        tax: 0,
        shipping: 0,
        total: 49.99,
        currency: 'PLN',
        taxTreatment: 'inclusive',
      },
    });

    const cmd = toIssueInvoiceCommand({ order, connectionId: 'conn-1' });
    expect(cmd.lines[0].unitPriceGross).toBe(49.99);
  });

  it('price treatment: totals.taxTreatment ABSENT -> unitPriceGross = item.price (gross assumption)', () => {
    const order = makeOrder({
      items: [makeItem({ price: 49.99 })],
      totals: { subtotal: 49.99, tax: 0, shipping: 0, total: 49.99, currency: 'PLN' },
    });

    const cmd = toIssueInvoiceCommand({ order, connectionId: 'conn-1' });
    expect(cmd.lines[0].unitPriceGross).toBe(49.99);
  });

  it('price treatment: totals.taxTreatment "exclusive" -> throws UnsupportedPriceTreatmentError', () => {
    const order = makeOrder({
      totals: {
        subtotal: 0,
        tax: 0,
        shipping: 0,
        total: 0,
        currency: 'PLN',
        taxTreatment: 'exclusive',
      },
    });

    expect(() => toIssueInvoiceCommand({ order, connectionId: 'conn-1' })).toThrow(
      UnsupportedPriceTreatmentError
    );
  });

  it('price treatment: "exclusive" -> the refusal names the actual constraint (#2835)', () => {
    const order = makeOrder({
      id: 'ol_order_abc',
      totals: {
        subtotal: 0,
        tax: 0,
        shipping: 0,
        total: 0,
        currency: 'PLN',
        taxTreatment: 'exclusive',
      },
    });

    expect(() => toIssueInvoiceCommand({ order, connectionId: 'conn-1' })).toThrow(
      /ol_order_abc cannot be invoiced: its source reports net \(tax-exclusive\) line prices/
    );
  });

  it('shipping: totals.shipping > 0 -> appends one gross shipping line after the item lines (#1517)', () => {
    const order = makeOrder({
      items: [makeItem({ price: 499.99, quantity: 1 })],
      totals: {
        subtotal: 499.99,
        tax: 0,
        shipping: 10.49,
        total: 510.48,
        currency: 'PLN',
        taxTreatment: 'inclusive',
      },
    });

    const cmd = toIssueInvoiceCommand({ order, connectionId: 'conn-1' });

    expect(cmd.lines).toHaveLength(2);
    // Product lines come first; the shipping line is appended last.
    expect(cmd.lines[0].unitPriceGross).toBe(499.99);
    expect(cmd.lines[1]).toEqual({
      name: 'Shipping',
      quantity: 1,
      unitPriceGross: 10.49,
      taxRate: '',
      lineKind: 'delivery',
    });
    // Deliberately no `orderLineId` (#3312) - no single `OrderItem` backs a
    // shipping line, so there is no id to carry. `lineKind` is what lets a
    // return credit it (#3290).
    expect(cmd.lines[1]).not.toHaveProperty('orderLineId');
    // Invoice gross (summed by InvoiceService.buildContent over cmd.lines) now
    // equals the order total.
    const gross = cmd.lines.reduce((sum, l) => sum + l.quantity * l.unitPriceGross, 0);
    expect(gross).toBeCloseTo(order.totals.total, 2);
  });

  it('should carry item.id onto InvoiceLine.orderLineId, the exact join ReturnLine.resolvedOrderLineId points at (#3312)', () => {
    // Totals stated rather than left at the helper's default, because
    // `assertLinesSumToTotal` refuses a command whose lines contradict the
    // order's own total - a guard this branch added after #3312 was written.
    // The fixture's one line is 10, so the order is worth 10.
    const order = makeOrder({
      items: [makeItem({ id: 'order-item-42', name: 'Widget', price: 10, quantity: 1 })],
      totals: { subtotal: 10, tax: 0, shipping: 0, total: 10, currency: 'PLN' },
    });

    const cmd = toIssueInvoiceCommand({ order, connectionId: 'conn-1' });

    expect(cmd.lines[0].orderLineId).toBe('order-item-42');
  });

  it('shipping: an empty line rate leaves the shipping rate empty rather than guessing (#2257)', () => {
    // Reworded, not relaxed. It used to read "the provider adapter resolves the
    // regime rate", which is no longer true - no adapter substitutes one. The
    // shipping line is still EMITTED (dropping it would understate the total)
    // and still carries an empty rate, and the gate refuses the whole document.
    const order = makeOrder({
      totals: {
        subtotal: 100,
        tax: 0,
        shipping: 15,
        total: 115,
        currency: 'PLN',
        taxTreatment: 'inclusive',
      },
    });

    const cmd = toIssueInvoiceCommand({ order, connectionId: 'conn-1' });

    const shippingLine = cmd.lines.find((l) => l.name === 'Shipping');
    expect(shippingLine).toBeDefined();
    expect(shippingLine?.taxRate).toBe('');
  });

  it('shipping: inherits the basket rate when every line carries the same one (#2248)', () => {
    const order = makeOrder({
      items: [{ id: 'i1', productId: 'p1', quantity: 1, price: 100, taxRate: '23' }],
      totals: {
        subtotal: 100,
        tax: 0,
        shipping: 15,
        total: 115,
        currency: 'PLN',
        taxTreatment: 'inclusive',
      },
    });

    const cmd = toIssueInvoiceCommand({ order, connectionId: 'conn-1' });

    const shippingLine = cmd.lines.find((l) => l.name === 'Shipping');
    expect(shippingLine?.taxRate).toBe('23');
  });

  it.each([
    ['zero', 0],
    ['negative', -5],
    ['NaN', Number.NaN],
    ['+Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ])('shipping: totals.shipping %s -> no phantom shipping line (#1517)', (_label, shipping) => {
    const order = makeOrder({
      items: [makeItem({ price: 100, quantity: 1 })],
      totals: {
        subtotal: 100,
        tax: 0,
        shipping,
        total: 100,
        currency: 'PLN',
        taxTreatment: 'inclusive',
      },
    });

    const cmd = toIssueInvoiceCommand({ order, connectionId: 'conn-1' });

    expect(cmd.lines).toHaveLength(1);
    expect(cmd.lines.some((l) => l.name === 'Shipping')).toBe(false);
  });

  it('shipping: caller-supplied shippingLineName overrides the neutral default label (#1517)', () => {
    const order = makeOrder({
      totals: {
        subtotal: 100,
        tax: 0,
        shipping: 15,
        total: 115,
        currency: 'PLN',
        taxTreatment: 'inclusive',
      },
    });

    const cmd = toIssueInvoiceCommand({
      order,
      connectionId: 'conn-1',
      shippingLineName: 'Koszt wysyłki',
    });

    const shippingLine = cmd.lines.find((l) => l.unitPriceGross === 15 && l.quantity === 1);
    expect(shippingLine?.name).toBe('Koszt wysyłki');
    // Neutral English default is not used when an override is supplied.
    expect(cmd.lines.some((l) => l.name === 'Shipping')).toBe(false);
  });

  it.each([
    ['empty', ''],
    ['whitespace-only', '   '],
  ])(
    'shipping: %s shippingLineName override falls back to the neutral default label (#1517)',
    (_label, shippingLineName) => {
      const order = makeOrder({
        totals: {
          subtotal: 100,
          tax: 0,
          shipping: 15,
          total: 115,
          currency: 'PLN',
          taxTreatment: 'inclusive',
        },
      });

      const cmd = toIssueInvoiceCommand({ order, connectionId: 'conn-1', shippingLineName });

      const shippingLine = cmd.lines.find((l) => l.unitPriceGross === 15 && l.quantity === 1);
      expect(shippingLine?.name).toBe('Shipping');
    }
  );
});

describe('toIssueInvoiceCommand delivery line (#3905, ADR-082)', () => {
  const delivery = (over: Partial<ResolvedDeliveryLine> = {}): ResolvedDeliveryLine => ({
    name: 'Koszt dostawy',
    invoiceName: 'Dostawa',
    rate: 'goods',
    freeDelivery: 'omit',
    rateFormat: 'brackets',
    ...over,
  });
  const mixed = (shipping: number, total: number): Order =>
    makeOrder({
      items: [
        makeItem({ id: 'a', productId: 'p1', price: 100, taxRate: '23' }),
        makeItem({ id: 'b', productId: 'p2', price: 50, taxRate: '5' }),
      ],
      totals: { subtotal: 150, tax: 0, shipping, total, currency: 'PLN' },
    });

  it('should use the invoice name with no rate suffix on split lines', () => {
    const cmd = toIssueInvoiceCommand({
      order: mixed(15, 165),
      connectionId: 'c',
      deliveryLine: delivery(),
    });
    expect(cmd.lines.slice(2).map((l) => l.name)).toEqual(['Dostawa', 'Dostawa']);
  });

  it('should keep Shipping when nothing is configured', () => {
    const cmd = toIssueInvoiceCommand({ order: mixed(15, 165), connectionId: 'c' });
    expect(cmd.lines[2]?.name).toBe('Shipping');
  });

  it('should emit one line at the fixed rate', () => {
    const cmd = toIssueInvoiceCommand({
      order: mixed(15, 165),
      connectionId: 'c',
      deliveryLine: delivery({ rate: 'fixed', fixedRate: '8' }),
    });
    expect(cmd.lines.slice(2)).toEqual([
      { name: 'Dostawa', quantity: 1, unitPriceGross: 15, taxRate: '8', lineKind: 'delivery' },
    ]);
  });

  it('should spread the delivery into product lines and add none', () => {
    const cmd = toIssueInvoiceCommand({
      order: mixed(15, 165),
      connectionId: 'c',
      deliveryLine: delivery({ rate: 'spread' }),
    });
    expect(cmd.lines).toHaveLength(2);
    expect(cmd.lines.reduce((sum, l) => sum + l.quantity * l.unitPriceGross, 0)).toBeCloseTo(165, 2);
  });

  it('should raise copies of the product lines in spread mode, never the order it was given', () => {
    const order = mixed(15, 165);
    for (const item of order.items) Object.freeze(item);
    Object.freeze(order.items);
    const cmd = toIssueInvoiceCommand({
      order,
      connectionId: 'c',
      deliveryLine: delivery({ rate: 'spread' }),
    });
    // 15 split by gross 100 : 50 -> 10 and 5, each on a quantity-1 line.
    expect(cmd.lines.map((l) => l.unitPriceGross)).toEqual([110, 55]);
    expect(order.items.map((item) => item.price)).toEqual([100, 50]);
  });

  it('should leave the product lines at their own price when the spread falls back', () => {
    const cmd = toIssueInvoiceCommand({
      order: makeOrder({
        items: [makeItem({ id: 'a', productId: 'p1', quantity: 3, price: 10, taxRate: '23' })],
        totals: { subtotal: 30, tax: 0, shipping: 0.1, total: 30.1, currency: 'PLN' },
      }),
      connectionId: 'c',
      deliveryLine: delivery({ rate: 'spread' }),
    });
    expect(cmd.lines.map((l) => [l.name, l.unitPriceGross])).toEqual([
      ['Widget', 10],
      ['Dostawa', 0.1],
    ]);
  });

  it('should print a zero line at the dominant rate when free delivery is shown', () => {
    const cmd = toIssueInvoiceCommand({
      order: mixed(0, 150),
      connectionId: 'c',
      deliveryLine: delivery({ freeDelivery: 'show' }),
    });
    expect(cmd.lines[2]).toEqual({ name: 'Dostawa', quantity: 1, unitPriceGross: 0, taxRate: '23', lineKind: 'delivery' });
  });

  it('should break a dominant-rate tie towards the numerically lower rate', () => {
    // A string compare would pick '23' ('2' < '8'); the rule is numeric, and
    // the item order must not decide it either.
    const tied = (first: string, second: string): Order =>
      makeOrder({
        items: [
          makeItem({ id: 'a', productId: 'p1', price: 50, taxRate: first }),
          makeItem({ id: 'b', productId: 'p2', price: 50, taxRate: second }),
        ],
        totals: { subtotal: 100, tax: 0, shipping: 0, total: 100, currency: 'PLN' },
      });
    for (const order of [tied('23', '8'), tied('8', '23')]) {
      const cmd = toIssueInvoiceCommand({
        order,
        connectionId: 'c',
        deliveryLine: delivery({ freeDelivery: 'show' }),
      });
      expect(cmd.lines[2]?.taxRate).toBe('8');
    }
  });

  it('should print the zero line at the fixed rate in fixed mode', () => {
    const cmd = toIssueInvoiceCommand({
      order: mixed(0, 150),
      connectionId: 'c',
      deliveryLine: delivery({ freeDelivery: 'show', rate: 'fixed', fixedRate: '8' }),
    });
    expect(cmd.lines[2]?.taxRate).toBe('8');
  });

  describe('source-reported delivery rate (#3910)', () => {
    const rateless = (shippingTaxRate?: string): Order =>
      makeOrder({
        items: [makeItem({ id: 'a', productId: 'p1', price: 100, taxRate: undefined })],
        totals: {
          subtotal: 100,
          tax: 0,
          shipping: 10,
          total: 110,
          currency: 'PLN',
          ...(shippingTaxRate !== undefined ? { shippingTaxRate } : {}),
        },
      });

    it('should emit one delivery line at the source rate when items carry none', () => {
      const cmd = toIssueInvoiceCommand({ order: rateless('23'), connectionId: 'c' });
      expect(cmd.lines[1]).toMatchObject({ unitPriceGross: 10, taxRate: '23' });
    });

    it('should stay rate-less when the source reported no delivery rate', () => {
      const cmd = toIssueInvoiceCommand({ order: rateless(), connectionId: 'c' });
      expect(cmd.lines[1]?.taxRate).toBe('');
    });

    it('should let an operator fixed rate win over the source rate', () => {
      const cmd = toIssueInvoiceCommand({
        order: rateless('23'),
        connectionId: 'c',
        deliveryLine: delivery({ rate: 'fixed', fixedRate: '8' }),
      });
      expect(cmd.lines[1]?.taxRate).toBe('8');
    });
  });

  it('should print no zero line when free delivery is omitted', () => {
    const cmd = toIssueInvoiceCommand({ order: mixed(0, 150), connectionId: 'c', deliveryLine: delivery() });
    expect(cmd.lines).toHaveLength(2);
  });
});

describe('toIssueInvoiceCommand - gift lines (#3930)', () => {
  const giftOrder = (): Order =>
    makeOrder({
      items: [
        makeItem({ id: 'i1', price: 100, taxRate: '23' }),
        makeItem({ id: 'i2', productId: 'prod-2', price: 0, name: 'Spoon', taxRate: '23', gift: { source: 'channel' } }),
      ],
    });
  const total = (lines: { quantity: number; unitPriceGross: number }[]): number =>
    lines.reduce((sum, line) => sum + Math.round(line.quantity * line.unitPriceGross * 100), 0);

  it('should omit a gift when asked and still equal what was paid', () => {
    const cmd = toIssueInvoiceCommand({ order: giftOrder(), connectionId: 'c', giftConnectionForm: 'omit' });
    expect(cmd.lines.map((l) => l.name)).toEqual(['Widget']);
    expect(total(cmd.lines)).toBe(10000);
    expect(cmd.lines[0]).not.toHaveProperty('isGift');
  });

  it('should show the gift at 0.01 taken from the same-rate line when the provider refuses zero', () => {
    const cmd = toIssueInvoiceCommand({
      order: giftOrder(),
      connectionId: 'c',
      giftConnectionForm: 'show-zero',
      acceptsZeroValueLine: false,
    });
    expect(cmd.lines).toHaveLength(2);
    expect(cmd.lines[1].unitPriceGross).toBeCloseTo(0.01);
    expect(total(cmd.lines)).toBe(10000);
  });

  it('should keep the gift at 0.00 when the provider accepts zero', () => {
    const cmd = toIssueInvoiceCommand({
      order: giftOrder(),
      connectionId: 'c',
      giftConnectionForm: 'show-zero',
      acceptsZeroValueLine: true,
    });
    expect(cmd.lines[1].unitPriceGross).toBe(0);
    expect(total(cmd.lines)).toBe(10000);
  });

  it('should show the gift at the chosen price from the level that names it, total unchanged', () => {
    const own = toIssueInvoiceCommand({
      order: makeOrder({
        items: [
          makeItem({ id: 'i1', price: 100, taxRate: '23' }),
          makeItem({
            id: 'i2', productId: 'prod-2', price: 0, name: 'Spoon', taxRate: '23',
            gift: { source: 'operator', documentForm: 'custom-price', documentUnitPrice: '4.50' },
          }),
        ],
      }),
      connectionId: 'c',
      giftConnectionForm: 'custom-price',
      giftConnectionUnitPrice: '7',
    });
    expect(own.lines[1].unitPriceGross).toBe(4.5);
    expect(total(own.lines)).toBe(10000);

    const connection = toIssueInvoiceCommand({
      order: giftOrder(),
      connectionId: 'c',
      giftConnectionForm: 'custom-price',
      giftConnectionUnitPrice: '7',
    });
    expect(connection.lines[1].unitPriceGross).toBe(7);
    expect(connection.lines[0].unitPriceGross).toBe(93);
    expect(connection.lines[1]).not.toHaveProperty('giftUnitPriceGross');
    expect(total(connection.lines)).toBe(10000);
  });

  it('should default to a technical cent when no setting is saved', () => {
    const cmd = toIssueInvoiceCommand({ order: giftOrder(), connectionId: 'c' });
    expect(cmd.lines).toHaveLength(2);
    expect(cmd.lines[1].unitPriceGross).toBeCloseTo(0.01);
    expect(total(cmd.lines)).toBe(10000);
  });

  it('should let the gift own form win over the connection and the default', () => {
    const base = giftOrder();
    const order = {
      ...base,
      items: base.items.map((item) =>
        item.gift ? { ...item, gift: { ...item.gift, documentForm: 'omit' as const } } : item,
      ),
    };
    const cmd = toIssueInvoiceCommand({
      order,
      connectionId: 'c',
      giftConnectionForm: 'priced-in',
      giftGlobalForm: 'show-zero',
    });
    expect(cmd.lines).toHaveLength(1);
    expect(total(cmd.lines)).toBe(10000);
  });
});

describe('toIssueInvoiceCommand - bundle components (#3934)', () => {
  const bundleOrder = (): Order =>
    makeOrder({
      items: [makeItem({ id: 'set', variantId: 'vs', price: 100, taxRate: '23', name: 'Gift set' })],
    });
  const bundleDocument = {
    byLineId: {
      set: [
        {
          taxRate: '8',
          lineId: 'set~c:a',
          variantId: 'a',
          productId: 'pa',
          name: 'Soap',
          quantity: 1,
          unitPriceGross: 80,
        },
        {
          taxRate: '8',
          lineId: 'set~c:g',
          variantId: 'g',
          productId: 'pg',
          name: 'Candle',
          quantity: 1,
          giftSlot: true,
          unitPriceGross: 20,
        },
      ],
    },
  };
  const total = (lines: { quantity: number; unitPriceGross: number }[]): number =>
    lines.reduce((sum, line) => sum + Math.round(line.quantity * line.unitPriceGross * 100), 0);

  it('should keep the set as one line when every component has the set rate', () => {
    const sameRate = {
      byLineId: {
        set: bundleDocument.byLineId.set.map((c) => ({ ...c, taxRate: '23' })),
      },
    };
    const cmd = toIssueInvoiceCommand({
      order: bundleOrder(),
      connectionId: 'c',
      bundleDocument: sameRate,
    });
    expect(cmd.lines.map((l) => l.name)).toEqual(['Gift set']);
  });

  it('should carry the components of a set kept as one line, with the share core split out and the gift at zero', () => {
    const sameRate = {
      byLineId: {
        set: bundleDocument.byLineId.set.map((c) => ({ ...c, taxRate: '23' })),
      },
    };
    const cmd = toIssueInvoiceCommand({ order: bundleOrder(), connectionId: 'c', bundleDocument: sameRate });
    expect(cmd.lines[0].stockComponents).toEqual([
      expect.objectContaining({ variantId: 'a', quantity: 1, totalGross: 100 }),
      expect.objectContaining({ variantId: 'g', quantity: 1, giftSlot: true, totalGross: 0 }),
    ]);
  });

  it('should leave stockComponents off a line that is no bundle', () => {
    const cmd = toIssueInvoiceCommand({ order: bundleOrder(), connectionId: 'c' });
    expect(cmd.lines[0].stockComponents).toBeUndefined();
  });

  it('should keep the set as one line when the order carries no bundle data', () => {
    const cmd = toIssueInvoiceCommand({ order: bundleOrder(), connectionId: 'c' });
    expect(cmd.lines.map((l) => l.name)).toEqual(['Gift set']);
  });

  it('should present a mixed-rate set as components at their own rates summing to what was paid', () => {
    const mixed = {
      byLineId: {
        set: [
          { ...bundleDocument.byLineId.set[0], taxRate: '23', unitPriceGross: 60 },
          {
            lineId: 'set~c:b',
            variantId: 'b',
            productId: 'pb',
            name: 'Book',
            quantity: 1,
            unitPriceGross: 40,
            taxRate: '5',
          },
        ],
      },
    };
    const cmd = toIssueInvoiceCommand({
      order: bundleOrder(),
      connectionId: 'c',
      bundleDocument: mixed,
    });
    expect(cmd.lines.map((l) => [l.name, l.taxRate, l.unitPriceGross])).toEqual([
      ['Soap', '23', 60],
      ['Book', '5', 40],
    ]);
    expect(total(cmd.lines)).toBe(10000);
  });

  it('should refuse a set whose component rate is unknown', () => {
    const unknown = {
      byLineId: { set: bundleDocument.byLineId.set.map((c) => ({ ...c, taxRate: null })) },
    };
    expect(() =>
      toIssueInvoiceCommand({ order: bundleOrder(), connectionId: 'c', bundleDocument: unknown }),
    ).toThrow('Bundle line set has a component with no known tax rate');
  });

  it('should present the components and omit the gift slot, total equal to what was paid', () => {
    const cmd = toIssueInvoiceCommand({
      order: bundleOrder(),
      connectionId: 'c',
      bundleDocument,
      giftConnectionForm: 'omit',
    });
    expect(cmd.lines.map((l) => l.name)).toEqual(['Soap']);
    expect(cmd.lines[0].orderLineId).toBe('set~c:a');
    expect(total(cmd.lines)).toBe(10000);
  });

  it('should show the gift slot at zero through the gift form', () => {
    const cmd = toIssueInvoiceCommand({
      order: bundleOrder(),
      connectionId: 'c',
      bundleDocument,
      giftConnectionForm: 'show-zero',
      acceptsZeroValueLine: true,
    });
    expect(cmd.lines.map((l) => [l.name, l.unitPriceGross])).toEqual([
      ['Soap', 100],
      ['Candle', 0],
    ]);
  });

  it('should price the gift slot in by its standalone price and keep the total', () => {
    const cmd = toIssueInvoiceCommand({
      order: bundleOrder(),
      connectionId: 'c',
      bundleDocument,
      giftConnectionForm: 'priced-in',
    });
    expect(cmd.lines).toHaveLength(2);
    expect(cmd.lines[1].unitPriceGross).toBeGreaterThan(0);
    expect(total(cmd.lines)).toBe(10000);
  });
});

describe('toIssueInvoiceCommand - net-priced order with an OpenLinker rule gift', () => {
  it('should compose without refusal and sum to what was paid', () => {
    const cmd = toIssueInvoiceCommand({
      order: makeOrder({
        items: [
          makeItem({ id: 'i1', price: 100, unitPriceGross: 123, taxRate: '23' }),
          addedLineToOrderItem(
            'ol-gift:rule-1:1',
            {
              changeId: 'rule-1',
              editedAt: '2026-11-02T10:00:00.000Z',
              editedBy: null,
              productId: 'prod-2',
              quantity: 1,
              name: 'Spoon',
              taxRate: '23',
              gift: { source: 'ol-rule', ruleRef: 'rule-1' },
            }
          ),
        ],
        totals: { subtotal: 100, tax: 23, shipping: 0, total: 123, currency: 'PLN', taxTreatment: 'exclusive' },
      }),
      connectionId: 'c',
      giftConnectionForm: 'omit',
    });
    const sum = cmd.lines.reduce((acc, l) => acc + Math.round(l.quantity * l.unitPriceGross * 100), 0);
    expect(sum).toBe(12300);
  });
});
