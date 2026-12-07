/**
 * SalesDocumentRuleComposer tests (#4437)
 *
 * The mockup's #regula states: a clean rule, a collision (saved as a draft), the check in flight
 * and failed, "all except", the waiting-orders preview (capped too), the confirm above 50, the
 * validation lines and editing an existing rule. Driven through the market screen's `?rule=`.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { SalesDocumentsMarketScreen } from './sales-documents-market-screen';
import {
  AFTER_RULES,
  CONNECTIONS,
  PL_DEFAULT,
  RULE_ALLEGRO,
  sessionAs,
} from './per-channel-test-fixtures';

function setup(rule: string, overrides: Record<string, unknown> = {}): ReturnType<typeof createMockApiClient> {
  const apiClient = createMockApiClient({
    connections: { list: vi.fn().mockResolvedValue(CONNECTIONS) },
    salesDocumentRules: {
      listRules: vi.fn().mockResolvedValue(AFTER_RULES),
      listCountryDefaults: vi.fn().mockResolvedValue([PL_DEFAULT]),
      createRule: vi.fn().mockResolvedValue(RULE_ALLEGRO),
      updateRule: vi.fn().mockResolvedValue(RULE_ALLEGRO),
      ...overrides,
    },
  });
  renderWithProviders(
    <Routes>
      <Route
        path="/settings/sales-documents"
        element={<SalesDocumentsMarketScreen scope={null} />}
      />
    </Routes>,
    {
      apiClient,
      route: `/settings/sales-documents?rule=${rule}`,
      sessionAdapter: sessionAs('admin'),
    }
  );
  return apiClient;
}

async function findStatus(dialog: HTMLElement, text: string): Promise<void> {
  await waitFor(() => expect(dialog.querySelector('#sd-comp-status')).toHaveTextContent(text));
}

async function pickChannelAndConnection(
  user: ReturnType<typeof userEvent.setup>
): Promise<HTMLElement> {
  const dialog = await screen.findByRole('dialog', { name: 'New rule' });
  await user.click(within(dialog).getByRole('checkbox', { name: /Sklep główny/ }));
  await user.click(within(dialog).getByRole('radio', { name: /Kasa sklep/ }));
  return dialog;
}

describe('SalesDocumentRuleComposer', () => {
  it('should ask for a channel and a connection before it checks anything', async () => {
    setup('new');
    const dialog = await screen.findByRole('dialog', { name: 'New rule' });
    await findStatus(dialog, 'Select at least one channel.');
    expect(within(dialog).getByRole('button', { name: 'Save and enable' })).toBeDisabled();
  });

  it('should save a clean rule enabled', async () => {
    const user = userEvent.setup();
    const api = setup('new');
    const dialog = await pickChannelAndConnection(user);
    await findStatus(dialog, 'Does not overlap with any rule.');
    expect(dialog.querySelector('.sd-sentence')).toHaveTextContent(
      'An order from the channel Sklep główny gets an invoice, issued by Kasa sklep.'
    );
    await user.click(within(dialog).getByRole('button', { name: 'Save and enable' }));
    await waitFor(() =>
      expect(api.salesDocumentRules.createRule).toHaveBeenCalledWith(
        expect.objectContaining({
          country: 'PL',
          status: 'active',
          documentKind: 'invoice',
          connectionId: 'kasa',
          conditions: [{ field: 'sourceConnection', op: 'in', values: ['allegro'] }],
        })
      )
    );
    expect(await screen.findByText('Rule enabled.')).toBeInTheDocument();
  });

  it('should name the collision and save the rule as a draft', async () => {
    const user = userEvent.setup();
    const api = setup('new', {
      checkRuleOverlap: vi
        .fn()
        .mockResolvedValue({
          overlapping: [{ ruleId: 'a1', connectionId: 'kasa', documentKind: 'invoice' }],
          disjoint: [],
          undecided: [],
        }),
    });
    const dialog = await pickChannelAndConnection(user);
    await findStatus(dialog, 'Overlaps with 1 rule. You will save it as a draft.');
    expect(within(dialog).getByRole('button', { name: 'Save and enable' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Show' }));
    expect(dialog.querySelector('.sd-clash')).toHaveTextContent(
      'Sklep główny, the buyer gave a tax number: Kasa sklep issues an invoice'
    );
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(api.salesDocumentRules.createRule).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'draft' })
      )
    );
  });

  it('should say it is comparing while the check runs', async () => {
    const user = userEvent.setup();
    setup('new', { checkRuleOverlap: vi.fn(() => new Promise(() => undefined)) });
    const dialog = await pickChannelAndConnection(user);
    await findStatus(dialog, 'Comparing with 2 rules…');
  });

  it('should offer a retry when the check fails', async () => {
    const user = userEvent.setup();
    const checkRuleOverlap = vi.fn().mockRejectedValue(new Error('down'));
    setup('new', { checkRuleOverlap });
    const dialog = await pickChannelAndConnection(user);
    await findStatus(dialog, 'Could not compare with the other rules.');
    const calls = checkRuleOverlap.mock.calls.length;
    await user.click(within(dialog).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(checkRuleOverlap.mock.calls.length).toBeGreaterThan(calls));
  });

  it('should write "all except" as notIn', async () => {
    const user = userEvent.setup();
    const api = setup('new');
    const dialog = await pickChannelAndConnection(user);
    await user.click(within(dialog).getByRole('radio', { name: 'All except the selected' }));
    expect(dialog.querySelector('.sd-sentence')).toHaveTextContent('other than Sklep główny');
    await findStatus(dialog, 'Does not overlap with any rule.');
    await user.click(within(dialog).getByRole('button', { name: 'Save and enable' }));
    await waitFor(() =>
      expect(api.salesDocumentRules.createRule).toHaveBeenCalledWith(
        expect.objectContaining({
          conditions: [{ field: 'sourceConnection', op: 'notIn', values: ['allegro'] }],
        })
      )
    );
  });

  it('should tell how many waiting orders the rule covers, as N+ when capped', async () => {
    const user = userEvent.setup();
    setup('new', {
      previewRule: vi.fn().mockResolvedValue({ count: 500, capped: true, sample: ['o1', 'o2'] }),
    });
    const dialog = await pickChannelAndConnection(user);
    await waitFor(() =>
      expect(dialog.querySelector('.sd-backfill')).toHaveTextContent(
        '500+ orders wait for a document'
      )
    );
    await user.click(within(dialog).getByRole('button', { name: 'Show orders' }));
    expect(within(dialog).getByRole('link', { name: 'o1' })).toBeInTheDocument();
  });

  it('should ask before covering more than 50 waiting orders', async () => {
    const user = userEvent.setup();
    const api = setup('new', {
      previewRule: vi.fn().mockResolvedValue({ count: 60, capped: false, sample: [] }),
    });
    const dialog = await pickChannelAndConnection(user);
    await waitFor(() => expect(dialog.querySelector('.sd-backfill')).toHaveTextContent('60'));
    await findStatus(dialog, 'Does not overlap with any rule.');
    await user.click(within(dialog).getByRole('button', { name: 'Save and enable' }));
    expect(
      await screen.findByText('It also covers 60 orders without a document')
    ).toBeInTheDocument();
    expect(api.salesDocumentRules.createRule).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Save and cover them' }));
    await waitFor(() => expect(api.salesDocumentRules.createRule).toHaveBeenCalled());
  });

  it('should refuse an amount band that ends before it starts', async () => {
    const user = userEvent.setup();
    setup('new');
    const dialog = await pickChannelAndConnection(user);
    await user.click(within(dialog).getByRole('button', { name: 'Add condition' }));
    await user.click(within(dialog).getByRole('button', { name: 'Gross amount' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Amount from' }), '500');
    await user.type(within(dialog).getByRole('textbox', { name: 'Amount below' }), '100');
    await findStatus(dialog, 'The "from" amount must be lower than "below".');
  });

  it('should edit an existing rule through PATCH', async () => {
    const user = userEvent.setup();
    const api = setup('a1');
    const dialog = await screen.findByRole('dialog', { name: 'Edit rule' });
    await findStatus(dialog, 'Does not overlap with any rule.');
    await user.click(within(dialog).getByRole('button', { name: 'Save and enable' }));
    await waitFor(() =>
      expect(api.salesDocumentRules.updateRule).toHaveBeenCalledWith(
        'a1',
        expect.objectContaining({
          status: 'active',
          effectiveFrom: '2026-11-01',
          connectionId: 'kasa',
        })
      )
    );
    expect(api.salesDocumentRules.checkRuleOverlap).toHaveBeenCalledWith(
      expect.objectContaining({ excludeRuleId: 'a1' })
    );
  });

  it('should not offer to enable a rule the overlap check could not decide', async () => {
    const user = userEvent.setup();
    setup('new', {
      checkRuleOverlap: vi.fn().mockResolvedValue({
        overlapping: [],
        disjoint: [],
        undecided: [{ ruleId: 'a1', reason: 'multi-currency-rule' }],
      }),
    });
    const dialog = await pickChannelAndConnection(user);
    await findStatus(dialog, 'Could not tell whether it overlaps 1 rule. You will save it as a draft.');
    expect(dialog.querySelector('.sd-status--error')).not.toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Save and enable' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Save draft' })).toBeEnabled();
  });

  it('should check the draft on a sample order through the dry run', async () => {
    const user = userEvent.setup();
    const dryRunRule = vi.fn().mockResolvedValue({
      kind: 'route',
      documentKind: 'fiscal-receipt',
      connectionId: 'kasa',
      decidedBy: 'country-default',
      trace: {
        decision: { kind: 'route', documentKind: 'fiscal-receipt', connectionId: 'kasa' },
        tier: 'default',
        restOfWorldSkipped: true,
        rules: [
          {
            ruleId: '__dry-run-candidate__',
            scope: 'country',
            inForce: true,
            matched: false,
            conditions: [
              { index: 0, field: 'sourceConnection', result: 'no' },
              { index: 1, field: 'buyerHasTaxId', result: 'unknown' },
            ],
          },
        ],
      },
    });
    setup('new', { dryRunRule });
    const dialog = await pickChannelAndConnection(user);
    await waitFor(() =>
      expect(dryRunRule).toHaveBeenCalledWith(
        expect.objectContaining({
          country: 'PL',
          connectionId: 'kasa',
          sampleOrder: expect.objectContaining({
            country: 'PL',
            totalGross: 600,
            sourceConnectionId: 'allegro',
            buyerHasTaxId: true,
            paymentMethod: 'online',
          }),
        })
      )
    );
    const tryCard = await waitFor(() => {
      const el = dialog.querySelector('.sd-try');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(tryCard).toHaveTextContent('The rule does not match');
    expect(tryCard).toHaveTextContent('does not match: sales channel; unknown: tax number');
    expect(tryCard).toHaveTextContent('Kasa sklep');
    await user.click(within(dialog).getByRole('button', { name: /^Unknown source/ }));
    await waitFor(() =>
      expect(dryRunRule).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sampleOrder: expect.not.objectContaining({ sourceConnectionId: expect.anything() }),
        })
      )
    );
  });
});
