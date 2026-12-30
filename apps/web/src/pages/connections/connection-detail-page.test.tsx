import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '../../features/connections/api/connections.types';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../test/test-utils';
import { ApiError } from '../../shared/api/api-error';
import { redirectToProvider } from '../../features/connections/lib/oauth-reauth-return';
import type * as OAuthReauthReturnModule from '../../features/connections/lib/oauth-reauth-return';
import { ConnectionDetailPage } from './connection-detail-page';

vi.mock('../../features/connections/lib/oauth-reauth-return', async (importOriginal) => ({
  ...(await importOriginal<typeof OAuthReauthReturnModule>()),
  redirectToProvider: vi.fn(),
}));

const viewerSessionAdapter = createAuthenticatedSessionAdapter({
  id: 'demo-viewer',
  username: 'demo-viewer',
  email: 'viewer@example.com',
  role: 'viewer',
  permissions: ['connections:read'],
});

const PRESTASHOP_UUID_1 = '11111111-1111-4111-8111-111111111111';
const PRESTASHOP_UUID_2 = '22222222-2222-4222-8222-222222222222';
const ALLEGRO_UUID = '33333333-3333-4333-8333-333333333333';

const candidatePrestashop: Connection = {
  ...sampleConnection,
  id: PRESTASHOP_UUID_1,
  name: 'Main PrestaShop Store',
};

const secondPrestashop: Connection = {
  ...sampleConnection,
  id: PRESTASHOP_UUID_2,
  name: 'Second PrestaShop',
};

function makeAllegro(overrides: Partial<Connection> = {}): Connection {
  return {
    ...sampleConnection,
    id: ALLEGRO_UUID,
    name: 'Allegro sandbox',
    platformType: 'allegro',
    config: { environment: 'sandbox' },
    enabledCapabilities: ['OfferManager', 'OrderProcessorManager'],
    supportedCapabilities: ['OfferManager', 'OrderProcessorManager'],
    adapterKey: 'allegro.publicapi.v1',
    ...overrides,
  };
}

/**
 * Build an api client mock where `connections.getById` returns the connection under
 * test and `connections.list` returns the given candidate set.
 */
function apiClientForBanner(
  connection: Connection,
  candidates: Connection[],
  overrides: Parameters<typeof createMockApiClient>[0] = {},
): ReturnType<typeof createMockApiClient> {
  return createMockApiClient({
    ...overrides,
    connections: {
      ...overrides.connections,
      getById: vi.fn().mockResolvedValue(connection),
      list: vi.fn().mockResolvedValue(candidates),
    },
  });
}

async function renderDetailPage(
  connection: Connection,
  apiClient: ReturnType<typeof createMockApiClient>,
): Promise<void> {
  renderWithProviders(
    <Routes>
      <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
    </Routes>,
    { apiClient, route: `/connections/${connection.id}` },
  );
  // Wait for the main connection query to settle so banner logic can render.
  await screen.findByRole('heading', { name: 'Connection details' });
}

// Note: renderWithProviders uses MemoryRouter. The page reads connectionId via
// useParams which defaults to '' when no route pattern matches. To provide the
// param, we pass the route option so MemoryRouter starts at the right path.
// The query hook is enabled when connectionId.length > 0, so we rely on the
// fallback param value from useParams ({ connectionId = '' }).
//
// However, without a <Route path=":connectionId"> wrapper, useParams returns {}.
// We work around this by testing the page component through the route definition
// using a Route wrapper inside test-utils. Since page tests cannot import from
// app/, we test the rendered output at the feature component level and keep
// page-level tests limited to what renderWithProviders supports.

describe('ConnectionDetailPage', () => {
  afterEach(cleanup);

  it('renders the page layout', () => {
    renderWithProviders(<ConnectionDetailPage />);
    // No eyebrow since #4451; before the connection loads the description stands in.
    expect(screen.getByText(/Connection overview, configuration/)).toBeInTheDocument();
  });

  it('shows empty state when connectionId is not provided', async () => {
    const apiClient = createMockApiClient({
      connections: { getById: vi.fn().mockResolvedValue(null) },
    });
    renderWithProviders(<ConnectionDetailPage />, { apiClient });

    // With no route params, connectionId defaults to '' and query is disabled
    expect(await screen.findByRole('heading', { name: 'Connection not found' })).toBeInTheDocument();
  });

  it('organizes the detail surface into Overview / Health / Actions / Config tabs', async () => {
    const user = userEvent.setup();
    const apiClient = createMockApiClient();

    renderWithProviders(
      <Routes>
        <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
      </Routes>,
      { apiClient, route: `/connections/${sampleConnection.id}` },
    );

    await screen.findByRole('heading', { name: 'Connection details' });
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: 'Health' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Actions' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Config' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Config' }));
    expect(screen.getByRole('tab', { name: 'Config' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('heading', { name: 'Saved configuration' })).toBeInTheDocument();
  });

  it('lets a demo/read-only viewer session open the Config tab and see real config in demo mode (#1616)', async () => {
    // Nav access to /connections/:id carries no requiresRole gate (see
    // nav-registry.ts), so a viewer-role session reaches this page the same
    // way an admin does. In demo mode, the backend's demo-mode-aware RBAC
    // projection (connection-response.dto.ts) relaxes config visibility for
    // the read-only 'viewer' role specifically, so the FE receives the real
    // config and the panel renders it (read-only, no inputs/save) rather
    // than the empty-state copy. Outside demo mode a production 'operator'
    // still gets a blanked config from the backend - that protection (#1124)
    // is a backend-only concern and is covered by connection-response.dto.spec.ts.
    const user = userEvent.setup();
    const viewerVisibleConnection: Connection = {
      ...sampleConnection,
      config: { baseUrl: 'https://demo-shop.example.com', shopId: 'shop-42' },
    };
    const apiClient = createMockApiClient({
      connections: { getById: vi.fn().mockResolvedValue(viewerVisibleConnection) },
    });

    renderWithProviders(
      <Routes>
        <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
      </Routes>,
      { apiClient, route: `/connections/${sampleConnection.id}`, sessionAdapter: viewerSessionAdapter },
    );

    await screen.findByRole('heading', { name: 'Connection details' });
    const configTab = screen.getByRole('tab', { name: 'Config' });
    expect(configTab).not.toHaveAttribute('aria-disabled', 'true');

    await user.click(configTab);
    expect(configTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: 'Saved configuration' })).toBeInTheDocument();
    expect(screen.queryByText('No configuration values set.')).toBeNull();
    // The header also links the shop host (#4451), so read the Config panel itself.
    const configPanel = screen.getByRole('tabpanel');
    expect(within(configPanel).getByText(/demo-shop\.example\.com/)).toBeInTheDocument();
    expect(within(configPanel).getByText(/shop-42/)).toBeInTheDocument();
    // Read-only: no editable inputs or save affordance anywhere in the tab.
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
    expect(document.querySelector('input')).toBeNull();
  });

  it('honors ?tab=config in the URL on first render', async () => {
    const apiClient = createMockApiClient();

    renderWithProviders(
      <Routes>
        <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
      </Routes>,
      { apiClient, route: `/connections/${sampleConnection.id}?tab=config` },
    );

    const configTab = await screen.findByRole('tab', { name: 'Config' });
    expect(configTab).toHaveAttribute('aria-selected', 'true');
  });

  describe('ProductCatalogLinkBanner', () => {
    it('does NOT render the banner for non-Marketplace connections (e.g. PrestaShop)', async () => {
      const apiClient = apiClientForBanner(sampleConnection, [candidatePrestashop]);
      await renderDetailPage(sampleConnection, apiClient);

      expect(screen.queryByText('Offers will fail: no product catalogue')).toBeNull();
      expect(screen.queryByText('Product catalogue not linked')).toBeNull();
      expect(screen.queryByText('Barcode linking disabled')).toBeNull();
    });

    it('does NOT render the banner when an explicit master catalog is linked', async () => {
      const connection = makeAllegro({
        config: { environment: 'sandbox', masterCatalogConnectionId: candidatePrestashop.id },
      });
      const apiClient = apiClientForBanner(connection, [candidatePrestashop]);
      await renderDetailPage(connection, apiClient);

      expect(screen.queryByText('Offers will fail: no product catalogue')).toBeNull();
      expect(screen.queryByText('Product catalogue not linked')).toBeNull();
      expect(screen.queryByText('Barcode linking disabled')).toBeNull();
    });

    it('renders the "explicitly disabled" warning when config has an empty master id', async () => {
      const connection = makeAllegro({
        config: { environment: 'sandbox', masterCatalogConnectionId: '' },
      });
      const apiClient = apiClientForBanner(connection, [candidatePrestashop]);
      await renderDetailPage(connection, apiClient);

      expect(await screen.findByText('Barcode linking disabled')).toBeInTheDocument();
      expect(screen.queryByText('Offers will fail: no product catalogue')).toBeNull();
    });

    const renderAsAdmin = (
      connection: Connection,
      apiClient: ReturnType<typeof createMockApiClient>,
    ): ReturnType<typeof renderWithProviders> =>
      renderWithProviders(
        <Routes>
          <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
        </Routes>,
        {
          apiClient,
          route: `/connections/${connection.id}`,
          sessionAdapter: createAuthenticatedSessionAdapter(),
        },
      );

    it('warns that offers will fail and saves the only candidate from the picker (#4457)', async () => {
      const connection = makeAllegro();
      const update = vi.fn().mockResolvedValue(connection);
      const apiClient = apiClientForBanner(connection, [candidatePrestashop], {
        connections: { update },
      });
      renderAsAdmin(connection, apiClient);

      // The key is unset, so the banner must not claim the catalogue is linked.
      expect(await screen.findByText('Offers will fail: no product catalogue')).toBeInTheDocument();
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Choose catalogue' }));

      // The only candidate is preselected, but nothing is saved until the operator confirms.
      expect(await screen.findByRole('radio', { name: new RegExp(candidatePrestashop.name) })).toBeChecked();
      expect(update).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Save catalogue' }));
      await waitFor(() =>
        expect(update).toHaveBeenCalledWith(connection.id, {
          config: { ...connection.config, masterCatalogConnectionId: candidatePrestashop.id },
        }),
      );
    });

    it('lets the operator pick one of several catalogues (#4457)', async () => {
      const connection = makeAllegro();
      const update = vi.fn().mockResolvedValue(connection);
      const apiClient = apiClientForBanner(connection, [candidatePrestashop, secondPrestashop], {
        connections: { update },
      });
      renderAsAdmin(connection, apiClient);

      expect(await screen.findByText(/You have several shops with a catalogue/)).toBeInTheDocument();
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Choose catalogue' }));

      // Nothing is preselected when there is a real choice to make.
      const save = await screen.findByRole('button', { name: 'Save catalogue' });
      expect(save).toBeDisabled();
      await user.click(screen.getByRole('radio', { name: new RegExp(secondPrestashop.name) }));
      await user.click(save);
      await waitFor(() =>
        expect(update).toHaveBeenCalledWith(connection.id, {
          config: { ...connection.config, masterCatalogConnectionId: secondPrestashop.id },
        }),
      );
    });

    it('offers a search when there are many catalogues to choose from (#4457)', async () => {
      const connection = makeAllegro();
      const many = Array.from({ length: 8 }, (_, i) => ({
        ...candidatePrestashop,
        id: `00000000-0000-4000-8000-00000000000${i}`,
        name: i === 5 ? 'Warehouse North' : `Shop ${i}`,
      }));
      renderAsAdmin(connection, apiClientForBanner(connection, many));

      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Choose catalogue' }));
      expect(await screen.findAllByRole('radio')).toHaveLength(8);

      await user.type(screen.getByRole('searchbox', { name: 'Search shops' }), 'north');
      expect(screen.getAllByRole('radio')).toHaveLength(1);
      expect(screen.getByRole('radio', { name: /Warehouse North/ })).toBeInTheDocument();

      await user.clear(screen.getByRole('searchbox', { name: 'Search shops' }));
      await user.type(screen.getByRole('searchbox', { name: 'Search shops' }), 'nothing like this');
      expect(screen.queryAllByRole('radio')).toHaveLength(0);
      expect(screen.getByText(/No shop matches/)).toBeInTheDocument();
    });

    it('renders the no-candidates warning with a "create PrestaShop" CTA when 0 candidates exist', async () => {
      const connection = makeAllegro();
      const apiClient = apiClientForBanner(connection, []);
      await renderDetailPage(connection, apiClient);

      expect(await screen.findByText('Product catalogue not linked')).toBeInTheDocument();
      const cta = screen.getByRole('link', { name: /add a shop connection/i });
      expect(cta).toHaveAttribute('href', '/connections/new?platform=prestashop');
    });

    it('renders nothing while the candidates query is still loading', async () => {
      const connection = makeAllegro();
      const apiClient = createMockApiClient({
        connections: {
          getById: vi.fn().mockResolvedValue(connection),
          list: vi.fn().mockImplementation(
            () => new Promise(() => {}), // never resolves — simulate persistent loading
          ),
        },
      });
      renderWithProviders(
        <Routes>
          <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
        </Routes>,
        { apiClient, route: `/connections/${connection.id}` },
      );
      await screen.findByRole('heading', { name: 'Connection details' });

      // Neither auto-resolved nor ambiguous banner should flash during loading.
      expect(screen.queryByText('Offers will fail: no product catalogue')).toBeNull();
      expect(screen.queryByText('Product catalogue not linked')).toBeNull();
    });

    it('stays silent when the candidates query errors out (advisory, not blocking)', async () => {
      const connection = makeAllegro();
      const apiClient = createMockApiClient({
        connections: {
          getById: vi.fn().mockResolvedValue(connection),
          list: vi.fn().mockRejectedValue(new Error('Network error')),
        },
      });
      renderWithProviders(
        <Routes>
          <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
        </Routes>,
        { apiClient, route: `/connections/${connection.id}` },
      );
      await screen.findByRole('heading', { name: 'Connection details' });

      // Give the query a tick to fail.
      await waitFor(() => {
        expect((apiClient.connections.list as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(0);
      });
      expect(screen.queryByText('Offers will fail: no product catalogue')).toBeNull();
      expect(screen.queryByText('Product catalogue not linked')).toBeNull();
    });

    it('excludes the connection under test from its own candidate list', async () => {
      // Dual-cap hypothetical: the connection under test is itself marked as a
      // ProductMaster candidate by the hook (which doesn't exclude self). The
      // banner must filter self out to avoid auto-linking to itself.
      const dualCap = makeAllegro({
        enabledCapabilities: ['OfferManager', 'ProductMaster', 'OrderProcessorManager'],
      });
      const apiClient = apiClientForBanner(dualCap, [dualCap]);
      await renderDetailPage(dualCap, apiClient);

      // After filtering self, candidates = 0 → no-candidates warning, not auto-linked.
      expect(await screen.findByText('Product catalogue not linked')).toBeInTheDocument();
      expect(screen.queryByText('Offers will fail: no product catalogue')).toBeNull();
    });
  });

  describe('Health tab access for a demo read-only viewer (#1614)', () => {
    it('lets a demo viewer open the connection detail page and read the Health tab', async () => {
      const user = userEvent.setup();
      const apiClient = createMockApiClient({
        system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
        connections: {
          getDiagnostics: vi.fn().mockResolvedValue({
            connectionId: sampleConnection.id,
            connectionName: sampleConnection.name,
            connectionStatus: 'active',
            lastSucceededAt: '2026-01-15T10:00:00.000Z',
            lastFailedAt: null,
            recentErrors: [],
            recentJobs: [],
          }),
        },
      });
      const viewerSession = createAuthenticatedSessionAdapter({
        id: 'u2',
        username: 'viewer',
        email: null,
        role: 'viewer',
        permissions: ['connections:read', 'sync:read'],
      });

      renderWithProviders(
        <Routes>
          <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
        </Routes>,
        { apiClient, sessionAdapter: viewerSession, route: `/connections/${sampleConnection.id}` },
      );

      await screen.findByRole('heading', { name: 'Connection details' });
      await user.click(screen.getByRole('tab', { name: 'Health' }));

      expect(screen.getByRole('tab', { name: 'Health' })).toHaveAttribute('aria-selected', 'true');
      expect(await screen.findByRole('heading', { name: 'Recent sync jobs' })).toBeInTheDocument();
      expect(screen.getByText('Last succeeded')).toBeInTheDocument();
      expect(screen.getByText('Last failed')).toBeInTheDocument();

      // Diagnostics is a pure read surface — no write controls should ever
      // appear inside the Health tab, for any role.
      expect(screen.queryByRole('button', { name: /disable/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /test connection/i })).not.toBeInTheDocument();
    });
  });

  describe('order sync panel on the Orders tab (#4228)', () => {
    async function openTab(connection: Connection, tab: 'Orders' | 'Health' | 'Actions'): Promise<void> {
      const user = userEvent.setup();
      const apiClient = createMockApiClient({
        connections: {
          getById: vi.fn().mockResolvedValue(connection),
          getSyncStatus: vi.fn().mockResolvedValue({
            connectionId: connection.id,
            generatedAt: '2026-11-18T10:00:00.000Z',
            status: 'idle',
            alerting: false,
            queuedCount: 0,
            deferredCount: 0,
            runningCount: 0,
            deadCount: 0,
            deadInWindow: 0,
            lastSucceededAt: null,
            arrivalRatePerHour: 0,
            drainRatePerHour: 0,
            alertThresholdJobs: 0,
            estimatedClearanceMs: null,
            oldestQueuedWaitMs: null,
            averageAttemptDurationMs: null,
            attemptDurationSampleSize: 0,
            lastCursorAdvanceAt: null,
            orderSyncStartedAt: '2026-11-18T08:00:00.000Z',
            orderImport: null,
            orderStart: null,
            observationWindowMs: 3600000,
            alertHorizonMs: 86400000,
            historyWindowMs: 604800000,
          }),
        },
      });
      await renderDetailPage(connection, apiClient);
      await user.click(screen.getByRole('tab', { name: tab }));
    }

    const orderSource = (): Connection =>
      makeAllegro({ enabledCapabilities: ['OfferManager', 'OrderSource'] });

    it('should show the order import, with its change control, on the Orders tab', async () => {
      await openTab(orderSource(), 'Orders');

      expect(await screen.findByRole('heading', { name: 'Order import' })).toBeInTheDocument();
      expect(await screen.findByText('Unknown')).toBeInTheDocument();
    });

    it('should keep the order import off the Health and Actions tabs', async () => {
      await openTab(orderSource(), 'Health');
      expect(screen.queryByRole('heading', { name: 'Order import' })).not.toBeInTheDocument();
    });

    it('should not offer an Orders tab for a connection that is not an order source', async () => {
      const connection = makeAllegro();
      await renderDetailPage(
        connection,
        createMockApiClient({
          connections: { getById: vi.fn().mockResolvedValue(connection) },
        }),
      );

      expect(screen.getByRole('tab', { name: 'Health' })).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'Orders' })).not.toBeInTheDocument();
    });
  });

  describe('routing readiness panel on the Health tab (#3634)', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    type ListActiveLocations = ReturnType<
      typeof createMockApiClient
    >['inventory']['listActiveLocations'];

    async function openHealthTab(listActiveLocations: ListActiveLocations): Promise<void> {
      const user = userEvent.setup();
      const apiClient = createMockApiClient({
        connections: { getById: vi.fn().mockResolvedValue(sampleConnection) },
        inventory: { listActiveLocations },
      });
      await renderDetailPage(sampleConnection, apiClient);
      await user.click(screen.getByRole('tab', { name: 'Health' }));
      await screen.findByRole('heading', { name: 'Recent sync jobs' });
    }

    it('should not render the panel, nor read locations, when the OMS routing UI flag is off', async () => {
      const listActiveLocations = vi
        .fn<ListActiveLocations>()
        .mockResolvedValue({ items: [], total: 0, page: 1, limit: 1 });

      await openHealthTab(listActiveLocations);

      expect(
        screen.queryByRole('heading', { name: 'Fulfilment routing readiness' }),
      ).not.toBeInTheDocument();
      expect(listActiveLocations).not.toHaveBeenCalled();
    });

    it('should render the panel when the OMS routing UI flag is on', async () => {
      vi.stubEnv('VITE_OL_OMS_ROUTING_UI_ENABLED', 'true');
      const listActiveLocations = vi
        .fn<ListActiveLocations>()
        .mockResolvedValue({ items: [], total: 0, page: 1, limit: 1 });

      await openHealthTab(listActiveLocations);

      expect(
        await screen.findByRole('heading', { name: 'Fulfilment routing readiness' }),
      ).toBeInTheDocument();
    });
  });

  describe('ReauthRequiredBanner (#819)', () => {
    function renderReauth(
      connection: Connection,
      apiClient: ReturnType<typeof createMockApiClient>,
      options: { routeState?: unknown; sessionAdapter?: ReturnType<typeof createAuthenticatedSessionAdapter> } = {},
    ): void {
      renderWithProviders(
        <Routes>
          <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
        </Routes>,
        {
          apiClient,
          route: `/connections/${connection.id}`,
          routeState: options.routeState,
          sessionAdapter: options.sessionAdapter ?? createAuthenticatedSessionAdapter(),
        },
      );
    }

    it('should start the Allegro login in one click when status is needs_reauth (#4569)', async () => {
      const connection = makeAllegro({ status: 'needs_reauth' });
      const apiClient = apiClientForBanner(connection, []);
      renderReauth(connection, apiClient);

      expect(await screen.findByText('Allegro needs you to sign in again')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /re-authenticate/i })).toBeNull();
      await userEvent.click(await screen.findByRole('button', { name: 'Sign in to Allegro again' }));

      await waitFor(() => expect(redirectToProvider).toHaveBeenCalledWith('https://example.com/oauth'));
      expect(apiClient.allegro.startOAuth).toHaveBeenCalledWith({
        connectionId: ALLEGRO_UUID,
        redirectUri: `${window.location.origin}/integrations/allegro/connect/callback`,
      });
      expect(sessionStorage.getItem('openlinker.oauthReauth')).toContain(ALLEGRO_UUID);
    });

    it('should ask for the app credentials only when the server has none stored (#4569)', async () => {
      const connection = makeAllegro({ status: 'needs_reauth' });
      const apiClient = apiClientForBanner(connection, []);
      vi.mocked(apiClient.allegro.startOAuth)
        .mockRejectedValueOnce(
          new ApiError('missing', 400, { code: 'REAUTH_APP_CREDENTIALS_MISSING' }),
        )
        .mockResolvedValueOnce({ authorizationUrl: 'https://example.com/oauth2', state: 's' });
      renderReauth(connection, apiClient);

      await userEvent.click(await screen.findByRole('button', { name: 'Sign in to Allegro again' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Allegro app credentials are missing')).toBeInTheDocument();
      await userEvent.type(within(dialog).getByLabelText('Client ID'), 'new-id');
      await userEvent.type(within(dialog).getByLabelText('Client Secret'), 'new-secret');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Sign in to Allegro' }));

      await waitFor(() => expect(redirectToProvider).toHaveBeenCalledWith('https://example.com/oauth2'));
      expect(apiClient.allegro.startOAuth).toHaveBeenLastCalledWith(
        expect.objectContaining({ connectionId: ALLEGRO_UUID, clientId: 'new-id', clientSecret: 'new-secret' }),
      );
    });

    it('should show the outcome of a login for another account in the banner (#4569)', async () => {
      const connection = makeAllegro({ status: 'needs_reauth' });
      renderReauth(connection, apiClientForBanner(connection, []), {
        routeState: { oauthReauth: { outcome: 'account-mismatch' } },
      });

      expect(await screen.findByText(/That was a different Allegro account/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Sign in again' })).toBeInTheDocument();
    });

    it('should show who can sign in again instead of the button to a read-only role (#4569)', async () => {
      const connection = makeAllegro({ status: 'needs_reauth' });
      renderReauth(connection, apiClientForBanner(connection, []), {
        sessionAdapter: viewerSessionAdapter,
      });

      expect(await screen.findByText(/someone who can edit connections can sign in again/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Sign in to Allegro again' })).toBeNull();
    });

    it('sends a token platform to the edit page under its own label, with the credentials panel requested (#4447)', async () => {
      const connection = { ...sampleConnection, platformType: 'shoper', status: 'needs_reauth' as const };
      function EditProbe(): ReactElement {
        return <output data-testid="edit-state">{JSON.stringify(useLocation().state)}</output>;
      }
      renderWithProviders(
        <Routes>
          <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
          <Route path="/connections/:connectionId/edit" element={<EditProbe />} />
        </Routes>,
        { apiClient: apiClientForBanner(connection, []), route: `/connections/${connection.id}` },
      );
      await screen.findByRole('heading', { name: 'Connection details' });

      const link = await screen.findByRole('link', { name: 'Paste a new token' });
      expect(link).toHaveAttribute('href', `/connections/${connection.id}/edit`);
      await userEvent.click(link);
      expect(await screen.findByTestId('edit-state')).toHaveTextContent('{"focusField":"credentials"}');
    });

    it('should name InPost Buy by its short label', async () => {
      const connection = { ...sampleConnection, platformType: 'inpost-vonhalsky', status: 'needs_reauth' as const };
      renderReauth(connection, apiClientForBanner(connection, []));
      expect(await screen.findByText(/can no longer authenticate with InPost Buy - the stored/)).toBeInTheDocument();
    });

    it('does NOT show the re-auth banner when the connection is active', async () => {
      const connection = makeAllegro({ status: 'active' });
      const apiClient = apiClientForBanner(connection, []);
      await renderDetailPage(connection, apiClient);

      expect(screen.queryByText('Re-authentication required')).toBeNull();
    });
  });

  describe('archive / restore banners (#3657)', () => {
    function renderAsAdmin(connection: Connection): void {
      renderWithProviders(
        <Routes>
          <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
        </Routes>,
        {
          apiClient: apiClientForBanner(connection, []),
          route: `/connections/${connection.id}`,
          sessionAdapter: createAuthenticatedSessionAdapter(),
        },
      );
    }

    it('says an archived connection is archived and offers Restore', async () => {
      renderAsAdmin(makeAllegro({ status: 'archived', credentialsStored: false }));
      await screen.findByRole('heading', { name: 'Connection details' });

      expect(await screen.findByText('This connection is archived')).toBeInTheDocument();
      expect((await screen.findAllByRole('button', { name: 'Restore' })).length).toBeGreaterThan(0);
      expect(screen.queryByText('Syncing is paused')).toBeNull();
    });

    it('asks for credentials instead of Enable on a restored OAuth connection', async () => {
      const connection = makeAllegro({
        status: 'disabled',
        credentialsBacked: true,
        credentialsStored: false,
      });
      renderAsAdmin(connection);
      await screen.findByRole('heading', { name: 'Connection details' });

      expect(await screen.findByText('Credentials needed')).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: 'Sign in to Allegro again' })).toBeInTheDocument();
      expect(screen.queryByText('Syncing is paused')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Enable connection' })).toBeNull();
    });

    it('should open the app-credentials dialog straight away on a restored OAuth connection (#4569)', async () => {
      const connection = makeAllegro({
        status: 'disabled',
        credentialsBacked: true,
        credentialsStored: false,
      });
      const apiClient = apiClientForBanner(connection, []);
      renderWithProviders(
        <Routes>
          <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
        </Routes>,
        { apiClient, route: `/connections/${connection.id}`, sessionAdapter: createAuthenticatedSessionAdapter() },
      );

      await userEvent.click(await screen.findByRole('button', { name: 'Sign in to Allegro again' }));

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Allegro app credentials are missing')).toBeInTheDocument();
      expect(apiClient.allegro.startOAuth).not.toHaveBeenCalled();
    });

    it('points a restored non-OAuth connection at the edit page', async () => {
      const connection = {
        ...sampleConnection,
        status: 'disabled' as const,
        credentialsBacked: true,
        credentialsStored: false,
      };
      renderAsAdmin(connection);
      await screen.findByRole('heading', { name: 'Connection details' });

      const link = await screen.findByRole('link', { name: 'Enter credentials' });
      expect(link.getAttribute('href')).toBe(`/connections/${connection.id}/edit`);
    });
  });

  describe('SyncPausedBanner (#1940)', () => {
    it('explains the pause and offers a recovery control when status is disabled', async () => {
      const connection = makeAllegro({ status: 'disabled' });
      const apiClient = apiClientForBanner(connection, []);

      renderWithProviders(
        <Routes>
          <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
        </Routes>,
        {
          apiClient,
          route: `/connections/${connection.id}`,
          sessionAdapter: createAuthenticatedSessionAdapter(),
        },
      );
      await screen.findByRole('heading', { name: 'Connection details' });

      expect(await screen.findByText('Syncing is paused')).toBeInTheDocument();
      expect(
        await screen.findByRole('button', { name: 'Enable connection' }),
      ).toBeInTheDocument();
    });

    it('omits the recovery control for a viewer without connections:write', async () => {
      const connection = makeAllegro({ status: 'disabled' });
      const apiClient = apiClientForBanner(connection, []);

      renderWithProviders(
        <Routes>
          <Route path="/connections/:connectionId" element={<ConnectionDetailPage />} />
        </Routes>,
        {
          apiClient,
          route: `/connections/${connection.id}`,
          sessionAdapter: viewerSessionAdapter,
        },
      );
      await screen.findByRole('heading', { name: 'Connection details' });

      // The explanation is still worth showing; only the write control is gated.
      expect(await screen.findByText('Syncing is paused')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Enable connection' })).toBeNull();
    });

    it('does NOT show the sync-paused banner when the connection is active', async () => {
      const connection = makeAllegro({ status: 'active' });
      const apiClient = apiClientForBanner(connection, []);
      await renderDetailPage(connection, apiClient);

      expect(screen.queryByText('Syncing is paused')).toBeNull();
    });
  });
});
