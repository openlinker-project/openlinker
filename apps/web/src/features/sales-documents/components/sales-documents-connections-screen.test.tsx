/**
 * SalesDocumentsConnectionsScreen tests (#4437)
 *
 * @module features/sales-documents/components
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  issueModesFromConnections,
  renderWithProviders,
} from '../../../test/test-utils';
import type { Connection } from '../../connections';
import { BIURO, KASA, SHOP, VIEWER, connection } from './sales-documents-screens-test-fixtures';
import { SalesDocumentsConnectionsScreen } from './sales-documents-connections-screen';

const BATCHED = connection({
  id: 'batched',
  name: 'Faktury Erli',
  platformType: 'infakt',
  enabledCapabilities: ['Invoicing'],
  config: { invoicing: { triggerModel: 'batched' } },
});

function api(
  options: {
    connections?: Connection[];
    fail?: boolean;
    pending?: boolean;
    update?: Mock;
    nextSlot?: string;
  } = {}
): ReturnType<typeof createMockApiClient> {
  const list = options.connections ?? [SHOP, BIURO, KASA];
  return createMockApiClient({
    connections: {
      list: options.pending
        ? vi.fn(() => new Promise<never>(() => undefined))
        : options.fail
          ? vi.fn().mockRejectedValue(new Error('boom'))
          : vi.fn().mockResolvedValue(list),
      getById: vi.fn((id: string) => {
        const found = list.find((c) => c.id === id);
        return found ? Promise.resolve(found) : Promise.reject(new Error('not found'));
      }),
      update: options.update ?? vi.fn().mockResolvedValue(BIURO),
    },
    salesDocumentRules: {
      listMarkets: vi.fn().mockResolvedValue({
        windowDays: 30,
        since: '2026-11-07T00:00:00.000Z',
        markets: [
          {
            country: 'PL',
            orderCount: 10,
            hasTemplate: true,
            ruleCount: 2,
            invoiceDefaultConnectionId: null,
            receiptDefaultConnectionId: 'kasa',
            acknowledgedNoDocumentAt: null,
            outcome: { kind: 'route', connectionId: 'kasa' },
          },
          {
            country: '*',
            orderCount: null,
            hasTemplate: false,
            ruleCount: 0,
            invoiceDefaultConnectionId: 'kasa',
            receiptDefaultConnectionId: null,
            acknowledgedNoDocumentAt: null,
            outcome: { kind: 'route', connectionId: 'kasa' },
          },
        ],
      }),
      orderCheck: vi.fn().mockResolvedValue({
        items: [],
        summary: {
          waiting: 6,
          issued: 0,
          outcomes: [
            { decision: { kind: 'route', documentKind: 'invoice', connectionId: 'biuro' }, count: 4 },
            { decision: { kind: 'route', documentKind: 'fiscal-receipt', connectionId: 'kasa' }, count: 2 },
          ],
          outcomesCapped: false,
        },
        nextCursor: null,
        windowDays: 30,
        since: '2026-11-07T00:00:00.000Z',
      }),
      listRules: vi.fn().mockResolvedValue([
        { id: 'r1', connectionId: 'biuro', status: 'active' },
        { id: 'r2', connectionId: 'biuro', status: 'draft' },
      ]),
    },
    salesDocumentBatch: {
      getOverview: vi.fn().mockResolvedValue({
        connectionId: 'batched',
        schedules: [
          {
            documentKind: 'invoice',
            batched: true,
            frequency: 'daily',
            time: '23:00',
            everyHours: null,
            timeZone: 'Europe/Warsaw',
            nextSlots: options.nextSlot ? [{ segment: 'all', slotAt: options.nextSlot }] : [],
          },
        ],
        queueCounts: {},
        runningRun: null,
      }),
    },
  });
}

function render(apiClient = api(), viewer = false): void {
  renderWithProviders(<SalesDocumentsConnectionsScreen />, {
    apiClient,
    sessionAdapter: createAuthenticatedSessionAdapter(viewer ? VIEWER : undefined),
  });
}

const rowOf = async (name: string): Promise<HTMLElement> =>
  (await screen.findByText(name)).closest('li') as HTMLElement;

describe('SalesDocumentsConnectionsScreen', () => {
  afterEach(cleanup);

  it('should show a loading state while the connections load', () => {
    render(api({ pending: true }));
    expect(screen.getByText(/Loading the rules/)).toBeTruthy();
  });

  it('should show an error state when the connections fail to load', async () => {
    render(api({ fail: true }));
    expect(await screen.findByText('Sales documents could not be loaded')).toBeTruthy();
  });

  it('should say so when no connection issues documents', async () => {
    render(api({ connections: [SHOP] }));
    expect(await screen.findByText('No sales-document connections yet')).toBeTruthy();
  });

  it('should list only issuing connections, with what they issue and where they are used', async () => {
    render();
    const list = await screen.findByRole('list', { name: 'Connections that issue documents' });
    expect(within(list).queryByText('sklep.pl')).toBeNull();
    const biuro = await rowOf('Biuro Nowak');
    await waitFor(() => expect(within(biuro).getByText('Used in 1 rule.')).toBeTruthy());
    const kasa = await rowOf('Kasa sklep');
    expect(within(kasa).getByText('For the other orders: Poland, other countries.')).toBeTruthy();
    expect(within(kasa).getByText('Receipt')).toBeTruthy();
    expect(within(kasa).getByText('Invoice')).toBeTruthy();
  });

  it('should show each issue mode with its hint', async () => {
    render(api({ connections: [BIURO, KASA, BATCHED], nextSlot: '2026-12-07T22:00:00.000Z' }));
    const biuro = await rowOf('Biuro Nowak');
    expect(
      within(biuro).getByRole('radio', { name: 'Manually' }).getAttribute('aria-checked')
    ).toBe('true');
    expect(
      within(biuro).getByText('It waits in the order until someone clicks Issue.')
    ).toBeTruthy();
    const kasa = await rowOf('Kasa sklep');
    expect(
      within(kasa).getByRole('radio', { name: 'After payment' }).getAttribute('aria-checked')
    ).toBe('true');
    const batched = await rowOf('Faktury Erli');
    expect(await within(batched).findByText(/^Next batch/)).toBeTruthy();
    expect(
      within(batched).getByRole('link', { name: 'Schedule and queue' }).getAttribute('href')
    ).toBe('/settings/sales-documents/connections/batched/batches');
  });

  it('should say a batched connection has no schedule yet when no slot is planned', async () => {
    render(api({ connections: [BATCHED] }));
    expect(await screen.findByText(/No batch schedule is set yet/)).toBeTruthy();
  });

  it('should change the issue mode only after a dialog that states the effect and the count', async () => {
    const update = vi.fn().mockResolvedValue(KASA);
    render(api({ update }));
    const kasa = await rowOf('Kasa sklep');
    fireEvent.click(within(kasa).getByRole('radio', { name: 'Manually' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kasa sklep: manually?' });
    expect(await within(dialog).findByText(/2 orders/)).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change to: manually' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    const configs = update.mock.calls.map((c) => (c[1] as { config: Record<string, unknown> }).config);
    expect(JSON.stringify(configs)).toContain('manual');
    expect(await screen.findByText('Kasa sklep now issues documents manually.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('should leave the mode alone when the dialog is cancelled', async () => {
    const update = vi.fn().mockResolvedValue(BIURO);
    render(api({ update }));
    const biuro = await rowOf('Biuro Nowak');
    fireEvent.click(within(biuro).getByRole('radio', { name: 'In batches' }));
    const dialog = await screen.findByRole('dialog', { name: 'Biuro Nowak: in batches?' });
    expect(await within(dialog).findByText(/4 invoices/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it('should batch only invoices: a receipt issuer gets the option disabled with the reason', async () => {
    render();
    const kasa = await rowOf('Kasa sklep');
    expect(within(kasa).getByRole('radio', { name: 'In batches' })).toBeDisabled();
    const group = within(kasa).getByRole('radiogroup');
    const reason = document.getElementById(group.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toMatch(/Batches are for invoices only/);
    const biuro = await rowOf('Biuro Nowak');
    expect(within(biuro).getByRole('radio', { name: 'In batches' })).not.toBeDisabled();
  });

  it('should ask to renew a connection that needs reauth instead of offering the choice', async () => {
    render(api({ connections: [{ ...KASA, status: 'needs_reauth' }] }));
    const kasa = await rowOf('Kasa sklep');
    expect(within(kasa).getByText('needs renewal')).toBeTruthy();
    expect(within(kasa).queryByRole('radiogroup')).toBeNull();
    expect(within(kasa).getByRole('link', { name: 'Renew' }).getAttribute('href')).toBe(
      '/connections/kasa'
    );
  });

  it('should show the issue mode locked to a read-only role', async () => {
    render(api(), true);
    const biuro = await rowOf('Biuro Nowak');
    for (const radio of within(biuro).getAllByRole('radio')) expect(radio).toBeDisabled();
    expect(within(biuro).getByRole('radio', { name: 'Manually' }).getAttribute('aria-checked')).toBe('true');
  });

  it('should show a read-only role the same issue mode an admin sees, though its config is redacted', async () => {
    // The API hands a viewer `config: {}`; the mode reaches it through the issue-modes read.
    const redacted = [BIURO, KASA].map((c) => ({ ...c, config: {} }));
    const client = api({ connections: redacted });
    client.salesDocumentRules.listIssueModes = vi
      .fn()
      .mockResolvedValue(issueModesFromConnections([BIURO, KASA]));
    render(client, true);
    const kasa = await rowOf('Kasa sklep');
    expect(within(kasa).getByRole('radio', { name: 'After payment' }).getAttribute('aria-checked')).toBe('true');
    const biuro = await rowOf('Biuro Nowak');
    expect(within(biuro).getByRole('radio', { name: 'Manually' }).getAttribute('aria-checked')).toBe('true');
  });

  it('should not write anything when arrows sweep across the issue modes', async () => {
    const update = vi.fn().mockResolvedValue(BIURO);
    render(api({ update }));
    const biuro = await rowOf('Biuro Nowak');
    const button = within(biuro).getByRole('radio', { name: 'Manually' });
    button.focus();
    fireEvent.keyDown(button, { key: 'ArrowRight' });
    fireEvent.keyDown(within(biuro).getByRole('radio', { name: 'In batches' }), { key: 'ArrowRight' });
    expect(update).not.toHaveBeenCalled();
    expect(within(biuro).getByRole('radio', { name: 'After payment' })).toHaveFocus();
  });

  it('should check no mode and name each kind when the two kinds issue differently', async () => {
    const mixed = connection({
      ...KASA,
      config: {
        salesDocument: { documentKind: 'both', triggerModels: { invoice: 'manual', 'fiscal-receipt': 'auto-on-paid' } },
      },
    });
    render(api({ connections: [mixed] }));
    const kasa = await rowOf('Kasa sklep');
    for (const radio of within(kasa).getAllByRole('radio')) {
      expect(radio.getAttribute('aria-checked')).toBe('false');
    }
    expect(within(kasa).getByText(/Invoices: manually, receipts: after payment/)).toBeTruthy();
  });

  it('should show what a connection can issue as plain labels, not toggles', async () => {
    render();
    const kasa = await rowOf('Kasa sklep');
    expect(within(kasa).getByText('Receipt')).toBeTruthy();
    expect(within(kasa).queryByRole('checkbox')).toBeNull();
  });

  it('should declare invoices before it puts an issuer on batches, so the batch run picks it up', async () => {
    const update = vi.fn().mockResolvedValue(BIURO);
    render(api({ update }));
    const biuro = await rowOf('Biuro Nowak');
    fireEvent.click(within(biuro).getByRole('radio', { name: 'In batches' }));
    const dialog = await screen.findByRole('dialog', { name: 'Biuro Nowak: in batches?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change to: in batches' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    const first = (update.mock.calls[0][1] as { config: { salesDocument: { documentKind: string } } }).config;
    expect(first.salesDocument.documentKind).toBe('invoice');
  });
});
