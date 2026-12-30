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
    expect(within(row).getAllByRole('img', { name: 'yes' })).toHaveLength(2);
    expect(within(row).getAllByRole('img', { name: 'no' })).toHaveLength(9);
    expect(within(row).getByText('1.0.0')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'What this means: Order source' }));
    expect(await screen.findByText('Fetches new and changed orders.')).toBeInTheDocument();
  });

  it('puts shops first and names a capability it has no words for by its code', async () => {
    const carrier: AdapterSummary = {
      adapterKey: 'inpost.shipx.v1',
      platformType: 'inpost',
      supportedCapabilities: ['ShippingProviderManager', 'ReturnSourceReader', 'BrandNewThing'],
    };
    const apiClient = createMockApiClient({
      adapters: { list: vi.fn().mockResolvedValue([carrier, sampleAdapter]) },
    });
    renderWithProviders(<AdaptersCatalogPage />, { apiClient });
    const names = (await screen.findAllByRole('rowheader')).map((el) => el.textContent);
    expect(names[0]).toContain('PrestaShop');
    await userEvent.click(screen.getByRole('button', { name: /^Extra capabilities/ }));
    expect(await screen.findByText('Fetching returns')).toBeInTheDocument();
    expect(screen.getByText('BrandNewThing')).toBeInTheDocument();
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
    const matches = await screen.findAllByText('x.v1');
    expect(matches.some((el) => el.tagName === 'STRONG')).toBe(true);
  });
});
