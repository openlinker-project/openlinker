import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  findToastTitle,
  getToastDescription,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import type { Connection } from '../api/connections.types';
import type * as SystemModule from '../../system';
import { EditConnectionForm } from './EditConnectionForm';
import { ApiError } from '../../../shared/api/api-error';
import type { PaginatedInventoryLocations } from '../../inventory';
import type * as ReactRouterDom from 'react-router-dom';
import { getMessages } from '../../../shared/i18n';
import type { ReactElement } from 'react';
import type { OpenLinkerPlugin } from '../../../shared/plugins';
import { publicApiBaseUrl } from '../../../shared/config/public-api-base-url';

/** What the PrestaShop plugin pre-fills the callback URL with; Save persists it (#4451). */
const CALLBACK_DEFAULT = publicApiBaseUrl();

// The form is now read-only without `connections:write`, so these tests must act as an admin
// (the default noop session holds no permissions) to exercise the editable form.
const renderAsAdmin: typeof renderWithProviders = (ui, options = {}) =>
  renderWithProviders(ui, { sessionAdapter: createAuthenticatedSessionAdapter(), ...options });


const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof ReactRouterDom>('react-router-dom');
  return { ...actual, useNavigate: (): typeof mockNavigate => mockNavigate };
});

// Drive demo mode directly rather than through the async system-config query.
// The query->demoMode plumbing is covered by use-demo-mode's own tests; these
// tests only assert the write-access gating, so resolving demoMode
// synchronously removes a flaky race where the config query hadn't settled
// before the disabled-state assertion ran under CI's parallel execution.
let mockDemoMode = false;
vi.mock('../../system', async (importOriginal): Promise<typeof SystemModule> => {
  const actual = await importOriginal<typeof SystemModule>();
  return { ...actual, useDemoMode: () => mockDemoMode };
});

const PRESTASHOP_UUID_1 = '11111111-1111-4111-8111-111111111111';
const PRESTASHOP_UUID_2 = '22222222-2222-4222-8222-222222222222';
const ALLEGRO_UUID = '33333333-3333-4333-8333-333333333333';

// UUID-shaped candidate fixtures — the Zod schema rejects non-UUIDs, so the
// shared `sampleConnection.id = 'conn_1'` can't be used directly once the
// marketplace branch mounts.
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

const allegroConnection: Connection = {
  ...sampleConnection,
  id: ALLEGRO_UUID,
  name: 'Allegro sandbox',
  platformType: 'allegro',
  config: { environment: 'sandbox' },
  enabledCapabilities: ['OfferManager', 'OrderProcessorManager'],
  supportedCapabilities: ['OfferManager', 'OrderProcessorManager'],
  adapterKey: 'allegro.publicapi.v1',
};

/**
 * Build an api client mock where `connections.list` returns the given set of
 * candidates (shapes the ProductMaster dropdown in the marketplace branch).
 */
function apiClientWithCandidates(
  candidates: Connection[],
  overrides: Parameters<typeof createMockApiClient>[0] = {},
): ReturnType<typeof createMockApiClient> {
  // Helper's `list` mock wins over any `overrides.connections.list` — the
  // helper's purpose is to inject candidates, so callers pass overrides for
  // other endpoints (`update`, etc.) and don't expect them to silently replace
  // the candidate list.
  return createMockApiClient({
    ...overrides,
    connections: {
      ...overrides.connections,
      list: vi.fn().mockResolvedValue(candidates),
    },
  });
}

describe('EditConnectionForm', () => {
  afterEach(() => {
    cleanup();
    mockDemoMode = false;
    mockNavigate.mockReset();
    vi.unstubAllEnvs();
  });

  it('renders pre-filled form fields from the connection', () => {
    renderAsAdmin(<EditConnectionForm connection={sampleConnection} />);

    expect(screen.getByDisplayValue(sampleConnection.name)).toBeInTheDocument();
    expect(screen.getByLabelText('Platform')).toHaveTextContent('PrestaShop');
    expect(screen.getByText('Rotate webservice key')).toBeInTheDocument();
  });

  it('shows the platform as a read-only value and credentials behind a rotate button', () => {
    renderAsAdmin(<EditConnectionForm connection={sampleConnection} />);

    // The platform cannot change, so it is a value, not a disabled input (#4451).
    expect(screen.queryByDisplayValue(sampleConnection.platformType)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Platform').tagName).toBe('OUTPUT');
    expect(screen.getByText('Rotate webservice key')).toBeInTheDocument();
    // The internal credential reference must not be exposed in the UI.
    expect(screen.queryByDisplayValue('db:')).not.toBeInTheDocument();
  });

  it("shows this platform's default adapter as the adapter key placeholder, not PrestaShop's (#4447)", async () => {
    const list = vi.fn().mockResolvedValue([
      { adapterKey: 'prestashop.webservice.v1', platformType: 'prestashop', isDefault: true, supportedCapabilities: [] },
      { adapterKey: 'shoper.restapi.v1', platformType: 'shoper', isDefault: true, supportedCapabilities: [] },
    ]);
    renderAsAdmin(<EditConnectionForm connection={{ ...sampleConnection, platformType: 'shoper' }} />, {
      apiClient: createMockApiClient({ adapters: { list } }),
    });

    await waitFor(() =>
      expect(screen.getByLabelText('Adapter key')).toHaveAttribute('placeholder', 'shoper.restapi.v1')
    );
  });

  it('submits the update with changed values', async () => {
    const updateFn = vi.fn().mockResolvedValue(sampleConnection);
    const apiClient = createMockApiClient({
      connections: { update: updateFn, getById: vi.fn().mockResolvedValue(sampleConnection) },
    });

    renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });

    const nameInput = screen.getByDisplayValue(sampleConnection.name);
    fireEvent.change(nameInput, { target: { value: 'Updated Store' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(updateFn).toHaveBeenCalledWith(sampleConnection.id, expect.objectContaining({
        name: 'Updated Store',
      }));
    });
  });

  it('should warn before a reload drops unsaved edits, and only then (#4466)', () => {
    renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, {
      apiClient: createMockApiClient(),
    });
    const leave = (): boolean => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(leave()).toBe(false);
    fireEvent.change(screen.getByDisplayValue(sampleConnection.name), {
      target: { value: 'Renamed' },
    });
    expect(leave()).toBe(true);
  });

  it('says how many changes are unsaved in the save bar (#4451)', () => {
    const stored: Connection = {
      ...sampleConnection,
      config: { ...sampleConnection.config, openlinkerCallbackBaseUrl: 'https://api.shop.example' },
    };
    renderAsAdmin(<EditConnectionForm connection={stored} />);

    expect(screen.getByText('No unsaved changes')).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue(stored.name), { target: { value: 'Renamed' } });
    expect(screen.getByText('1 unsaved change')).toBeInTheDocument();
  });

  it('names a pre-filled callback URL that is not stored yet instead of claiming nothing is written (#4451)', () => {
    renderAsAdmin(<EditConnectionForm connection={sampleConnection} />);

    // Not an operator change, so it is not counted, but the bar still says Save writes it.
    expect(screen.getByText('No changes of yours. Saving also stores the default callback URL.')).toBeInTheDocument();
    expect(screen.queryByText('No unsaved changes')).not.toBeInTheDocument();
    // Styled as unsaved too, or the bar looks clean while Save would still write something.
    expect(
      screen.getByText('No changes of yours. Saving also stores the default callback URL.').closest('.edit-connection__savebar'),
    ).toHaveAttribute('data-dirty', 'true');
    fireEvent.change(screen.getByDisplayValue(sampleConnection.name), { target: { value: 'Renamed' } });
    expect(screen.getByText('1 unsaved change')).toBeInTheDocument();
  });

  it('saves the pre-filled callback URL even when the operator never touches the field (#4451)', async () => {
    const updateFn = vi.fn().mockResolvedValue(sampleConnection);
    const apiClient = createMockApiClient({ connections: { update: updateFn } });
    renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });

    fireEvent.change(screen.getByDisplayValue(sampleConnection.name), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updateFn).toHaveBeenCalled());
    const [, payload] = updateFn.mock.calls[0] as [string, { config: Record<string, unknown> }];
    expect(payload.config.openlinkerCallbackBaseUrl).toBe(CALLBACK_DEFAULT);
  });

  it('keeps a stored callback URL instead of replacing it with the default (#4451)', async () => {
    const stored: Connection = {
      ...sampleConnection,
      config: { ...sampleConnection.config, openlinkerCallbackBaseUrl: 'https://api.shop.example' },
    };
    const updateFn = vi.fn().mockResolvedValue(stored);
    const apiClient = createMockApiClient({ connections: { update: updateFn } });
    renderAsAdmin(<EditConnectionForm connection={stored} />, { apiClient });

    fireEvent.change(screen.getByDisplayValue(stored.name), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updateFn).toHaveBeenCalled());
    const [, payload] = updateFn.mock.calls[0] as [string, { config: Record<string, unknown> }];
    expect(payload.config.openlinkerCallbackBaseUrl).toBe('https://api.shop.example');
  });

  it('removes the callback URL key from config when the operator clears the field (#4451)', async () => {
    const stored: Connection = {
      ...sampleConnection,
      config: { ...sampleConnection.config, openlinkerCallbackBaseUrl: 'https://api.shop.example' },
    };
    const updateFn = vi.fn().mockResolvedValue(stored);
    const apiClient = createMockApiClient({ connections: { update: updateFn } });
    renderAsAdmin(<EditConnectionForm connection={stored} />, { apiClient });

    fireEvent.change(screen.getByLabelText('OL callback URL'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updateFn).toHaveBeenCalled());
    const [, payload] = updateFn.mock.calls[0] as [string, { config: Record<string, unknown> }];
    expect('openlinkerCallbackBaseUrl' in payload.config).toBe(false);
  });

  it('seeds Erli under its own key, callbackBaseUrl, and never under the PrestaShop one (#4451)', async () => {
    const erli: Connection = {
      ...sampleConnection,
      platformType: 'erli',
      adapterKey: 'erli.shopapi.v1',
      config: {},
    };
    const updateFn = vi.fn().mockResolvedValue(erli);
    const apiClient = createMockApiClient({ connections: { update: updateFn } });
    renderAsAdmin(<EditConnectionForm connection={erli} />, { apiClient });

    fireEvent.change(screen.getByDisplayValue(erli.name), { target: { value: 'Renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updateFn).toHaveBeenCalled());
    const [, payload] = updateFn.mock.calls[0] as [string, { config: Record<string, unknown> }];
    expect(payload.config.callbackBaseUrl).toBe(CALLBACK_DEFAULT);
    expect('openlinkerCallbackBaseUrl' in payload.config).toBe(false);
  });

  it('shows validation errors in summary after submit attempt', async () => {
    const connectionWithBadConfig = { ...sampleConnection, config: {}, name: '' };
    renderAsAdmin(<EditConnectionForm connection={connectionWithBadConfig} />);

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    const errors = await screen.findAllByText('Connection name is required');
    expect(errors.length).toBeGreaterThan(0);
  });

  it('shows API error when update fails', async () => {
    const apiClient = createMockApiClient({
      connections: {
        update: vi.fn().mockRejectedValue(new Error('Server error')),
        getById: vi.fn().mockResolvedValue(sampleConnection),
      },
    });

    renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Unable to update connection')).toBeInTheDocument();
    expect(screen.getByText(getMessages('errors').status.other, { selector: '.alert__description' })).toBeInTheDocument();
    // #3765 - the Alert sits at the top of a long form, so the failure is
    // also reported where the operator is looking.
    expect(await findToastTitle('Changes not saved')).toBeInTheDocument();
    expect(getToastDescription(getMessages('errors').status.other)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows an error toast and stays on the page when the pre-submit refetch fails (#3765)', async () => {
    const updateFn = vi.fn();
    const apiClient = createMockApiClient({
      connections: {
        update: updateFn,
        getById: vi.fn().mockRejectedValue(new Error('Network unreachable')),
      },
    });

    renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await findToastTitle('Changes not saved')).toBeInTheDocument();
    expect(
      getToastDescription(getMessages('errors').status.other),
    ).toBeInTheDocument();
    expect(updateFn).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows an error toast and lists a nested field error in the summary when validation fails (#3765)', async () => {
    const updateFn = vi.fn();
    const connectionWithRateLimit: Connection = {
      ...sampleConnection,
      config: { ...sampleConnection.config, rateLimit: { requestsPerMinute: 10, maxConcurrent: 11 } },
    };
    const apiClient = createMockApiClient({
      connections: { update: updateFn, getById: vi.fn().mockResolvedValue(connectionWithRateLimit) },
    });

    renderAsAdmin(<EditConnectionForm connection={connectionWithRateLimit} />, { apiClient });
    fireEvent.change(screen.getByLabelText('Max concurrent requests'), { target: { value: '65' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await findToastTitle('Changes not saved')).toBeInTheDocument();
    expect(
      getToastDescription('1 field needs attention. See the list at the top of the form.'),
    ).toBeInTheDocument();
    // Before #3765 the summary read only top-level messages, so a nested
    // `rateLimit.maxConcurrent` error never reached it.
    expect(
      screen.getByText('Must be at most 64', { selector: '.form-error-summary__list li' }),
    ).toBeInTheDocument();
    expect(updateFn).not.toHaveBeenCalled();
  });

  it('shows a success toast and navigates back when the save succeeds', async () => {
    const apiClient = createMockApiClient({
      connections: {
        update: vi.fn().mockResolvedValue(sampleConnection),
        getById: vi.fn().mockResolvedValue(sampleConnection),
      },
    });

    renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await findToastTitle('Connection updated')).toBeInTheDocument();
    expect(mockNavigate).toHaveBeenCalledWith(`/connections/${sampleConnection.id}`);
  });

  it('warns under the storefront field and stays on the form when the module does not answer at the new storefront URL', async () => {
    const testFn = vi.fn().mockResolvedValue({
      success: false,
      status: 404,
      outcome: 'module-unreachable',
      message: 'module not reachable',
      latencyMs: 12,
    });
    const updateFn = vi.fn().mockResolvedValue(sampleConnection);
    const apiClient = createMockApiClient({
      connections: {
        update: updateFn,
        getById: vi.fn().mockResolvedValue(sampleConnection),
        test: testFn,
      },
    });

    renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });
    fireEvent.change(screen.getByLabelText('Storefront URL (optional)'), {
      target: { value: 'https://old-tunnel.example' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByTestId('storefront-module-warning')).toHaveTextContent(
      'The OpenLinker module does not answer at https://old-tunnel.example. Orders will not reach the shop.',
    );
    // Warn, never block: the save went through.
    expect(updateFn).toHaveBeenCalled();
    expect(testFn).toHaveBeenCalledWith(sampleConnection.id);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('does not re-test the connection when the storefront URL did not change', async () => {
    const testFn = vi.fn();
    const apiClient = createMockApiClient({
      connections: {
        update: vi.fn().mockResolvedValue(sampleConnection),
        getById: vi.fn().mockResolvedValue(sampleConnection),
        test: testFn,
      },
    });

    renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(`/connections/${sampleConnection.id}`),
    );
    expect(testFn).not.toHaveBeenCalled();
    expect(screen.queryByTestId('storefront-module-warning')).not.toBeInTheDocument();
  });

  it('shows the stockLocationOverride API error only as a field-level error, not also as the generic banner (#3207 review)', async () => {
    // The override group is part of the OMS routing UI (#3634).
    vi.stubEnv('VITE_OL_OMS_ROUTING_UI_ENABLED', 'true');
    // Pre-populate an already-open location-override group (#3206) so the
    // field-level error has somewhere to render, and reject the update with
    // the exact message shape `ConnectionService.validateStockLocationOverride`
    // sends — a 400 whose message names `stockLocationOverride`.
    const connectionWithOverride: Connection = {
      ...sampleConnection,
      config: { ...sampleConnection.config, stockLocationOverride: 'ol_location_1' },
    };
    const locations: PaginatedInventoryLocations = {
      items: [
        {
          id: 'ol_location_1',
          code: 'WH1',
          name: 'Main warehouse',
          kind: 'warehouse',
          ownerConnectionId: null,
          externalRef: null,
          status: 'active',
          countryIso2: null,
          postcode: null,
          latitude: null,
          longitude: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      total: 1,
      page: 1,
      limit: 100,
    };
    const fieldErrorMessage = 'config.stockLocationOverride names an unknown location: ol_location_1';
    const apiClient = createMockApiClient({
      connections: {
        // The `error` code is what the field-level mapping branches on
        // (#3207 review) — not a substring match on `message`, which is
        // prose the backend is free to reword.
        update: vi.fn().mockRejectedValue(
          new ApiError(fieldErrorMessage, 400, {
            statusCode: 400,
            error: 'STOCK_LOCATION_OVERRIDE_INVALID',
            message: fieldErrorMessage,
          }),
        ),
        getById: vi.fn().mockResolvedValue(connectionWithOverride),
      },
      inventory: { listLocations: vi.fn().mockResolvedValue(locations) },
    });

    renderAsAdmin(<EditConnectionForm connection={connectionWithOverride} />, { apiClient });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    // The field-level error renders under the Location select (and, since
    // submitCount > 0, is also echoed in the top-of-form validation
    // summary — that's the form's ordinary error-summary behaviour, not the
    // bug this test guards against). Exactly two, not `> 0` (#3207
    // review) — the count is deterministic here, and a fixed length also
    // fails loudly if the field and the summary ever stop agreeing.
    const fieldErrors = await screen.findAllByText(getMessages('errors').codes.STOCK_LOCATION_OVERRIDE_INVALID);
    expect(fieldErrors).toHaveLength(2);
    // The generic "Unable to update connection" banner must not also render
    // — before the fix, `updateConnection.error` stayed set independently of
    // `form.setError`, so the message rendered a THIRD time, in that banner.
    expect(screen.queryByText('Unable to update connection')).not.toBeInTheDocument();
  });

  it('does not offer the stock-location-override group, and does not read locations, for a connection without InventoryMaster (#3207 review)', async () => {
    const connectionWithoutInventoryMaster: Connection = {
      ...sampleConnection,
      enabledCapabilities: ['OfferManager', 'OrderProcessorManager'],
    };
    const listLocations = vi.fn().mockResolvedValue({
      items: [
        {
          id: 'ol_location_1',
          code: 'WH1',
          name: 'Main warehouse',
          kind: 'warehouse',
          ownerConnectionId: null,
          externalRef: null,
          status: 'active',
          countryIso2: null,
          postcode: null,
          latitude: null,
          longitude: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      total: 1,
      page: 1,
      limit: 100,
    });
    const apiClient = createMockApiClient({
      connections: { getById: vi.fn().mockResolvedValue(connectionWithoutInventoryMaster) },
      inventory: { listLocations },
    });

    renderAsAdmin(<EditConnectionForm connection={connectionWithoutInventoryMaster} />, {
      apiClient,
    });

    await waitFor(() =>
      expect(
        screen.queryByLabelText("Assign a location to this connection's stock"),
      ).not.toBeInTheDocument(),
    );
    expect(listLocations).not.toHaveBeenCalled();
  });

  it('should not offer the stock-location-override group, and should keep a stored override on save, when the OMS routing UI flag is off (#3634)', async () => {
    const connectionWithOverride: Connection = {
      ...sampleConnection,
      config: { ...sampleConnection.config, stockLocationOverride: 'ol_location_1' },
    };
    const listLocations = vi.fn();
    const updateFn = vi.fn().mockResolvedValue(connectionWithOverride);
    const apiClient = createMockApiClient({
      connections: {
        update: updateFn,
        getById: vi.fn().mockResolvedValue(connectionWithOverride),
      },
      inventory: { listLocations },
    });

    renderAsAdmin(<EditConnectionForm connection={connectionWithOverride} />, { apiClient });

    expect(
      screen.queryByLabelText("Assign a location to this connection's stock"),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue(connectionWithOverride.name), {
      target: { value: 'Renamed Store' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(updateFn).toHaveBeenCalled();
    });
    const [, submittedInput] = updateFn.mock.calls[0] as [string, { config: Record<string, unknown> }];
    expect(submittedInput.config.stockLocationOverride).toBe('ol_location_1');
    expect(listLocations).not.toHaveBeenCalled();
  });

  it('preserves a config field written by a sibling panel after this form mounted, instead of clobbering it with the load-time snapshot', async () => {
    // Simulates the real bug: a plugin-owned CredentialsPanel (e.g. Erli's)
    // PATCHes its own config field independently, sometime after this form
    // mounted with `sampleConnection`'s original config. This form's raw-JSON
    // textarea snapshot predates that write and knows nothing about it — the
    // fix refetches the connection right before submit and merges onto that,
    // rather than sending the stale mount-time snapshot wholesale.
    const siblingWrittenConnection: Connection = {
      ...sampleConnection,
      config: { ...sampleConnection.config, allegroCategoryAccessEnabled: true },
    };
    const updateFn = vi.fn().mockResolvedValue(sampleConnection);
    const apiClient = createMockApiClient({
      connections: {
        update: updateFn,
        getById: vi.fn().mockResolvedValue(siblingWrittenConnection),
      },
    });

    renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });
    // Operator changes something unrelated and saves — never touches the raw
    // JSON block, so `allegroCategoryAccessEnabled` never appears in this
    // form's own state at all.
    fireEvent.change(screen.getByDisplayValue(sampleConnection.name), {
      target: { value: 'Renamed Store' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(updateFn).toHaveBeenCalledWith(
        sampleConnection.id,
        expect.objectContaining({
          config: expect.objectContaining({ allegroCategoryAccessEnabled: true }),
        }),
      );
    });
  });

  it('persists an explicit config.rateLimit: null when the operator reverts to the adapter default, even though the pre-submit refetch still returns the old value (#2016)', async () => {
    // Reproduces the reported scenario: an Allegro connection with
    // config.rateLimit set, reverted via the "Enable rate limiting" toggle,
    // saved while the getById refetch races ahead of the not-yet-persisted
    // change. Ships an explicit `null` (not an absent key) so the value
    // survives the pre-submit `{ ...fresh.config, ...input.config }` merge.
    const connectionWithRateLimit: Connection = {
      ...sampleConnection,
      config: { ...sampleConnection.config, rateLimit: { requestsPerMinute: 10, maxConcurrent: 11 } },
    };
    const updateFn = vi.fn().mockResolvedValue(connectionWithRateLimit);
    const apiClient = createMockApiClient({
      connections: {
        update: updateFn,
        // Refetch still reports the old rateLimit — nothing has persisted yet.
        getById: vi.fn().mockResolvedValue(connectionWithRateLimit),
      },
    });

    renderAsAdmin(<EditConnectionForm connection={connectionWithRateLimit} />, { apiClient });

    expect(screen.getByLabelText('Enable rate limiting')).toBeChecked();
    fireEvent.click(screen.getByLabelText('Enable rate limiting'));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(updateFn).toHaveBeenCalled();
    });
    const [, submittedInput] = updateFn.mock.calls[0] as [string, { config: Record<string, unknown> }];
    expect('rateLimit' in submittedInput.config).toBe(true);
    expect(submittedInput.config.rateLimit).toBeNull();
  });

  it('persists an explicit config.print: null when the operator clears the paper-receipt setting on an eparagony.pl connection, even though the pre-submit refetch still returns the old value (#3268)', async () => {
    // The eparagony.pl counterpart of the #2016 test above, for the same
    // reason: `EditConnectionForm.onSubmit` merges
    // `{ ...fresh.config, ...input.config }`, and a shallow spread can only
    // override a key present on the right side. `applyEparagonyConfig` used to
    // `delete` a cleared key rather than null it, so the clear was silently
    // restored from the refetch and never reached the server — this is the
    // test that would have caught it.
    const eparagonyConnection: Connection = {
      ...sampleConnection,
      platformType: 'eparagony',
      adapterKey: 'eparagony.documents.v3',
      config: { environment: 'sandbox', posId: 'openlinker', print: true },
    };
    const updateFn = vi.fn().mockResolvedValue(eparagonyConnection);
    const apiClient = createMockApiClient({
      connections: {
        update: updateFn,
        // Refetch still reports the old `print: true` — nothing has persisted yet.
        getById: vi.fn().mockResolvedValue(eparagonyConnection),
      },
    });

    renderAsAdmin(<EditConnectionForm connection={eparagonyConnection} />, { apiClient });

    expect(screen.getByRole('radio', { name: 'Print' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('radio', { name: 'Not set' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(updateFn).toHaveBeenCalled();
    });
    const [, submittedInput] = updateFn.mock.calls[0] as [string, { config: Record<string, unknown> }];
    expect('print' in submittedInput.config).toBe(true);
    expect(submittedInput.config.print).toBeNull();
  });

  describe('structured PrestaShop inputs + raw JSON toggle', () => {
    it('renders Shop URL / Storefront URL / Shop ID inputs for a PrestaShop connection', () => {
      renderAsAdmin(<EditConnectionForm connection={sampleConnection} />);
      expect(screen.getByLabelText('Shop URL')).toHaveValue('https://example.com');
      expect(screen.getByLabelText('Storefront URL (optional)')).toHaveValue('');
      expect(screen.getByLabelText('Shop ID (optional)')).toHaveValue('');
    });

    describe('fallback carrier (#517)', () => {
      it('renders the fallback-carrier picker with the dynamic option decorated', async () => {
        const apiClient = createMockApiClient({
          mappings: {
            getMappingOptions: vi.fn().mockImplementation(
              (_connectionId: string, _side: string, kind: string) =>
                Promise.resolve(
                  kind === 'carriers'
                    ? [
                        { value: '1', label: 'Click and collect' },
                        { value: '99', label: 'OpenLinker Dynamic', kind: 'dynamic' },
                      ]
                    : [],
                ),
            ),
          },
        });
        renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });

        // Wait for the carriers query to resolve and the picker to swap
        // out of its loading-state placeholder.
        const select = await screen.findByLabelText('Fallback carrier (optional)');
        await waitFor(() => {
          expect(
            (select as HTMLSelectElement).querySelector('option[value="99"]'),
          ).not.toBeNull();
        });

        // Field renders blank (NO soft-prefill — regression guard for the
        // tech-review decision to drop the auto-suggest behaviour).
        expect(select).toHaveValue('');

        // Static option shows bare; dynamic option carries the suffix.
        const options = Array.from(
          (select as HTMLSelectElement).querySelectorAll('option'),
        ).map((o) => o.textContent ?? '');
        expect(options).toContain('Click and collect');
        expect(options).toContain('OpenLinker Dynamic - exact Allegro cost');
      });

      it('does NOT show the no-fallback warning when OL Dynamic is installed', async () => {
        const apiClient = createMockApiClient({
          mappings: {
            getMappingOptions: vi.fn().mockImplementation(
              (_connectionId: string, _side: string, kind: string) =>
                Promise.resolve(
                  kind === 'carriers'
                    ? [
                        { value: '1', label: 'Click and collect' },
                        { value: '99', label: 'OpenLinker Dynamic', kind: 'dynamic' },
                      ]
                    : [],
                ),
            ),
          },
        });
        renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });

        await screen.findByLabelText('Fallback carrier (optional)');
        // OL Dynamic carrier is in the options, so even though defaultCarrierId
        // is blank, the runtime fallback chain (#516) covers the operator.
        expect(screen.queryByText(/OpenLinker PrestaShop module isn't installed/i)).toBeNull();
      });

      it('shows the no-fallback warning when defaultCarrierId is blank AND OL Dynamic is missing', async () => {
        const apiClient = createMockApiClient({
          mappings: {
            getMappingOptions: vi.fn().mockImplementation(
              (_connectionId: string, _side: string, kind: string) =>
                Promise.resolve(
                  kind === 'carriers'
                    ? [
                        { value: '1', label: 'Click and collect' },
                        { value: '7', label: 'DPD courier' },
                      ]
                    : [],
                ),
            ),
          },
        });
        renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });

        // Operator-actionable warning. Wait until the carriers query
        // resolves — the warning is suppressed during loading.
        await waitFor(() => {
          expect(
            screen.queryByText(
              /No fallback carrier is set and the OpenLinker PrestaShop module isn't installed/i,
            ),
          ).toBeInTheDocument();
        });
      });

      it('hides the warning once the operator picks a static fallback', async () => {
        const apiClient = createMockApiClient({
          mappings: {
            getMappingOptions: vi.fn().mockImplementation(
              (_connectionId: string, _side: string, kind: string) =>
                Promise.resolve(
                  kind === 'carriers'
                    ? [
                        { value: '1', label: 'Click and collect' },
                        { value: '7', label: 'DPD courier' },
                      ]
                    : [],
                ),
            ),
          },
        });
        renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });

        const select = await screen.findByLabelText('Fallback carrier (optional)');
        // Wait for warning to appear after carriers settle.
        await waitFor(() => {
          expect(
            screen.queryByText(
              /No fallback carrier is set and the OpenLinker PrestaShop module isn't installed/i,
            ),
          ).toBeInTheDocument();
        });

        fireEvent.change(select, { target: { value: '7' } });

        await waitFor(() => {
          expect(
            screen.queryByText(
              /No fallback carrier is set and the OpenLinker PrestaShop module isn't installed/i,
            ),
          ).toBeNull();
        });
      });
    });

    it('keeps the raw JSON textarea hidden by default and reveals it via the toggle', () => {
      renderAsAdmin(<EditConnectionForm connection={sampleConnection} />);
      expect(screen.queryByLabelText('Config JSON')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Show raw config JSON' }));

      expect(screen.getByLabelText('Config JSON')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Hide raw config JSON' })).toBeInTheDocument();
    });

    it('syncs structured Storefront URL edits into the underlying Config JSON payload', async () => {
      const connectionWithStorefront: Connection = {
        ...sampleConnection,
        config: { baseUrl: 'https://api.example.com', storefrontBaseUrl: 'https://example.com' },
      };
      const updateFn = vi.fn().mockResolvedValue(connectionWithStorefront);
      const apiClient = createMockApiClient({ connections: { update: updateFn } });
      renderAsAdmin(<EditConnectionForm connection={connectionWithStorefront} />, { apiClient });

      expect(screen.getByLabelText('Storefront URL (optional)')).toHaveValue('https://example.com');

      fireEvent.change(screen.getByLabelText('Storefront URL (optional)'), {
        target: { value: 'https://new-storefront.example.com' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => {
        expect(updateFn).toHaveBeenCalledWith(
          connectionWithStorefront.id,
          expect.objectContaining({
            config: {
              baseUrl: 'https://api.example.com',
              storefrontBaseUrl: 'https://new-storefront.example.com',
              openlinkerCallbackBaseUrl: CALLBACK_DEFAULT,
            },
          }),
        );
      });
    });

    it('removes storefrontBaseUrl from config when the field is cleared', async () => {
      const connectionWithStorefront: Connection = {
        ...sampleConnection,
        config: { baseUrl: 'https://api.example.com', storefrontBaseUrl: 'https://example.com' },
      };
      const updateFn = vi.fn().mockResolvedValue(connectionWithStorefront);
      const apiClient = createMockApiClient({ connections: { update: updateFn } });
      renderAsAdmin(<EditConnectionForm connection={connectionWithStorefront} />, { apiClient });

      fireEvent.change(screen.getByLabelText('Storefront URL (optional)'), {
        target: { value: '' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => {
        expect(updateFn).toHaveBeenCalled();
      });
      const [, payload] = updateFn.mock.calls[0] as [string, { config: Record<string, unknown> }];
      expect(payload.config).toEqual({
        baseUrl: 'https://api.example.com',
        openlinkerCallbackBaseUrl: CALLBACK_DEFAULT,
      });
      expect('storefrontBaseUrl' in payload.config).toBe(false);
    });

    it('keeps storefrontBaseUrl cleared when the refetched connection still holds it (#4462)', async () => {
      const connectionWithStorefront: Connection = {
        ...sampleConnection,
        config: { baseUrl: 'https://api.example.com', storefrontBaseUrl: 'https://tunnel.example.app' },
      };
      const updateFn = vi.fn().mockResolvedValue(connectionWithStorefront);
      const getByIdFn = vi.fn().mockResolvedValue(connectionWithStorefront);
      const apiClient = createMockApiClient({ connections: { update: updateFn, getById: getByIdFn } });
      renderAsAdmin(<EditConnectionForm connection={connectionWithStorefront} />, { apiClient });

      fireEvent.change(screen.getByLabelText('Storefront URL (optional)'), {
        target: { value: '' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => {
        expect(updateFn).toHaveBeenCalled();
      });
      const [, payload] = updateFn.mock.calls[0] as [string, { config: Record<string, unknown> }];
      expect('storefrontBaseUrl' in payload.config).toBe(false);
    });

    it('keeps a key a sibling panel saved while this form was being edited (#4462)', async () => {
      const connectionWithStorefront: Connection = {
        ...sampleConnection,
        config: { baseUrl: 'https://api.example.com', storefrontBaseUrl: 'https://tunnel.example.app' },
      };
      // A sibling panel saves mid-edit: the query refreshes the prop with a new key.
      const afterSiblingSave: Connection = {
        ...connectionWithStorefront,
        updatedAt: '2026-02-02T00:00:00.000Z',
        config: { ...connectionWithStorefront.config, siblingSetting: 'on' },
      };
      const updateFn = vi.fn().mockResolvedValue(afterSiblingSave);
      const getByIdFn = vi.fn().mockResolvedValue(afterSiblingSave);
      const apiClient = createMockApiClient({ connections: { update: updateFn, getById: getByIdFn } });
      const { rerender } = renderAsAdmin(
        <EditConnectionForm connection={connectionWithStorefront} />,
        { apiClient },
      );

      fireEvent.change(screen.getByLabelText('Storefront URL (optional)'), {
        target: { value: '' },
      });
      rerender(<EditConnectionForm connection={afterSiblingSave} />);
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => {
        expect(updateFn).toHaveBeenCalled();
      });
      const [, payload] = updateFn.mock.calls[0] as [string, { config: Record<string, unknown> }];
      expect(payload.config.siblingSetting).toBe('on');
      expect('storefrontBaseUrl' in payload.config).toBe(false);
    });

    it('syncs structured Shop URL edits into the underlying Config JSON payload', async () => {
      const updateFn = vi.fn().mockResolvedValue(sampleConnection);
      const apiClient = createMockApiClient({ connections: { update: updateFn } });
      renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, { apiClient });

      fireEvent.change(screen.getByLabelText('Shop URL'), {
        target: { value: 'https://new.example.com' },
      });
      fireEvent.change(screen.getByLabelText('Shop ID (optional)'), {
        target: { value: '7' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => {
        expect(updateFn).toHaveBeenCalledWith(
          sampleConnection.id,
          expect.objectContaining({
            config: {
              baseUrl: 'https://new.example.com',
              shopId: '7',
              openlinkerCallbackBaseUrl: CALLBACK_DEFAULT,
            },
          }),
        );
      });
    });

    it('preserves unknown config keys when structured inputs are edited', async () => {
      const connectionWithExtras = {
        ...sampleConnection,
        config: { baseUrl: 'https://example.com', customFlag: true, nested: { ok: 1 } },
      };
      const updateFn = vi.fn().mockResolvedValue(connectionWithExtras);
      const apiClient = createMockApiClient({ connections: { update: updateFn } });
      renderAsAdmin(<EditConnectionForm connection={connectionWithExtras} />, { apiClient });

      fireEvent.change(screen.getByLabelText('Shop URL'), {
        target: { value: 'https://rotated.example.com' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => {
        expect(updateFn).toHaveBeenCalledWith(
          sampleConnection.id,
          expect.objectContaining({
            config: {
              baseUrl: 'https://rotated.example.com',
              customFlag: true,
              nested: { ok: 1 },
              openlinkerCallbackBaseUrl: CALLBACK_DEFAULT,
            },
          }),
        );
      });
    });

    it('locks the structured inputs and surfaces a warning when raw JSON is invalid', () => {
      renderAsAdmin(<EditConnectionForm connection={sampleConnection} />);
      fireEvent.click(screen.getByRole('button', { name: 'Show raw config JSON' }));

      fireEvent.change(screen.getByLabelText('Config JSON'), {
        target: { value: '{ not: valid json' },
      });

      expect(screen.getByText('Raw JSON is invalid')).toBeInTheDocument();
      expect(screen.getByLabelText('Shop URL')).toBeDisabled();
      expect(screen.getByLabelText('Storefront URL (optional)')).toBeDisabled();
      expect(screen.getByLabelText('Shop ID (optional)')).toBeDisabled();
    });
  });

  describe('marketplace branch — Product catalog connection picker', () => {
    it('renders the catalog picker for an Allegro connection and hides it for PrestaShop', async () => {
      const apiClient = apiClientWithCandidates([candidatePrestashop]);
      const { rerender } = renderAsAdmin(
        <EditConnectionForm connection={allegroConnection} />,
        { apiClient },
      );

      expect(await screen.findByLabelText('Product catalog connection')).toBeInTheDocument();
      expect(screen.queryByLabelText('Shop URL')).toBeNull();

      rerender(<EditConnectionForm connection={sampleConnection} />);
      expect(screen.queryByLabelText('Product catalog connection')).toBeNull();
      expect(screen.getByLabelText('Shop URL')).toBeInTheDocument();
    });

    it('auto-selects the only ProductMaster candidate when config has no stored value', async () => {
      const apiClient = apiClientWithCandidates([candidatePrestashop]);
      renderAsAdmin(<EditConnectionForm connection={allegroConnection} />, { apiClient });

      const picker = await screen.findByLabelText<HTMLSelectElement>(
        'Product catalog connection',
      );
      await waitFor(() => {
        expect(picker.value).toBe(candidatePrestashop.id);
      });
    });

    it('does NOT auto-select when config has an explicit "" opt-out', async () => {
      const apiClient = apiClientWithCandidates([candidatePrestashop]);
      const optedOut: Connection = {
        ...allegroConnection,
        config: { environment: 'sandbox', masterCatalogConnectionId: '' },
      };
      renderAsAdmin(<EditConnectionForm connection={optedOut} />, { apiClient });

      const picker = await screen.findByLabelText<HTMLSelectElement>(
        'Product catalog connection',
      );
      // Give the auto-select effect a chance to fire if it incorrectly would.
      await waitFor(() => {
        expect(picker).toBeInTheDocument();
      });
      expect(picker.value).toBe('');
    });

    it('does NOT auto-select when 2+ ProductMaster candidates exist', async () => {
      const apiClient = apiClientWithCandidates([candidatePrestashop, secondPrestashop]);
      renderAsAdmin(<EditConnectionForm connection={allegroConnection} />, { apiClient });

      const picker = await screen.findByLabelText<HTMLSelectElement>(
        'Product catalog connection',
      );
      // Both candidates should be rendered as options, but none pre-selected.
      await waitFor(() => {
        expect(picker.querySelectorAll('option').length).toBeGreaterThanOrEqual(3); // None + 2 candidates
      });
      expect(picker.value).toBe('');
    });

    it('auto-select runs at most once: operator clearing after auto-fill stays cleared', async () => {
      // Realistic operator-override path — the Select is disabled during
      // `isLoading`, so interaction before candidates resolve isn't physically
      // possible. The guard we care about is: after auto-select fires once, the
      // operator can pick "None" (matching the default) and the effect must NOT
      // re-fire. This exercises both the run-once ref AND the operator-touched
      // ref, since RHF's `dirtyFields` would clear once value == default.
      const apiClient = apiClientWithCandidates([candidatePrestashop]);
      renderAsAdmin(<EditConnectionForm connection={allegroConnection} />, { apiClient });

      const picker = await screen.findByLabelText<HTMLSelectElement>(
        'Product catalog connection',
      );
      // Wait for the auto-fill to land.
      await waitFor(() => {
        expect(picker.value).toBe(candidatePrestashop.id);
      });
      // Operator clears the selection.
      fireEvent.change(picker, { target: { value: '' } });
      await waitFor(() => {
        expect(picker.value).toBe('');
      });
      // Give any trailing effects a render cycle.
      await new Promise((resolve) => setTimeout(resolve, 20));
      // Auto-select MUST NOT re-fire.
      expect(picker.value).toBe('');
    });

    it('auto-select does not flip form dirty state (Save changes submits unchanged config)', async () => {
      const updateFn = vi.fn().mockResolvedValue(allegroConnection);
      const apiClient = apiClientWithCandidates([candidatePrestashop], {
        connections: { update: updateFn, getById: vi.fn().mockResolvedValue(allegroConnection) },
      });
      renderAsAdmin(<EditConnectionForm connection={allegroConnection} />, { apiClient });

      const picker = await screen.findByLabelText<HTMLSelectElement>(
        'Product catalog connection',
      );
      await waitFor(() => {
        expect(picker.value).toBe(candidatePrestashop.id);
      });

      // The Save button stays enabled (not gated on dirty), and the submit handler
      // fires with the auto-filled value — proving the form committed the value
      // WITHOUT relying on dirty state being flipped.
      const saveButton = screen.getByRole('button', { name: 'Save changes' });
      expect(saveButton).not.toBeDisabled();
      fireEvent.click(saveButton);

      await waitFor(() => {
        expect(updateFn).toHaveBeenCalled();
      });
      const [, payload] = updateFn.mock.calls[0] as [string, { config: Record<string, unknown> }];
      expect(payload.config).toEqual({
        environment: 'sandbox',
        masterCatalogConnectionId: candidatePrestashop.id,
      });
    });

    it('renders a stale-pointer error when config references a missing ProductMaster', async () => {
      const apiClient = apiClientWithCandidates([]); // No candidates — stored UUID is stale.
      const staleId = '00000000-0000-4000-8000-000000000000';
      const stale: Connection = {
        ...allegroConnection,
        config: { environment: 'sandbox', masterCatalogConnectionId: staleId },
      };
      renderAsAdmin(<EditConnectionForm connection={stale} />, { apiClient });

      expect(await screen.findByText('Linked catalog is missing')).toBeInTheDocument();
      const picker = await screen.findByLabelText<HTMLSelectElement>(
        'Product catalog connection',
      );
      const missingOption = picker.querySelector(`option[value="${staleId}"]`);
      expect(missingOption).not.toBeNull();
      expect(missingOption?.hasAttribute('disabled')).toBe(true);
    });

    it('locks the Select when raw JSON is unparseable', async () => {
      const apiClient = apiClientWithCandidates([candidatePrestashop]);
      renderAsAdmin(<EditConnectionForm connection={allegroConnection} />, { apiClient });

      const picker = await screen.findByLabelText<HTMLSelectElement>(
        'Product catalog connection',
      );
      await waitFor(() => {
        expect(picker.value).toBe(candidatePrestashop.id);
      });

      fireEvent.click(screen.getByRole('button', { name: 'Show raw config JSON' }));
      fireEvent.change(screen.getByLabelText('Config JSON'), {
        target: { value: '{ not: valid json' },
      });

      expect(screen.getByText('Raw JSON is invalid')).toBeInTheDocument();
      expect(picker).toBeDisabled();
    });

    it('submits the picked value and preserves other config keys', async () => {
      const updateFn = vi.fn().mockResolvedValue(allegroConnection);
      const apiClient = apiClientWithCandidates([candidatePrestashop, secondPrestashop], {
        connections: { update: updateFn, getById: vi.fn().mockResolvedValue(allegroConnection) },
      });
      renderAsAdmin(<EditConnectionForm connection={allegroConnection} />, { apiClient });

      const picker = await screen.findByLabelText<HTMLSelectElement>(
        'Product catalog connection',
      );
      await waitFor(() => {
        expect(picker.querySelectorAll('option').length).toBeGreaterThanOrEqual(3);
      });
      fireEvent.change(picker, { target: { value: secondPrestashop.id } });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => {
        expect(updateFn).toHaveBeenCalledWith(
          allegroConnection.id,
          expect.objectContaining({
            config: {
              environment: 'sandbox',
              masterCatalogConnectionId: secondPrestashop.id,
            },
          }),
        );
      });
    });

    it('persists "" when the operator picks None (preserves explicit opt-out, does not delete the key)', async () => {
      const updateFn = vi.fn().mockResolvedValue(allegroConnection);
      const linked: Connection = {
        ...allegroConnection,
        config: { environment: 'sandbox', masterCatalogConnectionId: candidatePrestashop.id },
      };
      const apiClient = apiClientWithCandidates([candidatePrestashop, secondPrestashop], {
        connections: { update: updateFn, getById: vi.fn().mockResolvedValue(linked) },
      });
      renderAsAdmin(<EditConnectionForm connection={linked} />, { apiClient });

      const picker = await screen.findByLabelText<HTMLSelectElement>(
        'Product catalog connection',
      );
      // Wait for candidates to render so the None option can actually be picked
      // against a controlled select whose DOM value is the stored UUID.
      await waitFor(() => {
        expect(picker.querySelectorAll('option').length).toBeGreaterThanOrEqual(3);
      });
      fireEvent.change(picker, { target: { value: '' } });
      await waitFor(() => {
        expect(picker.value).toBe('');
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => {
        expect(updateFn).toHaveBeenCalled();
      });
      const [, payload] = updateFn.mock.calls[0] as [string, { config: Record<string, unknown> }];
      expect(payload.config).toEqual({
        environment: 'sandbox',
        masterCatalogConnectionId: '',
      });
    });
  });

  describe('settings contents (#4133)', () => {
    const stubPlugin = (
      sectionTitle: string | undefined,
      Section: () => ReactElement | null,
    ): OpenLinkerPlugin => ({
      id: 'stub',
      platformType: 'prestashop',
      platform: {
        displayName: 'Stub',
        sectionTitle,
        StructuredConfigSection: Section,
      } as OpenLinkerPlugin['platform'],
    });

    it('lists one generic "Platform settings" entry for a plugin without sectionTitle', () => {
      renderWithProviders(<EditConnectionForm connection={sampleConnection} />, {
        plugins: [stubPlugin(undefined, () => <p>stub fields</p>)],
      });

      expect(screen.getByRole('button', { name: 'Platform settings' })).toBeInTheDocument();
    });

    it('lists the plugin sectionTitle when it declares one', () => {
      renderWithProviders(<EditConnectionForm connection={sampleConnection} />, {
        plugins: [stubPlugin('Stub shop', () => <p>stub fields</p>)],
      });

      expect(screen.getByRole('button', { name: 'Stub shop' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Platform settings' })).not.toBeInTheDocument();
    });

    it('leaves a slot that renders nothing out of the contents', () => {
      renderWithProviders(<EditConnectionForm connection={sampleConnection} />, {
        plugins: [stubPlugin('Stub shop', () => null)],
      });

      expect(screen.queryByRole('button', { name: 'Stub shop' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'General' })).toBeInTheDocument();
    });
  });

  describe('demo read-only viewer (#1615)', () => {
    const viewerAdapter = createAuthenticatedSessionAdapter({
      id: 'u2',
      username: 'viewer',
      email: null,
      role: 'viewer',
      permissions: ['connections:read'],
    });

    it('opens with editable inputs but disables the final submit', async () => {
      mockDemoMode = true;
      renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, {
        sessionAdapter: viewerAdapter,
      });

      const nameInput = await screen.findByDisplayValue(sampleConnection.name);
      expect(nameInput).not.toBeDisabled();
      fireEvent.change(nameInput, { target: { value: 'Should not persist' } });
      expect(nameInput).toHaveValue('Should not persist');

      const submit = await screen.findByRole('button', { name: 'Save changes' });
      expect(submit).toBeDisabled();
    });

    it('keeps the submit enabled for an admin session even in demo mode', async () => {
      mockDemoMode = true;
      // Default authenticated adapter holds connections:write, so canWrite wins
      // over demo read-only — the affordance stays enabled for a real admin.
      renderAsAdmin(<EditConnectionForm connection={sampleConnection} />, {
        sessionAdapter: createAuthenticatedSessionAdapter(),
      });

      // The submit starts disabled (session pending -> canWrite false -> demo
      // read-only) and flips to enabled once the async session hydrates and
      // canWrite becomes true. Wait for that transition rather than asserting
      // synchronously against the pending-session frame.
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Save changes' })).not.toBeDisabled(),
      );
    });
  });
});
