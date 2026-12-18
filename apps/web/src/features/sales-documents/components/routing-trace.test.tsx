/**
 * RoutingTrace tests (#4437 S7)
 *
 * The verdict, the facts and the steps for each ladder tier: a rule, the last row, the rest of the
 * world, the two held states; the rules of other channels in one line; plus an issued order, a
 * currency mismatch and an order with no channel.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { SalesDocumentTraceRule } from '../api/sales-document-channel.types';
import type { SalesDocumentCountryDefault } from '../api/sales-document-rules.types';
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

const DEFAULT_DOC: SalesDocumentCountryDefault = { id: 'd1', country: 'PL', mode: 'document', documentKind: 'fiscal-receipt', connectionId: 'kasa' };

describe('RoutingTrace', () => {
  it('should lead with the document and the matching rule when a rule decides', async () => {
    setup();
    await screen.findAllByText('Kasa sklep');
    expect(screen.getByText(/A rule matches: channel Sklep główny, tax number given\./)).toBeInTheDocument();
    // Kasa has no trigger model configured, so it issues by hand.
    expect(screen.getByText(/It waits for you to issue it by hand in the order\./)).toBeInTheDocument();
    const facts = screen.getByRole('list', { name: 'Order details' });
    expect(within(facts).getByText('Sklep główny')).toBeInTheDocument();
    expect(within(facts).getByText('given')).toBeInTheDocument();
    expect(screen.getByText('one matches')).toBeInTheDocument();
    expect(screen.getByText('skipped, because a rule matches')).toBeInTheDocument();
    expect(screen.getByText('skipped, because Poland has its own settings')).toBeInTheDocument();
  });

  it('should collapse the rules of other channels into one line and fold the rest behind a reason', async () => {
    setup({ trace: { ...ROUTED, rules: [hitAllegro, missErli, missAmount()] } });
    // The Erli rule can never reach an Allegro order, so it is one line, not a row to read.
    await waitFor(() => expect(screen.getByText('1 rule is about other channels.')).toBeInTheDocument());
    const more = screen.getByRole('button', { name: '1 rule does not match: other amount' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/^amount from 1.?000 \S+, but the order is 412 \S+$/)).toBeInTheDocument();
    expect(screen.queryByText(/channel erli-outlet/)).toBeNull();
  });

  it('should list a channel rule as not matching an order with no channel only when it has no channel condition', async () => {
    setup({
      facts: { ...FACTS, sourceConnectionId: null },
      trace: { ...ROUTED, decision: { kind: 'route', documentKind: 'invoice', connectionId: 'kasa' }, tier: 'default', rules: [missErli, missAmount()] },
    });
    await waitFor(() => expect(screen.getByText('1 rule is about other channels.')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '1 rule does not match: other amount' })).toBeInTheDocument();
  });

  it('should say the order is in another currency when the amount was not compared', async () => {
    setup({ trace: { ...ROUTED, rules: [hitAllegro, missAmount('currency-mismatch')] }, facts: { ...FACTS, currency: 'EUR' } });
    await userEvent.click(await screen.findByRole('button', { name: /1 rule does not match: other amount/ }));
    expect(screen.getByText(/but the order is in EUR/)).toBeInTheDocument();
  });

  it('should name the overlap when two rules match at once', async () => {
    setup({
      trace: {
        decision: { kind: 'unresolved', reason: 'conflicting-rules-equal-priority' },
        tier: 'held-two',
        restOfWorldSkipped: true,
        rules: [hitAllegro, { ...hitAllegro, ruleId: 'a2' }],
      },
    });
    expect(await screen.findByText('Held: rules overlap')).toBeInTheDocument();
    expect(screen.getByText('2 rules match at once. Change one of them and the order gets a document.')).toBeInTheDocument();
    expect(screen.getByText('skipped, because the rules overlap')).toBeInTheDocument();
  });

  it('should name the missing setting when nothing is set for the country and the rest of the world holds', async () => {
    setup({
      facts: { ...FACTS, country: 'DE' },
      trace: { decision: { kind: 'unresolved', reason: 'no-configuration-for-country' }, tier: 'held-none', restOfWorldSkipped: false, rules: [] },
    });
    expect(await screen.findByText('Held: nothing set')).toBeInTheDocument();
    expect(screen.getByText('Nothing is set in Germany, and the rest of the world is set to hold.')).toBeInTheDocument();
    expect(screen.getAllByText('skipped, because nothing is set')).toHaveLength(2);
    expect(screen.getByText('no document, held')).toBeInTheDocument();
  });

  it('should hold on the country\'s own last row and leave the rest of the world out', async () => {
    setup({
      trace: { decision: { kind: 'unresolved', reason: 'country-set-to-hold' }, tier: 'held-none', restOfWorldSkipped: true, rules: [missErli] },
    });
    expect(await screen.findByText('Held: nothing set')).toBeInTheDocument();
    expect(screen.getByText('No rule matches, and the rest of the orders from Poland are set to hold.')).toBeInTheDocument();
    expect(screen.getByText('holds, because it is set to')).toBeInTheDocument();
    expect(screen.queryByText('Rest of the world')).toBeNull();
  });

  it('should name the rest of the world when the country has no settings', async () => {
    setup({
      facts: { ...FACTS, country: 'DE' },
      trace: { decision: { kind: 'route', documentKind: 'invoice', connectionId: 'kasa' }, tier: 'world', restOfWorldSkipped: false, rules: [] },
    });
    expect(await screen.findByText(/Nothing is set in Germany, so the rest of the world document\./)).toBeInTheDocument();
    expect(screen.getByText('used, because nothing is set in Germany')).toBeInTheDocument();
  });

  it('should follow a last row of "as the rest of the world" when the country has rules', async () => {
    setup({
      trace: { decision: { kind: 'route', documentKind: 'invoice', connectionId: 'kasa' }, tier: 'world', restOfWorldSkipped: false, rules: [missAmount()] },
    });
    expect(await screen.findByText(/No rule matches, and the last row says: as the rest of the world\./)).toBeInTheDocument();
    expect(screen.getByText('hands over to the rest of the world')).toBeInTheDocument();
    expect(screen.getByText('used, because the last row says so')).toBeInTheDocument();
  });

  it('should use the last row and leave the rest of the world out when no rule matches', async () => {
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue(CONNECTIONS) },
      salesDocumentRules: {
        listRules: vi.fn((country: string) => Promise.resolve(country === 'PL' ? [RULE_ALLEGRO, RULE_ERLI] : [])),
        listCountryDefaults: vi.fn((country: string) => Promise.resolve(country === 'PL' ? [DEFAULT_DOC] : [])),
      },
    });
    renderWithProviders(
      <RoutingTrace
        facts={FACTS}
        trace={{ decision: { kind: 'route', documentKind: 'fiscal-receipt', connectionId: 'kasa' }, tier: 'default', restOfWorldSkipped: true, rules: [missErli] }}
      />,
      { apiClient }
    );
    expect(await screen.findByText(/No rule matches, so the document of the row “the rest of the orders from Poland”\./)).toBeInTheDocument();
    expect(screen.getByText('used, because no rule matches')).toBeInTheDocument();
    expect(screen.queryByText('Rest of the world')).toBeNull();
  });

  it('should compare an issued document with what the current rules give', async () => {
    setup({ issued: { number: 'FV 12/2026', kind: 'invoice', connectionId: 'kasa' } });
    expect(await screen.findByText('FV 12/2026')).toBeInTheDocument();
    expect(screen.getByText('Issued. The current rules give the same document.')).toBeInTheDocument();
  });

  it('should say an issued document differs from today\'s answer', async () => {
    setup({ issued: { number: 'PA 3/2026', kind: 'fiscal-receipt', connectionId: 'biuro' } });
    expect(await screen.findByText(/Issued earlier\. Under the current rules it would be:/)).toBeInTheDocument();
  });

  it('should draw the issuer as a circle', async () => {
    setup();
    await screen.findAllByText('Kasa sklep');
    expect(document.querySelector('.sd-verdict .sd-logo--prov')).not.toBeNull();
  });

  it('should say the order has no channel and its unknown facts are unknown', async () => {
    setup({ facts: { ...FACTS, sourceConnectionId: null, buyerHasTaxId: undefined, paymentMethod: null } });
    const facts = await screen.findByRole('list', { name: 'Order details' });
    expect(within(facts).getByText('no channel')).toBeInTheDocument();
    expect(within(facts).getAllByText('unknown')).toHaveLength(3);
  });

  it('should offer "Open order" when asked to', async () => {
    const onOpen = vi.fn();
    setup({ onOpen });
    await userEvent.click(await screen.findByRole('button', { name: 'Open order' }));
    expect(onOpen).toHaveBeenCalled();
  });
});
