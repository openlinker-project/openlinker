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
  market({ country: 'PL', orderCount: 41, ruleCount: 3, receiptDefaultConnectionId: 'kasa', lastRowMode: 'document' }),
  // A draft-only country: `ruleCount` says 1, the row says no rules in force.
  market({ country: 'CZ', orderCount: 5, ruleCount: 1, lastRowMode: 'hold' }),
  market({ country: 'DE', orderCount: 12, waitingCount: 4, lastRowMode: 'inherit' }),
  market({ country: 'SK', orderCount: 3 }),
  market({ country: 'AT', orderCount: 2, lastRowMode: 'inherit' }),
  market({ country: '*', invoiceDefaultConnectionId: 'kasa', lastRowMode: 'document' }),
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
      previewRuleSet: vi.fn().mockResolvedValue({
        total: 4,
        capped: false,
        outcomes: [{ outcome: 'held', documentKind: null, reason: 'country-set-to-hold', count: 4, sample: [] }],
      }),
      upsertCountryDefault: vi.fn().mockResolvedValue({ id: 'd1', country: '*', mode: 'hold', documentKind: null, connectionId: null }),
      listCountryDefaults: vi
        .fn()
        .mockImplementation((country: string) =>
          Promise.resolve(
            country === '*'
              ? [{ id: 'd1', country: '*', mode: 'document', documentKind: 'invoice', connectionId: 'kasa' }]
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
    expect(document.querySelector('.sd-view > div.sd-page')).not.toBeNull();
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

  it('should list configured countries by order count with their rules and their last row', async () => {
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
    expect(within(rows[1]).getByText('Hold')).toBeTruthy();
  });

  it('should list countries without settings with their order total and no value of their own', async () => {
    render();
    expect(await screen.findByText("These countries get the other countries' document")).toBeTruthy();
    expect(screen.getByText(/In 30 days 17 orders came from them/)).toBeTruthy();
    const plain = document.querySelectorAll('.sd-krow--plain');
    expect(plain).toHaveLength(3);
  });

  it('should set "Other countries" only here, and hold it with the count of orders it would stop', async () => {
    const apiClient = api();
    render(apiClient);
    const world = (await screen.findByText('Other countries')).closest('.sd-fb') as HTMLElement;
    fireEvent.click(within(world).getByRole('button', { name: 'Change' }));
    expect(within(world).queryByRole('radio', { name: 'Like the other countries' })).toBeNull();
    fireEvent.click(within(world).getByRole('radio', { name: 'Hold' }));
    expect(await within(world).findByText('4 orders will stop without a document.')).toBeTruthy();
    fireEvent.click(within(world).getByRole('button', { name: 'Hold 4 orders' }));
    await waitFor(() =>
      expect(apiClient.salesDocumentRules.upsertCountryDefault).toHaveBeenCalledWith({ country: '*', mode: 'hold' })
    );
  });

  it('should hide the countries-without-settings card when every country with orders is set', async () => {
    render(api({ markets: MARKETS.filter((m) => !['DE', 'SK', 'AT'].includes(m.country)) }));
    await screen.findByRole('table');
    expect(screen.queryByText("These countries get the other countries' document")).toBeNull();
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
    expect(screen.getByRole('button', { name: 'Change' })).toBeDisabled();
  });
});
