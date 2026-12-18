/**
 * SalesDocumentOrderCheck tests (#4437 S7)
 *
 * Loading, error, empty, the three tabs, the outcome filter (both held states always listed), each
 * facts filter and its chip, the orders with no channel, held orders, an issued order, the phone's inline trace, paging and read-only roles.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { Connection } from '../../connections';
import type {
  SalesDocumentOrderCheckItem,
  SalesDocumentOrderCheckPage,
  SalesDocumentOrderCheckParams,
} from '../api/sales-document-channel.types';
import { CONNECTIONS, KASA, RULE_ALLEGRO, RULE_ERLI, sessionAs } from './per-channel-test-fixtures';
import { FACTS, ROUTED } from './routing-trace-test-fixtures';
import type { DryRunSalesDocumentRuleInput, SalesDocumentDryRunResult } from '../api/sales-document-rules.types';
import { encodePickedExample } from '../lib/rule-sample';
import { SalesDocumentOrderCheck } from './sales-document-order-check';

const item = (id: string, extra: Partial<SalesDocumentOrderCheckItem> = {}): SalesDocumentOrderCheckItem => ({
  orderId: id,
  orderNumber: `OL-${id}`,
  buyer: `Buyer ${id}`,
  facts: FACTS,
  trace: ROUTED,
  issued: null,
  ...extra,
});

const HELD = item('held', {
  trace: { decision: { kind: 'unresolved', reason: 'conflicting-rules-equal-priority' }, tier: 'held-two', restOfWorldSkipped: true, rules: [] },
});
const ISSUED = item('done', { issued: { number: 'FV 7/2026', kind: 'invoice', connectionId: 'kasa' } });

function page(items: SalesDocumentOrderCheckItem[], extra: Partial<SalesDocumentOrderCheckPage> = {}): SalesDocumentOrderCheckPage {
  return {
    items,
    summary: {
      waiting: 3,
      issued: 1,
      outcomes: [
        { decision: ROUTED.decision, count: 2 },
        { decision: HELD.trace.decision, count: 1 },
      ],
      outcomesCapped: false,
    },
    nextCursor: null,
    windowDays: 30,
    since: '2026-11-07T00:00:00.000Z',
    ...extra,
  };
}

function LocationProbe(): React.ReactElement {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

interface Setup {
  orderCheck?: (params: SalesDocumentOrderCheckParams) => Promise<SalesDocumentOrderCheckPage>;
  dryRunRule?: (input: DryRunSalesDocumentRuleInput) => Promise<SalesDocumentDryRunResult>;
  route?: string;
  role?: 'admin' | 'operator' | 'viewer';
  connections?: Connection[];
}

function setup({
  orderCheck = (): Promise<SalesDocumentOrderCheckPage> => Promise.resolve(page([item('1'), item('2'), HELD])),
  route = '/settings/sales-documents/check',
  role = 'admin',
  connections = CONNECTIONS,
  dryRunRule = vi.fn<(input: DryRunSalesDocumentRuleInput) => Promise<SalesDocumentDryRunResult>>(),
}: Setup = {}): { orderCheckSpy: ReturnType<typeof vi.fn> } {
  const orderCheckSpy = vi.fn(orderCheck);
  const apiClient = createMockApiClient({
    connections: { list: vi.fn().mockResolvedValue(connections) },
    salesDocumentRules: {
      orderCheck: orderCheckSpy,
      listRules: vi.fn().mockResolvedValue([RULE_ALLEGRO, RULE_ERLI]),
      dryRunRule,
    },
  });
  renderWithProviders(
    <Routes>
      <Route path="/settings/sales-documents/check" element={<><SalesDocumentOrderCheck /><LocationProbe /></>} />
      <Route path="/orders/:id" element={<LocationProbe />} />
    </Routes>,
    { apiClient, route, sessionAdapter: sessionAs(role) }
  );
  return { orderCheckSpy };
}

const location = (): string => screen.getByTestId('location').textContent ?? '';
const tab = (name: RegExp): HTMLElement => screen.getByRole('tab', { name });

describe('SalesDocumentOrderCheck', () => {
  it('should show a loading state until the first page arrives', () => {
    setup({ orderCheck: () => new Promise(() => undefined) });
    expect(screen.getByText('Loading orders')).toBeInTheDocument();
  });

  it('should show an error with a retry when the check fails', async () => {
    let fail = true;
    const { orderCheckSpy } = setup({
      orderCheck: () => (fail ? Promise.reject(new Error('boom')) : Promise.resolve(page([item('1')]))),
    });
    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 4000 });
    fail = false;
    await userEvent.click(retry);
    await screen.findAllByText('OL-1');
    expect(orderCheckSpy).toHaveBeenCalled();
  });

  it('should say nothing matches and offer to clear the filters when the list is empty', async () => {
    setup({
      route: '/settings/sales-documents/check?country=PL&tax=no',
      orderCheck: () => Promise.resolve(page([], { summary: { waiting: 0, issued: 0, outcomes: [], outcomesCapped: false } })),
    });
    expect(await screen.findByText('No order matches the filters.')).toBeInTheDocument();
    await userEvent.click(within(screen.getByText('No order matches the filters.')).getByRole('button', { name: 'Clear filters' }));
    expect(location()).toBe('/settings/sales-documents/check?country=PL');
  });

  it('should open on the waiting tab with the outcome bar of waiting orders', async () => {
    const { orderCheckSpy } = setup();
    expect(await screen.findByText('3 orders wait for a document.')).toBeInTheDocument();
    expect(tab(/Waiting/)).toHaveAttribute('aria-selected', 'true');
    expect(tab(/Waiting/)).toHaveTextContent('3');
    expect(tab(/Issued/)).toHaveTextContent('1');
    expect(tab(/All/)).toHaveTextContent('4');
    expect(orderCheckSpy).toHaveBeenCalledWith({ tab: 'waiting' });
    const legend = screen.getByRole('group', { name: 'Filter by outcome' });
    const buttons = within(legend).getAllByRole('button');
    // Both held states are always listed, last, each with its own count.
    expect(buttons[0]).toHaveTextContent('InvoiceKasa sklep2');
    expect(buttons[buttons.length - 2]).toHaveTextContent('Held: rules overlap1');
    expect(buttons[buttons.length - 1]).toHaveTextContent('Held: nothing set0');
    expect(buttons[buttons.length - 1]).toBeDisabled();
  });

  it('should switch tabs through the URL and ask the server for that tab', async () => {
    const { orderCheckSpy } = setup();
    await screen.findByText('3 orders wait for a document.');
    await userEvent.click(tab(/Issued/));
    expect(location()).toContain('tab=issued');
    await waitFor(() => expect(orderCheckSpy).toHaveBeenCalledWith({ tab: 'issued' }));
    await userEvent.click(tab(/All/));
    await waitFor(() => expect(orderCheckSpy).toHaveBeenCalledWith({ tab: 'all' }));
  });

  it('should narrow the list to one outcome when its legend entry is pressed, and undo it on a second press', async () => {
    setup();
    await screen.findByText('3 orders wait for a document.');
    const held = within(screen.getByRole('group', { name: 'Filter by outcome' })).getByRole('button', {
      name: /Held: rules overlap/,
    });
    await userEvent.click(held);
    expect(held).toHaveAttribute('aria-pressed', 'true');
    expect(location()).toContain('outcome=held%3Atwo-rules');
    const list = document.querySelector('.sd-t2-list') as HTMLElement;
    expect(within(list).getAllByRole('button', { name: /OL-/ })).toHaveLength(1);
    expect(tab(/Waiting/)).toHaveTextContent('1');
    expect(tab(/Issued/)).toHaveTextContent('0');
    await userEvent.click(held);
    expect(location()).not.toContain('outcome=');
  });

  it('should take every held order from the header link, both held states together', async () => {
    const NONE = item('none', {
      trace: { decision: { kind: 'unresolved', reason: 'country-set-to-hold' }, tier: 'held-none', restOfWorldSkipped: true, rules: [] },
    });
    setup({
      route: '/settings/sales-documents/check?outcome=held',
      orderCheck: () => Promise.resolve(page([item('1'), HELD, NONE])),
    });
    await screen.findByText('3 orders wait for a document.');
    const list = document.querySelector('.sd-t2-list') as HTMLElement;
    expect(within(list).getAllByRole('button', { name: /OL-/ })).toHaveLength(2);
    expect(within(list).getByText('Rules overlap')).toHaveClass('is-held');
    expect(within(list).getByText('Nothing set')).toHaveClass('is-held');
  });

  it('should mark rows by what they get: the held state, by hand, issued', async () => {
    setup({ orderCheck: () => Promise.resolve(page([item('1'), HELD, ISSUED])) });
    await screen.findByText('3 orders wait for a document.');
    const list = document.querySelector('.sd-t2-list') as HTMLElement;
    expect(within(list).getByText('Rules overlap')).toHaveClass('is-held');
    expect(within(list).getByText('Invoice, by hand')).not.toHaveClass('is-act');
    expect(within(list).getByText('FV 7/2026')).toHaveClass('is-done');
  });

  it('should say when a batch connection issues, by its batch time', async () => {
    const batchKasa: Connection = {
      ...KASA,
      config: { salesDocument: { triggerModels: { invoice: 'batched' }, batchSchedules: { invoice: { frequency: 'daily', time: '23:00' } } } },
    };
    setup({ connections: [...CONNECTIONS.filter((c) => c.id !== 'kasa'), batchKasa] });
    const list = await waitFor(() => {
      const node = document.querySelector('.sd-t2-list') as HTMLElement;
      expect(within(node).getAllByText('Invoice, 23:00 batch').length).toBeGreaterThan(0);
      return node;
    });
    expect(list).toBeInTheDocument();
  });

  it('should show the chosen order\'s trace in the pane and open the order from it', async () => {
    setup();
    await screen.findByText('3 orders wait for a document.');
    const pane = document.querySelector('.sd-t2-pane') as HTMLElement;
    expect(within(pane).getByRole('heading', { name: 'OL-1' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /OL-2/ }));
    expect(location()).toContain('order=2');
    expect(within(pane).getByRole('heading', { name: 'OL-2' })).toBeInTheDocument();
    await userEvent.click(within(pane).getByRole('button', { name: 'Open order' }));
    expect(location()).toBe('/orders/2?from=sales-documents-check');
  });

  it('should open the trace under the row on a phone when the row is tapped', async () => {
    setup();
    await screen.findByText('3 orders wait for a document.');
    const row = screen.getByRole('button', { name: /OL-2/ });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    const inline = row.closest('li')?.querySelector('.sd-t2-inline') as HTMLElement;
    expect(within(inline).getByRole('heading', { name: 'OL-2' })).toBeInTheDocument();
    await userEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'false');
  });

  it.each([
    ['Tax number', 'yes', 'tax=yes', 'Tax number: given', { tax: 'yes' }],
    ['Wants an invoice', 'no', 'wants=no', 'Wants an invoice: no', { wants: 'no' }],
    ['Currency', 'EUR', 'currency=EUR', 'Currency EUR', { currency: 'EUR' }],
    ['Payment', 'cash_on_delivery', 'payment=cash_on_delivery', 'Payment: cash on delivery', { payment: 'cash_on_delivery' }],
  ])('should filter by %s and show it as a removable chip', async (field, value, param, chip, apiParam) => {
    const { orderCheckSpy } = setup();
    await screen.findByText('3 orders wait for a document.');
    await userEvent.click(screen.getByRole('button', { name: /Filters/ }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: field }), value);
    expect(location()).toContain(param);
    await waitFor(() => expect(orderCheckSpy).toHaveBeenCalledWith({ tab: 'waiting', ...apiParam }));
    const remove = screen.getByRole('button', { name: `Remove filter: ${chip}` });
    await userEvent.click(remove);
    expect(location()).not.toContain(param);
  });

  it('should filter the orders with no channel from the channel switch', async () => {
    const { orderCheckSpy } = setup();
    await screen.findByText('3 orders wait for a document.');
    const trigger = document.querySelector('.sd-t2-tools .sd-scope:not(.sd-cpick) .sd-scope__btn') as HTMLElement;
    expect(trigger).toHaveTextContent(/Every channel/);
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('button', { name: /No channel/ }));
    expect(trigger).toHaveTextContent(/No channel/);
    expect(location()).toContain('sourceUnknown=1');
    await waitFor(() => expect(orderCheckSpy).toHaveBeenCalledWith({ tab: 'waiting', sourceUnknown: true }));
  });

  it('should filter by an amount band and show it as one chip', async () => {
    const { orderCheckSpy } = setup({ route: '/settings/sales-documents/check?amountFrom=100&amountBelow=450' });
    await screen.findByText('3 orders wait for a document.');
    expect(orderCheckSpy).toHaveBeenCalledWith({ tab: 'waiting', amountFrom: '100', amountBelow: '450' });
    await userEvent.click(screen.getByRole('button', { name: 'Remove filter: Amount from 100 PLN, below 450 PLN' }));
    expect(location()).toBe('/settings/sales-documents/check');
  });

  it('should fetch the next page from the cursor and keep the first one', async () => {
    const { orderCheckSpy } = setup({
      orderCheck: (params) =>
        Promise.resolve(params.cursor ? page([item('3')]) : page([item('1'), item('2')], { nextCursor: 'c2' })),
    });
    await screen.findByText('3 orders wait for a document.');
    await userEvent.click(screen.getByRole('button', { name: 'Show the next 1' }));
    await screen.findByRole('button', { name: /OL-3/ });
    expect(screen.getByRole('button', { name: /OL-1/ })).toBeInTheDocument();
    expect(orderCheckSpy).toHaveBeenCalledWith({ tab: 'waiting', cursor: 'c2' });
  });

  it.each(['viewer', 'operator'] as const)('should render the whole check for a %s, who can read it', async (role) => {
    setup({ role });
    expect(await screen.findByText('3 orders wait for a document.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Open order' }).length).toBeGreaterThan(0);
  });

  it('should trace the example picked in the table in its own card', async () => {
    const dryRunRule = vi.fn().mockResolvedValue({ kind: 'route', documentKind: 'invoice', connectionId: 'kasa', trace: ROUTED });
    const example = encodePickedExample({
      sample: { ch: 'allegro', tax: 'yes', wants: 'unknown', total: '600', cur: 'PLN', pay: 'online' },
      country: 'PL',
      label: 'Sklep główny, every order',
    });
    setup({ dryRunRule, route: `/settings/sales-documents/check?country=PL&example=${encodeURIComponent(example)}` });
    const card = await screen.findByRole('heading', { name: 'Example from the list: Sklep główny, every order' });
    await waitFor(() =>
      expect(dryRunRule).toHaveBeenCalledWith(
        expect.objectContaining({
          country: 'ZZ',
          sampleOrder: expect.objectContaining({ country: 'PL', sourceConnectionId: 'allegro', totalGross: 600 }),
        })
      )
    );
    const section = card.closest('section') as HTMLElement;
    await waitFor(() => expect(section.querySelector('.sd-trace, .sd-steps2, .sd-dec')).not.toBeNull());
  });

  it('should ignore a malformed example', async () => {
    setup({ route: '/settings/sales-documents/check?example=%7Bbroken' });
    await screen.findAllByText('OL-1');
    expect(screen.queryByRole('heading', { name: /Example from the list/ })).not.toBeInTheDocument();
  });
});
