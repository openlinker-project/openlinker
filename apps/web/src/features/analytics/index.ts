/**
 * Analytics Feature — Public Barrel
 *
 * @module apps/web/src/features/analytics
 */
export { useAnalyticsTrustQuery } from './hooks/use-analytics-trust-query';
export { useNeedsAttentionQuery } from './hooks/use-needs-attention-query';
export { AnalyticsTrustHeader } from './components/analytics-trust-header';
export { AnalyticsDegradationBanner } from './components/analytics-degradation-banner';
export { AnalyticsDateRangeToolbar } from './components/analytics-date-range-toolbar';
export { AnalyticsNeedsAttention } from './components/analytics-needs-attention';
export { computePresetRange } from './lib/date-range.lib';
export type { AnalyticsTrustSnapshot, ConnectionIngestionTrust } from './api/analytics-trust.types';
export type { NeedsAttentionSummary } from './api/needs-attention.types';

export { useSalesAnalyticsQuery } from './hooks/use-sales-analytics-query';
export { toExclusiveEndInstant } from './api/sales-analytics.api';
export { AnalyticsKpiStrip } from './components/analytics-kpi-strip';
export { ChannelSalesTable } from './components/channel-sales-table';
export { AnalyticsCurrencyPicker } from './components/analytics-currency-picker';
export { AnalyticsConvertNote } from './components/analytics-convert-note';
export { DISPLAY_CURRENCY_RATE_BASIS_VALUES } from './api/sales-analytics.types';
export type {
  ChannelSalesAnalytics,
  DailyTrendPoint,
  DisplayCurrencyConversion,
  DisplayCurrencyRateBasis,
  HourlyTrendPoint,
  SalesAnalyticsFilters,
  SalesAnalyticsHeadline,
  SalesAndChannelAnalytics,
} from './api/sales-analytics.types';

export { useAnalyticsSettingsQuery } from './hooks/use-analytics-settings-query';
export { useUpdateAnalyticsSettingsMutation } from './hooks/use-update-analytics-settings-mutation';
export { RATE_BASIS_VALUES, NET_GROSS_BASIS_VALUES } from './api/analytics-settings.types';
export type {
  AnalyticsDisplayCurrencySource,
  AnalyticsSettingsView,
  NetGrossBasis,
  RateBasis,
  UpdateAnalyticsSettingsInput,
} from './api/analytics-settings.types';
export { AnalyticsNetGrossToggle } from './components/analytics-net-gross-toggle';

export { useAnalyticsCoverageQuery } from './hooks/use-analytics-coverage-query';
export { useRecalculateCurrencyMutation } from './hooks/use-recalculate-currency-mutation';
export { AnalyticsSettingsDialog } from './components/analytics-settings-dialog';
export { AnalyticsDataCoveragePanel } from './components/analytics-data-coverage-panel';
export {
  AnalyticsCoverageAlertBadge,
  ANALYTICS_DATA_COVERAGE_ANCHOR_ID,
} from './components/analytics-coverage-alert-badge';
export type {
  AnalyticsCoverage,
  AnalyticsCoverageFilters,
  CoverageCategory,
  CoverageCategoryRow,
} from './api/analytics-coverage.types';
export type { AnalyticsRemediationRun, RecalculateCurrencyInput } from './api/analytics-remediation.types';

export { useTopProductsQuery } from './hooks/use-top-products-query';
export { ProductSalesTable } from './components/product-sales-table';
export { TopProductsSortByValues } from './api/top-products.types';
export type {
  ProductChannelSales,
  TopProductRow,
  TopProductsFilters,
  TopProductsResult,
  TopProductsSortBy,
} from './api/top-products.types';

export { MarginPanel, ANALYTICS_MARGIN_ANCHOR_ID } from './components/margin-panel';
export { ExportCsvButton } from './components/export-csv-button';
export { useMarginPanelVisible } from './hooks/use-margin-panel-visible';
export { useTrackMargin } from './hooks/use-track-margin';
export {
  MarginCoverageBanner,
  MARGIN_COVERAGE_BANNER_THRESHOLD,
} from './components/margin-coverage-banner';
export { useMarginAnalyticsQuery, useMarginProductsQuery } from './hooks/use-margin-analytics-query';
export type {
  MarginAnalytics,
  MarginFigures,
  MarginFilters,
  MarginProductRow,
  MarginProductsResult,
} from './api/margin-analytics.types';

// #3943: the gift report reuses the range-param builder and the CSV download.
export { buildMarginRangeParams } from './api/margin-analytics.api';
export { useAnalyticsCsvExport } from './hooks/use-analytics-csv-export';

// #4029 - the login page's background preview renders the real KPI card.
export { AnalyticsKpiCard } from './components/analytics-kpi-card';
export type { AnalyticsKpiDelta, AnalyticsKpiTrend } from './components/analytics-kpi-card';
export { useTopProductVariantSalesQuery } from './hooks/use-top-product-variant-sales-query';
