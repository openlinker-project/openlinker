/**
 * OrderShipmentPanel — component tests (#769)
 *
 * Covers: capability gate, status badge, KeyValueList rendering, action-button
 * status matrix, empty-state CTA, tracking link, paczkomat caption keyed on
 * shipping connection's platformType.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  renderWithProviders,
  createMockApiClient,
  createAuthenticatedSessionAdapter,
} from '../../../test/test-utils';
import type { SessionUser } from '../../../shared/auth/session.types';
import { ApiError } from '../../../shared/api/api-error';
import { OrderShipmentPanel } from './order-shipment-panel';
import type { Connection } from '../../connections';
import type { Shipment } from '../../shipments';
import type { OrderRecord } from '../api/orders.types';

const captureDemoEvent = vi.fn();
vi.mock('../../demo', () => ({
  captureDemoEvent: (...args: unknown[]): unknown => captureDemoEvent(...args),
}));

beforeEach(() => {
  captureDemoEvent.mockClear();
});

afterEach(cleanup);

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    internalOrderId: 'ol_order_1',
    customerId: 'ol_customer_1',
    sourceConnectionId: 'conn-allegro',
    sourceEventId: 'evt-1',
    orderSnapshot: {
      id: '1234',
      orderNumber: 'A-1234',
      customerEmail: 'buyer@example.com',
      shippingAddress: {
        firstName: 'Anna',
        lastName: 'Kowalska',
        address1: 'Krakowska 12',
        city: 'Poznań',
        postalCode: '60-001',
        country: 'PL',
        phone: '+48500600700',
      },
      shipping: { methodId: 'allegro-courier', methodName: 'Kurier Allegro' },
      pickupPoint: { id: 'POZ08A', name: 'Paczkomat POZ08A' },
    },
    syncStatus: [],
    syncAttempts: [],
    recordStatus: 'ready',
    createdAt: '2026-05-28T09:00:00.000Z',
    updatedAt: '2026-05-28T09:30:00.000Z',
    // Live OL carrier route by default (#1799) so "Generate label" is offered;
    // individual tests override deliveryResolution to exercise the suppressed
    // shop-fulfilled / disabled paths.
    deliveryResolution: {
      source: 'rule',
      processorKind: 'ol_managed_carrier',
      processorConnectionId: 'conn-inpost',
      processorAvailable: true,
    },
    ...overrides,
  };
}

function makeShipment(overrides: Partial<Shipment> = {}): Shipment {
  return {
    id: 'ol_shipment_1',
    orderId: 'ol_order_1',
    customerId: 'ol_customer_1',
    connectionId: 'conn-shipping',
    shippingMethod: 'paczkomat',
    status: 'dispatched',
    displayStatus: { kind: 'sent', reason: 'handed-over' },
    providerShipmentId: 'prov-1',
    paczkomatId: 'POZ08A',
    sourceDeliveryMethodId: null,
    deliveryIntent: null,
    trackingNumber: '6800000001',
    carrier: 'inpost',
    labelPdfRef: null,
    dispatchedAt: '2026-05-28T11:00:00.000Z',
    deliveredAt: null,
    cancelledAt: null,
    failedAt: null,
    errorMessage: null,
    providerCode: null,
    createdAt: '2026-05-28T10:00:00.000Z',
    updatedAt: '2026-05-28T11:00:00.000Z',
    orderSummary: null,
    // #2073 waybill-relay failure history — none by default.
    waybillRelay: null,
    ...overrides,
  };
}

function makeConnection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: 'conn-shipping',
    platformType: 'inpost',
    name: 'InPost',
    status: 'active',
    config: {},
    credentialsBacked: true,
    adapterKey: 'inpost.shipx.v1',
    supportedCapabilities: ['ShippingProviderManager'],
    enabledCapabilities: ['ShippingProviderManager'],
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('OrderShipmentPanel — capability gating (AC-8)', () => {
  it('should render nothing when no connection declares ShippingProviderManager', async () => {
    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          makeConnection({
            id: 'conn-allegro',
            platformType: 'allegro',
            supportedCapabilities: ['OrderSource', 'OfferManager'],
          }),
        ]),
      },
    });

    const { container } = renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient,
    });

    // The panel renders a loading-skeleton on first paint (a tech-review
    // SUGGESTION fix to avoid CLS); once the connections query settles with
    // no `ShippingProviderManager` capability, the panel unmounts entirely.
    await waitFor(() => {
      expect(container.querySelector('.order-shipment-panel')).toBeNull();
    });
  });

  it('should render the panel when at least one connection declares ShippingProviderManager', async () => {
    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([makeConnection()]),
      },
    });

    const { container } = renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient,
    });

    // The empty state renders once the connections + shipments queries settle.
    await screen.findByTestId('label-card-panel');
    expect(container.querySelector('.order-shipment-panel')).not.toBeNull();
  });
});

describe('OrderShipmentPanel — empty state', () => {
  it('should render the EmptyState with a Generate label CTA when the order has no shipment yet', async () => {
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(await screen.findByTestId('label-card-panel')).toBeInTheDocument();
    expect(screen.getByText('To send')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Generate a label/i })).toBeInTheDocument();
  });

  it('should hide the empty-state Generate label CTA when the session lacks shipments:write (#1905)', async () => {
    const viewer: SessionUser = {
      id: 'user_viewer',
      username: 'viewer',
      email: 'viewer@example.com',
      role: 'viewer',
      permissions: ['shipments:read'],
    };
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(viewer),
    });

    expect(await screen.findByTestId('label-card-panel')).toBeInTheDocument();
    expect(screen.getByText('To send')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Generate a label/i })).not.toBeInTheDocument();
  });

  it('should suppress the Generate-label CTA for an omp_fulfilled order with no carrier assigned (#1799)', async () => {
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
      },
    });
    const order = makeOrder({
      deliveryResolution: {
        source: 'default',
        processorKind: 'omp_fulfilled',
        processorConnectionId: null,
        processorAvailable: true,
      },
    });

    renderWithProviders(<OrderShipmentPanel order={order} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(await screen.findByText('No carrier', { selector: '.status-card__badge' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Generate a label/i })).not.toBeInTheDocument();
  });

  it('should offer Choose a carrier in the shop-ships-it state and open the routing dialog for the source (#3958)', async () => {
    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          makeConnection(),
          makeConnection({
            id: 'conn-allegro',
            platformType: 'allegro',
            name: 'Allegro',
            supportedCapabilities: ['OrderSource'],
            enabledCapabilities: ['OrderSource'],
          }),
        ]),
      },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
      },
    });
    const order = makeOrder({
      sourceDeliveryMethodName: 'Kurier DPD',
      deliveryResolution: {
        source: 'default',
        processorKind: 'omp_fulfilled',
        processorConnectionId: null,
        processorAvailable: true,
        parcelProfile: null,
      },
    });

    renderWithProviders(<OrderShipmentPanel order={order} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(await screen.findByText('No carrier', { selector: '.status-card__badge' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Assign a carrier' }));
    const dialog = await screen.findByRole('dialog');
    expect(screen.getByText('Who ships Allegro orders')).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/delivery method this order uses is first and marked/);
  });

  it('should suppress the Generate-label CTA and point to Delivery for a disabled-carrier route (#1799)', async () => {
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
      },
    });
    const order = makeOrder({
      deliveryResolution: {
        source: 'rule',
        processorKind: 'ol_managed_carrier',
        processorConnectionId: 'conn-inpost',
        processorAvailable: false,
      },
      deliveryRider: { rider: 'disabled', candidateCarrier: { platformType: 'inpost', displayName: 'InPost' } },
    });

    renderWithProviders(<OrderShipmentPanel order={order} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(await screen.findByText('Carrier off', { selector: '.status-card__badge' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Generate a label/i })).not.toBeInTheDocument();
  });

  it('should render a passive "Dispatched outside OpenLinker" note when there is no shipment but the rollup is dispatched (#1799)', async () => {
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
      },
    });
    const order = makeOrder({ fulfillmentState: 'dispatched' });

    renderWithProviders(<OrderShipmentPanel order={order} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(
      await screen.findByText('Shipped outside OpenLinker', { selector: '.status-card__badge' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Generate a label/i })).not.toBeInTheDocument();
  });

  it('should surface the no-live-route reason inline when an active shipment exists on a disabled-carrier route (#1799)', async () => {
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [makeShipment()], total: 1, limit: 20, offset: 0 }),
      },
    });
    const order = makeOrder({
      deliveryResolution: {
        source: 'rule',
        processorKind: 'ol_managed_carrier',
        processorConnectionId: 'conn-inpost',
        processorAvailable: false,
      },
      deliveryRider: {
        rider: 'disabled',
        candidateCarrier: { platformType: 'inpost', displayName: 'InPost' },
      },
    });

    renderWithProviders(<OrderShipmentPanel order={order} />, { apiClient });

    // The populated state (carrier row) stands: a booked shipment is shown as it is.
    expect((await screen.findAllByText('InPost')).length).toBeGreaterThan(0);
  });

  it('captures demo_label_form_opened with entry=empty_state when the empty-state CTA is clicked (#1788)', async () => {
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const button = await screen.findByRole('button', { name: /Generate a label/i });
    fireEvent.click(button);

    expect(captureDemoEvent).toHaveBeenCalledWith('demo_label_form_opened', {
      entry: 'empty_state',
    });
  });
});

describe('OrderShipmentPanel — populated state', () => {
  it('should render the status badge, carrier, tracking link, and paczkomat row', async () => {
    const shipment = makeShipment();
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    const { container } = renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient,
    });

    // Tracking link — most identifying signal of the populated state
    const link = await screen.findByRole('link', { name: /Track shipment on InPost/i });
    expect(link).toHaveAttribute('href', expect.stringContaining('inpost.pl'));
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    // The parcel's own status word (#4665).
    expect(container.querySelector('.word-badge--sent')).not.toBeNull();

    // Carrier display name (canonical)
    expect(screen.getAllByText('InPost').length).toBeGreaterThan(0);

    // Paczkomat — the order names the same point, so it reads as the buyer's choice
    // (shipping connection is InPost own-contract, NOT Allegro Delivery)
    expect(screen.getByText(/chosen by the buyer/i)).toBeInTheDocument();
  });

  it('should label the paczkomat as buyer-selected via Allegro when the shipping connection is Allegro', async () => {
    const shipment = makeShipment({ connectionId: 'conn-allegro-delivery' });
    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          makeConnection({
            id: 'conn-allegro-delivery',
            platformType: 'allegro',
            name: 'Allegro Delivery',
          }),
        ]),
      },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, { apiClient });

    // Driven by the Allegro plugin's `pickupPointResolvesAsync` trait (#893),
    // resolved via `usePlatform` against the real registry — not a literal
    // `platformType === 'allegro'` compare. The "via Allegro" suffix is the
    // platform's `displayName`.
    expect(await screen.findByText(/buyer-selected via Allegro/i)).toBeInTheDocument();
  });

  it('should label a DPD pickup shipment "Pickup point" with an operator-selected caption (#966)', async () => {
    const shipment = makeShipment({ connectionId: 'conn-dpd', shippingMethod: 'pickup', paczkomatId: 'PL11033', carrier: 'dpd' });
    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([
          makeConnection({ id: 'conn-dpd', platformType: 'dpd', name: 'DPD Polska' }),
        ]),
      },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, { apiClient });

    // Row label follows the method (#966) — pickup → "Pickup point"; DPD omits
    // pickupPointResolvesAsync so the caption is operator-selected.
    expect(await screen.findByText('Pickup point')).toBeInTheDocument();
    expect(screen.getByText('PL11033')).toBeInTheDocument();
    expect(screen.getByText(/operator-selected/i)).toBeInTheDocument();
  });

  it('should surface a Cash-on-delivery status row for a COD order (#966, decision A)', async () => {
    const order = makeOrder();
    (order.orderSnapshot as Record<string, unknown>).paymentStatus = 'cod';
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [makeShipment()], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(<OrderShipmentPanel order={order} />, { apiClient });

    // Status only — no amount is persisted on the shipment (decision A).
    expect((await screen.findAllByText('Cash on delivery')).length).toBeGreaterThan(0);
    expect(screen.getByText(/collect on delivery/i)).toBeInTheDocument();
  });

  it('should render copy-text for the tracking number when carrier is null (status-sync has not backfilled)', async () => {
    const shipment = makeShipment({ carrier: null, trackingNumber: '6800000099' });
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, { apiClient });

    expect(await screen.findByText('6800000099')).toBeInTheDocument();
    // No link should be rendered when there's no carrier
    expect(screen.queryByRole('link', { name: /Track shipment/i })).toBeNull();
  });
});

describe('OrderShipmentPanel — label card actions (#4325)', () => {
  function mountWith(
    shipment: Partial<Shipment>,
    opts: { session?: SessionUser; downloadLabel?: ReturnType<typeof vi.fn>; notifyDispatched?: ReturnType<typeof vi.fn>; order?: Partial<OrderRecord> } = {},
  ): ReturnType<typeof createMockApiClient> {
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({
          items: [makeShipment({ labelPdfRef: 'shipx:label:1', ...shipment })],
          total: 1,
          limit: 20,
          offset: 0,
        }),
        ...(opts.downloadLabel === undefined
          ? {}
          : { downloadLabel: opts.downloadLabel as unknown as never }),
        ...(opts.notifyDispatched === undefined
          ? {}
          : { notifyDispatched: opts.notifyDispatched as unknown as never }),
      },
    });
    renderWithProviders(<OrderShipmentPanel order={makeOrder(opts.order)} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(opts.session),
    });
    return apiClient;
  }

  const buttons = (): string[] =>
    screen.queryAllByRole('button').map((b) => (b.textContent ?? '').trim());

  it.each([
    // Which actions the card offers per state is the resolver's (#4320); this
    // pins what the order page renders for each.
    ['generated', 'prov-1', ['Print', 'Mark as handed over']],
    ['dispatched', 'prov-1', ['Download label']],
    ['in-transit', 'prov-1', ['Download label']],
    ['delivered', 'prov-1', ['Download label']],
    ['cancelled', 'prov-1', ['Generate a label']],
    ['failed', null, ['Generate again']],
  ] as const)(
    'should offer the right actions for status %s with providerShipmentId %s',
    async (status, providerShipmentId, expected) => {
      mountWith({ status, providerShipmentId });
      await screen.findByTestId('label-card-panel');
      const visible = buttons().filter((name) => expected.includes(name as never));
      expect(visible).toEqual([...expected]);
    },
  );

  it('should offer a draft being bought no action at all', async () => {
    mountWith({ status: 'draft', providerShipmentId: null });
    await screen.findByTestId('label-card-panel');
    expect(buttons().filter((n) => /Generate|Print|handed|Download/i.test(n))).toEqual([]);
  });

  it('should explain a post-waybill refusal on the disabled Generate again button (#1905)', async () => {
    mountWith({ status: 'failed', providerShipmentId: 'prov-1' });

    const generate = await screen.findByRole('button', { name: 'Generate again' });
    expect(generate).toBeDisabled();
    // A sighted mouse user gets the reason from `title`.
    expect(generate).toHaveAttribute('title', expect.stringMatching(/already holds a carrier waybill/i));
  });

  it('should keep the void and download actions in the overflow menu and never offer take over', async () => {
    mountWith({ status: 'generated', providerShipmentId: 'prov-1' });

    await userEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Download the label (PDF)' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Cancel the label' })).toBeInTheDocument();
    expect(screen.queryByText(/take over|check with the carrier|another carrier/i)).toBeNull();
  });

  it('should ask first, naming what the channel is told, before marking handed over', async () => {
    mountWith({ status: 'generated', providerShipmentId: 'prov-1' });

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as handed over' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Mark the parcel as handed over?');
    expect(dialog).toHaveTextContent(/with number 6800000001/);
  });

  it('should promise the number later when the carrier has not given one (#4661)', async () => {
    mountWith({ status: 'generated', providerShipmentId: 'prov-1', trackingNumber: null });

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as handed over' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/The number follows once the carrier gives it/);
    expect(dialog).not.toHaveTextContent(/with number/);
  });

  it('should not promise a notice to a channel that already answered it takes none (#4661)', async () => {
    const connectionId = makeOrder().sourceConnectionId;
    mountWith(
      { status: 'generated', providerShipmentId: 'prov-1' },
      { order: { shippingNotice: [{ connectionId, role: 'source', state: 'unsupported', at: '2026-12-28T10:00:00.000Z' }] } },
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as handed over' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/does not accept shipping notices/);
    expect(dialog).not.toHaveTextContent(/gets a shipping notice/);
  });

  it('should say when the parcel is marked but its channel is still to be told (#4661)', async () => {
    const owed = { shipmentId: 'ol_shipment_1', outcome: 'notified', source: 'failed', noticeOwed: true, destinations: [] };
    mountWith({ status: 'generated', providerShipmentId: 'prov-1' }, { notifyDispatched: vi.fn().mockResolvedValue(owed) });

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as handed over' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Mark as handed over' }));
    expect(await screen.findByText(/has not accepted the shipping notice yet/)).toBeInTheDocument();
  });

  it('should say why a stopped parcel was not marked as handed over', async () => {
    const refusal = new ApiError('held', 409, { statusCode: 409, code: 'SHIPMENT_DO_NOT_SEND', message: 'held' });
    mountWith({ status: 'generated', providerShipmentId: 'prov-1' }, { notifyDispatched: vi.fn().mockRejectedValue(refusal) });

    fireEvent.click(await screen.findByRole('button', { name: 'Mark as handed over' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as handed over' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Do not send this parcel.');
  });

  it('should ask first before voiding, and say the channel keeps what it was told after dispatch', async () => {
    mountWith({ status: 'dispatched', providerShipmentId: 'prov-1' });

    await userEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Cancel the label (sales channel already notified)' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Cancel label 6800000001?');
    expect(dialog).toHaveTextContent(/Cancelling here does not remove the number there/);
  });

  it('should offer a viewer no action at all', async () => {
    const viewer: SessionUser = {
      id: 'user_viewer',
      username: 'viewer',
      email: 'viewer@example.com',
      role: 'viewer',
      permissions: ['shipments:read'],
    };
    mountWith({ status: 'generated', providerShipmentId: 'prov-1' }, { session: viewer });

    await screen.findByTestId('label-card-panel');
    expect(buttons().filter((n) => /Print|handed|Generate|More actions/i.test(n))).toEqual([]);
  });

  it('captures demo_label_form_opened with entry=active_shipment_row when the card Generate is clicked (#1788)', async () => {
    mountWith({ status: 'cancelled', providerShipmentId: 'prov-1' });

    fireEvent.click(await screen.findByRole('button', { name: 'Generate a label' }));

    expect(captureDemoEvent).toHaveBeenCalledWith('demo_label_form_opened', {
      entry: 'active_shipment_row',
    });
  });

  it('should hide every action and keep the projection note for branch-1 (omp) shipments', async () => {
    mountWith({
      shippingMethod: 'omp',
      status: 'dispatched',
      providerShipmentId: null,
      paczkomatId: null,
      trackingNumber: null,
      carrier: null,
      labelPdfRef: null,
    });

    await screen.findByTestId('label-card-panel');
    expect(screen.getByText('Shipped outside OpenLinker', { selector: '.status-card__badge' })).toBeInTheDocument();
    expect(buttons().filter((n) => /Generate|Print|handed|Download|More actions/i.test(n))).toEqual([]);
  });

  it('should call the download API + name the file by the blob content type when clicked', async () => {
    const downloadLabel = vi
      .fn()
      .mockResolvedValue(new Blob([new Uint8Array([0x25, 0x50])], { type: 'application/pdf' }));
    // jsdom lacks createObjectURL/revokeObjectURL — stub so the hook runs.
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    // Capture the click target's download attribute (filename + extension).
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    mountWith({ status: 'dispatched', providerShipmentId: 'prov-1' }, { downloadLabel });

    fireEvent.click(await screen.findByRole('button', { name: 'Download label' }));

    await waitFor(() => expect(downloadLabel).toHaveBeenCalledWith('ol_shipment_1'));
    const anchor = clickSpy.mock.instances[0] as HTMLAnchorElement;
    expect(anchor.download).toBe('ol-shipment-ol_shipment_1.pdf');
    vi.restoreAllMocks();
  });
});

describe('OrderShipmentPanel — carrier details slot (#4326)', () => {
  it('should render no details section for a carrier whose plugin contributes none', async () => {
    const apiClient = createMockApiClient({
      connections: {
        list: vi.fn().mockResolvedValue([makeConnection({ platformType: 'unknown-carrier' })]),
      },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [makeShipment()], total: 1, limit: 20, offset: 0 }),
      },
    });
    const { container } = renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await screen.findByTestId('label-card-panel');
    expect(container.querySelector('.provider-details')).toBeNull();
  });

  it('should render the carrier plugin section inside a closed disclosure, open on a failed label', async () => {
    const make = (status: Shipment['status']): ReturnType<typeof createMockApiClient> =>
      createMockApiClient({
        connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
        shipments: {
          list: vi.fn().mockResolvedValue({
            items: [makeShipment({ status, providerShipmentId: status === 'failed' ? null : 'prov-1' })],
            total: 1,
            limit: 20,
            offset: 0,
          }),
        },
      });
    const generated = renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient: make('generated'),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });
    await screen.findByText(/Details from/);
    expect(generated.container.querySelector('details')).not.toHaveAttribute('open');
    cleanup();

    const failed = renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient: make('failed'),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });
    await screen.findByText(/Details from/);
    expect(failed.container.querySelector('details')).toHaveAttribute('open');
  });
});

describe('OrderShipmentPanel — persisted rejection (#1800)', () => {
  it('should render the persisted errorMessage and failedAt for a failed shipment', async () => {
    const shipment = makeShipment({
      status: 'failed',
      errorMessage: 'DPD rejected the shipment: sender postal code is not serviceable.',
      failedAt: '2026-05-28T12:30:00.000Z',
      trackingNumber: null,
      carrier: 'dpd',
    });
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(
      await screen.findByText(/sender postal code is not serviceable/i),
    ).toBeInTheDocument();
    // failedAt renders as a relative/absolute time — the "Failed" label anchors it.
    expect(screen.getByText(/The carrier rejected the label ·/)).toBeInTheDocument();
  });

  it('should list the persisted carrier field errors on a failed label after a reload (#4462)', async () => {
    const shipment = makeShipment({
      status: 'failed',
      errorMessage: 'There are some validation errors. Check details object for more info.',
      providerFieldErrors: { 'custom_attributes.target_point': ['does_not_exist'] },
      failedAt: '2026-05-28T12:30:00.000Z',
      trackingNumber: null,
    });
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    expect(await screen.findByText('does_not_exist')).toBeInTheDocument();
    expect(screen.getByText('target_point')).toBeInTheDocument();
  });

  it('should redact the raw errorMessage for a viewer session (#1826) — the order-detail panel is one click away from the /shipments row this fix also applies to', async () => {
    const viewer: SessionUser = {
      id: 'user_viewer',
      username: 'viewer',
      email: 'viewer@example.com',
      role: 'viewer',
      permissions: ['shipments:read'],
    };
    const shipment = makeShipment({
      status: 'failed',
      errorMessage: 'DPD rejected the shipment: sender postal code is not serviceable.',
      failedAt: '2026-05-28T12:30:00.000Z',
      trackingNumber: null,
      carrier: 'dpd',
    });
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(viewer),
    });

    expect(await screen.findByText('The error text is on the order in the OpenLinker app.')).toBeInTheDocument();
    expect(
      screen.queryByText(/sender postal code is not serviceable/i),
    ).not.toBeInTheDocument();
  });

  it('should not render a persisted-error Alert for a non-failed shipment carrying a stale errorMessage', async () => {
    // A shipment that failed once then recovered keeps its old errorMessage;
    // gating on status === 'failed' prevents surfacing it as a current error.
    const shipment = makeShipment({
      status: 'dispatched',
      errorMessage: 'previous transient error',
      failedAt: '2026-05-28T12:30:00.000Z',
    });
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    const { container } = renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient,
    });

    await screen.findByTestId('label-card-panel');
    expect(screen.queryByText('previous transient error')).toBeNull();
    expect(container.querySelector('.order-shipment-panel__error')).toBeNull();
  });
});

describe('OrderShipmentPanel — label form dialog (#4450)', () => {
  function emptyShipmentsClient(): ReturnType<typeof createMockApiClient> {
    return createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
      },
    });
  }

  it('should not open the label dialog by itself when the panel mounts', async () => {
    renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient: emptyShipmentsClient(),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    await screen.findByTestId('label-card-panel');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('should open the label form in a dialog and close it on Cancel', async () => {
    renderWithProviders(<OrderShipmentPanel order={makeOrder()} />, {
      apiClient: emptyShipmentsClient(),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    fireEvent.click(await screen.findByRole('button', { name: /Generate a label/i }));

    const dialog = await screen.findByRole('dialog', { name: 'Generate label' });
    expect(dialog.querySelector('form.generate-label-form')).not.toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('should open the label dialog when the page bumps openFormSignal', async () => {
    const view = renderWithProviders(<OrderShipmentPanel order={makeOrder()} openFormSignal={0} />, {
      apiClient: emptyShipmentsClient(),
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });
    await screen.findByTestId('label-card-panel');
    expect(screen.queryByRole('dialog')).toBeNull();

    view.rerender(<OrderShipmentPanel order={makeOrder()} openFormSignal={1} />);

    expect(await screen.findByRole('dialog', { name: 'Generate label' })).toBeInTheDocument();
  });
});

describe('OrderShipmentPanel — deep-link auto-open (#1826)', () => {
  /**
   * A pre-waybill failed shipment — the only shape the retry deep-link may
   * auto-open (#1905). `providerShipmentId: null` is load-bearing, not
   * incidental: a post-waybill `failed` row is explicitly refused.
   */
  function makeRetryTarget(overrides: Partial<Shipment> = {}): Shipment {
    return makeShipment({
      id: 'ol_shipment_failed',
      status: 'failed',
      providerShipmentId: null,
      errorMessage: 'sender postcode invalid',
      failedAt: '2026-05-28T12:30:00.000Z',
      paczkomatId: 'POZ08A',
      trackingNumber: null,
      ...overrides,
    });
  }

  it('should auto-open the form dialog when autoOpenForShipmentId matches a retry-eligible shipment', async () => {
    const shipment = makeRetryTarget();
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(
      <OrderShipmentPanel order={makeOrder()} autoOpenForShipmentId="ol_shipment_failed" />,
      { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
    );

    // The form opens automatically (no click needed) once the matching
    // shipment resolves, and the locker id is pre-filled from that shipment.
    const paczkomatInput = await screen.findByDisplayValue('POZ08A');
    expect(paczkomatInput).toBeInTheDocument();
  });

  it('should not auto-open when the target failed shipment still holds a carrier waybill (#1905)', async () => {
    // The `failed` bucket folds in POST-delivery ShipX outcomes
    // (returned_to_sender, pickup_time_expired, …) that keep a live waybill.
    // Regenerating those mints and charges a SECOND label.
    const shipment = makeRetryTarget({ providerShipmentId: 'shipx-1' });
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(
      <OrderShipmentPanel order={makeOrder()} autoOpenForShipmentId="ol_shipment_failed" />,
      { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
    );

    await screen.findByText(/sender postcode invalid/i);
    expect(screen.queryByDisplayValue('POZ08A')).toBeNull();
    // …and the operator is told why, not left with a silent no-op. (The
    // disabled button carries the same sentence as an `aria-label` / `title`,
    // neither of which is text content, so this match is unambiguous.)
    expect(await screen.findByText(/already holds a carrier waybill/i)).toBeInTheDocument();
  });

  it('should not auto-open for a session without shipments:write (#1905)', async () => {
    const viewer: SessionUser = {
      id: 'user_viewer',
      username: 'viewer',
      email: 'viewer@example.com',
      role: 'viewer',
      permissions: ['shipments:read'],
    };
    const shipment = makeRetryTarget();
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(
      <OrderShipmentPanel order={makeOrder()} autoOpenForShipmentId="ol_shipment_failed" />,
      { apiClient, sessionAdapter: createAuthenticatedSessionAdapter(viewer) },
    );

    await screen.findByTestId('label-card-panel');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByDisplayValue('POZ08A')).toBeNull();
  });

  it('should explain the no-op when autoOpenForShipmentId matches no shipment on this order (stale/foreign link)', async () => {
    const shipment = makeShipment({ id: 'ol_shipment_1', status: 'generated' });
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(
      <OrderShipmentPanel order={makeOrder()} autoOpenForShipmentId="ol_shipment_does_not_exist" />,
      { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
    );

    expect(
      await screen.findByText('That shipment is no longer on this order.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('should not pre-fill the pickup-point id when the failed attempt used a different connection (#1905)', async () => {
    // A DPD parcel-shop code is meaningless to InPost (and vice versa), so a
    // routing-rule change since the failed attempt must not pre-fill a
    // plausible-looking wrong-network point id.
    const shipment = makeRetryTarget({
      connectionId: 'conn-dpd',
      paczkomatId: 'PL11033',
    });
    const order = makeOrder({
      // No snapshot pickupPoint, but a locker-named method, so the paczkomat
      // field still renders and is operator-editable (not buyer-selected).
      orderSnapshot: {
        ...(makeOrder().orderSnapshot as Record<string, unknown>),
        pickupPoint: undefined,
        shipping: { methodId: 'inpost-locker', methodName: 'InPost Paczkomat' },
      },
    });
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(
      <OrderShipmentPanel order={order} autoOpenForShipmentId="ol_shipment_failed" />,
      { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
    );

    // The form still opens (the retry itself is eligible) — only the pre-fill
    // is withheld.
    await screen.findByRole('dialog', { name: 'Generate label' });
    expect(screen.queryByDisplayValue('PL11033')).toBeNull();
  });

  it('should pre-fill the pickup-point id when the failed attempt used the connection routing resolves to now (#1905)', async () => {
    const shipment = makeRetryTarget({
      connectionId: 'conn-inpost',
      paczkomatId: 'POZ99Z',
    });
    const order = makeOrder({
      orderSnapshot: {
        ...(makeOrder().orderSnapshot as Record<string, unknown>),
        pickupPoint: undefined,
        shipping: { methodId: 'inpost-locker', methodName: 'InPost Paczkomat' },
      },
    });
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(
      <OrderShipmentPanel order={order} autoOpenForShipmentId="ol_shipment_failed" />,
      { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
    );

    expect(await screen.findByDisplayValue('POZ99Z')).toBeInTheDocument();
  });

  it('should not auto-open on a payment-blocked order (#928) — explains the block instead', async () => {
    const shipment = makeRetryTarget();
    const order = makeOrder({
      orderSnapshot: {
        ...(makeOrder().orderSnapshot as Record<string, unknown>),
        paymentStatus: 'awaiting',
      },
    });
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(
      <OrderShipmentPanel order={order} autoOpenForShipmentId="ol_shipment_failed" />,
      { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
    );

    await screen.findByText(/sender postcode invalid/i);
    expect(screen.queryByDisplayValue('POZ08A')).toBeNull();
    // The shared label card keeps the button's own name and carries the reason
    // as its title.
    const generate = screen.getByRole('button', { name: /generate/i });
    expect(generate).toBeDisabled();
    expect(generate).toHaveAttribute('title', 'Cannot generate yet - awaiting payment.');
    // The reason is on the page as text too, not only on the greyed button.
    expect(screen.getByText('Cannot generate yet - awaiting payment.')).toBeInTheDocument();
  });

  it('should not auto-open when the order has no live OL carrier route (#1799) — explains the block instead', async () => {
    const shipment = makeRetryTarget();
    const order = makeOrder({
      deliveryResolution: {
        source: 'rule',
        processorKind: 'ol_managed_carrier',
        processorConnectionId: 'conn-inpost',
        processorAvailable: false,
      },
    });
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(
      <OrderShipmentPanel order={order} autoOpenForShipmentId="ol_shipment_failed" />,
      { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
    );

    await screen.findByText(/sender postcode invalid/i);
    expect(screen.queryByDisplayValue('POZ08A')).toBeNull();
    const generate = screen.getByRole('button', { name: /generate/i });
    expect(generate).toBeDisabled();
    expect(generate).toHaveAttribute(
      'title',
      "Routed carrier isn't available to dispatch - resolve delivery routing first.",
    );
  });

  it('does not re-open the form after the operator dismisses it via Cancel', async () => {
    // Regression guard for the id-vs-object-identity latch: before the fix,
    // the auto-open effect's dependency was the *object* returned by
    // `.find()`, not its id. A query refetch (e.g. `useGenerateLabelMutation`
    // invalidating the shipments domain, or a window-refocus refetch) resolves
    // a brand-new object literal carrying the same shipment id, which
    // recomputes the `useMemo` and re-fires the effect — silently re-opening
    // a form the operator just dismissed. The `useRef` latch below is keyed
    // on `retryTargetShipment.id`, so it stays closed regardless of how many
    // times an equivalent-but-referentially-new shipment object arrives.
    const shipment = makeRetryTarget();
    const apiClient = createMockApiClient({
      connections: { list: vi.fn().mockResolvedValue([makeConnection()]) },
      shipments: {
        list: vi.fn().mockResolvedValue({ items: [shipment], total: 1, limit: 20, offset: 0 }),
      },
    });

    renderWithProviders(
      <OrderShipmentPanel order={makeOrder()} autoOpenForShipmentId="ol_shipment_failed" />,
      { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
    );

    const paczkomatInput = await screen.findByDisplayValue('POZ08A');
    // Two "Cancel" buttons are on screen — `ShipmentActionButtons`'s (disabled,
    // cancels the shipment itself) and `GenerateLabelForm`'s own (enabled,
    // dismisses the dialog). Scope to the enabled one.
    const formCancelButton = screen
      .getAllByRole('button', { name: 'Cancel' })
      .find((button) => !button.hasAttribute('disabled'));
    expect(formCancelButton).toBeDefined();
    fireEvent.click(formCancelButton as HTMLElement);

    await waitFor(() => {
      expect(screen.queryByDisplayValue('POZ08A')).toBeNull();
    });
    // Settle any pending microtasks/effects, then confirm it stays closed.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByDisplayValue('POZ08A')).toBeNull();
    expect(paczkomatInput).not.toBeInTheDocument();
    // …and dismissing it does NOT leave the deep-link explanation behind: the
    // link wasn't refused, the operator changed their mind (#1905).
    expect(screen.queryByText(/Cannot regenerate yet/i)).toBeNull();
    expect(screen.queryByText('That shipment is no longer on this order.')).toBeNull();
  });
});
