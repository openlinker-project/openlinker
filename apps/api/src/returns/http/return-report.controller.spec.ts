import { ReturnReportController } from './return-report.controller';

describe('ReturnReportController (#4624 E7)', () => {
  const report = {
    returnCount: 4,
    units: 10,
    byReason: [
      { reason: 'withdrawal', units: 6 },
      { reason: 'defective', units: 4 },
    ],
    topProducts: [{ productId: 'p1', name: 'Kubek', units: 4, reason: 'defective' }],
    openToReceiveHours: 33.6,
    receiveToRefundHours: 19.2,
  };

  function build(soldItems: Array<{ productId: string; units: number }> | Error) {
    const returns = { reasonsReport: jest.fn().mockResolvedValue(report) };
    const orderRecords = {
      getTopProducts: soldItems instanceof Error ? jest.fn().mockRejectedValue(soldItems) : jest.fn().mockResolvedValue({ items: soldItems, total: soldItems.length }),
    };
    const products = { getProductsByIds: jest.fn().mockResolvedValue([{ id: 'p1', name: 'Kubek emaliowany', images: ['x'] }]) };
    return { controller: new ReturnReportController(returns as never, orderRecords as never, products as never), returns };
  }

  it('should report shares, the rate against units sold and the product photo', async () => {
    const { controller, returns } = build([{ productId: 'p1', units: 50 }, { productId: 'p2', units: 450 }]);

    const result = await controller.report({ days: '90' });

    expect(returns.reasonsReport).toHaveBeenCalledWith(expect.any(Date), 3);
    expect(result).toMatchObject({
      days: 90,
      returnRate: 2,
      byReason: [
        { reason: 'withdrawal', units: 6, share: 60 },
        { reason: 'defective', units: 4, share: 40 },
      ],
      topProducts: [{ productId: 'p1', name: 'Kubek emaliowany', imageUrl: '/products/p1/images/0', returnRate: 8, reason: 'defective' }],
      openToReceiveHours: 33.6,
    });
  });

  it('should invent no rate when sales cannot be read', async () => {
    const { controller } = build(new Error('down'));

    const result = await controller.report({});

    expect(result.days).toBe(30);
    expect(result.returnRate).toBeNull();
    expect(result.topProducts[0]?.returnRate).toBeNull();
  });
});
