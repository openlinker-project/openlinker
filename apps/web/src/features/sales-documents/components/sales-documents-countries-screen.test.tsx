/**
 * SalesDocumentsCountriesScreen tests (#4437)
 *
 * @module features/sales-documents/components
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { SalesDocumentMarketRow } from '../api/sales-document-markets.types';
import { RULE_ALLEGRO, RULE_COD_DRAFT, RULE_ERLI } from './per-channel-test-fixtures';
import { BIURO, KASA, SHOP, VIEWER } from './sales-documents-screens-test-fixtures';
import { SalesDocumentsCountriesScreen } from './sales-documents-countries-screen';

function market(
  over: Partial<SalesDocumentMarketRow> & { country: string }
): SalesDocumentMarketRow {
  return {
    orderCount: null,
    hasTemplate: false,
    ruleCount: 0,
    invoiceDefaultConnectionId: null,
    receiptDefaultConnectionId: null,
    acknowledgedNoDocumentAt: null,
    outcome: { kind: 'unresolved', reason: 'no-configuration-for-country' },
    ...over,
  };
}

const MARKETS = [
  market({ country: 'PL', orderCount: 41, ruleCount: 3, receiptDefaultConnectionId: 'kasa' }),
  // A draft-only country: `ruleCount` says 1, the row says no rules in force.
  market({ country: 'CZ', orderCount: 5, ruleCount: 1, receiptDefaultConnectionId: 'kasa' }),
  market({ country: 'DE', orderCount: 12 }),
  market({ country: 'SK', orderCount: 3 }),
  market({ country: '*', invoiceDefaultConnectionId: 'kasa' }),
];

function api(
  options: { markets?: SalesDocumentMarketRow[]; failMarkets?: boolean; pending?: boolean } = {}
): ReturnType<typeof createMockApiClient> {
  return createMockApiClient({
    connections: { list: vi.fn().mockResolvedValue([SHOP, BIURO, KASA]) },
    salesDocumentRules: {
      listMarkets: options.pending
        ? vi.fn(() => new Promise<never>(() => undefined))
        : options.failMarkets
          ? vi.fn().mockRejectedValue(new Error('boom'))
          : vi.fn().mockResolvedValue({
              windowDays: 30,
              since: '2026-11-07T00:00:00.000Z',
              markets: options.markets ?? MARKETS,
            }),
      listRules: vi
        .fn()
        .mockImplementation((country: string) =>
          Promise.resolve(
            country === 'PL'
              ? [RULE_ALLEGRO, RULE_ERLI, RULE_COD_DRAFT]
              : country === 'CZ'
                ? [{ ...RULE_COD_DRAFT, id: 'cz1', country: 'CZ' }]
                : []
          )
        ),
      listCountryDefaults: vi
        .fn()
        .mockImplementation((country: string) =>
          Promise.resolve(
            country === '*'
              ? [{ id: 'd1', country: '*', documentKind: 'invoice', connectionId: 'kasa' }]
              : []
          )
        ),
    },
  });
}

function Market(): ReactElement {
  const location = useLocation();
  return <p>market {location.search}</p>;
}

function render(apiClient = api(), viewer = false): void {
  renderWithProviders(
    <Routes>
      <Route path="/" element={<SalesDocumentsCountriesScreen />} />
      <Route path="/settings/sales-documents" element={<Market />} />
    </Routes>,
    {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(viewer ? VIEWER : undefined),
    }
  );
}

describe('SalesDocumentsCountriesScreen', () => {
  afterEach(cleanup);

  it('should show a loading state when the markets are still loading', () => {
    render(api({ pending: true }));
    expect(screen.getByText(/Loading the rules/)).toBeTruthy();
  });

  it('should animate the page in like every per-channel screen', () => {
    render();
    expect(document.querySelector('.sd-view > main.sd-page')).not.toBeNull();
  });

  it('should show an error state when the markets fail to load, and retry them', async () => {
    const apiClient = api({ failMarkets: true });
    render(apiClient);
    expect(await screen.findByText('Sales documents could not be loaded')).toBeTruthy();
    const calls = vi.mocked(apiClient.salesDocumentRules.listMarkets).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(vi.mocked(apiClient.salesDocumentRules.listMarkets).mock.calls.length).toBe(calls + 1)
    );
  });

  it('should list configured countries by order count with their rules and default', async () => {
    render();
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('button', { name: /open rules/ });
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
      'Poland: open rules',
      'Czechia: open rules',
    ]);
    // PL holds two active rules and a draft; CZ only a draft.
    expect(await within(rows[0]).findByText('2 rules')).toBeTruthy();
    expect(await within(rows[1]).findByText('no rules')).toBeTruthy();
    expect(within(rows[0]).getByText('Kasa sklep')).toBeTruthy();
  });

  it('should list countries without settings with their order total and the rest-of-world document', async () => {
    render();
    expect(await screen.findByText('Countries without settings')).toBeTruthy();
    expect(screen.getByText(/15 orders came from these countries/)).toBeTruthy();
    expect(screen.getAllByText('like the rest of the world')).toHaveLength(2);
  });

  it('should hide the countries-without-settings card when every country with orders is set', async () => {
    render(api({ markets: MARKETS.filter((m) => m.country !== 'DE' && m.country !== 'SK') }));
    await screen.findByRole('table');
    expect(screen.queryByText('Countries without settings')).toBeNull();
  });

  it('should open the country market page from a row', async () => {
    render();
    fireEvent.click(await screen.findByRole('button', { name: 'Czechia: open rules' }));
    await waitFor(() => expect(screen.getByText('market ?country=CZ')).toBeTruthy());
  });

  it('should offer the add-country picker and change controls only to a writer', async () => {
    render();
    expect(await screen.findByRole('button', { name: 'Add country' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy();
  });

  it('should hide the add-country picker and default edit from a read-only role', async () => {
    render(api(), true);
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: 'Add country' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
  });
});
