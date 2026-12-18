/**
 * ConnectionMappingsPage tests
 *
 * The page resolves a config-stamped source -> destination pair (#1784), so
 * tests set up a connections list where a marketplace connection is paired to
 * a PrestaShop master via `config.masterCatalogConnectionId`. Opening the page
 * from the master (with one paired marketplace) resolves the same ready pair.
 *
 * Because the paired PrestaShop master advertises OrderSource, the default tab
 * is "Fulfillment"; status/carrier/payment content mounts only once its tab is
 * selected (Radix Tabs render the active panel).
 *
 * @module apps/web/src/pages/connections
 */

import { cleanup, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Routes, Route } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders, sampleConnection } from '../../test/test-utils';
import { ConnectionMappingsPage } from './connection-mappings-page';
import type { Connection } from '../../features/connections';
import type {
  StatusMapping,
  MappingOption,
  MappingSide,
  MappingOptionListKind,
} from '../../features/mappings/api/mappings.types';
import { getMessages } from '../../shared/i18n';

// PrestaShop master (destination). sampleConnection is prestashop with both
// OrderSource + OrderProcessorManager and no pairing key of its own.
const PRESTA: Connection = { ...sampleConnection, id: 'ps_1', name: 'Main PrestaShop Store' };

function marketplace(
  overrides: Partial<Connection> & Pick<Connection, 'id' | 'platformType'>,
): Connection {
  return {
    ...sampleConnection,
    name: `Marketplace ${overrides.id}`,
    status: 'active',
    enabledCapabilities: ['OrderSource'],
    supportedCapabilities: ['OrderSource'],
    config: { masterCatalogConnectionId: 'ps_1' },
    ...overrides,
  };
}

const ALLEGRO = marketplace({ id: 'alg_1', name: 'Main Allegro', platformType: 'allegro' });
const ERLI = marketplace({ id: 'erli_1', name: 'Erli Store', platformType: 'erli' });
const WOO = marketplace({ id: 'woo_1', name: 'US Woo', platformType: 'woocommerce' });

function buildOptionsResolver(
  byKey: Partial<Record<`${MappingSide}/${MappingOptionListKind}`, MappingOption[]>>,
) {
  return vi.fn((_connectionId: string, side: MappingSide, kind: MappingOptionListKind) =>
    Promise.resolve(byKey[`${side}/${kind}`] ?? []),
  );
}

const STATUS_OPTIONS: MappingOption[] = [
  { value: 'READY_FOR_PROCESSING', label: 'Ready for processing' },
  { value: 'CANCELLED', label: 'Cancelled' },
];
const PS_STATUS_OPTIONS: MappingOption[] = [
  { value: '2', label: 'Payment accepted' },
  { value: '6', label: 'Cancelled' },
];
const SAVED_STATUS_MAPPINGS: StatusMapping[] = [
  { id: 'mapping-1', connectionId: 'ps_1', allegroStatus: 'READY_FOR_PROCESSING', prestashopStatusId: '2' },
];

const BASE_MAPPINGS_MOCKS = {
  getStatusMappings: vi.fn().mockResolvedValue([]),
  upsertStatusMappings: vi.fn().mockResolvedValue([]),
  getCarrierMappings: vi.fn().mockResolvedValue([]),
  upsertCarrierMappings: vi.fn().mockResolvedValue([]),
  getPaymentMappings: vi.fn().mockResolvedValue([]),
  upsertPaymentMappings: vi.fn().mockResolvedValue([]),
  getOrderStateMappings: vi.fn().mockResolvedValue([]),
  upsertOrderStateMappings: vi.fn().mockResolvedValue([]),
  getMappingOptions: buildOptionsResolver({
    'source/order-statuses': STATUS_OPTIONS,
    'destination/order-statuses': PS_STATUS_OPTIONS,
  }),
};

function buildApiClient(options?: {
  mappings?: Partial<typeof BASE_MAPPINGS_MOCKS>;
  connectionList?: Connection[];
  byId?: Record<string, Connection>;
}): ReturnType<typeof createMockApiClient> {
  const connectionList = options?.connectionList ?? [ALLEGRO, PRESTA];
  const byId = options?.byId ?? { ps_1: PRESTA, alg_1: ALLEGRO, erli_1: ERLI, woo_1: WOO };
  return createMockApiClient({
    mappings: { ...BASE_MAPPINGS_MOCKS, ...options?.mappings },
    connections: {
      list: vi.fn().mockResolvedValue(connectionList),
      getById: vi.fn((id: string) => Promise.resolve(byId[id] ?? PRESTA)),
    },
  });
}

function renderAt(
  apiClient: ReturnType<typeof createMockApiClient>,
  route = '/connections/ps_1/mappings',
): void {
  renderWithProviders(
    <Routes>
      <Route path="/connections/:connectionId/mappings" element={<ConnectionMappingsPage />} />
    </Routes>,
    { apiClient, route },
  );
}

/** Wait for the ready page (tabs present) and open the named tab. */
async function openTab(name: string): Promise<void> {
  const tab = await screen.findByRole('tab', { name });
  await userEvent.setup().click(tab);
}

describe('ConnectionMappingsPage', () => {
  afterEach(cleanup);

  it('renders the resolved pair and tab navigation when opened from the master', async () => {
    renderAt(buildApiClient());

    // Pairing route strip shows both sides once resolved.
    expect(await screen.findByText('Main Allegro')).toBeInTheDocument();
    expect(screen.getByText('Main PrestaShop Store')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Order statuses' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Carriers' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Payments' })).toBeInTheDocument();
  });

  it('substitutes resolved platform labels into copy (Allegro -> PrestaShop)', async () => {
    renderAt(buildApiClient());

    expect(await screen.findByText(/Configure Allegro/)).toBeInTheDocument();
    await openTab('Order statuses');
    expect(screen.getByRole('combobox', { name: /Select Allegro status/i })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Select PrestaShop status/i })).toBeInTheDocument();
  });

  it('substitutes Erli labels when the paired source is Erli', async () => {
    renderAt(buildApiClient({ connectionList: [ERLI, PRESTA] }));

    expect(await screen.findByText(/Configure Erli/)).toBeInTheDocument();
    await openTab('Order statuses');
    expect(screen.getByRole('combobox', { name: /Select Erli status/i })).toBeInTheDocument();
  });

  it('renders empty state when no status mappings exist', async () => {
    renderAt(buildApiClient());
    await openTab('Order statuses');
    expect(await screen.findByText(/No mappings configured yet/i)).toBeInTheDocument();
  });

  it('renders table rows when status mappings exist', async () => {
    renderAt(buildApiClient({ mappings: { getStatusMappings: vi.fn().mockResolvedValue(SAVED_STATUS_MAPPINGS) } }));
    await openTab('Order statuses');
    await waitFor(() => {
      const cells = screen.getAllByText('Ready for processing');
      expect(cells.some((el) => el.tagName === 'TD')).toBe(true);
    });
  });

  it('shows unsaved changes indicator after adding a row', async () => {
    const user = userEvent.setup();
    renderAt(buildApiClient());
    await openTab('Order statuses');

    // The add-row choosers are searchable comboboxes (#1784 I8): open + pick.
    await user.click(screen.getByRole('combobox', { name: /Select Allegro status/i }));
    await user.click(await screen.findByText('Ready for processing'));
    await user.click(screen.getByRole('combobox', { name: /Select PrestaShop status/i }));
    await user.click(await screen.findByText('Payment accepted'));
    await user.click(screen.getByRole('button', { name: 'Add to list' }));

    await waitFor(() => {
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    });
  });

  it('calls upsertStatusMappings on save (keyed to the resolved SOURCE connection, not the URL master)', async () => {
    // #1784 B1: status mappings are SOURCE-keyed. Opening from the master
    // (ps_1) must still write against the resolved source (alg_1) — the id sync
    // reads at runtime — not the dead master key.
    const upsertFn = vi.fn().mockResolvedValue(SAVED_STATUS_MAPPINGS);
    renderAt(
      buildApiClient({
        mappings: {
          getStatusMappings: vi.fn().mockResolvedValue(SAVED_STATUS_MAPPINGS),
          upsertStatusMappings: upsertFn,
        },
      }),
    );
    await openTab('Order statuses');

    await screen.findByText('Ready for processing');
    fireEvent.click(screen.getByRole('button', { name: /Remove mapping for Ready for processing/i }));
    await waitFor(() => {
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save mappings' }));

    await waitFor(() => {
      expect(upsertFn).toHaveBeenCalledWith('alg_1', { items: [] });
    });
  });

  it('reads the same SOURCE-keyed data whether opened from the master or the source (#1784 B1)', async () => {
    // Master-open (ps_1) resolves source alg_1 → status data fetched for alg_1.
    const masterApi = buildApiClient({
      mappings: { getStatusMappings: vi.fn().mockResolvedValue([]) },
    });
    renderAt(masterApi, '/connections/ps_1/mappings');
    await openTab('Order statuses');
    await waitFor(() => {
      expect(masterApi.mappings.getStatusMappings).toHaveBeenCalledWith('alg_1');
    });
    cleanup();

    // Source-open (alg_1) fetches the identical key.
    const sourceApi = buildApiClient({
      mappings: { getStatusMappings: vi.fn().mockResolvedValue([]) },
    });
    renderAt(sourceApi, '/connections/alg_1/mappings');
    await openTab('Order statuses');
    await waitFor(() => {
      expect(sourceApi.mappings.getStatusMappings).toHaveBeenCalledWith('alg_1');
    });
  });

  it('displays error message on save failure', async () => {
    renderAt(
      buildApiClient({
        mappings: {
          getStatusMappings: vi.fn().mockResolvedValue(SAVED_STATUS_MAPPINGS),
          upsertStatusMappings: vi.fn().mockRejectedValue(new Error('Server error')),
        },
      }),
    );
    await openTab('Order statuses');

    await screen.findByText('Ready for processing');
    fireEvent.click(screen.getByRole('button', { name: /Remove mapping for Ready for processing/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Save mappings' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(getMessages('errors').status.other);
    });
  });

  describe('pairing states', () => {
    it('shows the unsupported state for a source platform outside the allowlist', async () => {
      renderAt(buildApiClient({ connectionList: [WOO, PRESTA] }), '/connections/woo_1/mappings');

      expect(
        await screen.findByText(/Mapping isn't available for WooCommerce connections yet/i),
      ).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'Order statuses' })).toBeNull();
    });

    it('shows the no-source guidance when a shop has no paired marketplace', async () => {
      renderAt(buildApiClient({ connectionList: [PRESTA] }));

      expect(
        await screen.findByText(/No supported marketplace is paired with this shop/i),
      ).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'Order statuses' })).toBeNull();
    });

    it('shows only the carrier guidance for a carrier account, with no pairing bar (#4580)', async () => {
      const inpost: Connection = {
        ...sampleConnection,
        id: 'inpost_1',
        name: 'InPost OL Test',
        platformType: 'inpost',
        status: 'active',
        enabledCapabilities: ['ShippingProviderManager'],
        supportedCapabilities: ['ShippingProviderManager'],
        config: {},
      };
      renderAt(
        buildApiClient({ connectionList: [inpost, ALLEGRO, PRESTA], byId: { inpost_1: inpost } }),
        '/connections/inpost_1/mappings',
      );

      expect(
        await screen.findByText('InPost OL Test is a carrier account, not a sales channel'),
      ).toBeInTheDocument();
      expect(screen.getByText('A carrier account has no mappings of its own.')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Open Main Allegro' })).toHaveAttribute(
        'href',
        '/connections/alg_1/mappings?tab=fulfillment',
      );
      expect(screen.queryByText(/No supported marketplace is paired/i)).toBeNull();
      expect(screen.queryByRole('group', { name: 'Connection pairing' })).toBeNull();
      expect(screen.queryByText('No marketplace paired')).toBeNull();
    });

    it('prompts for a source and navigates only after an explicit Configure click (#1784 I5)', async () => {
      const user = userEvent.setup();
      renderAt(buildApiClient({ connectionList: [ALLEGRO, ERLI, PRESTA] }));

      expect(await screen.findByText(/Choose which marketplace to configure/i)).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'Order statuses' })).toBeNull();

      // Selecting a value must NOT navigate on its own (no keyboard trap).
      await user.selectOptions(
        screen.getByRole('combobox', { name: /Choose marketplace to configure/i }),
        'alg_1',
      );
      expect(screen.queryByText(/Configure Allegro/)).toBeNull();

      // Only the explicit Configure click navigates to the chosen marketplace.
      await user.click(screen.getByRole('button', { name: 'Configure' }));
      expect(await screen.findByText(/Configure Allegro/)).toBeInTheDocument();
    });
  });

  describe('carrier-fallback banner (#517)', () => {
    const DELIVERY_OPTIONS: MappingOption[] = [
      { value: 'method-1', label: 'InPost Paczkomat' },
      { value: 'method-2', label: 'Kurier24' },
    ];
    const PS_CARRIERS_WITH_DYNAMIC: MappingOption[] = [
      { value: '1', label: 'Click and collect' },
      { value: '99', label: 'OpenLinker Dynamic', kind: 'dynamic' },
    ];
    const PS_CARRIERS_NO_DYNAMIC: MappingOption[] = [
      { value: '1', label: 'Click and collect' },
      { value: '7', label: 'DPD courier' },
    ];

    async function findFallbackBanner(): Promise<HTMLElement> {
      const tabpanel = await screen.findByRole('tabpanel', { name: /carriers/i });
      let alert: Element | null = null;
      await waitFor(() => {
        alert = tabpanel.querySelector('.mapping-panel__fallback-alert');
        if (!alert) throw new Error('not yet');
      });
      return alert as unknown as HTMLElement;
    }

    it('renders an info banner with the static fallback name when defaultCarrierId is set', async () => {
      const prestaWithFallback: Connection = { ...PRESTA, config: { ...PRESTA.config, defaultCarrierId: 1 } };
      renderAt(
        buildApiClient({
          mappings: {
            getMappingOptions: buildOptionsResolver({
              'source/delivery-methods': DELIVERY_OPTIONS,
              'destination/carriers': PS_CARRIERS_WITH_DYNAMIC,
            }),
          },
          byId: { ps_1: prestaWithFallback, alg_1: ALLEGRO },
        }),
      );
      await openTab('Carriers');

      const banner = await findFallbackBanner();
      expect(banner.textContent).toMatch(/using fallback: Click and collect/i);
      expect(banner.querySelector('.alert__count')).toHaveTextContent('2');
      expect(banner).toHaveClass('alert--info');
    });

    it('renders an info banner pointing to OpenLinker Dynamic with the resolved source label', async () => {
      renderAt(
        buildApiClient({
          mappings: {
            getMappingOptions: buildOptionsResolver({
              'source/delivery-methods': DELIVERY_OPTIONS,
              'destination/carriers': PS_CARRIERS_WITH_DYNAMIC,
            }),
          },
        }),
      );
      await openTab('Carriers');

      const banner = await findFallbackBanner();
      expect(banner.textContent).toMatch(/using OpenLinker Dynamic \(exact Allegro cost\) at sync time/i);
      expect(banner).toHaveClass('alert--info');
    });

    it('renders a warning banner when neither fallback nor OL Dynamic is available', async () => {
      renderAt(
        buildApiClient({
          mappings: {
            getMappingOptions: buildOptionsResolver({
              'source/delivery-methods': DELIVERY_OPTIONS,
              'destination/carriers': PS_CARRIERS_NO_DYNAMIC,
            }),
          },
        }),
      );
      await openTab('Carriers');

      const banner = await findFallbackBanner();
      expect(banner.textContent).toMatch(/sync will fail until a mapping or fallback is configured/i);
      expect(banner).toHaveClass('alert--warning');
    });

    it('does NOT render the banner when every delivery method is mapped', async () => {
      renderAt(
        buildApiClient({
          mappings: {
            getMappingOptions: buildOptionsResolver({
              'source/delivery-methods': DELIVERY_OPTIONS,
              'destination/carriers': PS_CARRIERS_WITH_DYNAMIC,
            }),
            getCarrierMappings: vi.fn().mockResolvedValue([
              { id: 'cm-1', connectionId: 'ps_1', allegroDeliveryMethodId: 'method-1', prestashopCarrierId: '1' },
              { id: 'cm-2', connectionId: 'ps_1', allegroDeliveryMethodId: 'method-2', prestashopCarrierId: '7' },
            ]),
          },
        }),
      );
      await openTab('Carriers');

      const tabpanel = await screen.findByRole('tabpanel', { name: /carriers/i });
      // Give queries a beat to settle, then assert absence.
      await waitFor(() => {
        expect(screen.getByText('Carrier mappings')).toBeInTheDocument();
      });
      expect(tabpanel.querySelector('.mapping-panel__fallback-alert')).toBeNull();
    });
  });

  describe('order-state mappings tab (#862)', () => {
    it('shows the Order States tab and renders the OL->destination panel', async () => {
      renderAt(buildApiClient());
      await openTab('Order states');

      expect(await screen.findByText('Order-state mappings')).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: /Select OpenLinker status/i })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: /Select PrestaShop order state/i })).toBeInTheDocument();
    });

    it('shows the Order States tab on source-open, gated on the DESTINATION capability (#1784 B1)', async () => {
      // Opened from the Allegro source (OrderSource only). The Order-States tab
      // is gated on the resolved DESTINATION's OrderProcessorManager capability
      // (PrestaShop), NOT on the opened side - so it is present regardless of
      // which side the page was opened from.
      renderAt(buildApiClient(), '/connections/alg_1/mappings');

      await screen.findByRole('tab', { name: 'Carriers' });
      expect(screen.getByRole('tab', { name: 'Order states' })).toBeInTheDocument();
    });

    it('saves OL->destination order-state overrides with olStatus + externalStateId', async () => {
      const user = userEvent.setup();
      const upsertFn = vi.fn().mockResolvedValue([]);
      renderAt(buildApiClient({ mappings: { upsertOrderStateMappings: upsertFn } }));
      await openTab('Order states');
      await screen.findByText('Order-state mappings');

      await user.click(screen.getByRole('combobox', { name: /Select OpenLinker status/i }));
      await user.click(await screen.findByText('Shipped'));
      await user.click(screen.getByRole('combobox', { name: /Select PrestaShop order state/i }));
      await user.click(await screen.findByText('Payment accepted'));
      await user.click(screen.getByRole('button', { name: 'Add to list' }));
      await user.click(screen.getByRole('button', { name: 'Save mappings' }));

      await waitFor(() => {
        // Order-states are DESTINATION-keyed (#1784 B1) → the master id (ps_1).
        expect(upsertFn).toHaveBeenCalledWith('ps_1', {
          items: [{ olStatus: 'shipped', externalStateId: '2' }],
        });
      });
    });
  });

  describe('fix-it deep link (#1794)', () => {
    const ALLEGRO_DELIVERY_OPTIONS: MappingOption[] = [
      { value: 'method-1', label: 'InPost Paczkomat' },
      { value: 'method-2', label: 'Kurier24' },
    ];
    const PS_CARRIERS: MappingOption[] = [{ value: '1', label: 'Click and collect' }];

    function renderAtDeepLink(apiClient: ReturnType<typeof createMockApiClient>): void {
      renderWithProviders(
        <Routes>
          <Route path="/connections/:connectionId/mappings" element={<ConnectionMappingsPage />} />
        </Routes>,
        {
          apiClient,
          route: '/connections/conn_1/mappings?tab=carriers&method=method-1&methodName=InPost%20Paczkomat',
        },
      );
    }

    it('opens the Carriers tab and pre-focuses the unmapped source method when the target route carries ?tab=carriers&method=', async () => {
      const apiClient = buildApiClient({
        mappings: {
          getMappingOptions: buildOptionsResolver({
            'source/order-statuses': STATUS_OPTIONS,
            'destination/order-statuses': PS_STATUS_OPTIONS,
            'source/delivery-methods': ALLEGRO_DELIVERY_OPTIONS,
            'destination/carriers': PS_CARRIERS,
          }),
        },
      });
      renderAtDeepLink(apiClient);

      // The Carriers tab is selected on initial render — not the default first tab.
      const carriersTab = await screen.findByRole('tab', { name: 'Carriers' });
      await waitFor(() => {
        expect(carriersTab).toHaveAttribute('aria-selected', 'true');
      });
      expect(await screen.findByText('Carrier mappings')).toBeInTheDocument();

      // The unmapped source method carried via ?method= is pre-selected in the
      // add-row picker — the searchable Combobox (#1784 I8), not a native
      // <select>, so assert the pre-selected label in its trigger text.
      await waitFor(() => {
        const select = screen.getByRole('combobox', { name: /select allegro delivery method/i });
        expect(select).toHaveTextContent('InPost Paczkomat');
      });
      expect(
        screen.getByText((_, element) => element?.textContent === 'Map InPost Paczkomat to a prestashop carrier below.'),
      ).toBeInTheDocument();
    });

    it('falls back to the first available tab when ?tab= names a tab unavailable on this connection', async () => {
      // The page resolves tabs from the PAIRED destination's capabilities
      // (#1784), not the opened connection's own — so to make "order-states"
      // genuinely unavailable, strip OrderProcessorManager off the paired
      // PrestaShop destination (source ALLEGRO keeps OrderSource, so
      // Fulfillment is still the true fallback tab).
      const destinationWithoutOrderProcessor: Connection = {
        ...PRESTA,
        supportedCapabilities: ['OrderSource'],
      };
      const apiClient = buildApiClient({
        connectionList: [ALLEGRO, destinationWithoutOrderProcessor],
      });
      renderWithProviders(
        <Routes>
          <Route path="/connections/:connectionId/mappings" element={<ConnectionMappingsPage />} />
        </Routes>,
        { apiClient, route: '/connections/alg_1/mappings?tab=order-states' },
      );

      await waitFor(() => {
        expect(screen.getByText('Mapping configuration')).toBeInTheDocument();
      });
      // With OrderSource capability the Fulfillment tab is tabs[0] — the true
      // first available tab this connection falls back to.
      const fulfillmentTab = await screen.findByRole('tab', { name: 'Fulfilment' });
      expect(fulfillmentTab).toHaveAttribute('aria-selected', 'true');
    });
  });

  it('switches between tabs', async () => {
    renderAt(buildApiClient());
    await openTab('Carriers');

    expect(screen.getByRole('tab', { name: 'Carriers' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Carrier mappings')).toBeInTheDocument();
  });

  describe('lazy-load per tab (#1784 I4)', () => {
    it('leaves non-default tab fetchers idle until their tab opens', async () => {
      // Fresh per-fetcher mocks so the negative assertions aren't polluted by
      // the module-level shared mocks other tests already invoked.
      const api = buildApiClient({
        mappings: {
          getStatusMappings: vi.fn().mockResolvedValue([]),
          getCarrierMappings: vi.fn().mockResolvedValue([]),
          getPaymentMappings: vi.fn().mockResolvedValue([]),
          getOrderStateMappings: vi.fn().mockResolvedValue([]),
          getMappingOptions: buildOptionsResolver({
            'source/order-statuses': STATUS_OPTIONS,
            'destination/order-statuses': PS_STATUS_OPTIONS,
          }),
        },
      });
      renderAt(api); // default tab is Fulfillment (source advertises OrderSource)

      await screen.findByRole('tab', { name: 'Fulfilment' });
      // The default (Fulfillment) tab's option key IS fetched on load…
      await waitFor(() => {
        expect(api.mappings.getMappingOptions).toHaveBeenCalledWith(
          'alg_1',
          'source',
          'delivery-methods',
        );
      });

      // …but no non-default tab's mapping-data fetcher has fired.
      expect(api.mappings.getStatusMappings).not.toHaveBeenCalled();
      expect(api.mappings.getCarrierMappings).not.toHaveBeenCalled();
      expect(api.mappings.getPaymentMappings).not.toHaveBeenCalled();
      expect(api.mappings.getOrderStateMappings).not.toHaveBeenCalled();
      // …and no non-default (side, kind) option key has been fetched.
      expect(api.mappings.getMappingOptions).not.toHaveBeenCalledWith(
        'alg_1',
        'source',
        'order-statuses',
      );
      expect(api.mappings.getMappingOptions).not.toHaveBeenCalledWith(
        'ps_1',
        'destination',
        'carriers',
      );
      expect(api.mappings.getMappingOptions).not.toHaveBeenCalledWith(
        'alg_1',
        'source',
        'payment-methods',
      );

      // Each tab's fetcher fires only once its tab is opened, keyed to the
      // correct side (source vs destination) per #1784 B1.
      await openTab('Order statuses');
      await waitFor(() => expect(api.mappings.getStatusMappings).toHaveBeenCalledWith('alg_1'));

      await openTab('Carriers');
      await waitFor(() => expect(api.mappings.getCarrierMappings).toHaveBeenCalledWith('alg_1'));

      await openTab('Payments');
      await waitFor(() => expect(api.mappings.getPaymentMappings).toHaveBeenCalledWith('alg_1'));

      await openTab('Order states');
      await waitFor(() => expect(api.mappings.getOrderStateMappings).toHaveBeenCalledWith('ps_1'));
    });
  });
  describe('"No catalog" source (#4575)', () => {
    const NO_CATALOGUE = marketplace({
      id: 'alg_nc',
      name: 'Allegro without catalog',
      platformType: 'allegro',
      config: { catalogueMode: 'none' },
    });

    function noCatalogueApi(): ReturnType<typeof buildApiClient> {
      // Fresh fetcher mocks: other tests already called the shared ones.
      return buildApiClient({
        mappings: {
          getStatusMappings: vi.fn().mockResolvedValue([]),
          getCarrierMappings: vi.fn().mockResolvedValue([]),
          getPaymentMappings: vi.fn().mockResolvedValue([]),
        },
        connectionList: [NO_CATALOGUE],
        byId: { alg_nc: NO_CATALOGUE },
      });
    }

    it('opens the source-keyed tabs and disables the catalogue tabs', async () => {
      const api = noCatalogueApi();
      renderAt(api, '/connections/alg_nc/mappings');

      const fulfillment = await screen.findByRole('tab', { name: 'Fulfilment' });
      expect(fulfillment).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('tab', { name: 'Delivery on documents' })).toBeEnabled();
      for (const name of ['Order statuses', 'Carriers', 'Payments']) {
        const tab = screen.getByRole('tab', { name });
        expect(tab).toBeDisabled();
        expect(tab).toHaveAccessibleDescription(/works without a product catalog/i);
      }
      expect(screen.queryByText(getMessages('connections').connectionMappingsPage.error.title)).toBeNull();
      expect(screen.getByText('No catalog')).toBeInTheDocument();

      // The catalogue tabs never fetch their mapping data.
      expect(api.mappings.getStatusMappings).not.toHaveBeenCalled();
      expect(api.mappings.getCarrierMappings).not.toHaveBeenCalled();
      expect(api.mappings.getPaymentMappings).not.toHaveBeenCalled();
    });

    it('opens Delivery on documents when deep-linked', async () => {
      renderAt(noCatalogueApi(), '/connections/alg_nc/mappings?tab=delivery-on-documents');

      const tab = await screen.findByRole('tab', { name: 'Delivery on documents' });
      expect(tab).toHaveAttribute('aria-selected', 'true');
    });

    it('falls back to Fulfilment when the deep link names a catalogue tab', async () => {
      renderAt(noCatalogueApi(), '/connections/alg_nc/mappings?tab=carriers');

      const tab = await screen.findByRole('tab', { name: 'Fulfilment' });
      expect(tab).toHaveAttribute('aria-selected', 'true');
    });

    it('keeps the error for a linked source without a catalog, in its own words', async () => {
      const unlinked = marketplace({ id: 'alg_un', platformType: 'allegro', config: {} });
      renderAt(
        buildApiClient({ connectionList: [unlinked], byId: { alg_un: unlinked } }),
        '/connections/alg_un/mappings',
      );

      expect(
        await screen.findByText(getMessages('mappings').useMappingPairing.notLinked),
      ).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'Fulfilment' })).toBeNull();
    });
  });

  describe('Delivery on documents tab (#3908)', () => {
    it('shows the tab when the source supports OrderSource', async () => {
      renderAt(buildApiClient());

      expect(await screen.findByRole('tab', { name: 'Delivery on documents' })).toBeInTheDocument();
    });

    it('hides the tab when the source does not support OrderSource', async () => {
      const noOrderSource = marketplace({
        id: 'alg_1',
        platformType: 'allegro',
        supportedCapabilities: [],
        enabledCapabilities: [],
      });
      renderAt(buildApiClient({ connectionList: [noOrderSource, PRESTA], byId: { alg_1: noOrderSource, ps_1: PRESTA } }), '/connections/alg_1/mappings');

      await screen.findByRole('tab', { name: 'Order statuses' });
      expect(screen.queryByRole('tab', { name: 'Delivery on documents' })).not.toBeInTheDocument();
    });

    it('opens on the deep-linked tab', async () => {
      renderAt(buildApiClient(), '/connections/ps_1/mappings?tab=delivery-on-documents');

      const tab = await screen.findByRole('tab', { name: 'Delivery on documents' });
      expect(tab).toHaveAttribute('aria-selected', 'true');
    });
  });
});
