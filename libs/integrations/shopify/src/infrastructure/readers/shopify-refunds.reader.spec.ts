import { toShopifyRefundObservations } from './shopify-refunds.reader';

describe('toShopifyRefundObservations (#4624 E7)', () => {
  it('should name the order lines a refund covers by the id the order mapper writes', () => {
    const [obs] = toShopifyRefundObservations([
      {
        id: 'gid://shopify/Refund/77',
        createdAt: '2026-12-20T10:00:00Z',
        processedAt: '2026-12-20T10:05:00Z',
        totalRefundedSet: { shopMoney: { amount: '49.99', currencyCode: 'PLN' } },
        refundLineItems: { nodes: [{ lineItem: { id: 'gid://shopify/LineItem/501' } }] },
      },
    ]);
    expect(obs).toEqual({
      externalRefundId: '77',
      amount: '49.99',
      currency: 'PLN',
      occurredAt: new Date('2026-12-20T10:05:00Z'),
      lines: [{ sourceOrderLineId: '501' }],
    });
  });

  it('should drop a refund with no amount and leave lines out when none are named', () => {
    const result = toShopifyRefundObservations([
      { id: 'gid://shopify/Refund/1', totalRefundedSet: null },
      {
        id: 'gid://shopify/Refund/2',
        totalRefundedSet: { shopMoney: { amount: '5.00', currencyCode: 'PLN' } },
        refundLineItems: { nodes: [] },
      },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]).not.toHaveProperty('lines');
    expect(result[0]?.occurredAt).toBeNull();
  });

  it('should carry the refunded units per line when Shopify states a quantity', () => {
    const [obs] = toShopifyRefundObservations([
      {
        id: 'gid://shopify/Refund/9',
        totalRefundedSet: { shopMoney: { amount: '10.00', currencyCode: 'PLN' } },
        refundLineItems: {
          nodes: [
            { quantity: 1, lineItem: { id: 'gid://shopify/LineItem/501' } },
            { quantity: 0, lineItem: { id: 'gid://shopify/LineItem/502' } },
          ],
        },
      },
    ]);
    expect(obs?.lines).toEqual([
      { sourceOrderLineId: '501', quantity: 1 },
      { sourceOrderLineId: '502' },
    ]);
  });
});
