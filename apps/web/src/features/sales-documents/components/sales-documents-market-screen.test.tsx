/**
 * SalesDocumentsMarketScreen tests (#4437)
 *
 * Every state of the round-11 mockup's #rynek and #kanal: loading, error, empty with the template,
 * the header counters, the list / per-channel toggle with "problems only", drafts that cannot be
 * enabled (reason beside the button), overlapping rules with their fix, the row menu, the last row
 * (document, "like the other countries", hold with its count), a 3PL's hundred channels, the
 * channel filter and the read-only roles.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../shared/api/api-error';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { Connection } from '../../connections';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import type { SalesDocumentCountryDefault } from '../api/sales-document-rules.types';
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

const ORDER_CHECK = {
  items: [],
  summary: {
    waiting: 7,
    issued: 0,
    outcomes: [
      { decision: { kind: 'route', documentKind: 'fiscal-receipt', connectionId: 'kasa' }, count: 5 },
      { decision: { kind: 'unresolved', reason: 'conflicting-rules-equal-priority' }, count: 2 },
    ],
    outcomesCapped: false,
  },
  nextCursor: null,
  windowDays: 30,
  since: '2026-11-01T00:00:00.000Z',
};

function CheckProbe(): React.ReactElement {
  const location = useLocation();
  return <p data-testid="check-search">check page {location.search}</p>;
}

interface Setup {
  rules?: SalesDocumentChannelRule[];
  connections?: Connection[];
  defaults?: SalesDocumentCountryDefault[];
  role?: 'admin' | 'operator' | 'viewer';
  route?: string;
  overrides?: Record<string, unknown>;
}

function setup({
  rules = AFTER_RULES,
  connections = CONNECTIONS,
  defaults = [PL_DEFAULT],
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
      orderCheck: vi.fn().mockResolvedValue(ORDER_CHECK),
      previewRuleSet: vi.fn().mockResolvedValue({
        total: 4,
        capped: false,
        outcomes: [{ outcome: 'held', documentKind: null, reason: 'country-set-to-hold', count: 3, sample: [] }],
      }),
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

const rows = (list: HTMLElement): number => list.querySelectorAll(':scope > li').length;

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

  it('should draw one rules card with the list and the last row, and no side cards', async () => {
    setup();
    const list = await screen.findByRole('list', { name: 'Rules, from the top' });
    expect(rows(list)).toBe(3);
    expect(screen.getByRole('heading', { name: /Rules for orders from Poland/ })).toBeInTheDocument();
    expect(screen.getByText('Other orders from Poland')).toBeInTheDocument();
    expect(screen.queryByText('Who issues what')).not.toBeInTheDocument();
    expect(screen.queryByText('Other countries')).not.toBeInTheDocument();
  });

  it('should count the waiting and the held orders in the header and open them', async () => {
    const user = userEvent.setup();
    setup();
    const held = await screen.findByRole('button', { name: /2\s*held/ });
    expect(screen.getByRole('button', { name: /7\s*orders wait for a document/ })).toBeInTheDocument();
    await user.click(held);
    const search = (await screen.findByTestId('check-search')).textContent ?? '';
    expect(search).toContain('outcome=held');
  });

  it('should not offer the held counter when nothing is held', async () => {
    setup({
      overrides: {
        orderCheck: vi.fn().mockResolvedValue({ ...ORDER_CHECK, summary: { ...ORDER_CHECK.summary, outcomes: [] } }),
      },
    });
    expect(await screen.findByRole('button', { name: /0\s*held/ })).toBeDisabled();
  });

  it('should switch between the list and the per-channel view with the arrow keys', async () => {
    const user = userEvent.setup();
    setup();
    const group = await screen.findByRole('radiogroup', { name: 'Rules view' });
    const list = within(group).getByRole('radio', { name: 'Rule list' });
    expect(list).toHaveAttribute('aria-checked', 'true');
    list.focus();
    await user.keyboard('{ArrowRight}');
    expect(within(group).getByRole('radio', { name: 'What an order gets (by channel)' })).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(screen.getByRole('list', { name: 'What an order gets, by channel' })).toBeInTheDocument();
  });

  it('should filter to the rules with a problem', async () => {
    const user = userEvent.setup();
    setup();
    const chip = await screen.findByRole('button', { name: /Problems only/ });
    expect(chip).toHaveTextContent('1');
    await user.click(chip);
    const list = screen.getByRole('list', { name: 'Rules, from the top' });
    expect(rows(list)).toBe(1);
    expect(within(list).getByText('Draft')).toBeInTheDocument();
  });

  it('should keep a colliding draft from being enabled and say why beside the button', async () => {
    const enableRule = vi.fn();
    const user = userEvent.setup();
    setup({ overrides: { enableRule } });
    const enable = await screen.findByRole('button', { name: 'Enable' });
    expect(enable).toHaveAttribute('aria-disabled', 'true');
    const reason = document.getElementById(enable.getAttribute('aria-describedby') ?? '');
    expect(reason).toHaveTextContent('Cannot enable: the same order would also match 1 enabled rule.');
    await user.click(enable);
    expect(enableRule).not.toHaveBeenCalled();
  });

  it('should say why when the server refuses to enable a draft', async () => {
    const draft = makeRule('d9', [channelCond('erli'), TAX_YES], {
      status: 'draft',
      connectionId: 'kasa',
    });
    const enableRule = vi.fn().mockRejectedValue(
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

  it('should put overlapping rules on an error surface with a fix that opens the composer', async () => {
    const one = makeRule('o1', [channelCond('allegro'), TAX_YES], { overlapsWith: ['o2'] });
    const two = makeRule('o2', [channelCond('allegro')], { overlapsWith: ['o1'], connectionId: 'biuro' });
    const user = userEvent.setup();
    const checkRuleOverlap = vi.fn().mockResolvedValue({
      overlapping: [{ ruleId: 'o2', connectionId: 'biuro', documentKind: 'invoice' }],
      disjoint: [],
      undecided: [],
    });
    setup({ rules: [one, two], overrides: { checkRuleOverlap } });
    const fixes = await screen.findAllByRole('button', { name: 'Fix the rule' });
    expect(fixes[0].closest('li')).toHaveClass('is-clash');
    expect(screen.getAllByText('overlaps', { selector: '.sd-tag' }).length).toBe(2);
    await user.click(fixes[0]);
    expect(await screen.findByRole('dialog', { name: 'Edit rule' })).toBeInTheDocument();
    expect(await screen.findByText('this rule held the order')).toBeInTheDocument();
  });

  it('should disable an enabled rule from the row menu', async () => {
    const disableRule = vi.fn().mockResolvedValue({ ...RULE_ALLEGRO, status: 'draft' });
    const user = userEvent.setup();
    setup({ rules: [RULE_ALLEGRO], overrides: { disableRule } });
    await user.click(await screen.findByRole('button', { name: /^More:/ }));
    await user.click(screen.getByRole('menuitem', { name: /Disable/ }));
    expect(disableRule).toHaveBeenCalledWith('a1');
    expect(await screen.findByText('Rule disabled. It is now a draft.')).toBeInTheDocument();
  });

  it('should delete a rule only after the inline confirm', async () => {
    const deleteRule = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    setup({ rules: [RULE_ALLEGRO], overrides: { deleteRule } });
    await user.click(await screen.findByRole('button', { name: /^More:/ }));
    await user.click(screen.getByRole('menuitem', { name: /Delete/ }));
    const row = screen.getByText('Delete the rule?').closest('li') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Cancel' }));
    expect(deleteRule).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^More:/ }));
    await user.click(screen.getByRole('menuitem', { name: /Delete/ }));
    await user.click(
      within(screen.getByText('Delete the rule?').closest('li') as HTMLElement).getByRole('button', {
        name: 'Delete',
      })
    );
    expect(deleteRule).toHaveBeenCalledWith('a1');
  });

  it('should open the order check with a rule filters from the row menu', async () => {
    const user = userEvent.setup();
    setup({ rules: [RULE_ALLEGRO] });
    await user.click(await screen.findByRole('button', { name: /^More:/ }));
    await user.click(screen.getByRole('menuitem', { name: /Check on orders/ }));
    expect(await screen.findByTestId('check-search')).toHaveTextContent('check page');
  });

  it('should show the last row as a document and set it to hold with the order count', async () => {
    const upsertCountryDefault = vi.fn().mockResolvedValue({ ...PL_DEFAULT, mode: 'hold' });
    const user = userEvent.setup();
    setup({ overrides: { upsertCountryDefault } });
    const last = (await screen.findByText('Other orders from Poland')).closest('.sd-fb') as HTMLElement;
    expect(within(last.querySelector('.sd-fb__row') as HTMLElement).getByText('Kasa sklep')).toBeInTheDocument();
    await user.click(within(last).getByRole('button', { name: 'Change' }));
    await user.click(within(last).getByRole('radio', { name: 'Hold' }));
    expect(await within(last).findByText('3 orders will stop without a document.')).toBeInTheDocument();
    await user.click(within(last).getByRole('button', { name: 'Hold 3 orders' }));
    await waitFor(() => expect(upsertCountryDefault).toHaveBeenCalledWith({ country: 'PL', mode: 'hold' }));
  });

  it('should read an absent last row as "like the other countries" and point to Countries', async () => {
    setup({ defaults: [] });
    const last = (await screen.findByText('Other orders from Poland')).closest('.sd-rest') as HTMLElement;
    expect(within(last.querySelector('.sd-fb__row') as HTMLElement).getByText('Like the other countries')).toBeInTheDocument();
    expect(within(last).getByRole('link', { name: 'Countries' })).toBeInTheDocument();
  });

  it('should offer the three-question template from the empty state and from "Add rule"', async () => {
    const user = userEvent.setup();
    setup({ rules: [] });
    expect(await screen.findByText(/Poland has no rules yet/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Add rule/ }));
    expect(screen.getByRole('menuitem', { name: /New rule/ })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: /From the template for Poland/ }));
    expect(await screen.findByRole('dialog', { name: 'Template for Poland' })).toBeInTheDocument();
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
    const list = await screen.findByRole('list', { name: 'Rules, from the top' });
    expect(rows(list)).toBe(12);
    await user.click(screen.getByRole('button', { name: /Show the next 18/ }));
    expect(rows(list)).toBe(30);
    await user.type(screen.getByRole('textbox', { name: 'Search the rules' }), 'shop-7');
    expect(rows(list)).toBe(1);
    await user.click(screen.getByRole('radio', { name: 'What an order gets (by channel)' }));
    expect(document.querySelector('.sd-rtools__q input')).toHaveAttribute('aria-label', 'Search channels');
  });

  it('should show the same page filtered to one channel', async () => {
    setup({ route: '/settings/sales-documents/channels/allegro' });
    expect(
      await screen.findByRole('heading', { name: /Rules for orders from Poland, channel Sklep główny/ })
    ).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Rules, from the top' });
    expect(within(list).queryByText('erli-outlet')).not.toBeInTheDocument();
    expect(screen.getAllByText('applies to 2 channels').length).toBeGreaterThan(0);
  });

  it.each(['operator', 'viewer'] as const)('should lock every write for a %s', async (role) => {
    setup({ role, route: '/settings/sales-documents?rule=new' });
    expect(await screen.findByRole('button', { name: 'Add rule' })).toBeDisabled();
    expect(screen.getAllByRole('button', { name: 'Edit' })[0]).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Change' })).toBeDisabled();
    expect(screen.getByText('Rules are changed by an administrator.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'New rule' })).not.toBeInTheDocument();
  });

  it('should open the order check with the clicked line as an example', async () => {
    const user = userEvent.setup();
    setup({ rules: [RULE_ALLEGRO] });
    await user.click(await screen.findByRole('radio', { name: 'What an order gets (by channel)' }));
    const view = screen.getByRole('list', { name: 'What an order gets, by channel' });
    const line = within(view)
      .getAllByRole('button')
      .find((b) => b.classList.contains('sd-mline') && !(b as HTMLButtonElement).disabled);
    await user.click(line as HTMLElement);
    const search = new URLSearchParams(
      (await screen.findByTestId('check-search')).textContent?.replace('check page ', '') ?? ''
    );
    expect(search.get('country')).toBe('PL');
    const example = decodePickedExample(search.get('example'));
    expect(example?.sample.ch).toBe('allegro');
    expect(example?.label).toMatch(/^Sklep główny, /);
  });

  it('should count the waiting orders of the channel itself on its page', async () => {
    const orderCheck = vi.fn().mockResolvedValue({
      ...ORDER_CHECK,
      summary: { waiting: 3, issued: 0, outcomes: [], outcomesCapped: false },
    });
    setup({ route: '/settings/sales-documents/channels/allegro', overrides: { orderCheck } });
    expect(await screen.findByRole('button', { name: /3\s*orders wait for a document/ })).toBeInTheDocument();
    expect(orderCheck).toHaveBeenCalledWith({ country: 'PL', connectionId: 'allegro', tab: 'waiting' });
  });

  it('should animate the page in, keyed on the channel and the country', async () => {
    setup();
    await screen.findByRole('list', { name: 'Rules, from the top' });
    expect(document.querySelector('.sd-view > div.sd-page')).not.toBeNull();
  });

  it('should remember the country for the rules tab of the other places', async () => {
    window.sessionStorage.clear();
    setup({ route: '/settings/sales-documents?country=DE' });
    await screen.findByRole('list', { name: 'Rules, from the top' });
    expect(window.sessionStorage.getItem('ol.salesDocuments.marketCountry')).toBe('DE');
    window.sessionStorage.clear();
  });

  it('should open the composer from the URL for an administrator', async () => {
    setup({ route: `/settings/sales-documents?rule=${RULE_COD_DRAFT.id}` });
    expect(await screen.findByRole('dialog', { name: 'Edit draft' })).toBeInTheDocument();
  });
});
