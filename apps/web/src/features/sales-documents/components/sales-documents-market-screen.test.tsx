/**
 * SalesDocumentsMarketScreen tests (#4437)
 *
 * Every state of the mockup's #rynek and #kanal: loading, error, empty with the starter template,
 * drafts and collisions, enable refused by the server, disable, delete with its confirm, a 3PL's
 * hundred channels, and the read-only roles.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../shared/api/api-error';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { Connection } from '../../connections';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import type {
  SalesDocumentCountryDefault,
  SalesDocumentStarterTemplate,
} from '../api/sales-document-rules.types';
import { decodePickedExample } from '../lib/rule-sample';
import { SalesDocumentsMarketScreen } from './sales-documents-market-screen';
import {
  AFTER_RULES,
  CONNECTIONS,
  KASA,
  PL_DEFAULT,
  RULE_ALLEGRO,
  RULE_COD_DRAFT,
  TAX_YES,
  WORLD_DEFAULT,
  channelCond,
  makeRule,
  sessionAs,
} from './per-channel-test-fixtures';

function CheckProbe(): React.ReactElement {
  const location = useLocation();
  return <p data-testid="check-search">check page {location.search}</p>;
}

interface Setup {
  rules?: SalesDocumentChannelRule[];
  connections?: Connection[];
  defaults?: SalesDocumentCountryDefault[];
  template?: SalesDocumentStarterTemplate | null;
  role?: 'admin' | 'operator' | 'viewer';
  route?: string;
  overrides?: Record<string, unknown>;
}

function setup({
  rules = AFTER_RULES,
  connections = CONNECTIONS,
  defaults = [PL_DEFAULT],
  template = null,
  role = 'admin',
  route = '/settings/sales-documents',
  overrides = {},
}: Setup = {}): { apiClient: ReturnType<typeof createMockApiClient> } {
  const apiClient = createMockApiClient({
    connections: { list: vi.fn().mockResolvedValue(connections) },
    salesDocumentRules: {
      listRules: vi.fn().mockResolvedValue(rules),
      listCountryDefaults: vi.fn((country: string) =>
        Promise.resolve(country === '*' ? [WORLD_DEFAULT] : defaults)
      ),
      getTemplate: vi.fn().mockResolvedValue(template),
      listMarkets: vi.fn().mockResolvedValue({
        windowDays: 30,
        since: '2026-11-01T00:00:00.000Z',
        markets: [
          {
            country: 'PL',
            orderCount: 40,
            hasTemplate: true,
            ruleCount: rules.length,
            invoiceDefaultConnectionId: null,
            receiptDefaultConnectionId: 'kasa',
            acknowledgedNoDocumentAt: null,
            outcome: { kind: 'route', documentKind: 'fiscal-receipt', connectionId: 'kasa' },
            waitingCount: 7,
          },
        ],
      }),
      ...overrides,
    },
  });
  renderWithProviders(
    <Routes>
      <Route
        path="/settings/sales-documents"
        element={<SalesDocumentsMarketScreen scope={null} />}
      />
      <Route
        path="/settings/sales-documents/channels/:connectionId"
        element={<SalesDocumentsMarketScreen scope="allegro" />}
      />
      <Route path="/settings/sales-documents/check" element={<CheckProbe />} />
    </Routes>,
    { apiClient, route, sessionAdapter: sessionAs(role) }
  );
  return { apiClient };
}

describe('SalesDocumentsMarketScreen', () => {
  it('should show a loading state until the rules arrive', async () => {
    setup({ overrides: { listRules: vi.fn(() => new Promise(() => undefined)) } });
    expect(
      await screen.findByText('Loading the rules, the default documents and the connections.')
    ).toBeInTheDocument();
  });

  it('should show an error state when the rules cannot be read', async () => {
    setup({ overrides: { listRules: vi.fn().mockRejectedValue(new Error('boom')) } });
    expect(await screen.findByText('Sales documents could not be loaded')).toBeInTheDocument();
  });

  it('should draw the matrix, the rules and the fallback ladder', async () => {
    setup();
    expect(await screen.findByRole('table', { name: 'What an order gets' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Sklep główny' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: /Rules/ })).toBeInTheDocument();
    expect(screen.getAllByText('Kasa sklep').length).toBeGreaterThan(0);
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('should offer the starter template while the country has no rules, and adopt it', async () => {
    const adoptTemplate = vi.fn().mockResolvedValue([]);
    const user = userEvent.setup();
    setup({
      rules: [],
      template: {
        country: 'PL',
        sourceLabel: 'ksef.podatki.gov.pl',
        sourceUrl: 'https://ksef.podatki.gov.pl/',
        disclaimer: '',
        rules: [
          {
            slot: 'tax-id-below-threshold',
            label: 'below',
            documentKind: 'fiscal-receipt',
            requiredCapability: 'Fiscalization',
            effectiveFrom: '2026-01-01',
            effectiveTo: null,
            usesBuyerHasTaxId: true,
          },
          {
            slot: 'tax-id-above-threshold',
            label: 'from',
            documentKind: 'invoice',
            requiredCapability: 'Invoicing',
            effectiveFrom: '2026-01-01',
            effectiveTo: null,
            usesBuyerHasTaxId: true,
          },
        ],
      },
      overrides: { adoptTemplate },
    });
    expect(
      await screen.findByText('No rules. Every order gets the default document.')
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Review' }));
    await user.click(screen.getByRole('button', { name: 'Adopt the four rules' }));
    await waitFor(() =>
      expect(adoptTemplate).toHaveBeenCalledWith('PL', {
        selections: [
          { slot: 'tax-id-below-threshold', connectionId: 'kasa' },
          { slot: 'tax-id-above-threshold', connectionId: 'kasa' },
        ],
      })
    );
  });

  it('should say no connection issues the slot kind instead of an empty select', async () => {
    const user = userEvent.setup();
    setup({
      rules: [],
      connections: CONNECTIONS.filter((c) => c.id !== 'kasa'),
      template: {
        country: 'PL',
        sourceLabel: 'ksef.podatki.gov.pl',
        sourceUrl: 'https://ksef.podatki.gov.pl/',
        disclaimer: '',
        rules: [
          {
            slot: 'tax-id-below-threshold',
            label: 'below',
            documentKind: 'fiscal-receipt',
            requiredCapability: 'Fiscalization',
            effectiveFrom: '2026-01-01',
            effectiveTo: null,
            usesBuyerHasTaxId: true,
          },
        ],
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Review' }));
    expect(
      screen.getByText('No connection issues a receipt yet. Add one under Connections.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Adopt the four rules' })).toBeDisabled();
  });

  it('should mark a draft and refuse to enable it while it collides with an enabled rule', async () => {
    const enableRule = vi.fn();
    const user = userEvent.setup();
    setup({ overrides: { enableRule } });
    expect(await screen.findByText('Draft')).toBeInTheDocument();
    expect(screen.getByText('Overlaps with 1 enabled rule')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enable' }));
    expect(enableRule).not.toHaveBeenCalled();
  });

  it('should say why when the server refuses to enable a draft', async () => {
    const draft = makeRule('d9', [channelCond('erli'), TAX_YES], {
      status: 'draft',
      connectionId: 'kasa',
    });
    const enableRule = vi
      .fn()
      .mockRejectedValue(
        new ApiError('overlap', 409, {
          code: 'SALES_DOCUMENT_RULE_OVERLAP',
          message: 'overlap',
          overlapsWith: ['a2'],
        })
      );
    const user = userEvent.setup();
    setup({ rules: [RULE_ALLEGRO, draft], overrides: { enableRule } });
    await user.click(await screen.findByRole('button', { name: 'Enable' }));
    expect(enableRule).toHaveBeenCalledWith('d9');
    expect(
      await screen.findByText(
        'First change this rule or the one it overlaps with. Otherwise some orders would be held.'
      )
    ).toBeInTheDocument();
  });

  it('should disable an enabled rule back to a draft', async () => {
    const disableRule = vi.fn().mockResolvedValue({ ...RULE_ALLEGRO, status: 'draft' });
    const user = userEvent.setup();
    setup({ rules: [RULE_ALLEGRO], overrides: { disableRule } });
    await user.click(await screen.findByRole('button', { name: 'Disable rule' }));
    expect(disableRule).toHaveBeenCalledWith('a1');
    expect(await screen.findByText('Rule disabled. It is now a draft.')).toBeInTheDocument();
  });

  it('should delete a rule only after the inline confirm', async () => {
    const deleteRule = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    setup({ rules: [RULE_ALLEGRO], overrides: { deleteRule } });
    await user.click(await screen.findByRole('button', { name: 'Delete rule' }));
    const row = screen.getByText('Delete the rule?').closest('li') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Cancel' }));
    expect(deleteRule).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete rule' }));
    await user.click(
      within(screen.getByText('Delete the rule?').closest('li') as HTMLElement).getByRole(
        'button',
        { name: 'Delete' }
      )
    );
    expect(deleteRule).toHaveBeenCalledWith('a1');
  });

  it('should open the order check with a rule filters', async () => {
    const user = userEvent.setup();
    setup({ rules: [RULE_ALLEGRO] });
    await user.click(await screen.findByRole('button', { name: 'Check on orders' }));
    expect(await screen.findByTestId('check-search')).toHaveTextContent('check page');
  });

  it('should search and page a hundred channels with their own rules', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      ...KASA,
      id: `c${i}`,
      name: `shop-${i}`,
      platformType: 'woocommerce',
      enabledCapabilities: ['OrderSource'],
    }));
    const rules = many.map((c, i) => makeRule(`r${i}`, [channelCond(c.id), TAX_YES]));
    const user = userEvent.setup();
    setup({ connections: [...many, KASA], rules });
    const table = await screen.findByRole('table', { name: 'What an order gets' });
    expect(screen.getByText('31 of 31 channels')).toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: 'shop-20' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Show the next 20/ }));
    expect(within(table).getByRole('button', { name: 'shop-20' })).toBeInTheDocument();
    await user.type(
      screen.getByRole('textbox', { name: 'Search channels in the table' }),
      'shop-7'
    );
    expect(screen.getByText('1 of 31 channels')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Search channel rules' })).toBeInTheDocument();
  });

  it('should show a channel page scoped to its connection', async () => {
    setup({ route: '/settings/sales-documents/channels/allegro' });
    expect(
      await screen.findByRole('heading', { name: 'Sklep główny', level: 1 })
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Rules of this channel/ })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'What an order gets' });
    expect(within(table).queryByText('erli-outlet')).not.toBeInTheDocument();
  });

  it.each(['operator', 'viewer'] as const)('should lock every write for a %s', async (role) => {
    setup({ role, route: '/settings/sales-documents?rule=new' });
    expect(await screen.findByText('Rules are changed by an administrator')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add rule' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit rule' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete rule' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Check on orders' }).length).toBeGreaterThan(0);
    expect(screen.getByText('Rules are changed by an administrator.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'New rule' })).not.toBeInTheDocument();
  });

  it('should open the order check with the clicked line as an example', async () => {
    const user = userEvent.setup();
    setup({ rules: [RULE_ALLEGRO] });
    const table = await screen.findByRole('table', { name: 'What an order gets' });
    const line = within(table)
      .getAllByRole('button')
      .find((b) => b.classList.contains('sd-mline') && !(b as HTMLButtonElement).disabled);
    await user.click(line as HTMLElement);
    const search = new URLSearchParams((await screen.findByTestId('check-search')).textContent?.replace('check page ', '') ?? '');
    expect(search.get('country')).toBe('PL');
    const example = decodePickedExample(search.get('example'));
    expect(example?.sample.ch).toBe('allegro');
    expect(example?.label).toMatch(/^Sklep główny, /);
  });

  it('should count the waiting orders of the channel itself on its page', async () => {
    const orderCheck = vi.fn().mockResolvedValue({
      items: [],
      summary: { waiting: 3, issued: 0, outcomes: [], outcomesCapped: false },
      nextCursor: null,
      windowDays: 30,
      since: '2026-11-01T00:00:00.000Z',
    });
    setup({ route: '/settings/sales-documents/channels/allegro', overrides: { orderCheck } });
    expect(await screen.findByText('orders wait for a document')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(orderCheck).toHaveBeenCalledWith({ country: 'PL', connectionId: 'allegro', tab: 'waiting' });
  });

  it('should say neutrally that orders wait while the channel count loads', async () => {
    const orderCheck = vi.fn(() => new Promise(() => undefined));
    setup({ route: '/settings/sales-documents/channels/allegro', overrides: { orderCheck } });
    expect(await screen.findByText('Orders waiting for a document')).toBeInTheDocument();
  });

  it('should animate the page in, keyed on the channel and the country', async () => {
    setup();
    await screen.findByRole('table', { name: 'What an order gets' });
    expect(document.querySelector('.sd-view > main.sd-page')).not.toBeNull();
  });

  it('should remember the country for the rules tab of the other places', async () => {
    window.sessionStorage.clear();
    setup({ route: '/settings/sales-documents?country=DE' });
    await screen.findByRole('table', { name: 'What an order gets' });
    expect(window.sessionStorage.getItem('ol.salesDocuments.marketCountry')).toBe('DE');
    window.sessionStorage.clear();
  });

  it('should open the composer from the URL for an administrator', async () => {
    setup({ route: `/settings/sales-documents?rule=${RULE_COD_DRAFT.id}` });
    expect(await screen.findByRole('dialog', { name: 'Rule draft' })).toBeInTheDocument();
  });
});
