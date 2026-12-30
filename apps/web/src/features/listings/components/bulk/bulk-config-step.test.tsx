/**
 * BulkConfigStep tests (#792 PR 3)
 *
 * The Config step builds the batch-wide `BulkWizardConfig` - connection,
 * delivery policy, currency, and the pricing/stock policy objects - and gates
 * "Proceed" on per-mode validation. The AI-generation toggle is gated on the
 * `listings:write` permission via the `useWriteAccess` + `ReadOnlyLock`
 * pattern (#1668): visible-but-disabled for a demo viewer, hidden for a
 * genuinely unauthorized non-demo session, enabled for anyone holding
 * `listings:write` (admin + operator) regardless of demo mode.
 */
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createAuthenticatedSessionAdapter,
  renderWithProviders,
  createMockApiClient,
} from '../../../../test/test-utils';
import { BulkConfigStep } from './bulk-config-step';
import type { BulkWizardConfig } from './bulk-wizard.types';
import type { Connection } from '../../../connections';
import type { SessionUser } from '../../../../shared/auth/session.types';
import { demoReadOnlyActionMessage } from '../../../../shared/config/demo-mode';

// These tests cover the AI surfaces as they render once the assistant launches;
// the withheld default has its own cases (#4549).
beforeEach(() => {
  vi.stubEnv('VITE_OL_AI_UI_ENABLED', 'true');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const viewerUser: SessionUser = {
  id: 'user_viewer',
  username: 'viewer',
  email: 'viewer@example.com',
  role: 'viewer',
  permissions: [
    'connections:read',
    'sync:read',
    'integrations:read',
    'adapters:read',
    'orders:read',
    'products:read',
    'inventory:read',
    'listings:read',
  ],
};

function makeConnectionClient() {
  const connection = {
    id: 'conn-1',
    name: 'My Allegro',
    status: 'active',
    platformType: 'allegro',
    supportedCapabilities: ['OfferManager', 'OfferCreator'],
    enabledCapabilities: ['OfferManager'],
    // A publish destination without this fails 100% of its records
    // (`MASTER_CATALOG_NOT_CONFIGURED`), so the wizard blocks Proceed (#1934/F4).
    config: { masterCatalogConnectionId: 'conn-master' },
  } as unknown as Connection;
  return createMockApiClient({
    connections: { list: vi.fn().mockResolvedValue([connection]) },
    listings: {
      getSellerPolicies: vi.fn().mockResolvedValue({
        deliveryPolicies: [{ id: 'dp1', name: 'Courier 24h' }],
      }),
    },
  });
}

async function renderAndSelectPolicy() {
  const onProceed = vi.fn<(c: BulkWizardConfig) => void>();
  renderWithProviders(
    <BulkConfigStep initial={{}} onProceed={onProceed} onCancel={() => undefined} />,
    { apiClient: makeConnectionClient(), sessionAdapter: createAuthenticatedSessionAdapter() },
  );
  // Wait for the delivery option to render - that only happens after a 3-hop
  // async chain: connections query → auto-select effect → seller-policies query
  // resolves (the select renders empty before then, since a disabled query
  // isn't "loading"). The generous timeout rides out a starved event loop under
  // heavy parallel CI load, where the default 1000ms can lapse mid-chain.
  await screen.findByRole('option', { name: 'Courier 24h' }, { timeout: 5000 });
  fireEvent.change(screen.getByRole('combobox', { name: 'Shipping rate package' }), {
    target: { value: 'dp1' },
  });
  return { onProceed };
}

async function clickProceed(): Promise<void> {
  const proceed = screen.getByRole('button', { name: /Proceed/ });
  await waitFor(() => { expect(proceed).toBeEnabled(); }, { timeout: 5000 });
  fireEvent.click(proceed);
}

describe('BulkConfigStep', () => {
  // #1934/F4 - a destination with no master catalogue cannot read the product
  // data its offers need, so the builder throws `MASTER_CATALOG_NOT_CONFIGURED`
  // for EVERY record. Nothing in the wizard used to read this: the operator got
  // an all-green Review and a batch in which 100% of children failed.
  it('blocks Proceed and explains when the destination has no master catalogue', async () => {
    const connection = {
      id: 'conn-1',
      name: 'My Allegro',
      status: 'active',
      platformType: 'allegro',
      supportedCapabilities: ['OfferManager', 'OfferCreator'],
      enabledCapabilities: ['OfferManager'],
      config: {},
    } as unknown as Connection;
    renderWithProviders(
      <BulkConfigStep initial={{}} onProceed={vi.fn()} onCancel={() => undefined} />,
      {
        apiClient: createMockApiClient({
          connections: { list: vi.fn().mockResolvedValue([connection]) },
          listings: {
            getSellerPolicies: vi.fn().mockResolvedValue({
              deliveryPolicies: [{ id: 'dp1', name: 'Courier 24h' }],
            }),
          },
        }),
        sessionAdapter: createAuthenticatedSessionAdapter(),
      },
    );

    expect(await screen.findByText(/no master catalogue set/i, {}, { timeout: 5000 })).toBeVisible();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Proceed/ })).toBeDisabled();
    });
    expect(screen.getByTestId('bulk-config-blocked-reason')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Proceed/ })).toHaveAttribute(
      'aria-describedby',
      'bulk-config-blocked-reason',
    );
  }, 15000);

  it('names the missing channel setting beside a disabled Proceed', async () => {
    renderWithProviders(
      <BulkConfigStep initial={{}} onProceed={vi.fn()} onCancel={() => undefined} />,
      { apiClient: makeConnectionClient(), sessionAdapter: createAuthenticatedSessionAdapter() },
    );
    await screen.findByRole('option', { name: 'Courier 24h' }, { timeout: 5000 });
    expect(screen.getByRole('button', { name: /Proceed/ })).toBeDisabled();
    expect(screen.getByTestId('bulk-config-blocked-reason')).toHaveTextContent(/channel settings/i);
  }, 15000);

  it('proceeds with use-master pricing/stock by default', async () => {
    const { onProceed } = await renderAndSelectPolicy();

    await clickProceed();

    expect(onProceed).toHaveBeenCalledTimes(1);
    expect(onProceed.mock.calls[0][0]).toEqual({
      connectionId: 'conn-1',
      // #1096 - delivery policy now lives under the generic platformParams slot,
      // written by Allegro's contributed bulk-config section.
      platformParams: { deliveryPolicyId: 'dp1' },
      currency: 'PLN',
      pricingPolicy: { mode: 'use-master' },
      stockPolicy: { mode: 'use-master' },
      publishImmediately: true,
      generateDescription: false,
    });
  }, 15000);

  it('builds markup + cap policy objects from the selected modes and values', async () => {
    const { onProceed } = await renderAndSelectPolicy();

    fireEvent.click(screen.getByRole('radio', { name: /Markup on master price/ }));
    fireEvent.change(screen.getByLabelText('Markup %'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('radio', { name: /Cap master stock/ }));
    fireEvent.change(screen.getByLabelText('Cap at'), { target: { value: '8' } });

    await clickProceed();

    expect(onProceed).toHaveBeenCalledTimes(1);
    expect(onProceed.mock.calls[0][0]).toMatchObject({
      pricingPolicy: { mode: 'markup', percent: 15 },
      stockPolicy: { mode: 'cap', value: 8 },
    });
  }, 15000);

  it('disables Proceed when the markup percent is out of range', async () => {
    await renderAndSelectPolicy();

    fireEvent.click(screen.getByRole('radio', { name: /Markup on master price/ }));
    fireEvent.change(screen.getByLabelText('Markup %'), { target: { value: '999' } });

    expect(screen.getByRole('button', { name: /Proceed/ })).toBeDisabled();
  }, 15000);

  describe('marketplace with no registered bulkOfferConfigSection (#1838 fix - fallback regression)', () => {
    function makeUnknownMarketplaceClient() {
      const unknownMarketplace = {
        id: 'conn-unknown',
        name: 'My Unknown Marketplace',
        status: 'active',
        platformType: 'some-future-marketplace',
        supportedCapabilities: ['OfferManager', 'OfferCreator'],
        enabledCapabilities: ['OfferManager'],
        config: { masterCatalogConnectionId: 'conn-master' },
      } as unknown as Connection;
      return createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([unknownMarketplace]) },
      });
    }

    it('does not permanently block Proceed when the platform has no registered config section', async () => {
      renderWithProviders(
        <BulkConfigStep initial={{}} onProceed={vi.fn()} onCancel={() => undefined} />,
        { apiClient: makeUnknownMarketplaceClient(), sessionAdapter: createAuthenticatedSessionAdapter() },
      );

      await screen.findByText(/isn't configured for this marketplace yet/i);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Proceed/ })).toBeEnabled();
      });
    });
  });

  describe('shop destination branch (#1829)', () => {
    function makeShopClient() {
      const shop = {
        id: 'conn-shop',
        name: 'My Shop',
        status: 'active',
        platformType: 'woocommerce',
        supportedCapabilities: ['ProductPublisher'],
        enabledCapabilities: ['ProductPublisher'],
        config: { masterCatalogConnectionId: 'conn-master' },
      } as unknown as Connection;
      return createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([shop]) },
      });
    }

    it('lets a shop connection Proceed without a per-platform section and emits config', async () => {
      const onProceed = vi.fn<(c: BulkWizardConfig) => void>();
      renderWithProviders(
        <BulkConfigStep initial={{}} onProceed={onProceed} onCancel={() => undefined} />,
        { apiClient: makeShopClient(), sessionAdapter: createAuthenticatedSessionAdapter() },
      );

      // Shop callout replaces the marketplace per-platform section.
      await screen.findByText(/Publishing to an online shop/i);

      await clickProceed();

      expect(onProceed).toHaveBeenCalledTimes(1);
      expect(onProceed.mock.calls[0][0]).toMatchObject({
        connectionId: 'conn-shop',
        platformParams: {},
        pricingPolicy: { mode: 'use-master' },
        stockPolicy: { mode: 'use-master' },
      });
    }, 15000);

    it('reports the auto-selected connection up via onConnectionChange', async () => {
      const onConnectionChange = vi.fn<(id: string) => void>();
      renderWithProviders(
        <BulkConfigStep
          initial={{}}
          onProceed={vi.fn()}
          onCancel={() => undefined}
          onConnectionChange={onConnectionChange}
        />,
        { apiClient: makeShopClient(), sessionAdapter: createAuthenticatedSessionAdapter() },
      );

      await waitFor(() => {
        expect(onConnectionChange).toHaveBeenCalledWith('conn-shop');
      });
    }, 15000);
  });

  describe('destination rail (#1838 - shared PublishDestinationRail, not a plain Select)', () => {
    function makeMultiConnectionClient() {
      const marketplace = {
        id: 'conn-1',
        name: 'My Allegro',
        status: 'active',
        platformType: 'allegro',
        supportedCapabilities: ['OfferManager', 'OfferCreator'],
        enabledCapabilities: ['OfferManager'],
        config: { masterCatalogConnectionId: 'conn-master' },
      } as unknown as Connection;
      const shop = {
        id: 'conn-shop',
        name: 'My Shop',
        status: 'active',
        platformType: 'woocommerce',
        supportedCapabilities: ['ProductPublisher'],
        enabledCapabilities: ['ProductPublisher'],
        config: { masterCatalogConnectionId: 'conn-master' },
      } as unknown as Connection;
      return createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([marketplace, shop]) },
        listings: {
          getSellerPolicies: vi.fn().mockResolvedValue({
            deliveryPolicies: [{ id: 'dp1', name: 'Courier 24h' }],
          }),
        },
      });
    }

    it('renders the grouped destination rail instead of a plain select', async () => {
      renderWithProviders(
        <BulkConfigStep initial={{}} onProceed={vi.fn()} onCancel={() => undefined} />,
        { apiClient: makeMultiConnectionClient(), sessionAdapter: createAuthenticatedSessionAdapter() },
      );

      expect(await screen.findByRole('radiogroup')).toBeInTheDocument();
      expect(screen.getByText('Marketplaces')).toBeInTheDocument();
      expect(screen.getByText('Online shops')).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /My Allegro/ })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /My Shop/ })).toBeInTheDocument();
    });

    it('fires onConnectionChange when a destination is selected via the rail', async () => {
      const onConnectionChange = vi.fn<(id: string) => void>();
      renderWithProviders(
        <BulkConfigStep
          initial={{}}
          onProceed={vi.fn()}
          onCancel={() => undefined}
          onConnectionChange={onConnectionChange}
        />,
        { apiClient: makeMultiConnectionClient(), sessionAdapter: createAuthenticatedSessionAdapter() },
      );

      fireEvent.click(await screen.findByRole('radio', { name: /My Shop/ }));

      await waitFor(() => {
        expect(onConnectionChange).toHaveBeenCalledWith('conn-shop');
      });
    });
  });

  describe('AI-generation toggle permission gating (listings:write, useWriteAccess + ReadOnlyLock, #1668)', () => {
    it('hides the toggle for an admin while the AI UI is withheld (#4549)', async () => {
      vi.stubEnv('VITE_OL_AI_UI_ENABLED', '');
      renderWithProviders(
        <BulkConfigStep
          initial={{ generateDescription: true }}
          onProceed={vi.fn()}
          onCancel={() => undefined}
        />,
        { apiClient: makeConnectionClient(), sessionAdapter: createAuthenticatedSessionAdapter() },
      );

      await screen.findByText('Configure batch');
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(
        screen.queryByRole('checkbox', { name: /Generate AI descriptions by default/ }),
      ).not.toBeInTheDocument();
    }, 15000);

    it('hides the toggle entirely for a genuinely unauthorized non-demo session (viewer)', async () => {
      renderWithProviders(
        <BulkConfigStep
          initial={{ generateDescription: true }}
          onProceed={vi.fn()}
          onCancel={() => undefined}
        />,
        {
          apiClient: makeConnectionClient(),
          sessionAdapter: createAuthenticatedSessionAdapter(viewerUser),
        },
      );

      await screen.findByText('Configure batch');
      await waitFor(() => {
        expect(
          screen.queryByRole('checkbox', { name: /Generate AI descriptions by default/ }),
        ).not.toBeInTheDocument();
      });
    }, 15000);

    it('renders the toggle visible-but-disabled with the demo read-only tooltip for a demo viewer', async () => {
      const apiClient = createMockApiClient({
        system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
        connections: { list: vi.fn().mockResolvedValue([
          {
            id: 'conn-1',
            name: 'My Allegro',
            status: 'active',
            platformType: 'allegro',
            supportedCapabilities: ['OfferManager', 'OfferCreator'],
            enabledCapabilities: ['OfferManager'],
            config: { masterCatalogConnectionId: 'conn-master' },
          } as unknown as Connection,
        ]) },
        listings: {
          getSellerPolicies: vi
            .fn()
            .mockResolvedValue({ deliveryPolicies: [{ id: 'dp1', name: 'Courier 24h' }] }),
        },
      });
      renderWithProviders(
        <BulkConfigStep
          initial={{ generateDescription: true }}
          onProceed={vi.fn()}
          onCancel={() => undefined}
        />,
        { apiClient, sessionAdapter: createAuthenticatedSessionAdapter(viewerUser) },
      );

      const toggle = await screen.findByRole('checkbox', {
        name: /Generate AI descriptions by default/,
      });
      await waitFor(() => { expect(toggle).toBeDisabled(); }, { timeout: 5000 });
      // Forced off even though `initial.generateDescription` was true.
      expect(toggle).not.toBeChecked();

      const user = userEvent.setup();
      await user.hover(toggle.closest('.read-only-lock') as HTMLElement);
      const tooltip = await screen.findByRole('tooltip');
      expect(tooltip).toHaveTextContent(demoReadOnlyActionMessage());
    }, 15000);

    it('keeps the toggle enabled for an operator session even when the deployment is in demo mode', async () => {
      const apiClient = createMockApiClient({
        system: { getConfig: vi.fn().mockResolvedValue({ demoMode: true }) },
        connections: {
          list: vi.fn().mockResolvedValue([
            {
              id: 'conn-1',
              name: 'My Allegro',
              status: 'active',
              platformType: 'allegro',
              supportedCapabilities: ['OfferManager', 'OfferCreator'],
              enabledCapabilities: ['OfferManager'],
              config: { masterCatalogConnectionId: 'conn-master' },
            } as unknown as Connection,
          ]),
        },
        listings: {
          getSellerPolicies: vi
            .fn()
            .mockResolvedValue({ deliveryPolicies: [{ id: 'dp1', name: 'Courier 24h' }] }),
        },
      });
      renderWithProviders(
        <BulkConfigStep initial={{}} onProceed={vi.fn()} onCancel={() => undefined} />,
        { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
      );

      const toggle = await screen.findByRole('checkbox', {
        name: /Generate AI descriptions by default/,
      });
      await waitFor(() => { expect(toggle).toBeEnabled(); }, { timeout: 5000 });
    }, 15000);
  });
});
