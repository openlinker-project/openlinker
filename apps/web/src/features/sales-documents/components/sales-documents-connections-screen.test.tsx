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
    await waitFor(() => expect(within(biuro).getByText('1 rule')).toBeTruthy());
    const kasa = await rowOf('Kasa sklep');
    expect(within(kasa).getByText('default: PL, rest of the world')).toBeTruthy();
    expect(within(kasa).getByText('Receipt')).toBeTruthy();
    expect(within(kasa).getByText('Invoice')).toBeTruthy();
  });

  it('should show each issue mode with its hint', async () => {
    render(api({ connections: [BIURO, KASA, BATCHED], nextSlot: '2026-12-07T22:00:00.000Z' }));
    const biuro = await rowOf('Biuro Nowak');
    expect(
      within(biuro).getByRole('radio', { name: 'With a button' }).getAttribute('aria-checked')
    ).toBe('true');
    expect(
      within(biuro).getByText('It waits in the order until someone clicks Issue.')
    ).toBeTruthy();
    const kasa = await rowOf('Kasa sklep');
    expect(
      within(kasa).getByRole('radio', { name: 'Once paid' }).getAttribute('aria-checked')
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

  it('should write the trigger model for every kind when the issue mode changes', async () => {
    const update = vi.fn().mockResolvedValue(KASA);
    render(api({ update }));
    const kasa = await rowOf('Kasa sklep');
    fireEvent.click(within(kasa).getByRole('radio', { name: 'In batches' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    const configs = update.mock.calls.map(
      (c) => (c[1] as { config: Record<string, unknown> }).config
    );
    expect(JSON.stringify(configs)).toContain('batched');
    expect(await screen.findByText('Kasa sklep: in batches.')).toBeTruthy();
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
    expect(within(biuro).queryByRole('radiogroup')).toBeNull();
    expect(within(biuro).getByText('With a button')).toBeTruthy();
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
    expect(within(kasa).getByText('Once paid')).toBeTruthy();
    expect(within(kasa).queryByText('With a button')).toBeNull();
    const biuro = await rowOf('Biuro Nowak');
    expect(within(biuro).getByText('With a button')).toBeTruthy();
  });

  it('should not write anything when arrows sweep across the issue modes', async () => {
    const update = vi.fn().mockResolvedValue(BIURO);
    render(api({ update }));
    const biuro = await rowOf('Biuro Nowak');
    const button = within(biuro).getByRole('radio', { name: 'With a button' });
    button.focus();
    fireEvent.keyDown(button, { key: 'ArrowRight' });
    fireEvent.keyDown(within(biuro).getByRole('radio', { name: 'In batches' }), { key: 'ArrowRight' });
    expect(update).not.toHaveBeenCalled();
    expect(within(biuro).getByRole('radio', { name: 'Once paid' })).toHaveFocus();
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
    expect(within(kasa).getByText(/Invoices: with a button, receipts: once paid/)).toBeTruthy();
  });

  it('should save what a connection issues as its document kind', async () => {
    const update = vi.fn().mockResolvedValue(KASA);
    render(api({ update }));
    const kasa = await rowOf('Kasa sklep');
    const group = within(kasa).getByRole('group', { name: 'What Kasa sklep issues' });
    fireEvent.click(within(group).getAllByRole('checkbox')[0]);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const config = (update.mock.calls[0][1] as { config: { salesDocument: { documentKind: string } } }).config;
    expect(config.salesDocument.documentKind).toBe('fiscal-receipt');
  });
});
