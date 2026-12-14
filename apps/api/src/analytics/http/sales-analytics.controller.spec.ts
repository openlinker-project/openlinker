/**
 * Sales Analytics Controller — Unit Tests (#1987, display-currency #2459)
 */
import type { IConnectionService } from '../../integrations/application/interfaces/connection.service.interface';
import { BadRequestException } from '@nestjs/common';
import { MIXED_NATIVE_CURRENCIES_LABEL } from '@openlinker/core/orders';
import type {
  CurrentRateConversionResult,
  IDisplayCurrencyConversionService,
  IOrderRecordService,
  OrderDateConversionResult,
  SalesAndChannelAnalytics,
} from '@openlinker/core/orders';
import type { IAnalyticsDisplaySettingsService } from '@openlinker/core/analytics';
import { SalesAnalyticsController } from './sales-analytics.controller';

describe('SalesAnalyticsController', () => {
  const analytics: SalesAndChannelAnalytics = {
    headline: {
      revenue: 18420.5,
      orderCount: 142,
      averageOrderValue: 129.72,
      medianOrderValue: 98,
      unitsSold: 311,
      unconvertedUnitsSold: 5,
      cancelledCount: 4,
      cancelledValue: 612,
      cancelledUnconvertedCount: 0,
      cancelledUnconvertedValue: 0,
      cancelledNetExcludedCount: 0,
      cancelledNetExcludedValue: 0,
      currency: 'EUR',
      unconvertedCount: 2,
      unconvertedValue: 145,
      unconvertedCurrency: 'PLN',
      netRevenue: 15000,
      netAverageOrderValue: 105.63,
      netMedianOrderValue: 80,
      netExcludedCount: 3,
      netExcludedValue: 300,
      trend: [{ date: '2026-08-01', revenue: 100, orderCount: 1 }],
    },
    channels: [
      {
        sourceConnectionId: 'conn-a',
        revenue: 11980,
        orderCount: 90,
        averageOrderValue: 133.1,
        unitsSold: 200,
        unconvertedUnitsSold: 1,
        cancelledCount: 3,
        cancelledValue: 450,
        cancelledUnconvertedCount: 0,
        cancelledUnconvertedValue: 0,
        cancelledNetExcludedCount: 0,
        cancelledNetExcludedValue: 0,
        currency: 'EUR',
        unconvertedCount: 1,
        unconvertedValue: 60,
        unconvertedCurrency: 'PLN',
        netRevenue: 9000,
        netAverageOrderValue: 105,
        netExcludedCount: 2,
        netExcludedValue: 200,
        revenueShare: 0.65,
        trend: [{ date: '2026-08-01', revenue: 60, orderCount: 1 }],
        coverageComplete: true,
      },
    ],
  };

  const createOrderRecordService = (): jest.Mocked<
    Pick<IOrderRecordService, 'getSalesAndChannelAnalytics'>
  > => ({
    getSalesAndChannelAnalytics: jest.fn(),
  });

  const createDisplayCurrencyConversionService =
    (): jest.Mocked<IDisplayCurrencyConversionService> => ({
      convertAtCurrentRate: jest.fn(),
      convertAtOrderDate: jest.fn(),
    });

  const createDisplaySettings = (
    includeBackfilledTaxRatesInNetSales = false
  ): jest.Mocked<Pick<IAnalyticsDisplaySettingsService, 'getSettings'>> => ({
    getSettings: jest.fn().mockResolvedValue({
      displayCurrency: null,
      rateBasis: 'current',
      includeBackfilledTaxRatesInNetSales,
      netGrossBasis: 'gross',
      updatedAt: null,
      updatedByUserId: null,
    }),
  });

  const createController = (
    orderRecordService: jest.Mocked<Pick<IOrderRecordService, 'getSalesAndChannelAnalytics'>>,
    displayCurrencyConversionService: jest.Mocked<IDisplayCurrencyConversionService>,
    displaySettings = createDisplaySettings()
  ): SalesAnalyticsController =>
    new SalesAnalyticsController(
      orderRecordService as unknown as IOrderRecordService,
      displayCurrencyConversionService,
      displaySettings as unknown as IAnalyticsDisplaySettingsService,
      { list: jest.fn().mockResolvedValue([]) } as unknown as IConnectionService
    );

  it('maps the query params to filters and projects the domain result into the response DTO', async () => {
    const orderRecordService = createOrderRecordService();
    orderRecordService.getSalesAndChannelAnalytics.mockResolvedValue(analytics);
    const displayCurrencyConversionService = createDisplayCurrencyConversionService();
    const controller = createController(orderRecordService, displayCurrencyConversionService);

    const result = await controller.getSalesAnalytics({
      from: '2026-08-01T00:00:00.000Z',
      to: '2026-08-08T00:00:00.000Z',
      sourceConnectionId: 'conn-a',
    });

    expect(orderRecordService.getSalesAndChannelAnalytics).toHaveBeenCalledWith(
      {
        from: new Date('2026-08-01T00:00:00.000Z'),
        to: new Date('2026-08-08T00:00:00.000Z'),
        sourceConnectionId: 'conn-a',
      },
      false
    );
    expect(result.headline.revenue).toBe(18420.5);
    expect(result.headline.medianOrderValue).toBe(98);
    expect(result.headline.currency).toBe('EUR');
    expect(result.headline.unconvertedCount).toBe(2);
    expect(result.headline.unconvertedValue).toBe(145);
    expect(result.headline.unconvertedCurrency).toBe('PLN');
    expect(result.headline.unconvertedUnitsSold).toBe(5);
    expect(result.channels).toHaveLength(1);
    expect(result.channels[0].sourceConnectionId).toBe('conn-a');
    expect(result.channels[0].coverageComplete).toBe(true);
    expect(result.channels[0].cancelledCount).toBe(3);
    expect(result.channels[0].cancelledValue).toBe(450);
    expect(result.channels[0].currency).toBe('EUR');
    expect(result.channels[0].unconvertedCount).toBe(1);
    expect(result.channels[0].unconvertedCurrency).toBe('PLN');
  });

  it("threads the operator's backfilled-tax-rate opt-in through, read fresh per request (#2469)", async () => {
    const orderRecordService = createOrderRecordService();
    orderRecordService.getSalesAndChannelAnalytics.mockResolvedValue(analytics);
    const displaySettings = createDisplaySettings(true);
    const controller = createController(
      orderRecordService,
      createDisplayCurrencyConversionService(),
      displaySettings
    );

    await controller.getSalesAnalytics({
      from: '2026-08-01T00:00:00.000Z',
      to: '2026-08-08T00:00:00.000Z',
    });

    expect(displaySettings.getSettings).toHaveBeenCalledTimes(1);
    expect(orderRecordService.getSalesAndChannelAnalytics).toHaveBeenCalledWith(
      expect.anything(),
      true
    );
  });

  it('throws BadRequestException when to <= from', async () => {
    const orderRecordService = createOrderRecordService();
    const controller = createController(
      orderRecordService,
      createDisplayCurrencyConversionService()
    );

    await expect(
      controller.getSalesAnalytics({
        from: '2026-08-08T00:00:00.000Z',
        to: '2026-08-01T00:00:00.000Z',
      })
    ).rejects.toThrow(BadRequestException);
    expect(orderRecordService.getSalesAndChannelAnalytics).not.toHaveBeenCalled();
  });

  it('throws BadRequestException when to === from', async () => {
    const orderRecordService = createOrderRecordService();
    const controller = createController(
      orderRecordService,
      createDisplayCurrencyConversionService()
    );

    await expect(
      controller.getSalesAnalytics({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-01T00:00:00.000Z',
      })
    ).rejects.toThrow(BadRequestException);
  });

  it('throws BadRequestException when the range exceeds the max window (#1987 review, suggestion 3)', async () => {
    const orderRecordService = createOrderRecordService();
    const controller = createController(
      orderRecordService,
      createDisplayCurrencyConversionService()
    );

    await expect(
      controller.getSalesAnalytics({
        from: '1970-01-01T00:00:00.000Z',
        to: '2100-01-01T00:00:00.000Z',
      })
    ).rejects.toThrow(BadRequestException);
    expect(orderRecordService.getSalesAndChannelAnalytics).not.toHaveBeenCalled();
  });

  describe('display-currency conversion (#2459)', () => {
    it('never calls IDisplayCurrencyConversionService and leaves displayCurrencyConversion unset when displayCurrency is omitted (regression guard)', async () => {
      const orderRecordService = createOrderRecordService();
      orderRecordService.getSalesAndChannelAnalytics.mockResolvedValue(analytics);
      const displayCurrencyConversionService = createDisplayCurrencyConversionService();
      const controller = createController(orderRecordService, displayCurrencyConversionService);

      const result = await controller.getSalesAnalytics({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-08T00:00:00.000Z',
      });

      expect(displayCurrencyConversionService.convertAtCurrentRate).not.toHaveBeenCalled();
      expect(displayCurrencyConversionService.convertAtOrderDate).not.toHaveBeenCalled();
      expect(result.headline.displayCurrencyConversion).toBeUndefined();
      expect(result.channels[0].displayCurrencyConversion).toBeUndefined();
    });

    it("converts headline and channel revenue via convertAtCurrentRate when rateBasis defaults to 'current-rate'", async () => {
      const orderRecordService = createOrderRecordService();
      orderRecordService.getSalesAndChannelAnalytics.mockResolvedValue(analytics);
      const displayCurrencyConversionService = createDisplayCurrencyConversionService();
      const headlineResult: CurrentRateConversionResult = {
        displayCurrency: 'PLN',
        convertedTotal: 82000,
        breakdown: [
          {
            currency: 'EUR',
            orderCount: 140,
            nativeTotal: 18420.5,
            convertedTotal: 79200,
            appliedRate: null,
            excludedFromTotal: false,
          },
          {
            currency: 'PLN',
            orderCount: 2,
            nativeTotal: 145,
            convertedTotal: null,
            appliedRate: null,
            excludedFromTotal: true,
          },
        ],
        unresolvedNativeCurrencies: ['XXX'],
      };
      const channelResult: CurrentRateConversionResult = {
        displayCurrency: 'PLN',
        convertedTotal: 52000,
        breakdown: [
          {
            currency: 'EUR',
            orderCount: 90,
            nativeTotal: 11980,
            convertedTotal: 52000,
            appliedRate: null,
            excludedFromTotal: false,
          },
        ],
        unresolvedNativeCurrencies: [],
      };
      displayCurrencyConversionService.convertAtCurrentRate
        .mockResolvedValueOnce(headlineResult)
        .mockResolvedValueOnce(channelResult);
      const controller = createController(orderRecordService, displayCurrencyConversionService);

      const result = await controller.getSalesAnalytics({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-08T00:00:00.000Z',
        displayCurrency: 'PLN',
      });

      expect(displayCurrencyConversionService.convertAtOrderDate).not.toHaveBeenCalled();
      // count carries the REAL order count for each bucket (#2488 review,
      // IMPORTANT 1) — headline.orderCount / unconvertedCount, never a flat
      // "1 bucket = 1 order".
      //
      // The UNCONVERTED bucket carries `excludedFromTotal: true` (#2668
      // review, BLOCKING 1): it is still reported in the breakdown, and it
      // contributes nothing to the converted total the KPI strip renders as
      // GMV. That figure is a shipping-INCLUSIVE `SUM(totalAmount)` over
      // orders ADR-040 calls "informational … never a KPI", so summing it
      // partly undid #2892's shipping exclusion the moment a display currency
      // was picked.
      expect(displayCurrencyConversionService.convertAtCurrentRate).toHaveBeenNthCalledWith(1, {
        amounts: [
          { currency: 'EUR', amount: 18420.5, count: 142 },
          { currency: 'PLN', amount: 145, count: 2, excludedFromTotal: true },
        ],
        displayCurrency: 'PLN',
      });
      expect(displayCurrencyConversionService.convertAtCurrentRate).toHaveBeenNthCalledWith(2, {
        amounts: [
          { currency: 'EUR', amount: 11980, count: 90 },
          { currency: 'PLN', amount: 60, count: 1, excludedFromTotal: true },
        ],
        displayCurrency: 'PLN',
      });
      expect(result.headline.displayCurrencyConversion).toEqual({
        displayCurrency: 'PLN',
        rateBasis: 'current-rate',
        convertedRevenue: 82000,
        unresolvedNativeCurrencies: ['XXX'],
        appliedRates: [],
      });
      expect(result.channels[0].displayCurrencyConversion).toEqual({
        displayCurrency: 'PLN',
        rateBasis: 'current-rate',
        convertedRevenue: 52000,
        unresolvedNativeCurrencies: [],
        appliedRates: [],
      });
    });

    it("converts headline and channel revenue via convertAtOrderDate when rateBasis is 'order-date', normalising a resolved rate to an empty unresolvedNativeCurrencies list", async () => {
      const orderRecordService = createOrderRecordService();
      orderRecordService.getSalesAndChannelAnalytics.mockResolvedValue(analytics);
      const displayCurrencyConversionService = createDisplayCurrencyConversionService();
      const headlineResult: OrderDateConversionResult = {
        displayCurrency: 'PLN',
        convertedTotal: 79200,
        sourceCurrency: 'EUR',
        unresolved: false,
        appliedRate: null,
      };
      const channelResult: OrderDateConversionResult = {
        displayCurrency: 'PLN',
        convertedTotal: 51500,
        sourceCurrency: 'EUR',
        unresolved: false,
        appliedRate: null,
      };
      displayCurrencyConversionService.convertAtOrderDate
        .mockResolvedValueOnce(headlineResult)
        .mockResolvedValueOnce(channelResult);
      const controller = createController(orderRecordService, displayCurrencyConversionService);

      const result = await controller.getSalesAnalytics({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-08T00:00:00.000Z',
        displayCurrency: 'PLN',
        rateBasis: 'order-date',
      });

      expect(displayCurrencyConversionService.convertAtCurrentRate).not.toHaveBeenCalled();
      expect(displayCurrencyConversionService.convertAtOrderDate).toHaveBeenNthCalledWith(1, {
        reportingTotal: 18420.5,
        reportingCurrency: 'EUR',
        displayCurrency: 'PLN',
      });
      expect(displayCurrencyConversionService.convertAtOrderDate).toHaveBeenNthCalledWith(2, {
        reportingTotal: 11980,
        reportingCurrency: 'EUR',
        displayCurrency: 'PLN',
      });
      expect(result.headline.displayCurrencyConversion).toEqual({
        displayCurrency: 'PLN',
        rateBasis: 'order-date',
        convertedRevenue: 79200,
        unresolvedNativeCurrencies: [],
        appliedRates: [],
      });
      expect(result.channels[0].displayCurrencyConversion).toEqual({
        displayCurrency: 'PLN',
        rateBasis: 'order-date',
        convertedRevenue: 51500,
        unresolvedNativeCurrencies: [],
        appliedRates: [],
      });
    });

    it('labels a mixed-currency unconverted bucket with the mixed-currencies sentinel rather than dropping it (#2488 review, IMPORTANT 2)', async () => {
      const mixedAnalytics: SalesAndChannelAnalytics = {
        ...analytics,
        headline: {
          ...analytics.headline,
          unconvertedCount: 3,
          unconvertedValue: 210,
          unconvertedCurrency: null,
        },
      };
      const orderRecordService = createOrderRecordService();
      orderRecordService.getSalesAndChannelAnalytics.mockResolvedValue(mixedAnalytics);
      const displayCurrencyConversionService = createDisplayCurrencyConversionService();
      displayCurrencyConversionService.convertAtCurrentRate.mockResolvedValue({
        displayCurrency: 'PLN',
        convertedTotal: 79200,
        breakdown: [],
        unresolvedNativeCurrencies: [],
      });
      const controller = createController(orderRecordService, displayCurrencyConversionService);

      await controller.getSalesAnalytics({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-08T00:00:00.000Z',
        displayCurrency: 'PLN',
      });

      // The mixed-currency bucket is the unconverted slice, so like every other
      // unconverted bucket it is REPORTED and never COUNTED (#2668 review,
      // BLOCKING 1) — `excludedFromTotal: true` is what keeps it out of
      // `convertedTotal`, i.e. out of the GMV figure the KPI strip renders.
      expect(displayCurrencyConversionService.convertAtCurrentRate).toHaveBeenNthCalledWith(1, {
        amounts: [
          { currency: 'EUR', amount: 18420.5, count: 142 },
          {
            currency: MIXED_NATIVE_CURRENCIES_LABEL,
            amount: 210,
            count: 3,
            excludedFromTotal: true,
          },
        ],
        displayCurrency: 'PLN',
      });
    });

    it('normalises an unresolved convertAtOrderDate outcome into a one-element unresolvedNativeCurrencies list', async () => {
      const orderRecordService = createOrderRecordService();
      orderRecordService.getSalesAndChannelAnalytics.mockResolvedValue(analytics);
      const displayCurrencyConversionService = createDisplayCurrencyConversionService();
      const unresolvedResult: OrderDateConversionResult = {
        displayCurrency: 'PLN',
        convertedTotal: null,
        sourceCurrency: 'EUR',
        unresolved: true,
        appliedRate: null,
      };
      displayCurrencyConversionService.convertAtOrderDate.mockResolvedValue(unresolvedResult);
      const controller = createController(orderRecordService, displayCurrencyConversionService);

      const result = await controller.getSalesAnalytics({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-08T00:00:00.000Z',
        displayCurrency: 'PLN',
        rateBasis: 'order-date',
      });

      expect(result.headline.displayCurrencyConversion).toEqual({
        displayCurrency: 'PLN',
        rateBasis: 'order-date',
        convertedRevenue: null,
        unresolvedNativeCurrencies: ['EUR'],
        appliedRates: [],
      });
    });
  });

  describe('granularity=hour (#4552)', () => {
    const hourlyTrend = [
      { hour: '2026-08-13T09:00:00.000Z', revenue: 100, orderCount: 2 },
      { hour: '2026-08-13T10:00:00.000Z', revenue: 0, orderCount: 0 },
    ];
    const createHourlyOrderRecordService = (): jest.Mocked<
      Pick<IOrderRecordService, 'getSalesAndChannelAnalytics' | 'getHourlySalesTrend'>
    > => ({
      getSalesAndChannelAnalytics: jest.fn().mockResolvedValue(analytics),
      getHourlySalesTrend: jest.fn().mockResolvedValue(hourlyTrend),
    });

    it('should attach the hourly trend to the headline for the same filters', async () => {
      const orderRecordService = createHourlyOrderRecordService();
      const controller = createController(
        orderRecordService,
        createDisplayCurrencyConversionService()
      );

      const result = await controller.getSalesAnalytics({
        from: '2026-08-13T00:00:00.000Z',
        to: '2026-08-14T00:00:00.000Z',
        granularity: 'hour',
      });

      expect(orderRecordService.getHourlySalesTrend).toHaveBeenCalledWith({
        from: new Date('2026-08-13T00:00:00.000Z'),
        to: new Date('2026-08-14T00:00:00.000Z'),
        sourceConnectionId: undefined,
      });
      expect(result.headline.hourlyTrend).toEqual(hourlyTrend);
      expect(result.headline.trend).toEqual(analytics.headline.trend);
    });

    it('should not read or attach the hourly trend when granularity is absent or day', async () => {
      for (const granularity of [undefined, 'day'] as const) {
        const orderRecordService = createHourlyOrderRecordService();
        const controller = createController(
          orderRecordService,
          createDisplayCurrencyConversionService()
        );

        const result = await controller.getSalesAnalytics({
          from: '2026-08-13T00:00:00.000Z',
          to: '2026-08-14T00:00:00.000Z',
          granularity,
        });

        expect(orderRecordService.getHourlySalesTrend).not.toHaveBeenCalled();
        // What reaches the wire: an unset optional field is dropped by JSON.
        expect(JSON.parse(JSON.stringify(result.headline))).not.toHaveProperty('hourlyTrend');
      }
    });

    it('should serve an hourly 8-day local range that spans a clock change (8 d + 1 h)', async () => {
      const orderRecordService = createHourlyOrderRecordService();
      const controller = createController(
        orderRecordService,
        createDisplayCurrencyConversionService()
      );

      // Europe/Warsaw, Mon 19 Oct 00:00 (+02:00) to Mon 26 Oct 24:00 (+01:00).
      await controller.getSalesAnalytics({
        from: '2026-10-18T22:00:00.000Z',
        to: '2026-10-26T23:00:00.000Z',
        granularity: 'hour',
      });

      expect(orderRecordService.getHourlySalesTrend).toHaveBeenCalled();
    });

    it('should refuse an hourly range longer than 8 days', async () => {
      const orderRecordService = createHourlyOrderRecordService();
      const controller = createController(
        orderRecordService,
        createDisplayCurrencyConversionService()
      );

      await expect(
        controller.getSalesAnalytics({
          from: '2026-08-01T00:00:00.000Z',
          to: '2026-08-10T00:00:00.000Z',
          granularity: 'hour',
        })
      ).rejects.toThrow(BadRequestException);
      expect(orderRecordService.getSalesAndChannelAnalytics).not.toHaveBeenCalled();
    });
  });
});
