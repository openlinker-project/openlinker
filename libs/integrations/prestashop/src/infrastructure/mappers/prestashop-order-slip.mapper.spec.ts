import { toPrestashopRefundObservations } from './prestashop-order-slip.mapper';

describe('toPrestashopRefundObservations (#4624 E7)', () => {
  it('should map a credit slip to a refund naming its order details and units, with the refunded delivery', () => {
    const [obs] = toPrestashopRefundObservations(
      [
        {
          id: 3,
          amount: '49.000000',
          shipping_cost_amount: '12.990000',
          date_add: '2026-12-22 04:27:16',
          associations: {
            order_slip_details: [
              { id_order_detail: 9, product_quantity: 1 },
              { id_order_detail: 10, product_quantity: 0 },
            ],
          },
        },
      ],
      'PLN'
    );
    expect(obs).toMatchObject({
      externalRefundId: 'slip:3',
      amount: '61.99',
      currency: 'PLN',
      lines: [{ sourceOrderLineId: '9', quantity: 1 }],
    });
    expect(obs?.occurredAt).toBeInstanceOf(Date);
  });

  it('should leave lines out of an amount-only slip', () => {
    const [obs] = toPrestashopRefundObservations(
      [{ id: 4, amount: '10.00', associations: {} }],
      'EUR'
    );
    expect(obs).not.toHaveProperty('lines');
    expect(obs?.occurredAt).toBeNull();
  });
});
