import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactElement } from 'react';
import { useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../shared/api/api-error';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../test/test-utils';
import type { SalesSpacesOverview } from '../../features/sales-spaces/api/sales-spaces.types';
import type { SalesSpacesApi } from '../../features/sales-spaces/api/sales-spaces.api';
import {
  connection,
  salesSpace,
  smallShop,
  wayTo,
} from '../../features/sales-spaces/testing/overview';
import { ConnectionsPage } from './connections-page';

function open(
  overview: SalesSpacesOverview,
  {
    route = '/connections',
    salesSpaces = {},
    admin = true,
    packing,
  }: {
    route?: string;
    salesSpaces?: Partial<SalesSpacesApi>;
    admin?: boolean;
    packing?: string;
  } = {}
): { getOverview: ReturnType<typeof vi.fn> } {
  const getOverview = vi.fn().mockResolvedValue(overview);
  const Address = (): ReactElement => <output data-testid="address">{useLocation().search}</output>;
  renderWithProviders(
    <>
      <ConnectionsPage />
      <Address />
    </>,
    {
      route,
      apiClient: createMockApiClient({
        salesSpaces: { getOverview, ...salesSpaces } as never,
        ...(packing && {
          fulfillmentAuthority: {
            getStatus: vi.fn().mockResolvedValue({
              rows: [{ question: 'sourcing', state: packing }],
              attention: { items: [], routine: [], orders: 0 },
              presets: [],
              applied: null,
            }),
          } as never,
        }),
      }),
      ...(admin ? { sessionAdapter: createAuthenticatedSessionAdapter() } : {}),
    }
  );
  return { getOverview };
}
const card = (name: string): HTMLElement =>
  within(screen.getByRole('region', { name: 'Connections map' })).getByRole('button', {
    name: new RegExp(`^${name}`),
    pressed: false,
  });

describe('ConnectionsPage', () => {
  afterEach(cleanup);

  it('should open an updated install straight on its sales space, with every account and one read', async () => {
    const { getOverview } = open(smallShop(null));
    expect(
      await screen.findByRole('button', { name: 'Name and colour', expanded: false })
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Connections' })).toBeInTheDocument();
    const map = screen.getByRole('region', { name: 'Connections map' });
    for (const name of ['shop.pl', 'market', 'parcels', 'papers']) {
      expect(within(map).getByText(name)).toBeInTheDocument();
    }
    expect(screen.getByText('Everything works')).toBeInTheDocument();
    expect(getOverview).toHaveBeenCalledTimes(1);
  });

  it('should say yesterday with the time', async () => {
    const overview = smallShop();
    const at = new Date();
    at.setDate(at.getDate() - 1);
    at.setHours(18, 40, 0, 0);
    Object.assign(overview.connections[1], { ordersToday: 0, lastOrderAt: at.toISOString() });
    open(overview);
    expect((await screen.findAllByText(/last yesterday .*40/)).length).toBeGreaterThan(0);
  });

  it('should show the error with a retry that reads again', async () => {
    const getOverview = vi
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue(smallShop());
    open(smallShop(), { salesSpaces: { getOverview } });
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Everything works')).toBeInTheDocument();
  });

  it('should limit the list to what a link asks for, and show all after clearing', async () => {
    const overview = smallShop();
    overview.connections[2] = { ...overview.connections[2], status: 'disabled' };
    open(overview, { route: '/connections?platformType=inpost&status=disabled' });
    expect(await screen.findByRole('radio', { name: 'List' })).toBeChecked();
    expect(screen.getByRole('button', { name: /^parcels turned off/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^market/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await userEvent.click(screen.getByRole('radio', { name: 'List' }));
    expect(screen.getByRole('button', { name: 'market' })).toBeInTheDocument();
  });

  it('should write the archive search to the address once, when the typing stops', async () => {
    let writes = 0;
    function Address(): ReactElement {
      const { search } = useLocation();
      useEffect(() => {
        writes += 1;
      }, [search]);
      return <output data-testid="address">{search}</output>;
    }
    const list = vi.fn().mockResolvedValue([
      { ...sampleConnection, id: 'a', name: 'Old shop', status: 'archived' },
      { ...sampleConnection, id: 'b', name: 'Closed stall', status: 'archived' },
    ]);
    renderWithProviders(
      <>
        <ConnectionsPage />
        <Address />
      </>,
      { route: '/connections?status=archived', apiClient: createMockApiClient({ connections: { list } }) }
    );
    const field = await screen.findByRole('searchbox');
    writes = 0;
    await userEvent.type(field, 'stall');
    expect(field).toHaveValue('stall');
    expect(screen.queryByText('Old shop')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('address')).toHaveTextContent('?status=archived&search=stall');
    });
    expect(writes).toBe(1);
  });

  it('should list archived connections for ?status=archived and let them be restored', async () => {
    const list = vi
      .fn()
      .mockResolvedValue([{ ...sampleConnection, name: 'Old shop', status: 'archived' }]);
    renderWithProviders(<ConnectionsPage />, {
      route: '/connections?status=archived',
      apiClient: createMockApiClient({
        salesSpaces: { getOverview: vi.fn().mockResolvedValue(smallShop()) } as never,
        connections: { list } as never,
      }),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });
    expect(await screen.findByRole('link', { name: /^Old shop/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ status: 'archived' }));
  });

  it('should say where orders are packed, on the map', async () => {
    open(smallShop(), { packing: 'assigned' });
    expect(await screen.findByText('in OpenLinker')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Packing/ })).toHaveAttribute(
      'href',
      '/settings/packing'
    );
    cleanup();
    open(smallShop(), { packing: 'default' });
    expect(await screen.findByText('somewhere else')).toBeInTheDocument();
  });

  it('should unfold the colour and the name from the header, under the name of the open space', async () => {
    open(smallShop());
    const line = await screen.findByRole('button', { name: 'Name and colour', expanded: false });
    expect(screen.getByRole('heading', { name: 'My shop' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();
    await userEvent.click(line);
    expect(screen.getByRole('button', { name: 'Rename' })).toBeInTheDocument();
    await userEvent.click(line);
    expect(screen.queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();
  });

  it('should leave the open company alone on the page, with an arrow back to all', async () => {
    const overview = smallShop();
    overview.salesSpaces.push(salesSpace('f2', 'Second'));
    open(overview, { route: '/connections?space=f1' });
    const back = await screen.findByRole('link', { name: /All spaces/ });
    expect(screen.queryByRole('button', { name: /Second/ })).not.toBeInTheDocument();
    await userEvent.click(back);
    expect(await screen.findByRole('button', { name: /Second/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /All spaces/ })).not.toBeInTheDocument();
  });

  it('should open the space the connections started in for a link that cannot know its id', async () => {
    const overview = smallShop();
    overview.salesSpaces.unshift(salesSpace('f2', 'Second'));
    overview.salesSpaces[1].isDefault = true;
    open(overview, { route: '/connections?space=default' });
    expect(await screen.findByRole('heading', { name: 'My shop' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Second/ })).not.toBeInTheDocument();
  });

  it('should show a viewer every answer and no way to change one', async () => {
    open(smallShop(), { route: '/connections?view=list', admin: false });
    expect(await screen.findByText('when paid')).toBeInTheDocument();
    for (const name of ['Rename', 'Add connection', /Change$/]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('should say the faults of every sales space on the page of all of them, not inside another one', async () => {
    const overview = smallShop();
    overview.salesSpaces.push(salesSpace('f2', 'Second'));
    overview.connections.push(
      connection('other', 'allegro', ['OrderSource'], {
        salesSpaceId: 'f2',
        status: 'needs_reauth',
        statusChangedAt: '2026-01-02T08:00:00.000Z',
        way: wayTo('x', 'y', 'z'),
        trouble: { kind: 'login', effects: ['orders-not-fetched'], salesSpaceIds: ['f2'] },
      })
    );
    open(overview);
    const faults = await screen.findByRole('region', { name: 'To fix' });
    expect(within(faults).getByText('Allegro asks you to log in again')).toBeInTheDocument();
    expect(within(faults).getByRole('button', { name: 'Log in to Allegro' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: /My shop/ }));
    await screen.findByRole('region', { name: 'Connections map' });
    expect(screen.queryByText('Allegro asks you to log in again')).not.toBeInTheDocument();
  });

  it('should ask for the space first when a link asks to add a connection', async () => {
    const overview = smallShop();
    overview.salesSpaces.push(salesSpace('f2', 'Second'));
    open(overview, { route: '/connections?add=all' });
    expect(await screen.findByText('Choose the space for the new connection.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Second/ }));
    expect(await screen.findByRole('checkbox', { name: /Allegro/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Use advanced mode' })).toHaveAttribute(
      'href',
      '/connections/new/advanced'
    );
  });

  it('should ask which space a stray connection goes to, and save the answer', async () => {
    const assignConnection = vi.fn().mockResolvedValue(undefined);
    const overview = smallShop();
    overview.salesSpaces.push(salesSpace('f2', 'Second'));
    overview.connections.push(
      connection('stray', 'allegro', ['OrderSource'], {
        salesSpaceId: null,
        way: wayTo('x', 'y', 'z'),
        trouble: { kind: 'no-sales-space', effects: [], salesSpaceIds: [] },
      })
    );
    open(overview, { salesSpaces: { assignConnection } });
    await userEvent.click(await screen.findByRole('button', { name: 'Assign' }));
    const question = await screen.findByRole('dialog', { name: 'Which space should stray be in?' });
    const assign = within(question).getByRole('button', { name: 'Assign' });
    expect(assign).toBeDisabled();
    await userEvent.click(within(question).getByRole('radio', { name: 'My shop' }));
    await userEvent.click(assign);
    await waitFor(() => expect(assignConnection).toHaveBeenCalledWith('stray', 'f1'));
  });

  it('should find a sales space by the name of its account when there are many sales spaces', async () => {
    const overview = smallShop();
    overview.salesSpaces.push(
      salesSpace('f2', 'Second'),
      salesSpace('f3', 'Third'),
      salesSpace('f4', 'Fourth')
    );
    overview.connections.push(connection('Żółw', 'erli', ['OrderSource'], { salesSpaceId: 'f3' }));
    open(overview);
    await userEvent.type(
      await screen.findByRole('searchbox', { name: 'Search space or connection' }),
      'zolw'
    );
    expect(screen.getByRole('button', { name: /Third/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Second/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('address')).toHaveTextContent('q=zolw');
  });

  it('should keep the search of the address after a reload', async () => {
    const overview = smallShop();
    overview.salesSpaces.push(
      salesSpace('f2', 'Second'),
      salesSpace('f3', 'Third'),
      salesSpace('f4', 'Fourth')
    );
    open(overview, { route: '/connections?q=third' });
    expect(await screen.findByRole('searchbox')).toHaveValue('third');
    expect(screen.getByRole('button', { name: /Third/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Second/ })).not.toBeInTheDocument();
  });

  it('should give the unnamed sales space a name in place', async () => {
    const update = vi.fn().mockResolvedValue(salesSpace('f1', 'Shop Ltd'));
    open(smallShop(null), { salesSpaces: { update } });
    await userEvent.click(await screen.findByRole('button', { name: 'Name and colour' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    const field = screen.getByRole('textbox', { name: 'Space name' });
    await userEvent.clear(field);
    await userEvent.type(field, 'Shop Ltd{Enter}');
    await waitFor(() => expect(update).toHaveBeenCalledWith('f1', { name: 'Shop Ltd' }));
  });

  it('should save a ready-made colour or a typed one, and warn about a twin', async () => {
    const overview = smallShop();
    overview.salesSpaces.push({ ...salesSpace('f2', 'Second'), color: '#3f8f5b' });
    const update = vi.fn().mockResolvedValue(overview.salesSpaces[0]);
    open(overview, { salesSpaces: { update } });
    await userEvent.click(await screen.findByRole('button', { name: /^My shop/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Name and colour' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Colour' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: 'Green' }));
    expect(screen.getByText('Second has almost the same colour.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Custom' }));
    const code = screen.getByRole('textbox', { name: 'Colour code' });
    await userEvent.clear(code);
    await userEvent.type(code, '#FFE900');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('f1', { color: '#ffe900' }));
  });
});

describe('the map', () => {
  afterEach(cleanup);

  it('should show who serves an account and whom a carrier serves', async () => {
    open(smallShop());
    await screen.findByText('Everything works');
    await userEvent.click(card('market'));
    expect(document.querySelectorAll('.m-frame')).toHaveLength(3);
    const panel = await screen.findByRole('dialog', { name: /market/ });
    // One row for each step of an order, in the order it happens.
    expect([...panel.querySelectorAll('dt')].map((step) => step.textContent)).toEqual([
      'The order goes to',
      'Shipping to a locker',
      'Shipping by courier',
      'Invoice',
    ]);
    expect(within(panel).getByRole('button', { name: 'Invoice: papers. Change' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await screen.findByRole('region', { name: 'Connections map' });
    expect(document.querySelectorAll('.m-frame'), 'closed, nothing stays lit').toHaveLength(0);
    await userEvent.click(card('parcels'));
    const carrier = await screen.findByRole('dialog', { name: /parcels/ });
    expect(within(carrier).getByText('Who uses it').nextSibling).toHaveTextContent('market');
  });

  it('should pile many accounts of one platform but never a broken one', async () => {
    const overview = smallShop();
    for (let i = 1; i <= 12; i += 1) {
      overview.connections.push(
        connection(`m${i}`, 'allegro', ['OrderSource'], {
          way: wayTo('shop.pl', 'parcels', 'papers'),
        })
      );
    }
    overview.connections.push(
      connection('broken', 'allegro', ['OrderSource'], {
        status: 'needs_reauth',
        way: wayTo('shop.pl', 'parcels', 'papers'),
        trouble: { kind: 'login', effects: ['orders-not-fetched'], salesSpaceIds: ['f1'] },
      })
    );
    open(overview);
    const pile = await screen.findByRole('button', { name: 'Allegro: 13 connections, show all' });
    expect(card('broken')).toBeInTheDocument();
    await userEvent.click(pile);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search connection' }), 'm12');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /m12/ }));
    expect(await screen.findByRole('dialog', { name: /m12/ })).toBeInTheDocument();
  });
});

describe('choosing who serves an account', () => {
  afterEach(cleanup);

  it('should save a choice made on the list and read the page again', async () => {
    const chooseServices = vi.fn().mockResolvedValue(undefined);
    const { getOverview } = open(smallShop(), {
      route: '/connections?view=list',
      salesSpaces: { chooseServices },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Where products come from: shop.pl. Change' })
    );
    await userEvent.click(screen.getByRole('radio', { name: /^No shop/ }));
    expect(chooseServices).toHaveBeenCalledWith('market', { shop: 'none' });
    await waitFor(() => expect(getOverview).toHaveBeenCalledTimes(2));
  });

  it('should offer one choice per step and no connection that is turned off', async () => {
    const overview = smallShop();
    overview.connections.push(
      connection('sleeping', 'dpd', ['ShippingProviderManager'], { status: 'disabled' })
    );
    const chooseServices = vi.fn().mockResolvedValue(undefined);
    open(overview, { salesSpaces: { chooseServices } });
    await screen.findByText('Everything works');
    await userEvent.click(card('market'));
    await userEvent.click(await screen.findByRole('button', { name: /^Shipping by courier/ }));
    expect(screen.queryByRole('radio', { name: /sleeping/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('radio', { name: /^Outside OpenLinker/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('radio', { name: /^Outside OpenLinker/ }));
    expect(chooseServices).toHaveBeenCalledWith('market', { courier: 'none' });
  });

  it('should say which other shop gets the orders, and stop it only when asked to', async () => {
    const overview = smallShop();
    overview.connections.push(
      connection('second.pl', 'prestashop', ['ProductMaster', 'OrderProcessorManager'])
    );
    const way = overview.connections.find((c) => c.id === 'market')?.way;
    if (way) way.orders = { onlyToShop: false, otherShopIds: ['second.pl'] };
    const chooseServices = vi.fn().mockResolvedValue(undefined);
    open(overview, { route: '/connections?view=list', salesSpaces: { chooseServices } });
    expect(await screen.findByText('orders also go to: second.pl')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: /^Where products come from: shop.pl/ })
    );
    const oneShop = screen.getByRole('checkbox', { name: /^Orders only to this shop/ });
    expect(oneShop).not.toBeChecked();
    await userEvent.click(oneShop);
    expect(chooseServices).toHaveBeenCalledWith('market', { onlyToShop: true });
  });

  it('should name the other shops of every account chosen together', async () => {
    const overview = smallShop();
    for (const name of ['second.pl', 'third.pl']) {
      overview.connections.push(
        connection(name, 'prestashop', ['ProductMaster', 'OrderProcessorManager'])
      );
    }
    const to = (id: string): NonNullable<ReturnType<typeof connection>['way']> => ({
      ...wayTo('shop.pl', 'parcels', 'papers'),
      orders: { onlyToShop: false, otherShopIds: [id] },
    });
    const market = overview.connections.find((c) => c.id === 'market');
    if (market) market.way = to('second.pl');
    overview.connections.push(
      connection('market-2', 'allegro', ['OrderSource', 'OfferManager'], { way: to('third.pl') })
    );
    open(overview, { route: '/connections?view=list' });
    await userEvent.click(
      (await screen.findAllByRole('button', { name: /^Where products come from: shop.pl/ }))[0]
    );
    expect(screen.getByText(/^Otherwise they also go to: .*second.pl.*third.pl/)).toBeInTheDocument();
  });

  it('should offer no "only this shop" for a source of products that takes no orders', async () => {
    const overview = smallShop();
    const source = overview.connections.find((c) => c.id === 'shop.pl');
    if (source) source.enabledCapabilities = ['ProductMaster'];
    overview.connections.push(
      connection('second.pl', 'prestashop', ['ProductMaster', 'OrderProcessorManager'])
    );
    const way = overview.connections.find((c) => c.id === 'market')?.way;
    if (way) way.orders = { onlyToShop: false, otherShopIds: ['second.pl'] };
    open(overview, { route: '/connections?view=list' });
    expect(await screen.findByText('orders also go to: second.pl')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Where products come from: shop.pl/ }));
    expect(screen.queryByRole('checkbox', { name: /^Orders only to this shop/ })).toBeNull();
  });

  it('should keep the old value and say why when the choice is refused', async () => {
    const chooseServices = vi.fn().mockRejectedValue(new ApiError('Turned off', 409, undefined));
    open(smallShop(), { route: '/connections?view=list', salesSpaces: { chooseServices } });
    await userEvent.click(await screen.findByRole('button', { name: /Who issues the documents/ }));
    await userEvent.click(screen.getByRole('radio', { name: 'We do not issue' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'papers' })).toBeChecked();
  });

  it('should slide out a card with the way to the connection page on one click', async () => {
    renderWithProviders(<ConnectionsPage />, {
      route: '/connections',
      apiClient: createMockApiClient({
        salesSpaces: { getOverview: vi.fn().mockResolvedValue(smallShop()) } as never,
      }),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });
    await screen.findByText('Everything works');
    await userEvent.click(card('parcels'));
    const panel = await screen.findByRole('dialog');
    expect(within(panel).getByRole('link', { name: 'Open the connection page' })).toHaveAttribute(
      'href',
      '/connections/parcels'
    );
    await userEvent.click(within(panel).getByRole('button', { name: /Previous/ }));
    expect(
      within(await screen.findByRole('dialog')).getByRole('link', {
        name: 'Open the connection page',
      })
    ).not.toHaveAttribute('href', '/connections/parcels');
  });

  it('should start a sync and check the connection from its card, without leaving the page', async () => {
    const test = vi.fn().mockResolvedValue({ success: true, latencyMs: 12 });
    renderWithProviders(<ConnectionsPage />, {
      route: '/connections',
      apiClient: createMockApiClient({
        salesSpaces: { getOverview: vi.fn().mockResolvedValue(smallShop()) } as never,
        connections: {
          test,
          getById: vi.fn().mockResolvedValue({
            ...sampleConnection,
            id: 'market',
            name: 'market',
            supportedCapabilities: ['OrderSource'],
          }),
        } as never,
      }),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });
    await screen.findByText('Everything works');
    await userEvent.click(card('market'));
    await userEvent.click(await screen.findByRole('button', { name: 'Check connection' }));
    expect(test).toHaveBeenCalledWith('market');
    expect(await screen.findByTestId('connection-test-line')).toBeInTheDocument();
    const sync = screen.getByRole('button', { name: 'Sync now' });
    await waitFor(() => expect(sync).toBeEnabled());
    await userEvent.click(sync);
    expect(await screen.findByRole('combobox', { name: 'Job type' })).toHaveValue('marketplace.orders.poll');
  });

  it('should offer a carrier no sync', async () => {
    open(smallShop(), { route: '/connections' });
    await screen.findByText('Everything works');
    await userEvent.click(card('parcels'));
    expect(await screen.findByRole('button', { name: 'Check connection' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument();
  });

  it('should say how many accounts lose their carrier before turning it off', async () => {
    const disable = vi.fn().mockResolvedValue(sampleConnection);
    renderWithProviders(<ConnectionsPage />, {
      route: '/connections',
      apiClient: createMockApiClient({
        salesSpaces: { getOverview: vi.fn().mockResolvedValue(smallShop()) } as never,
        connections: { disable } as never,
      }),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });
    await screen.findByText('Everything works');
    await userEvent.click(card('parcels'));
    await userEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    expect(screen.getByText(/1 connection will have no carrier\./)).toBeInTheDocument();
    expect(disable).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(disable).toHaveBeenCalledWith('parcels'));
  });

  it('should say the login data works only after the platform accepted it', async () => {
    const overview = smallShop();
    overview.connections[2] = {
      ...overview.connections[2],
      status: 'needs_reauth',
      statusChangedAt: '2026-01-02T08:00:00.000Z',
      trouble: { kind: 'key', effects: ['labels-not-printed'], salesSpaceIds: ['f1'] },
    };
    const updateCredentials = vi.fn().mockResolvedValue(undefined);
    const test = vi
      .fn()
      .mockResolvedValueOnce({ success: false, outcome: 'unauthorized' })
      .mockResolvedValue({ success: true, outcome: 'ok' });
    renderWithProviders(<ConnectionsPage />, {
      sessionAdapter: createAuthenticatedSessionAdapter(),
      apiClient: createMockApiClient({
        salesSpaces: { getOverview: vi.fn().mockResolvedValue(overview) } as never,
        connections: {
          updateCredentials,
          test,
          getById: vi.fn().mockResolvedValue({
            ...sampleConnection,
            id: 'parcels',
            platformType: 'inpost',
            credentialsBacked: true,
          }),
        } as never,
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Fix login data' }));
    const panel = await screen.findByRole('dialog');
    const save = within(panel).getByRole('button', { name: 'Check and save' });
    await userEvent.click(save);
    expect(within(panel).getByText('Fill in this field.')).toBeInTheDocument();
    expect(updateCredentials).not.toHaveBeenCalled();
    await userEvent.type(within(panel).getByLabelText('API token'), 'wrong');
    await userEvent.click(save);
    expect(
      await within(panel).findByText(/InPost still refuses this data/)
    ).toBeInTheDocument();
    await userEvent.click(save);
    expect(await screen.findByText('parcels works again.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(updateCredentials).toHaveBeenCalledTimes(2);
    expect(updateCredentials).toHaveBeenCalledWith('parcels', { apiToken: 'wrong' });
  });

  it('should say on a tile what the platform can do and how many connections there are', async () => {
    renderWithProviders(<ConnectionsPage />, {
      route: '/connections?add=all',
      sessionAdapter: createAuthenticatedSessionAdapter(),
      apiClient: createMockApiClient({
        salesSpaces: { getOverview: vi.fn().mockResolvedValue(smallShop()) } as never,
        adapters: {
          list: vi.fn().mockResolvedValue([
            {
              adapterKey: 'e',
              platformType: 'eparagony',
              supportedCapabilities: ['Fiscalization', 'Invoicing'],
            },
            {
              adapterKey: 'i',
              platformType: 'inpost',
              supportedCapabilities: ['ShippingProviderManager'],
            },
          ]),
        },
      }),
    });
    expect(
      await screen.findByRole('checkbox', { name: /^eparagony\.pl\s*Invoices and receipts$/ })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: /^InPost\s*Shipping\s*you have 1 connection$/ })
    ).toBeInTheDocument();
  });

  it('should lead to the archive when something is in it, and archive what is turned off', async () => {
    const overview = smallShop();
    const off = overview.connections.find((c) => c.id === 'parcels');
    if (off) off.status = 'disabled';
    const parcels = {
      ...sampleConnection,
      id: 'parcels',
      name: 'parcels',
      platformType: 'inpost',
      status: 'disabled' as const,
    };
    let archived = [{ ...parcels, id: 'old', status: 'archived' }];
    const archive = vi.fn(() => {
      archived = [...archived, { ...parcels, status: 'archived' }];
      overview.connections = overview.connections.filter((c) => c.id !== 'parcels');
      return Promise.resolve({ ...parcels, status: 'archived' });
    });
    renderWithProviders(<ConnectionsPage />, {
      sessionAdapter: createAuthenticatedSessionAdapter(),
      apiClient: createMockApiClient({
        salesSpaces: {
          getOverview: vi.fn(() => Promise.resolve(structuredClone(overview))),
        } as never,
        connections: {
          getById: vi.fn().mockResolvedValue(parcels),
          list: vi.fn(() => Promise.resolve(archived)),
          archive,
        } as never,
      }),
    });
    expect(await screen.findByRole('link', { name: 'Archived connections: 1' })).toHaveAttribute(
      'href',
      '/connections?status=archived'
    );
    await userEvent.click(await screen.findByRole('button', { name: /parcels Turned off/i }));
    const panel = await screen.findByRole('dialog');
    expect(within(panel).getByText('Turned off')).toBeInTheDocument();
    await userEvent.click(await within(panel).findByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('Archive this connection?')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Type "parcels" to confirm'), 'parcels');
    await userEvent.click(screen.getByRole('button', { name: 'Archive connection' }));
    // The map and the way to the archive say it without a reload.
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /parcels Turned off/i })).not.toBeInTheDocument()
    );
    expect(archive).toHaveBeenCalledWith('parcels');
    expect(
      await screen.findByRole('link', { name: 'Archived connections: 2' })
    ).toBeInTheDocument();
  });
});
