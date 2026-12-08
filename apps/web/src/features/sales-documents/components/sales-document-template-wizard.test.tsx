/**
 * SalesDocumentTemplateWizard tests (#4437, round 11)
 *
 * The Poland template as three questions: the preview of how the waiting orders split, a rule that
 * overlaps an enabled one saved as a draft, the held count said on the button, and adopting writes
 * the rules and the country's last row. Driven through the market screen's `?template=1`.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { SalesDocumentsMarketScreen } from './sales-documents-market-screen';
import { BIURO, CONNECTIONS, KASA, PL_DEFAULT, RULE_ALLEGRO, sessionAs } from './per-channel-test-fixtures';

const NO_OVERLAP = { overlapping: [], disjoint: [], undecided: [] };

function setup(
  overrides: Record<string, unknown> = {},
  connections = CONNECTIONS
): ReturnType<typeof createMockApiClient> {
  const apiClient = createMockApiClient({
    connections: { list: vi.fn().mockResolvedValue(connections) },
    salesDocumentRules: {
      listRules: vi.fn().mockResolvedValue([RULE_ALLEGRO]),
      listCountryDefaults: vi.fn().mockResolvedValue([PL_DEFAULT]),
      checkRuleOverlap: vi.fn().mockResolvedValue(NO_OVERLAP),
      previewRuleSet: vi.fn().mockResolvedValue({
        total: 16,
        capped: false,
        outcomes: [
          { outcome: 'document', documentKind: 'fiscal-receipt', reason: null, count: 13, sample: [] },
          { outcome: 'document', documentKind: 'invoice', reason: null, count: 3, sample: [] },
        ],
      }),
      createRule: vi.fn().mockResolvedValue(RULE_ALLEGRO),
      upsertCountryDefault: vi.fn().mockResolvedValue(PL_DEFAULT),
      ...overrides,
    },
  });
  renderWithProviders(
    <Routes>
      <Route path="/settings/sales-documents" element={<SalesDocumentsMarketScreen scope={null} />} />
    </Routes>,
    { apiClient, route: '/settings/sales-documents?template=1', sessionAdapter: sessionAs('admin') }
  );
  return apiClient;
}

describe('SalesDocumentTemplateWizard', () => {
  it('should ask three questions and preview how the waiting orders split', async () => {
    setup();
    const dialog = await screen.findByRole('dialog', { name: 'Template for Poland' });
    expect(within(dialog).getByText('Who issues receipts?')).toBeInTheDocument();
    expect(within(dialog).getByText('Who issues invoices?')).toBeInTheDocument();
    expect(within(dialog).getByRole('radiogroup', { name: 'Business under 450 PLN' })).toBeInTheDocument();
    const preview = await within(dialog).findByText('16 orders get:');
    expect(preview.closest('.sd-tplw__preview')).toHaveTextContent('receipt 13');
    expect(preview.closest('.sd-tplw__preview')).toHaveTextContent('invoice 3');
    expect(within(dialog).getByRole('button', { name: 'Accept 3 rules' })).toBeEnabled();
  });

  it('should preselect only an active issuer when the one in use is disabled', async () => {
    setup({}, CONNECTIONS.map((c) => (c.id === KASA.id ? { ...c, status: 'disabled' as const } : c)));
    const dialog = await screen.findByRole('dialog', { name: 'Template for Poland' });
    const invoices = await within(dialog).findByRole('radiogroup', { name: 'Who issues the invoice' });
    await waitFor(() =>
      expect(within(invoices).getByRole('radio', { name: new RegExp(BIURO.name) })).toHaveAttribute('aria-checked', 'true')
    );
    expect(within(dialog).queryByRole('radio', { name: new RegExp(KASA.name), checked: true })).toBeNull();
  });

  it('should give two rules when a business under 450 PLN gets an invoice', async () => {
    const user = userEvent.setup();
    setup();
    const dialog = await screen.findByRole('dialog', { name: 'Template for Poland' });
    await user.click(within(dialog).getByRole('radio', { name: 'An invoice' }));
    expect(await within(dialog).findByRole('button', { name: 'Accept 2 rules' })).toBeInTheDocument();
  });

  it('should save a rule that overlaps an enabled one as a draft, and say so', async () => {
    const checkRuleOverlap = vi.fn((input: { conditions: { field: string; stringValue?: string }[] }) =>
      Promise.resolve(
        input.conditions.some((c) => c.field === 'orderCurrency' && c.stringValue === 'EUR')
          ? { overlapping: [{ ruleId: 'a1', connectionId: 'kasa', documentKind: 'invoice' }], disjoint: [], undecided: [] }
          : NO_OVERLAP
      )
    );
    const api = setup({ checkRuleOverlap });
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'Template for Poland' });
    expect(await within(dialog).findByText('saved as a draft')).toBeInTheDocument();
    const adopt = await within(dialog).findByRole('button', { name: 'Accept 3 rules (1 as a draft)' });
    await user.click(adopt);
    await waitFor(() => expect(api.salesDocumentRules.createRule).toHaveBeenCalledTimes(3));
    const statuses = vi.mocked(api.salesDocumentRules.createRule).mock.calls.map((c) => c[0].status);
    expect(statuses.filter((x) => x === 'draft')).toHaveLength(1);
    expect(api.salesDocumentRules.upsertCountryDefault).toHaveBeenCalledWith({
      country: 'PL',
      mode: 'document',
      documentKind: 'fiscal-receipt',
      connectionId: 'kasa',
    });
    expect(await screen.findByText(/Accepted 3 rules, 1 of them as a draft\. No order is held\./)).toBeInTheDocument();
  });

  it('should say on the button how many orders would be held', async () => {
    setup({
      previewRuleSet: vi.fn().mockResolvedValue({
        total: 5,
        capped: false,
        outcomes: [
          { outcome: 'held', documentKind: null, reason: 'conflicting-rules-equal-priority', count: 2, sample: [] },
          { outcome: 'document', documentKind: 'fiscal-receipt', reason: null, count: 3, sample: [] },
        ],
      }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Template for Poland' });
    expect(await within(dialog).findByRole('button', { name: 'Accept anyway: 2 orders will be held' })).toBeInTheDocument();
  });
});
