/**
 * RoutingTrace tests (#4437 S7)
 *
 * The verdict, the facts and the three steps for each ladder tier: a rule, the default, the rest of
 * the world, two rules at once, nothing set; plus an issued order, a currency mismatch and an order
 * with no known source.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { SalesDocumentTraceRule } from '../api/sales-document-channel.types';
import { CONNECTIONS, RULE_ALLEGRO, RULE_ERLI, makeRule } from './per-channel-test-fixtures';
import { RoutingTrace, type RoutingTraceProps } from './routing-trace';
import { FACTS, ROUTED, hitAllegro } from './routing-trace-test-fixtures';

const AMOUNT_RULE = makeRule('a3', [
  { field: 'orderTotalGross', op: 'gte', amount: '1000', currency: 'PLN' },
]);

const missErli: SalesDocumentTraceRule = {
  ruleId: 'a2',
  scope: 'country',
  inForce: true,
  matched: false,
  conditions: [
    { index: 0, field: 'sourceConnection', result: 'no' },
    { index: 1, field: 'buyerHasTaxId', result: 'yes' },
  ],
};
const missAmount = (note?: 'currency-mismatch'): SalesDocumentTraceRule => ({
  ruleId: 'a3',
  scope: 'country',
  inForce: true,
  matched: false,
  conditions: [{ index: 0, field: 'orderTotalGross', result: 'no', ...(note ? { note } : {}) }],
});

function setup(props: Partial<RoutingTraceProps> = {}): void {
  const apiClient = createMockApiClient({
    connections: { list: vi.fn().mockResolvedValue(CONNECTIONS) },
    salesDocumentRules: {
      listRules: vi.fn((country: string) => Promise.resolve(country === 'PL' ? [RULE_ALLEGRO, RULE_ERLI, AMOUNT_RULE] : [])),
    },
  });
  renderWithProviders(<RoutingTrace facts={FACTS} trace={ROUTED} {...props} />, { apiClient });
}

describe('RoutingTrace', () => {
  it('should lead with the document and the matching rule when a rule decides', async () => {
    setup();
    await screen.findAllByText('Kasa sklep');
    expect(screen.getByText(/A rule matches: channel Sklep główny, the buyer gave a tax number\./)).toBeInTheDocument();
    // Kasa has no trigger model configured, so it issues by hand.
    expect(screen.getByText(/It waits until someone clicks Issue in the order\./)).toBeInTheDocument();
    const facts = screen.getByRole('list', { name: 'Order facts' });
    expect(within(facts).getByText('Sklep główny')).toBeInTheDocument();
    expect(within(facts).getByText('given')).toBeInTheDocument();
    expect(screen.getByText('one matches')).toBeInTheDocument();
    expect(screen.getByText('not checked, because a rule matches')).toBeInTheDocument();
    expect(screen.getByText('skipped, because Poland has its own settings')).toBeInTheDocument();
  });

  it('should fold the rules that did not match behind their most common reason', async () => {
    setup({ trace: { ...ROUTED, rules: [hitAllegro, missErli, missAmount()] } });
    const more = await screen.findByRole('button', { name: /2 rules do not match, mostly: other (channel|amount)/ });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() =>
      expect(screen.getByText('channel erli-outlet, but the order is from Sklep główny')).toBeInTheDocument()
    );
    expect(screen.getByText(/^amount from 1.?000 \S+, but the order is 412 \S+$/)).toBeInTheDocument();
  });

  it('should say the order is in another currency when the amount was not compared', async () => {
    setup({ trace: { ...ROUTED, rules: [hitAllegro, missAmount('currency-mismatch')] }, facts: { ...FACTS, currency: 'EUR' } });
    await userEvent.click(await screen.findByRole('button', { name: /1 rule does not match: other amount/ }));
    expect(screen.getByText(/but the order is in EUR/)).toBeInTheDocument();
  });

  it('should explain a hold when two rules match at once', async () => {
    setup({
      trace: {
        decision: { kind: 'unresolved', reason: 'conflicting-rules-equal-priority' },
        tier: 'held-two',
        restOfWorldSkipped: true,
        rules: [hitAllegro, { ...hitAllegro, ruleId: 'a2' }],
      },
    });
    expect(await screen.findByText('Held')).toBeInTheDocument();
    expect(screen.getByText('2 rules match at once. Change one of them and the order gets a document.')).toBeInTheDocument();
    expect(screen.getByText('not checked, because two rules match')).toBeInTheDocument();
  });

  it('should explain a hold when nothing is set for the country nor the rest of the world', async () => {
    setup({
      facts: { ...FACTS, country: 'DE' },
      trace: { decision: { kind: 'unresolved', reason: 'no-configuration-for-country' }, tier: 'held-none', restOfWorldSkipped: false, rules: [] },
    });
    expect(await screen.findByText('Nothing is set in Germany, and the rest of the world has no document.')).toBeInTheDocument();
    expect(screen.getByText('no rules')).toBeInTheDocument();
    expect(screen.getByText('no document')).toBeInTheDocument();
  });

  it('should name the rest of the world when the country has no settings', async () => {
    setup({
      facts: { ...FACTS, country: 'DE' },
      trace: { decision: { kind: 'route', documentKind: 'invoice', connectionId: 'kasa' }, tier: 'world', restOfWorldSkipped: false, rules: [] },
    });
    expect(await screen.findByText(/Nothing is set in Germany, so the rest of the world document\./)).toBeInTheDocument();
    expect(screen.getByText('used, because nothing is set in Germany')).toBeInTheDocument();
  });

  it('should use the default when no rule matches', async () => {
    setup({
      trace: { decision: { kind: 'route', documentKind: 'fiscal-receipt', connectionId: 'kasa' }, tier: 'default', restOfWorldSkipped: true, rules: [missErli] },
    });
    expect(await screen.findByText(/No rule matches, so the default document in Poland\./)).toBeInTheDocument();
    expect(screen.getByText('used, because no rule matches')).toBeInTheDocument();
  });

  it('should compare an issued document with what the current rules give', async () => {
    setup({ issued: { number: 'FV 12/2026', kind: 'invoice', connectionId: 'kasa' } });
    expect(await screen.findByText('FV 12/2026')).toBeInTheDocument();
    expect(screen.getByText('Issued. The current rules give the same document.')).toBeInTheDocument();
  });

  it('should say an issued document differs from today\'s answer', async () => {
    setup({ issued: { number: 'PA 3/2026', kind: 'fiscal-receipt', connectionId: 'biuro' } });
    expect(await screen.findByText(/Issued earlier\. Under the current rules it would get:/)).toBeInTheDocument();
  });

  it('should call the source unknown when the order has none', async () => {
    setup({ facts: { ...FACTS, sourceConnectionId: null, buyerHasTaxId: undefined, paymentMethod: null } });
    const facts = await screen.findByRole('list', { name: 'Order facts' });
    expect(within(facts).getByText('unknown source')).toBeInTheDocument();
    expect(within(facts).getAllByText('unknown')).toHaveLength(3);
  });

  it('should offer "Open order" when asked to', async () => {
    const onOpen = vi.fn();
    setup({ onOpen });
    await userEvent.click(await screen.findByRole('button', { name: 'Open order' }));
    expect(onOpen).toHaveBeenCalled();
  });
});
