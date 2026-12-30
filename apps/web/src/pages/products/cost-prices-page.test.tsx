import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { CostPricesPage, parseCostInput } from './cost-prices-page';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  findToastTitle,
  renderWithProviders,
} from '../../test/test-utils';
import { costCoverage, costSummary, worklistRow } from '../../test/cost-test-fixtures';
import type { CostWorklistRow } from '../../features/products/api/products.types';

afterEach(cleanup);

const adminAdapter = createAuthenticatedSessionAdapter({
  id: 'u1',
  username: 'admin',
  email: 'admin@example.com',
  role: 'admin',
  permissions: ['products:write'],
  analyticsConsent: true,
});
const viewerAdapter = createAuthenticatedSessionAdapter({
  id: 'u2',
  username: 'viewer',
  email: 'viewer@example.com',
  role: 'viewer',
  permissions: [],
  analyticsConsent: true,
});

const ROWS: CostWorklistRow[] = [
  worklistRow({ variantId: 'v1', sku: 'FIL-90-CZA' }),
  worklistRow({ variantId: 'v2', sku: 'KUB-350-SZA', productName: 'Kubek 350 ml', netSales30d: 1544.7 }),
  worklistRow({ variantId: 'v3', sku: 'FIL-90-BIA', netSales30d: 1378.6 }),
];

interface Options {
  adapter?: typeof adminAdapter;
  rows?: CostWorklistRow[];
  coverage?: Partial<ReturnType<typeof costCoverage>>;
  trackMargin?: boolean;
  setVariantCost?: Mock;
  bulkFillVariantCost?: Mock;
  route?: string;
}

function renderPage(options: Options = {}): { setVariantCost: Mock; bulk: Mock; getWorklist: Mock } {
  const setVariantCost = options.setVariantCost ?? vi.fn().mockResolvedValue({});
  const bulk =
    options.bulkFillVariantCost ??
    vi.fn().mockResolvedValue({ filled: ['v1', 'v3'], skippedAlreadySet: [], notFound: [] });
  const getWorklist = vi.fn().mockResolvedValue({
    currency: 'PLN',
    items: options.rows ?? ROWS,
    limit: 20,
    offset: 0,
  });
  renderWithProviders(<CostPricesPage />, {
    route: options.route ?? '/products/cost-prices',
    sessionAdapter: options.adapter ?? adminAdapter,
    apiClient: createMockApiClient({
      products: {
        getCostCoverage: vi.fn().mockResolvedValue(costCoverage(options.coverage)),
        getCostSummary: vi.fn().mockResolvedValue(costSummary()),
        getCostWorklist: getWorklist,
        countCostWorklist: vi.fn().mockResolvedValue({ total: 3 }),
        setVariantCost: setVariantCost as never,
        bulkFillVariantCost: bulk as never,
      },
      analyticsSettings: {
        getSettings: vi.fn().mockResolvedValue({
          displayCurrency: 'PLN',
          displayCurrencySource: 'default',
          rateBasis: 'current',
          includeBackfilledTaxRatesInNetSales: false,
          netGrossBasis: 'gross',
          trackMargin: options.trackMargin ?? true,
          updatedAt: null,
          updatedByUserId: null,
        }),
      },
      system: { getConfig: vi.fn().mockResolvedValue({ demoMode: false }) },
    }),
  });
  return { setVariantCost, bulk, getWorklist };
}

describe('parseCostInput', () => {
  it('should accept zero and two decimals, with a comma or a dot', () => {
    expect(parseCostInput('0')).toBe('0');
    expect(parseCostInput('11,4')).toBe('11.4');
    expect(parseCostInput(' 19.60 ')).toBe('19.60');
  });
  it('should reject negatives, three decimals and text', () => {
    expect(parseCostInput('-1')).toBeNull();
    expect(parseCostInput('1.234')).toBeNull();
    expect(parseCostInput('abc')).toBeNull();
    expect(parseCostInput('')).toBeNull();
  });
});

describe('CostPricesPage', () => {
  it('should count what is missing on the tabs and say what margin covers', async () => {
    renderPage();
    expect(await screen.findByTestId('cost-worklist-tab-sold')).toHaveTextContent('9');
    expect(screen.getByTestId('cost-worklist-tab-all')).toHaveTextContent('146');
    expect(screen.getByTestId('cost-worklist-tab-has-cost')).toHaveTextContent('266');
    expect(
      screen.getByText('Margin covers 88% of sales from the last 30 days. 9 costs are missing.')
    ).toBeInTheDocument();
  });

  it('should request the tab from the URL', async () => {
    const { getWorklist } = renderPage({ route: '/products/cost-prices?tab=all' });
    await screen.findByTestId('cost-worklist-table');
    expect(getWorklist).toHaveBeenCalledWith(
      expect.objectContaining({ tab: 'all' }),
      expect.objectContaining({ limit: 20, offset: 0 })
    );
  });

  it('should save on Enter, move to the next row and keep the saved row in place', async () => {
    const { setVariantCost } = renderPage();
    await userEvent.type(await screen.findByTestId('cost-worklist-input-fil-90-cza'), '11,40{Enter}');
    expect(screen.getByTestId('cost-worklist-input-kub-350-sza')).toHaveFocus();
    await waitFor(() => {
      expect(setVariantCost).toHaveBeenCalledWith('v1', { netUnitCost: '11.40', currency: 'PLN' });
    });
    await waitFor(() => {
      expect(screen.getByTestId('cost-worklist-saved-fil-90-cza')).toHaveTextContent('Saved');
    });
    expect(screen.getByTestId('cost-worklist-input-fil-90-cza')).toHaveValue('11.40');
    // It has a cost now, so one cost for several can no longer touch it.
    expect(screen.getByTestId('cost-worklist-select-fil-90-cza')).toBeDisabled();
  });

  it('should save when the field is left and only then', async () => {
    const { setVariantCost } = renderPage();
    await userEvent.type(await screen.findByTestId('cost-worklist-input-fil-90-cza'), '5');
    expect(setVariantCost).not.toHaveBeenCalled();
    await userEvent.tab();
    await waitFor(() => expect(setVariantCost).toHaveBeenCalledTimes(1));
  });

  it('should change a stored cost in its own currency and ignore an untouched one', async () => {
    const { setVariantCost } = renderPage({
      route: '/products/cost-prices?tab=has-cost',
      rows: [
        worklistRow({ variantId: 'v1', sku: 'A', netUnitCost: '7.5000', costCurrency: 'EUR' }),
        worklistRow({ variantId: 'v2', sku: 'B', netUnitCost: '8.0000', costCurrency: 'EUR' }),
      ],
    });
    const first = await screen.findByTestId('cost-worklist-input-a');
    expect(first).toHaveValue('7.50');
    await userEvent.click(first);
    await userEvent.tab();
    expect(setVariantCost).not.toHaveBeenCalled();

    const second = screen.getByTestId('cost-worklist-input-b');
    await userEvent.clear(second);
    await userEvent.type(second, '9{Enter}');
    await waitFor(() => {
      expect(setVariantCost).toHaveBeenCalledWith('v2', { netUnitCost: '9', currency: 'EUR' });
    });
  });

  it('should refuse an invalid amount without calling the API', async () => {
    const { setVariantCost } = renderPage();
    const input = await screen.findByTestId('cost-worklist-input-fil-90-cza');
    await userEvent.type(input, 'abc{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter an amount, such as 12.50.');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(setVariantCost).not.toHaveBeenCalled();
  });

  it('should give several variants one cost with one request', async () => {
    const { bulk } = renderPage();
    await userEvent.click(await screen.findByTestId('cost-worklist-select-fil-90-cza'));
    await userEvent.click(screen.getByTestId('cost-worklist-select-fil-90-bia'));
    await userEvent.click(screen.getByTestId('cost-worklist-bulk-open'));

    const dialog = await screen.findByTestId('cost-bulk-dialog');
    expect(within(dialog).getByText('One cost for 2 variants')).toBeInTheDocument();
    expect(within(dialog).getByTestId('cost-bulk-save')).toBeDisabled();
    await userEvent.type(within(dialog).getByTestId('cost-bulk-input'), '11.40{Enter}');

    await waitFor(() => {
      expect(bulk).toHaveBeenCalledWith({
        variantIds: ['v1', 'v3'],
        netUnitCost: '11.40',
        currency: 'PLN',
      });
    });
    expect(await findToastTitle('Cost saved for 2 variants')).toBeInTheDocument();
    expect(screen.getByTestId('cost-worklist-saved-fil-90-cza')).toHaveTextContent('Saved');
  });

  it('should show a skipped count in the toast when some variants already had a cost', async () => {
    renderPage({
      bulkFillVariantCost: vi
        .fn()
        .mockResolvedValue({ filled: ['v1'], skippedAlreadySet: ['v3'], notFound: [] }),
    });
    await userEvent.click(await screen.findByTestId('cost-worklist-select-fil-90-cza'));
    await userEvent.click(screen.getByTestId('cost-worklist-select-fil-90-bia'));
    await userEvent.click(screen.getByTestId('cost-worklist-bulk-open'));
    await userEvent.type(await screen.findByTestId('cost-bulk-input'), '5');
    await userEvent.click(screen.getByTestId('cost-bulk-save'));
    expect(await screen.findByText('1 already had a cost and was left as it was.')).toBeInTheDocument();
  });

  it('should show the done state when every sold variant has a cost', async () => {
    renderPage({ rows: [], coverage: { soldVariantsWithoutCost: 0 } });
    expect(await screen.findByTestId('cost-worklist-done-empty')).toHaveTextContent(
      'Every variant you sold has a cost'
    );
    expect(screen.getByText('Margin covers all sales from the last 30 days.')).toBeInTheDocument();
  });

  it('should be read only for a session without products:write', async () => {
    renderPage({ adapter: viewerAdapter });
    expect(await screen.findByTestId('cost-worklist-readonly')).toHaveTextContent(
      'You have read-only access.'
    );
    await screen.findByTestId('cost-worklist-table');
    expect(screen.queryByTestId('cost-worklist-select-fil-90-cza')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cost-worklist-input-fil-90-cza')).not.toBeInTheDocument();
    expect(screen.getByTestId('cost-worklist-cost-fil-90-cza')).toHaveTextContent('None');
  });

  it('should note that margin tracking is off and stay usable', async () => {
    renderPage({ trackMargin: false });
    expect(await screen.findByTestId('cost-tracking-off-note')).toBeInTheDocument();
    expect(await screen.findByTestId('cost-worklist-table')).toBeInTheDocument();
  });
});
