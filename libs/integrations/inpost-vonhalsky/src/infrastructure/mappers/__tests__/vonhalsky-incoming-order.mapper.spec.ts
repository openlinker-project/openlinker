/**
 * InPost Von Halsky Incoming Order Mapper - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/mappers/__tests__
 */
import type { IncomingOrder, Order } from '@openlinker/core/orders';
import { projectOrderForRouting } from '@openlinker/core/orders';
import { DELIVERY_INTENT, resolveOrderDispatchTarget } from '@openlinker/core/shipping';

import {
  BUYER_ADDRESS,
  COURIER_ADDRESS,
  courierOrder,
  HASHED_EMAIL,
  invoiceOrder,
  LOCKER_ADDRESS,
  lockerOrder,
  OFFER_ID,
  pln,
  programLine,
  unitLine,
} from '../../../__tests__/vonhalsky-order.fixture';
import {
  toVonHalskyIncomingOrder,
  vonHalskyProgramInpostShare,
  vonHalskyTotalDifference,
} from '../vonhalsky-incoming-order.mapper';
import { readVonHalskyOrder } from '../vonhalsky-order.mapper';

type Json = Record<string, unknown>;

const map = (answer: unknown): IncomingOrder => toVonHalskyIncomingOrder(readVonHalskyOrder(answer));

function withDelivery(order: Json, delivery: Json): Json {
  return { ...order, delivery: { ...(order.delivery as Json), ...delivery } };
}

function withPayments(selectedPaymentType: string, ...types: string[]): Json {
  return {
    paymentDetails: {
      selectedPaymentType,
      payments: types.map((paymentType, index) => ({
        paymentId: `pay-${index}`,
        paymentType,
        paymentDate: '2026-12-29T09:00:05.000Z',
      })),
    },
  };
}

describe('toVonHalskyIncomingOrder', () => {
  describe('locker order', () => {
    const incoming = map(lockerOrder());

    it('should ship to the locker with the phone that gets the pickup code', () => {
      expect(incoming.pickupPoint).toEqual({
        id: 'LUB01M',
        description: 'Magazynowa 3, 62-030 Luboń',
        pointType: 'apm',
      });
      expect(incoming.shipping).toEqual({ methodId: 'APM', methodName: 'Paczkomat InPost' });
      expect(incoming.shippingAddress).toEqual({
        firstName: 'Anna',
        lastName: 'Testowa',
        address1: 'Magazynowa 3',
        city: 'Luboń',
        postalCode: '62-030',
        country: 'PL',
        phone: '+48500100201',
      });
    });

    it('should bill the buyer and never the locker', () => {
      expect(incoming.billingAddress).toMatchObject({
        firstName: 'Anna',
        lastName: 'Testowa',
        address1: 'Lipowa 12/5',
        city: 'Poznań',
        postalCode: '60-101',
      });
    });

    it('should give the automatic label the locker, the phone and the unchanged email', () => {
      const target = resolveOrderDispatchTarget(incoming as unknown as Order);
      expect(target).toMatchObject({
        deliveryIntent: DELIVERY_INTENT.PickupPoint,
        paczkomatId: 'LUB01M',
        recipient: { email: HASHED_EMAIL, phone: '+48500100201', firstName: 'Anna' },
      });
    });

    it.each([
      ['with the locker address', lockerOrder()],
      ['without an address', withDelivery(lockerOrder(), { address: null })],
    ])('should be routable %s', (_name, answer) => {
      const order = map(answer) as unknown as Order;
      const routed = projectOrderForRouting(order, null, true, []);
      expect(routed).toMatchObject({ requestedDeliveryMethod: 'APM' });
      expect(routed?.shipTo).toMatchObject({ countryIso2: 'PL' });
    });

    it('should keep the name, the phone and the billing address when InPost sends no locker address', () => {
      const answer = map(withDelivery(lockerOrder(), { address: null }));
      expect(answer.shippingAddress).toEqual({
        firstName: 'Anna',
        lastName: 'Testowa',
        address1: '',
        city: '',
        postalCode: '',
        country: 'PL',
        phone: '+48500100201',
      });
      expect(answer.billingAddress?.address1).toBe('Lipowa 12/5');
      expect(resolveOrderDispatchTarget(answer as unknown as Order).recipient).not.toBeNull();
    });

    it('should set an empty billing address rather than let core use the locker', () => {
      const answer = map(lockerOrder({ customer: null }));
      expect(answer.billingAddress).toEqual({
        address1: '',
        city: '',
        postalCode: '',
        country: 'PL',
      });
      expect(JSON.stringify(answer.billingAddress)).not.toContain(LOCKER_ADDRESS.street);
    });
  });

  describe('courier order', () => {
    it('should ship to the delivery address and the recipient, and bill the buyer', () => {
      const incoming = map(courierOrder());
      expect(incoming.shippingAddress).toEqual({
        firstName: 'Jan Maria',
        lastName: 'Odbiorca',
        address1: 'Polna 7A/14',
        city: 'Gniezno',
        postalCode: '62-200',
        country: 'PL',
        phone: '+48500100202',
      });
      expect(incoming.billingAddress).toMatchObject({
        firstName: 'Anna',
        address1: 'Lipowa 12/5',
      });
      expect(incoming.pickupPoint).toBeUndefined();
      expect(resolveOrderDispatchTarget(incoming as unknown as Order)).toMatchObject({
        deliveryIntent: DELIVERY_INTENT.Address,
        recipient: { email: HASHED_EMAIL, phone: '+48500100202' },
      });
    });

    it('should ship to the address of the buyer when InPost sends no delivery address', () => {
      const incoming = map(withDelivery(courierOrder(), { address: null, name: null }));
      expect(incoming.shippingAddress).toMatchObject({
        firstName: 'Anna',
        lastName: 'Testowa',
        address1: 'Lipowa 12/5',
        city: BUYER_ADDRESS.city,
        phone: '+48500100202',
      });
    });

    it('should leave the shipping address out before InPost shares the buyer', () => {
      const answer = withDelivery(courierOrder({ customer: null, status: 'CREATED' }), {
        address: null,
      });
      expect(map(answer)).toMatchObject({ status: 'pending', paymentStatus: 'awaiting' });
      expect(map(answer).shippingAddress).toBeUndefined();
    });

    it('should accept a flat number longer than the specification allows', () => {
      const flat = '5, klatka B, domofon 12';
      const incoming = map(
        withDelivery(courierOrder(), { address: { ...COURIER_ADDRESS, flat } }),
      );
      expect(incoming.shippingAddress?.address1).toBe(`Polna 7A/${flat}`);
    });
  });

  describe('buyer facts', () => {
    it.each([
      ['a string', '+48500100202', '+48500100202'],
      ['an object', { countryPrefix: '+48', number: '500100202' }, '+48500100202'],
      ['an object without the plus', { countryPrefix: '48', number: 500100202 }, '+48500100202'],
      ['an object without a prefix', { number: '500100202' }, '500100202'],
      ['nothing', null, '+48500100200'],
    ])('should read the phone from %s', (_name, phoneNumber, expected) => {
      const incoming = map(withDelivery(courierOrder(), { phoneNumber }));
      expect(incoming.shippingAddress?.phone).toBe(expected);
    });

    it('should pass the hashed email on unchanged', () => {
      expect(map(lockerOrder()).customerEmail).toBe(HASHED_EMAIL);
      expect(map(invoiceOrder()).customerEmail).toBe(HASHED_EMAIL);
    });

    it('should read the note from the comment first, then from the courier note', () => {
      expect(map(courierOrder()).buyerNote).toBe('Domofon nie działa');
      expect(map(courierOrder({ comment: 'Proszę o prezent' })).buyerNote).toBe('Proszę o prezent');
      expect(map(lockerOrder()).buyerNote).toBeNull();
    });

    it('should not turn the delivery date of the buyer into a ship-by date', () => {
      expect(map(courierOrder()).dispatchTime).toBeUndefined();
    });
  });

  describe('invoice request', () => {
    it('should bill the company at the invoice address with its tax id', () => {
      const incoming = map(invoiceOrder());
      expect(incoming.buyerWantsInvoice).toBe(true);
      expect(incoming.billingAddress).toEqual({
        company: 'Firma Testowa sp. z o.o.',
        address1: 'Biurowa 100',
        city: 'Warszawa',
        postalCode: '00-950',
        country: 'PL',
        phone: '+48500100200',
        taxId: '5260001246',
      });
      expect(incoming.shippingAddress).not.toHaveProperty('taxId');
    });

    it('should keep the company and the tax id of a sole trader', () => {
      const incoming = map(
        invoiceOrder({
          legalForm: 'PERSON',
          companyName: 'Usługi Testowe Ewa Próbna',
          firstName: 'Ewa',
          lastName: 'Próbna',
        }),
      );
      expect(incoming.billingAddress).toMatchObject({
        company: 'Usługi Testowe Ewa Próbna',
        firstName: 'Ewa',
        lastName: 'Próbna',
        taxId: '5260001246',
      });
    });

    it.each([
      ['PL', '5260001246', '5260001246'],
      ['PL', 'PL5260001246', '5260001246'],
      [null, 'pl 5260001246', '5260001246'],
      ['DE', '123456789', 'DE123456789'],
      ['de', 'DE123456789', 'DE123456789'],
      [null, '5260001246', '5260001246'],
      ['PL', null, undefined],
      ['PL', '  ', undefined],
    ])('should read the prefix %s and the number %s as %s', (taxIdPrefix, taxId, expected) => {
      expect(map(invoiceOrder({ taxIdPrefix, taxId })).billingAddress?.taxId).toBe(expected);
    });

    it('should use the address and the name of the buyer when the invoice has none', () => {
      const incoming = map(invoiceOrder({ companyName: null, address: null }));
      expect(incoming.billingAddress).toMatchObject({
        firstName: 'Anna',
        lastName: 'Testowa',
        address1: 'Lipowa 12/5',
      });
    });

    it('should say that the buyer asked for no invoice', () => {
      const incoming = map(lockerOrder());
      expect(incoming.buyerWantsInvoice).toBe(false);
      expect(incoming.billingAddress).not.toHaveProperty('taxId');
    });
  });

  describe('lines and totals', () => {
    it('should count two units of one offer as one line', () => {
      expect(map(courierOrder()).items).toEqual([
        {
          id: `${OFFER_ID}:4999`,
          productRef: { type: 'offer', externalId: OFFER_ID },
          quantity: 2,
          price: 49.99,
          sku: 'SHOE-42',
          name: 'Buty testowe 42',
        },
      ]);
    });

    it('should keep one offer at two prices apart, with the same ids in any order', () => {
      const lines = [unitLine(49.99), unitLine(39.99), unitLine(49.99)];
      const answer = { finalPrice: pln(139.97) };
      const items = map(courierOrder({ ...answer, orderLines: lines })).items;
      const reversed = map(courierOrder({ ...answer, orderLines: [...lines].reverse() })).items;
      expect(items.map(({ id, quantity }) => [id, quantity])).toEqual([
        [`${OFFER_ID}:4999`, 2],
        [`${OFFER_ID}:3999`, 1],
      ]);
      expect(new Set(reversed.map((item) => item.id))).toEqual(new Set(items.map((item) => item.id)));
    });

    it('should use the final price and not the deprecated one', () => {
      const answer = courierOrder({ orderLines: [unitLine(49.99, { price: pln(99) })] });
      expect(map(answer).items[0].price).toBe(49.99);
    });

    it('should report gross totals and no tax rate', () => {
      const incoming = map(lockerOrder());
      expect(incoming.totals).toEqual({
        subtotal: 49.99,
        tax: 0,
        shipping: 9.99,
        total: 59.98,
        currency: 'PLN',
        taxTreatment: 'inclusive',
      });
      expect(incoming.items[0]).not.toHaveProperty('taxRate');
    });

    it.each([
      ['free delivery', pln(0), 0],
      ['no delivery price', null, 0],
      ['a delivery price that the total leaves out', pln(9.99), -9.99],
    ])('should compare the total with the parts for %s', (_name, price, expected) => {
      const order = readVonHalskyOrder(withDelivery(courierOrder(), { price }));
      expect(vonHalskyTotalDifference(order)).toBe(expected);
    });
  });

  describe('price program', () => {
    // Two program units by courier with free delivery, as the specification describes them.
    const programOrder = (overrides: Json = {}): Json =>
      courierOrder({ orderLines: [programLine(), programLine()], finalPrice: pln(79.98), ...overrides });

    it('should read the base price, the promotion price and the split of the program discount', () => {
      expect(readVonHalskyOrder(programOrder()).units[0]).toMatchObject({
        price: { amount: 39.99, currency: 'PLN' },
        basePrice: { amount: 59.99, currency: 'PLN' },
        promotionPrice: { amount: 49.99, currency: 'PLN' },
        program: {
          price: { amount: 39.99, currency: 'PLN' },
          discount: { amount: 10, currency: 'PLN' },
          split: {
            total: { amount: 10, currency: 'PLN' },
            inpostShare: { amount: 6, currency: 'PLN' },
            merchantShare: { amount: 4, currency: 'PLN' },
          },
        },
      });
    });

    it('should keep the line at the price that the buyer paid, so that the totals add up', () => {
      const order = readVonHalskyOrder(programOrder());
      const incoming = toVonHalskyIncomingOrder(order);
      expect(incoming.items).toEqual([expect.objectContaining({ quantity: 2, price: 39.99 })]);
      expect(incoming.totals).toMatchObject({ subtotal: 79.98, shipping: 0, total: 79.98 });
      expect(incoming.totals).not.toHaveProperty('discountTotal');
      expect(vonHalskyTotalDifference(order)).toBe(0);
    });

    it('should add up the InPost share of all units', () => {
      expect(vonHalskyProgramInpostShare(readVonHalskyOrder(programOrder()))).toBe(12);
    });

    it.each([
      ['no unit is on a program', courierOrder()],
      [
        'the program has no split',
        courierOrder({
          orderLines: [programLine({ programPrice: { price: pln(39.99), discount: pln(10) } })],
        }),
      ],
      [
        'the split is in another currency',
        courierOrder({
          orderLines: [
            programLine({
              programPrice: {
                price: pln(39.99),
                discount: pln(10),
                discountSplit: {
                  totalDiscount: { amount: 10, currency: 'EUR' },
                  inpostShare: { amount: 6, currency: 'EUR' },
                  merchantShare: { amount: 4, currency: 'EUR' },
                },
              },
            }),
          ],
        }),
      ],
    ])('should report no InPost share when %s', (_name, answer) => {
      expect(vonHalskyProgramInpostShare(readVonHalskyOrder(answer))).toBeNull();
    });

    it('should still read an order whose program cannot be read', () => {
      const answer = courierOrder({
        orderLines: [programLine({ basePrice: null, programPrice: { price: pln(39.99) } })],
        finalPrice: pln(39.99),
      });
      expect(readVonHalskyOrder(answer).units[0]).toMatchObject({
        price: { amount: 39.99, currency: 'PLN' },
        basePrice: null,
        program: null,
      });
    });
  });

  describe('payment', () => {
    it.each([
      ['the payment that was made', withPayments('BLIK_CODE', 'PAY_BY_LINK'), 'online', 'paid', 'PAY_BY_LINK'],
      ['an unknown payment', withPayments('BLIK_CODE', 'UNKNOWN'), 'unknown', 'paid', undefined],
      ['a new payment type', withPayments('BLIK_CODE', 'NEW_WALLET'), 'online', 'paid', 'NEW_WALLET'],
      ['no payment', withPayments('BLIK_CODE'), 'unknown', undefined, undefined],
    ])('should report %s', (_name, payment, method, status, source) => {
      const incoming = map(lockerOrder(payment));
      expect(incoming.paymentMethod).toBe(method);
      expect(incoming.paymentStatus).toBe(status);
      expect(incoming.sourcePaymentMethod).toBe(source);
      expect(incoming.codToCollect).toBeUndefined();
    });

    it.each([
      ['with a payment', withPayments('CASH_ON_DELIVERY', 'CASH_ON_DELIVERY')],
      ['without a payment', withPayments('CASH_ON_DELIVERY')],
    ])('should collect the whole order on delivery %s', (_name, payment) => {
      expect(map(lockerOrder(payment))).toMatchObject({
        paymentMethod: 'cash_on_delivery',
        paymentStatus: 'cod',
        sourcePaymentMethod: 'CASH_ON_DELIVERY',
        codToCollect: { amount: '59.98', currency: 'PLN' },
      });
    });
  });

  it.each([
    ['ACCEPTED', 'processing'],
    ['REFUSED', 'cancelled'],
    ['REJECTED', 'cancelled'],
    ['CANCELED', 'cancelled'],
    ['UNKNOWN', 'pending'],
  ])('should map the status %s to %s', (status, expected) => {
    expect(map(lockerOrder({ status })).status).toBe(expected);
  });

  it('should date the order by its purchase, and use it when InPost sends no change date', () => {
    const incoming = map(lockerOrder({ updatedAt: undefined }));
    expect(incoming.placedAt).toBe('2026-12-29T09:00:00.120Z');
    expect(incoming.updatedAt).toBe('2026-12-29T09:00:00.120Z');
  });

  it.each([
    ['id', { id: null }],
    ['status', { status: '' }],
    ['usable date', { createdAt: 'yesterday', updatedAt: null }],
    ['lines', { orderLines: [] }],
    ['final price', { finalPrice: null }],
    ['price on a line', { orderLines: [unitLine(1, { finalPrice: null })] }],
    ['offer id on a line', { orderLines: [{}] }],
  ])('should refuse an order without %s', (what, overrides) => {
    expect(() => map(lockerOrder(overrides))).toThrow(what);
  });

  it.each([
    ['a line', lockerOrder({ orderLines: [unitLine(1, { finalPrice: { amount: 1, currency: 'EUR' } })] })],
    ['the delivery', withDelivery(lockerOrder(), { price: { amount: 1, currency: 'EUR' } })],
  ])('should refuse an order with %s in another currency than its total', (_name, order) => {
    expect(() => map(order)).toThrow('prices in PLN and EUR');
  });
});
