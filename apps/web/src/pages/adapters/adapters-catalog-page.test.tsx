import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../test/test-utils';
import { AdaptersCatalogPage } from './adapters-catalog-page';
import type { AdapterSummary } from '../../features/adapters/api/adapters.types';
import type * as DemoModule from '../../features/demo';

const captureDemoEvent = vi.fn();
vi.mock('../../features/demo', async (importOriginal): Promise<typeof DemoModule> => {
  const actual = await importOriginal<typeof DemoModule>();
  return {
    ...actual,
    captureDemoEvent: (...args: unknown[]): unknown => captureDemoEvent(...args),
  };
});

const sampleAdapter: AdapterSummary = {
  adapterKey: 'prestashop.webservice.v1',
  platformType: 'prestashop',
  supportedCapabilities: ['ProductMaster', 'InventoryMaster'],
  displayName: 'PrestaShop WebService v1',
  version: '1.0.0',
};

describe('AdaptersCatalogPage', () => {
  beforeEach(() => {
    captureDemoEvent.mockClear();
  });
  afterEach(cleanup);

  it('captures demo_adapters_catalog_viewed once with a count bucket on load (#1789)', async () => {
    const apiClient = createMockApiClient({
      adapters: { list: vi.fn().mockResolvedValue([sampleAdapter]) },
    });
    renderWithProviders(<AdaptersCatalogPage />, { apiClient });

    await screen.findByText('PrestaShop');

    expect(captureDemoEvent).toHaveBeenCalledWith('demo_adapters_catalog_viewed', {
      adapterCountBucket: '1-10',
    });
    expect(captureDemoEvent).toHaveBeenCalledTimes(1);
  });

  it('renders the page heading', () => {
    renderWithProviders(<AdaptersCatalogPage />);
    expect(screen.getByRole('heading', { name: 'Available integrations' })).toBeInTheDocument();
  });

  it('ticks what the manifest declares and explains a capability', async () => {
    const apiClient = createMockApiClient({
      adapters: { list: vi.fn().mockResolvedValue([sampleAdapter]) },
    });
    renderWithProviders(<AdaptersCatalogPage />, { apiClient });
    const row = await screen.findByRole('row', { name: /PrestaShop/ });
    expect(within(row).getAllByText('yes')).toHaveLength(2);
    expect(within(row).getAllByText('no')).toHaveLength(5);
    await userEvent.click(within(row).getByRole('button', { name: 'PrestaShop' }));
    expect(await screen.findByText('prestashop.webservice.v1, version 1.0.0')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Order source/ }));
    expect(await screen.findByText('Fetches new and changed orders.')).toBeInTheDocument();
    expect(screen.queryByText('OrderSource')).not.toBeInTheDocument();
  });

  it('keeps a carrier out of the table and leaves out a capability it has no words for', async () => {
    const carrier: AdapterSummary = {
      adapterKey: 'inpost.shipx.v1',
      platformType: 'inpost',
      supportedCapabilities: ['ShippingProviderManager', 'ReturnSourceReader', 'BrandNewThing'],
    };
    const apiClient = createMockApiClient({
      adapters: { list: vi.fn().mockResolvedValue([carrier, sampleAdapter]) },
    });
    renderWithProviders(<AdaptersCatalogPage />, { apiClient });
    expect(await screen.findAllByRole('rowheader')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Carrier' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'InPost' }));
    expect(await screen.findByText('Fetching returns')).toBeInTheDocument();
    expect(screen.queryByText('BrandNewThing')).not.toBeInTheDocument();
  });

  it('shows loading state while fetching', () => {
    const apiClient = createMockApiClient({
      adapters: { list: vi.fn().mockReturnValue(new Promise(() => {})) },
    });
    renderWithProviders(<AdaptersCatalogPage />, { apiClient });
    expect(screen.getByRole('heading', { name: 'Loading integrations' })).toBeInTheDocument();
  });

  it('shows error state when fetch fails', async () => {
    const apiClient = createMockApiClient({
      adapters: { list: vi.fn().mockRejectedValue(new Error('Network error')) },
    });
    renderWithProviders(<AdaptersCatalogPage />, { apiClient });
    expect(
      await screen.findByRole('heading', { name: 'Unable to load integrations' })
    ).toBeInTheDocument();
  });

  it('shows empty state when no adapters exist', async () => {
    const apiClient = createMockApiClient({
      adapters: { list: vi.fn().mockResolvedValue([]) },
    });
    renderWithProviders(<AdaptersCatalogPage />, { apiClient });
    expect(
      await screen.findByRole('heading', { name: 'No integrations available' })
    ).toBeInTheDocument();
  });

  it('falls back to the adapter key for an unknown platform without a name', async () => {
    const unknown = {
      ...sampleAdapter,
      platformType: 'plugin-x',
      adapterKey: 'x.v1',
      displayName: undefined,
    };
    const apiClient = createMockApiClient({
      adapters: { list: vi.fn().mockResolvedValue([unknown]) },
    });
    renderWithProviders(<AdaptersCatalogPage />, { apiClient });
    expect(await screen.findByRole('rowheader', { name: 'x.v1' })).toBeInTheDocument();
  });
});
