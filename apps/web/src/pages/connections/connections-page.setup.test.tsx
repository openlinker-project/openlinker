import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { useLocation } from 'react-router-dom';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../test/test-utils';
import type {
  SalesSpacePatch,
  SalesSpacesOverview,
  SetupPlan,
} from '../../features/sales-spaces/api/sales-spaces.types';
import { connection, salesSpace, smallShop } from '../../features/sales-spaces/testing/overview';
import { ConnectionsPage } from './connections-page';

const plan = (over: Partial<SetupPlan> = {}): SetupPlan => ({
  guide: true,
  items: [],
  marketplaceLabels: false,
  ...over,
});
const Address = (): ReactElement => {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
};

/** A server that keeps what it is told, so a reload shows what was saved. */
function serve(
  overview: SalesSpacesOverview,
  more: Record<string, unknown> = {}
): {
  overview: SalesSpacesOverview;
  update: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  test: Mock<(id: string) => Promise<unknown>>;
  open: (route?: string, state?: unknown) => void;
} {
  const update = vi.fn((id: string, patch: SalesSpacePatch) => {
    overview.salesSpaces = overview.salesSpaces.map((f) => (f.id === id ? { ...f, ...patch } : f));
    return Promise.resolve(overview.salesSpaces.find((f) => f.id === id));
  });
  const createSalesSpace = vi.fn((input: SalesSpacePatch & { name: string }) => {
    const made = { ...salesSpace('f9', input.name), setupPlan: input.setupPlan ?? null };
    overview.salesSpaces = [...overview.salesSpaces, made];
    return Promise.resolve(made);
  });
  const create = vi.fn(
    (input: {
      name: string;
      platformType: string;
      salesSpaceId?: string;
      setupItemId?: string;
    }) => {
      overview.connections = [
        ...overview.connections,
        connection('new', input.platformType, ['Invoicing'], {
          name: input.name,
          salesSpaceId: input.salesSpaceId ?? null,
        }),
      ];
      overview.salesSpaces = overview.salesSpaces.map((f) =>
        f.id === input.salesSpaceId && f.setupPlan
          ? {
              ...f,
              setupPlan: {
                ...f.setupPlan,
                items: f.setupPlan.items.map((item) =>
                  item.id === input.setupItemId ? { ...item, connectionId: 'new' } : item
                ),
              },
            }
          : f
      );
      return Promise.resolve({ ...sampleConnection, id: 'new', name: input.name });
    }
  );
  const test = vi
    .fn<(id: string) => Promise<unknown>>()
    .mockResolvedValue({ success: true, outcome: 'ok' });
  return {
    overview,
    update,
    create,
    test,
    open: (route = '/connections') => {
      renderWithProviders(
        <>
          <ConnectionsPage />
          <Address />
        </>,
        {
          route,
          sessionAdapter: createAuthenticatedSessionAdapter(),
          apiClient: createMockApiClient({
            salesSpaces: {
              getOverview: vi.fn(() => Promise.resolve(structuredClone(overview))),
              create: createSalesSpace,
              update,
            } as never,
            connections: {
              ...more,
              create,
              test,
              list: vi.fn().mockResolvedValue([]),
            } as never,
          }),
        }
      );
    },
  };
}
const guide = (): HTMLElement => screen.getByRole('region', { name: 'Guide' });
const tile = (name: RegExp): HTMLElement => within(guide()).getByRole('checkbox', { name });
const click = (name: string | RegExp): Promise<void> =>
  userEvent.click(within(guide()).getByRole('button', { name }));

describe('Setting up a sales space', () => {
  beforeEach(() => {
    window.scrollBy = vi.fn() as never;
  });
  afterEach(cleanup);

  it('should ask step by step, let nobody pass without an answer, and survive a reload', async () => {
    const server = serve({ salesSpaces: [], connections: [], oms: null });
    server.open();
    await screen.findByText('Start with the name of the sales space');
    await click('Next');
    expect(within(guide()).getByRole('alert')).toHaveTextContent('Enter the name of the space.');
    await userEvent.type(screen.getByRole('textbox', { name: 'Space name' }), 'Acme');
    await click('Next');

    const steps: [string, RegExp, string][] = [
      ['Where do you sell?', /^Allegro/, 'Next: products'],
      ['Where do products and stock come from?', /^Skip products/, 'Next: shipping'],
      ['How do you ship parcels?', /^InPost/, 'Next: invoices'],
      ['What issues your invoices and receipts?', /^Skip invoices/, 'Connect selected (2)'],
    ];
    for (const [question, answer, next] of steps) {
      await within(await screen.findByRole('region', { name: 'Guide' })).findByText(question);
      const go = (): HTMLElement => within(guide()).getByRole('button', { name: next });
      if (next !== steps[3][2]) expect(go()).toBeDisabled();
      await userEvent.click(tile(answer));
      expect(go()).toBeEnabled();
      cleanup();
      server.open();
      expect(await screen.findByText(question)).toBeInTheDocument();
      expect(tile(answer)).toBeChecked();
      await userEvent.click(go());
    }
    expect(await screen.findByText('Connect: Allegro')).toBeInTheDocument();
    expect(server.overview.salesSpaces[0].skippedSteps).toEqual(['products', 'invoices']);
    expect(
      server.overview.salesSpaces[0].setupPlan?.items.map((i) => [i.platformType, i.roles])
    ).toEqual([
      ['allegro', ['sales']],
      ['inpost', ['shipping']],
    ]);
  });

  it('should refuse the name of a sales space that is there already', async () => {
    const { open, overview } = serve(smallShop('Łąka'));
    open('/connections?space=new');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Space name' }), 'laka');
    await click('Next');
    expect(screen.getByText('You already have a space with this name.')).toBeInTheDocument();
    expect(overview.salesSpaces).toHaveLength(1);
  });

  it('should connect with the wizard of the platform, check it and stay on the page', async () => {
    const overview = smallShop();
    overview.connections = overview.connections.filter((c) => c.id !== 'papers');
    overview.salesSpaces[0].setupPlan = plan({
      items: [
        { id: 'i1', platformType: 'infakt', roles: ['invoices'] },
        { id: 'i2', platformType: 'erli', roles: ['sales'] },
      ],
    });
    const { open, create, test } = serve(overview);
    open('/connections?connect=i1');
    await userEvent.type(
      await screen.findByLabelText(/^Connection name/, {}, { timeout: 5000 }),
      'My inFakt'
    );
    await userEvent.type(screen.getByLabelText(/^API key/i), 'secret');
    await userEvent.click(screen.getByRole('button', { name: /^Connect/ }));
    expect(await screen.findByText('My inFakt is connected')).toBeInTheDocument();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ platformType: 'infakt', salesSpaceId: 'f1', setupItemId: 'i1' })
    );
    // The webhook question of this platform comes first.
    await userEvent.click(within(screen.getByRole('dialog')).getAllByRole('button')[0]);

    await click('Check connection');
    expect(await screen.findByText('The connection works, inFakt responds.')).toBeInTheDocument();
    expect(test).toHaveBeenCalledWith('new', { recordLogin: true });
    await click('Next: Erli');
    expect(await screen.findByText('Connect: Erli')).toBeInTheDocument();
    expect(screen.getByTestId('address')).toHaveTextContent('/connections?connect=i2');
  });

  it('should still show the bank account for transfers after the wizard is folded away', async () => {
    const overview = smallShop();
    overview.connections = overview.connections.filter((c) => c.id !== 'papers');
    overview.salesSpaces[0].setupPlan = plan({
      items: [{ id: 'i1', platformType: 'infakt', roles: ['invoices'] }],
    });
    const { open } = serve(overview, {
      getBankAccounts: vi.fn().mockResolvedValue([
        { id: 'b1', accountNumber: 'PL001', bankName: 'mBank', isDefault: true },
        { id: 'b2', accountNumber: 'PL002', bankName: 'ING', isDefault: false },
      ]),
    });
    open('/connections?connect=i1');
    await userEvent.type(
      await screen.findByLabelText(/^Connection name/, {}, { timeout: 5000 }),
      'My inFakt'
    );
    await userEvent.type(screen.getByLabelText(/^API key/i), 'secret');
    await userEvent.selectOptions(screen.getByLabelText(/payment method/i), 'transfer');
    await userEvent.click(screen.getByRole('button', { name: /^Connect/ }));
    await screen.findByText('My inFakt is connected');
    await userEvent.click(within(screen.getByRole('dialog')).getAllByRole('button')[0]);
    const account = await screen.findByLabelText(/bank account/i);
    expect(account).toBeVisible();
    expect(account).toHaveValue('b1');
  });

  it('should ask whose contract it is when there are several sales spaces', async () => {
    const overview = smallShop();
    overview.salesSpaces.push(salesSpace('f2', 'Second'));
    overview.connections = overview.connections.filter((c) => c.id !== 'parcels');
    overview.salesSpaces[0].setupPlan = plan({
      items: [{ id: 'i1', platformType: 'dhl', roles: ['shipping'] }],
    });
    const { open } = serve(overview);
    open('/connections?space=f1&connect=i1');
    const whose = await screen.findByLabelText('Whose contract is this?');
    expect(within(whose).getByRole('option', { name: 'Only My shop' })).toBeInTheDocument();
    await userEvent.selectOptions(whose, 'Ours, for many spaces');
    expect(whose).toHaveValue('ours');
  });

  it('should tell a refused login from a platform that is silent', async () => {
    const overview = smallShop();
    overview.salesSpaces[0].setupPlan = plan();
    const { open, test } = serve(overview);
    test.mockImplementation((id: string) =>
      Promise.resolve(
        id === 'parcels' ? { success: false, outcome: 'timeout' } : { success: true, outcome: 'ok' }
      )
    );
    open();
    await screen.findByText('Everything is connected');
    await click('Check connections');
    expect(await screen.findByText('parcels: does not respond')).toBeInTheDocument();
    expect(test).toHaveBeenCalledTimes(4);
    expect(screen.queryByText('All connections respond')).not.toBeInTheDocument();
    test.mockResolvedValue({ success: true, outcome: 'ok' });
    await click('Check connections');
    expect(await screen.findByText('All connections respond')).toBeInTheDocument();
    await click('Finish');
    expect(await screen.findByText('Everything works')).toBeInTheDocument();
    await waitFor(() => expect(overview.salesSpaces[0].setupPlan?.guide).toBe(false));
  });

  it('should take a tick back and say so when it cannot be saved', async () => {
    const { open, update } = serve({
      salesSpaces: [{ ...salesSpace('f1', 'Acme'), setupPlan: plan({ step: 'sales' }) }],
      connections: [],
      oms: null,
    });
    let refuse = (): void => undefined;
    update.mockReturnValueOnce(
      new Promise((_, reject) => {
        refuse = (): void => reject(new Error('down'));
      })
    );
    open();
    await within(await screen.findByRole('region', { name: 'Guide' })).findByText(
      'Where do you sell?'
    );
    await userEvent.click(tile(/^Allegro/));
    expect(tile(/^Allegro/)).toBeChecked();
    refuse();
    expect(await screen.findByText('Not saved')).toBeInTheDocument();
    await waitFor(() => expect(tile(/^Allegro/)).not.toBeChecked());
  });
});
