import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../test/test-utils';
import { OrderDetailPage } from './order-detail-page';
import type { OrderRecord } from '../../features/orders/api/orders.types';
import type { Connection } from '../../features/connections';
import type { AuthorityAnswerRow, AuthorityStatus } from '../../features/fulfillment-authority';

const sampleOrder: OrderRecord = {
  internalOrderId: 'ol_order_abc123',
  customerId: 'ol_customer_xyz',
  sourceConnectionId: sampleConnection.id,
  sourceEventId: 'evt_42',
  orderSnapshot: { lineItems: [{ sku: 'SKU-1', qty: 2 }] },
  syncStatus: [
    {
      destinationConnectionId: sampleConnection.id,
      status: 'synced',
      syncedAt: '2026-04-20T10:00:00.000Z',
      externalOrderId: '42',
      externalOrderNumber: null,
      error: null,
    },
  ],
  syncAttempts: [
    {
      destinationConnectionId: sampleConnection.id,
      status: 'synced',
      attemptedAt: '2026-04-20T10:00:00.000Z',
      error: null,
      externalOrderId: '42',
      externalOrderNumber: null,
    },
  ],
  recordStatus: 'ready',
  createdAt: '2026-04-20T09:00:00.000Z',
  updatedAt: '2026-04-20T10:00:00.000Z',
};

function renderDetail(apiClient: ReturnType<typeof createMockApiClient>): void {
  renderWithProviders(
    <Routes>
      <Route path="/orders/:internalOrderId" element={<OrderDetailPage />} />
    </Routes>,
    { apiClient, route: '/orders/ol_order_abc123' },
  );
}

describe('OrderDetailPage', () => {
  afterEach(cleanup);

  it('should render a hidden, erased order without a hooks-order error (#4289)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const erased = {
      ...sampleOrder,
      customerId: null,
      orderSnapshot: {
        orderNumber: 'ER-1',
        buyer: { firstName: '[REDACTED]', lastName: 'KUPUJACY-192918', email: null },
        billingAddress: {
          firstName: '[REDACTED]',
          lastName: 'KUPUJACY-192918',
          address1: '[REDACTED]',
          city: '[REDACTED]',
          postalCode: '[REDACTED]',
          country: '',
        },
        items: [{ id: 'l1', sku: 'SKU-1', name: 'Item', quantity: 1, unitPrice: 10 }],
      },
      hiddenAt: '2026-04-21T10:00:00.000Z',
      personalDataErasedAt: '2026-04-21T10:00:00.000Z',
    } as unknown as OrderRecord;
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(erased) },
    });

    renderDetail(api);

    expect((await screen.findAllByText('ER-1')).length).toBeGreaterThan(0);
    const hooksErrors = consoleError.mock.calls.filter((call) =>
      call.some((arg) => typeof arg === 'string' && /order of Hooks|Rendered (more|fewer) hooks/.test(arg)),
    );
    consoleError.mockRestore();
    expect(hooksErrors).toEqual([]);
  });

  it('renders key order fields and resolves the source connection name', async () => {
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
    });

    renderDetail(api);

    expect((await screen.findAllByText('ol_order_abc123')).length).toBeGreaterThan(0);
    expect(screen.getByText('evt_42')).toBeInTheDocument();

    const links = await screen.findAllByRole('link', { name: sampleConnection.name });
    expect(links.length).toBeGreaterThan(0);
  });

  it('should not offer Confirm refund while the cancel request is still pending (C-2)', async () => {
    const api = createMockApiClient({
      orders: {
        getById: vi.fn().mockResolvedValue(sampleOrder),
        listOrderChanges: vi.fn().mockResolvedValue([
          {
            id: 'change_1',
            kind: 'order.cancel_request',
            status: 'requested',
            open: true,
            requestedAt: '2026-04-20T10:00:00.000Z',
            confirmedAt: null,
            declinedReason: null,
            payload: { cancelRequest: { reason: 'buyer-request', note: null }, correction: null },
          },
        ]),
      },
    });

    renderDetail(api);

    await screen.findByTestId('order-cancel-pending');
    expect(screen.queryByTestId('order-confirm-refund-button')).not.toBeInTheDocument();
  });

  it('renders the order snapshot inside RawPayloadPanel (collapsed, expandable)', async () => {
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
    });

    renderDetail(api);

    await screen.findByText('ol_order_abc123');

    expect(screen.getByText('Order Snapshot')).toBeInTheDocument();
    const expandButton = screen.getByRole('button', { name: 'Expand' });
    fireEvent.click(expandButton);
    expect(screen.getByLabelText('Payload content').textContent).toContain('SKU-1');
  });

  it('does not render the failed-destinations banner when every destination is synced', async () => {
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
    });

    renderDetail(api);

    await screen.findByText('ol_order_abc123');
    expect(screen.queryByText(/destination.*failed/i)).toBeNull();
  });

  it('elevates failed destinations into an alert banner with retry action', async () => {
    const orderWithFailure: OrderRecord = {
      ...sampleOrder,
      syncStatus: [
        {
          destinationConnectionId: sampleConnection.id,
          status: 'failed',
          syncedAt: null,
          externalOrderId: null,
          externalOrderNumber: null,
          error: 'insert or update on table inventory_items violates foreign key constraint',
        },
      ],
    };

    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(orderWithFailure) },
    });

    renderDetail(api);

    await screen.findByText('1 destination failed');
    expect(screen.getAllByText(/foreign key constraint/).length).toBeGreaterThan(0);
    // The destination is the shared connection chip (#4377), not the label-with-copy-button.
    const row = document.querySelector('.order-detail__failed-row');
    expect(row?.querySelector('.connection-chip')).not.toBeNull();
    expect(within(row as HTMLElement).queryByRole('button', { name: /copy/i })).toBeNull();
    expect(within(row as HTMLElement).getByText(/View raw/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View failed orders' })).toHaveAttribute(
      'href',
      `/orders/failed?connectionId=${sampleConnection.id}`,
    );
  });

  describe('redesigned sections', () => {
    const richOrder: OrderRecord = {
      ...sampleOrder,
      orderSnapshot: {
        orderNumber: 'A-1024',
        status: 'processing',
        placedAt: '2026-05-31T16:00:00.000Z',
        items: [
          { id: 'it1', productId: 'ol_product_1', quantity: 2, price: 10, sku: 'SKU-1', name: 'Camera' },
        ],
        totals: { subtotal: 20, tax: 3.92, shipping: 5, total: 28.92, currency: 'PLN', taxTreatment: 'inclusive' },
        shippingAddress: {
          firstName: 'Jan',
          lastName: 'Kowalski',
          address1: 'ul. Testowa 1',
          city: 'Warszawa',
          postalCode: '00-001',
          country: 'PL',
        },
        pickupPoint: { id: 'POP-WAW-04412' },
        shipping: { methodId: 'm1', methodName: 'InPost Paczkomat' },
      },
    };

    it('surfaces the tax treatment as gross for tax-inclusive totals', async () => {
      const api = createMockApiClient({ orders: { getById: vi.fn().mockResolvedValue(richOrder) } });
      renderDetail(api);
      expect(await screen.findByText(/Gross prices, as the source reports them/)).toBeInTheDocument();
      expect(screen.getAllByText('Camera').length).toBeGreaterThan(0);
    });

    it('renders the buyer-selected pickup point and delivery method', async () => {
      const api = createMockApiClient({ orders: { getById: vi.fn().mockResolvedValue(richOrder) } });
      renderDetail(api);
      // The pickup point shows in the Delivery panel on Overview (the ship-to tile left the shipping tab, #4380).
      expect((await screen.findAllByText('POP-WAW-04412')).length).toBeGreaterThanOrEqual(1);
      // Appears twice: the "Method" field, and the "Carrier" field falling back
      // to the same method name (#1617, no shipment exists for this order).
      expect(screen.getAllByText('InPost Paczkomat').length).toBeGreaterThanOrEqual(1);
    });

    it('leaves item and unit counts to the pricing table, not the header (#4526)', async () => {
      const api = createMockApiClient({ orders: { getById: vi.fn().mockResolvedValue(richOrder) } });
      renderDetail(api);
      await screen.findAllByText('Camera');
      expect(screen.queryByText(/1 item · 2 units/)).toBeNull();
    });

    it('renders the activity audit caption derived from the event count', async () => {
      const api = createMockApiClient({ orders: { getById: vi.fn().mockResolvedValue(richOrder) } });
      renderDetail(api);
      // 1 ingest event + 1 sync attempt = 2 events.
      expect(await screen.findByText(/Showing 2 of 2 events/)).toBeInTheDocument();
    });

    it('leads with the buyer-placed timestamp and demotes the OL clocks (#926)', async () => {
      const api = createMockApiClient({ orders: { getById: vi.fn().mockResolvedValue(richOrder) } });
      renderDetail(api);
      // Header "Placed …" + Summary "Placed" row.
      expect((await screen.findAllByText(/^Placed$|Placed/)).length).toBeGreaterThan(0);
      // OL ingestion clock is demoted, not removed.
      expect(screen.getByText('Received (OL)')).toBeInTheDocument();
    });

    it('falls back to the OL received time in the header when no placedAt is present (#926)', async () => {
      const noPlaced: OrderRecord = {
        ...richOrder,
        orderSnapshot: { ...richOrder.orderSnapshot, placedAt: undefined },
      };
      const api = createMockApiClient({ orders: { getById: vi.fn().mockResolvedValue(noPlaced) } });
      renderDetail(api);
      // Header + summary both show "Received" (the OL ingestion clock); no "Placed" anywhere.
      expect((await screen.findAllByText(/Received/)).length).toBeGreaterThan(0);
      // The progress line has its own "Placed" step; only the header's placed time must be absent.
      expect(
        screen.queryAllByText(/Placed/).filter((el) => !el.closest('.order-progress')),
      ).toHaveLength(0);
    });
  });

  describe('carrier field (#1617)', () => {
    const orderWithMethod: OrderRecord = {
      ...sampleOrder,
      orderSnapshot: {
        shipping: { methodId: 'm1', methodName: 'InPost Paczkomat' },
      },
    };

    it('prefers the shipment record carrier over the snapshot method name when a shipment exists', async () => {
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(orderWithMethod) },
        shipments: {
          list: vi.fn().mockResolvedValue({
            items: [
              {
                id: 'ol_shipment_1',
                orderId: orderWithMethod.internalOrderId,
                customerId: null,
                connectionId: sampleConnection.id,
                shippingMethod: 'paczkomat',
                status: 'dispatched',
                providerShipmentId: 'prov-1',
                paczkomatId: 'POZ08A',
                sourceDeliveryMethodId: null,
                deliveryIntent: null,
                trackingNumber: 'TRACK-1',
                carrier: 'inpost',
                labelPdfRef: null,
                dispatchedAt: '2026-05-01T10:00:00.000Z',
                deliveredAt: null,
                cancelledAt: null,
                failedAt: null,
                errorMessage: null,
                providerCode: null,
                createdAt: '2026-05-01T09:00:00.000Z',
                updatedAt: '2026-05-01T10:00:00.000Z',
              },
            ],
            total: 1,
            limit: 20,
            offset: 0,
          }),
        },
      });

      renderDetail(api);

      expect(await screen.findByText('Carrier')).toBeInTheDocument();
      // The header's delivery line names the carrier too.
      expect(screen.getAllByText(/InPost/).length).toBeGreaterThan(0);
    });

    it('falls back to the snapshot delivery method name when no shipment exists', async () => {
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(orderWithMethod) },
      });

      renderDetail(api);

      expect(await screen.findByText('Method')).toBeInTheDocument();
      expect(screen.queryByText('Carrier')).toBeNull();
      // Appears twice: the "Method" field (a carrier spelled the same folds into it, #4526)
      // and the header's delivery line.
      expect(screen.getAllByText('InPost Paczkomat').length).toBe(2);
    });

    it('renders "-" for carrier when neither a shipment nor a delivery method is present', async () => {
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
      });

      renderDetail(api);

      expect(await screen.findByText('Carrier')).toBeInTheDocument();
      // Both the always-present Method row (#1776) and the Carrier row fall back
      // to "-" when the order has neither a source delivery method nor a shipment.
      expect(screen.getAllByText('-')).toHaveLength(2);
    });
  });

  describe('destination retry', () => {
    const orderWithFailure: OrderRecord = {
      ...sampleOrder,
      syncStatus: [
        {
          destinationConnectionId: sampleConnection.id,
          status: 'failed',
          syncedAt: null,
          externalOrderId: null,
          externalOrderNumber: null,
          error: 'PrestaShop country PL not active',
        },
      ],
    };

    it('renders the Retry button only on failed sync rows', async () => {
      const orderMixed: OrderRecord = {
        ...orderWithFailure,
        syncStatus: [
          ...orderWithFailure.syncStatus,
          {
            destinationConnectionId: 'conn-other',
            status: 'synced',
            syncedAt: '2026-04-29T11:00:00.000Z',
            externalOrderId: 'PS-1',
            externalOrderNumber: '1',
            error: null,
          },
        ],
      };
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(orderMixed) },
      });

      renderDetail(api);

      // Only the failed row gets a Retry button (the banner-level "View failed orders"
      // is a link, not a button, so getAllByRole('button', ...) excludes it).
      const retryButtons = await screen.findAllByRole('button', { name: 'Retry' });
      expect(retryButtons).toHaveLength(1);
    });

    it('hides Retry and explains why when OMS routing owns the order', async () => {
      const api = createMockApiClient({
        orders: {
          getById: vi.fn().mockResolvedValue({
            ...orderWithFailure,
            fulfillmentBlockReason: 'routing-refused',
          }),
        },
      });

      renderDetail(api);

      await screen.findByText(/handled by OMS routing/);
      expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    });

    it('calls retryDestination with the right ids on click', async () => {
      const retryFn = vi.fn().mockResolvedValue({
        internalOrderId: 'ol_order_abc123',
        destinationConnectionId: sampleConnection.id,
        jobId: 'job-new',
        jobType: 'marketplace.order.sync',
      });
      const api = createMockApiClient({
        orders: {
          getById: vi.fn().mockResolvedValue(orderWithFailure),
          retryDestination: retryFn,
        },
      });

      renderDetail(api);

      const retryButton = await screen.findByRole('button', { name: 'Retry' });
      await userEvent.click(retryButton);

      expect(retryFn).toHaveBeenCalledWith('ol_order_abc123', sampleConnection.id);
    });

    it('disables the Retry button while the mutation is in flight', async () => {
      // Deferred retry that never resolves — keeps the mutation in `isPending` state
      // for the duration of the assertion.
      const retryFn = vi.fn().mockReturnValue(new Promise(() => {}));
      const api = createMockApiClient({
        orders: {
          getById: vi.fn().mockResolvedValue(orderWithFailure),
          retryDestination: retryFn,
        },
      });

      renderDetail(api);

      const retryButton = await screen.findByRole('button', { name: 'Retry' });
      expect(retryButton).toBeEnabled();
      await userEvent.click(retryButton);

      // After the click, the button text flips to "Retrying…" and is disabled until the
      // promise settles. Looking up by name covers the new accessible label.
      const retryingButton = await screen.findByRole('button', { name: 'Retrying…' });
      expect(retryingButton).toBeDisabled();
    });
  });

  describe('shipment deep-link (#1826)', () => {
    const shippingConnection: Connection = {
      ...sampleConnection,
      id: 'conn-shipping',
      supportedCapabilities: ['ShippingProviderManager'],
      enabledCapabilities: ['ShippingProviderManager'],
    };

    // A live OL-managed-carrier route + a paczkomat-shaped snapshot (mirrors
    // order-shipment-panel.test.tsx's makeOrder()) so GenerateLabelForm
    // resolves shippingMethod === 'paczkomat' and renders the paczkomatId
    // field rather than gating on "no routing resolved" / courier-only fields.
    const orderWithPaczkomatRoute: OrderRecord = {
      ...sampleOrder,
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
      deliveryResolution: {
        source: 'rule',
        processorKind: 'ol_managed_carrier',
        processorConnectionId: shippingConnection.id,
        processorAvailable: true,
      },
    };

    /** Echoes the live URL so the param-stripping assertion can read it. */
    function LocationProbe(): ReactElement {
      const location = useLocation();
      return <span data-testid="location">{`${location.pathname}${location.search}`}</span>;
    }

    function renderWithRoute(apiClient: ReturnType<typeof createMockApiClient>, route: string): void {
      renderWithProviders(
        <Routes>
          <Route
            path="/orders/:internalOrderId"
            element={
              <>
                <OrderDetailPage />
                <LocationProbe />
              </>
            }
          />
        </Routes>,
        // The deep-link auto-open is gated on `shipments:write` (#1905), so an
        // anonymous render would never open the form.
        { apiClient, route, sessionAdapter: createAuthenticatedSessionAdapter() },
      );
    }

    it('reads ?retryShipmentId= and auto-opens the form with the shipment pre-filled', async () => {
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(orderWithPaczkomatRoute) },
        connections: { list: vi.fn().mockResolvedValue([shippingConnection]) },
        shipments: {
          list: vi.fn().mockResolvedValue({
            items: [
              {
                id: 'ol_shipment_failed',
                orderId: orderWithPaczkomatRoute.internalOrderId,
                customerId: null,
                connectionId: shippingConnection.id,
                shippingMethod: 'paczkomat',
                status: 'failed',
                providerShipmentId: null,
                paczkomatId: 'POZ08A',
                sourceDeliveryMethodId: null,
                deliveryIntent: null,
                trackingNumber: null,
                carrier: null,
                labelPdfRef: null,
                dispatchedAt: null,
                deliveredAt: null,
                cancelledAt: null,
                failedAt: '2026-05-01T10:00:00.000Z',
                errorMessage: 'sender postcode invalid',
                providerCode: null,
                createdAt: '2026-05-01T09:00:00.000Z',
                updatedAt: '2026-05-01T10:00:00.000Z',
              },
            ],
            total: 1,
            limit: 20,
            offset: 0,
          }),
        },
      });

      renderWithRoute(api, '/orders/ol_order_abc123?retryShipmentId=ol_shipment_failed');

      expect(await screen.findByDisplayValue('POZ08A')).toBeInTheDocument();
    });

    it('does not open the label dialog on its own when nothing has shipped and no retryShipmentId param is present (#4450)', async () => {
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(orderWithPaczkomatRoute) },
        connections: { list: vi.fn().mockResolvedValue([shippingConnection]) },
        shipments: {
          list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
        },
      });

      renderWithRoute(api, '/orders/ol_order_abc123');

      // The Shipping tab shows the empty label card with its own CTA; the form waits for a click.
      await screen.findByTestId('label-card-panel');
      expect(screen.getByRole('button', { name: /Generate a label/i })).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('opens the label dialog from the header Generate label button (#4450)', async () => {
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(orderWithPaczkomatRoute) },
        connections: { list: vi.fn().mockResolvedValue([shippingConnection]) },
        shipments: {
          list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
        },
      });

      renderWithRoute(api, '/orders/ol_order_abc123');

      await screen.findByTestId('label-card-panel');
      expect(screen.queryByRole('dialog')).toBeNull();

      await userEvent.click(await screen.findByRole('button', { name: 'Generate label' }));

      expect(await screen.findByRole('dialog', { name: 'Generate label' })).toBeInTheDocument();
    });

    it('should not offer the header Generate label button to a read-only session (#4286)', async () => {
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(orderWithPaczkomatRoute) },
        connections: { list: vi.fn().mockResolvedValue([shippingConnection]) },
        shipments: {
          list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
        },
      });

      renderWithProviders(
        <Routes>
          <Route path="/orders/:internalOrderId" element={<OrderDetailPage />} />
        </Routes>,
        {
          apiClient: api,
          route: '/orders/ol_order_abc123',
          sessionAdapter: createAuthenticatedSessionAdapter({
            id: 'user_2',
            username: 'viewer',
            email: 'viewer@example.com',
            role: 'viewer',
            permissions: ['orders:read'],
            analyticsConsent: true,
          }),
        },
      );

      await screen.findByTestId('label-card-panel');
      await screen.findByText('Ready to ship');
      expect(screen.queryByRole('button', { name: 'Generate label' })).toBeNull();
    });

    it.each([
      { name: 'an order that is only ready to ship', overrides: {}, problems: 0 },
      {
        name: 'a held order',
        overrides: {
          activeHold: {
            id: 'hold-1',
            internalOrderId: 'ol_order_abc123',
            reason: 'operator',
            note: null,
            placedByUserId: 'user_1',
            placedByService: null,
            placedAt: '2026-04-20T10:00:00.000Z',
            releasedAt: null,
            releasedByUserId: null,
            releaseNote: null,
          },
        },
        problems: 1,
      },
      {
        name: 'an order with a failed shop copy that is also ready to ship',
        overrides: { syncStatus: [{ ...sampleOrder.syncStatus[0], status: 'failed', error: 'boom' }] },
        problems: 1,
      },
    ])('should count and list the same problems for $name (#4286)', async ({ overrides, problems }) => {
      const api = createMockApiClient({
        orders: {
          getById: vi.fn().mockResolvedValue({ ...orderWithPaczkomatRoute, ...overrides } as OrderRecord),
        },
        connections: { list: vi.fn().mockResolvedValue([shippingConnection]) },
        shipments: {
          list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
        },
      });
      renderWithRoute(api, '/orders/ol_order_abc123');

      // The label card appears once the shipments are read, so "ready to ship" is already decided.
      await screen.findByTestId('label-card-panel');
      const card = await screen.findByTestId('order-next-step');
      if (problems === 0) {
        expect(card).toHaveAttribute('data-kind', 'ready-to-ship');
        expect(screen.queryByRole('button', { name: /All issues/ })).toBeNull();
        return;
      }
      await userEvent.click(screen.getByRole('button', { name: `All issues (${problems})` }));
      expect(within(card).getAllByRole('listitem')).toHaveLength(problems);
      expect(card).not.toHaveTextContent('Ready to ship');
    });

    it('should strip retryShipmentId from the URL after consuming it while preserving from (#1905)', async () => {
      // A one-shot navigation token, not durable URL state: leaving it on the
      // address bar means a bookmark / refresh / back-navigation re-lands on a
      // live, submittable mutation surface.
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(orderWithPaczkomatRoute) },
        connections: { list: vi.fn().mockResolvedValue([shippingConnection]) },
        shipments: {
          list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
        },
      });

      renderWithRoute(
        api,
        '/orders/ol_order_abc123?retryShipmentId=ol_shipment_failed&from=shipments',
      );

      await waitFor(() => {
        expect(screen.getByTestId('location').textContent).toBe(
          '/orders/ol_order_abc123?from=shipments',
        );
      });
    });

    it('should point the back link at /shipments when arriving with from=shipments (#1905)', async () => {
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(orderWithPaczkomatRoute) },
        connections: { list: vi.fn().mockResolvedValue([shippingConnection]) },
        shipments: {
          list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
        },
      });

      renderWithRoute(api, '/orders/ol_order_abc123?from=shipments');

      const back = await screen.findByRole('link', { name: 'Shipments' });
      expect(back).toHaveAttribute('href', '/shipments');
    });

    it('should keep the default /orders back link when arriving without from', async () => {
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(orderWithPaczkomatRoute) },
        connections: { list: vi.fn().mockResolvedValue([shippingConnection]) },
        shipments: {
          list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
        },
      });

      renderWithRoute(api, '/orders/ol_order_abc123');

      const back = await screen.findByRole('link', { name: 'Orders' });
      expect(back).toHaveAttribute('href', '/orders');
    });
  });
});

describe('OrderDetailPage — lifecycle phase (#2310)', () => {
  afterEach(cleanup);

  it('shows the one status word (#4661), and the header keeps no waiting-on sentence (#4526)', async () => {
    const api = createMockApiClient({
      orders: {
        getById: vi.fn().mockResolvedValue({ ...sampleOrder, displayStatus: { kind: 'bad', reason: 'label-refused' } }),
      },
    });

    renderDetail(api);

    expect(await screen.findByText('Problem')).toBeInTheDocument();
    expect(
      screen.queryByText('Waiting on OpenLinker - the order cannot be matched yet.'),
    ).not.toBeInTheDocument();
  });

  it('says nothing for a payload without a status', async () => {
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
    });

    renderDetail(api);

    await screen.findByText('ol_order_abc123');
    expect(screen.queryByText(/waiting to be dispatched/i)).toBeNull();
  });
});

describe('OrderDetailPage — returns activity on the timeline (#2383)', () => {
  afterEach(cleanup);

  const returnEvent = {
    id: 'ev1',
    source: 'custody_act',
    kind: 'receive',
    occurredAt: '2026-04-20T09:30:00.000Z',
    returnId: 'ol_return_1',
    externalReturnId: 'RMA-9',
    returnOrigin: 'source_ingested',
    sourceConnectionName: 'Allegro PL',
    actorUserId: null,
    quantity: 2,
    restockState: null,
    disposition: null,
    refundExecutedBy: null,
    amount: null,
    currency: null,
  };

  // A component test renders the component itself and cannot prove anything
  // MOUNTS it. This asserts the events reach the PAGE.
  it('renders return activity in the order timeline', async () => {
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
      connections: { getById: vi.fn().mockResolvedValue(sampleConnection) },
      returns: { listReturnEventsForOrder: vi.fn().mockResolvedValue([returnEvent]) },
    });

    renderDetail(api);

    expect(await screen.findByText('Return received')).toBeInTheDocument();
    expect(api.returns.listReturnEventsForOrder).toHaveBeenCalledWith('ol_order_abc123');
  });

  it('renders the order timeline unchanged when the order has no returns', async () => {
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
      connections: { getById: vi.fn().mockResolvedValue(sampleConnection) },
      returns: { listReturnEventsForOrder: vi.fn().mockResolvedValue([]) },
    });

    renderDetail(api);

    expect(await screen.findByText('Activity')).toBeInTheDocument();
    expect(screen.queryByText('Return received')).not.toBeInTheDocument();
  });

  it('still renders the order timeline when the returns read FAILS', async () => {
    // Non-fatal by design: a returns read that could not answer must not take
    // the order's own history down with it.
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
      connections: { getById: vi.fn().mockResolvedValue(sampleConnection) },
      returns: {
        listReturnEventsForOrder: vi.fn().mockRejectedValue(new Error('unreadable')),
      },
    });

    renderDetail(api);

    expect(await screen.findByText('Activity')).toBeInTheDocument();
  });
});

/**
 * #2640 — the order-detail returns panel. Asserts MOUNTING, one level up from
 * the component test (docs/lessons.md § "is this MOUNTED?").
 */
describe('OrderDetailPage — the returns panel (#2640)', () => {
  it('renders the order\u2019s returns, scoped to this order', async () => {
    const list = vi.fn().mockResolvedValue({
      items: [
        {
          id: 'ol_return_1',
          sourceConnectionId: 'conn-1',
          externalReturnId: 'RET-1',
          internalOrderId: 'ol_order_abc123',
          externalOrderId: 'ORD-1',
          origin: 'source_ingested',
          bucket: 'attributed',
          rawStatus: 'CREATED',
          openedAt: '2026-01-02T10:00:00.000Z',
          authorizedAt: null,
          declinedAt: null,
          closedAt: null,
          createdAt: '2026-01-02T11:00:00.000Z',
          updatedAt: '2026-01-02T11:00:00.000Z',
          counters: {
            lineCount: 1,
            notReturnedLineCount: 0,
            quantityAdvised: 2,
            notReturnedQuantityAdvised: 0,
            quantityReceived: 0,
            quantityRestocked: 0,
            quantityScrapped: 0,
          },
          restockBlocked: null,
        },
      ],
      total: 1,
      limit: 20,
      offset: 0,
      counts: { total: 1, orphan: 0, attributed: 1 },
      stageCounts: null,
      segmentCounts: null,
      droppedCount: 0,
      envelopeUnreadable: false,
    });

    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
      connections: { getById: vi.fn().mockResolvedValue(sampleConnection) },
      returns: { list },
    });

    renderDetail(api);

    expect(await screen.findByRole('link', { name: '#RET-1' })).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(
      { internalOrderId: 'ol_order_abc123' },
      expect.objectContaining({ offset: 0 }),
    );
  });

  it('renders a distinguishable empty state when the order has no returns', async () => {
    // Never absent (which would read as "this order cannot have returns") and
    // never a failure (which would read as "we could not tell").
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
      connections: { getById: vi.fn().mockResolvedValue(sampleConnection) },
    });

    renderDetail(api);

    expect(await screen.findByText('No returns on this order')).toBeInTheDocument();
    expect(screen.queryByText('Returns could not be loaded')).not.toBeInTheDocument();
  });

  it('renders a FAILED returns read as a failure, not as an empty order', async () => {
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
      connections: { getById: vi.fn().mockResolvedValue(sampleConnection) },
      returns: { list: vi.fn().mockRejectedValue(new Error('offline')) },
    });

    renderDetail(api);

    expect(await screen.findByText('Returns could not be loaded')).toBeInTheDocument();
    expect(screen.queryByText('No returns on this order')).not.toBeInTheDocument();
  });
});

describe('OrderDetailPage — buyer tax id beside the sales document (#3180, #4526)', () => {
  afterEach(cleanup);

  it('renders the id verbatim on the "order-buyer-tax-id" hook when present', async () => {
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue({ ...sampleOrder, buyerTaxId: '5213796333' }) },
    });

    renderDetail(api);

    await screen.findByText('ol_order_abc123');
    const el = screen.getByTestId('order-buyer-tax-id');
    expect(el).toHaveTextContent('5213796333');
    expect(screen.queryByTestId('order-buyer-tax-id-none')).not.toBeInTheDocument();
    expect(screen.queryByTestId('order-buyer-tax-id-unknown')).not.toBeInTheDocument();
  });

  it('renders a distinct pill on "order-buyer-tax-id-none" when the source asserted the buyer has none', async () => {
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue({ ...sampleOrder, buyerTaxId: null }) },
    });

    renderDetail(api);

    await screen.findByText('ol_order_abc123');
    expect(screen.getByTestId('order-buyer-tax-id-none')).toHaveTextContent('None - asserted');
    expect(screen.queryByTestId('order-buyer-tax-id')).not.toBeInTheDocument();
  });

  it('renders muted "not asserted" copy on "order-buyer-tax-id-unknown" when the field is absent from the payload', async () => {
    // `sampleOrder` carries no `buyerTaxId` key at all — the wire shape for
    // "the source asserted nothing", and also what OL_STORE_PII=false reads.
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
    });

    renderDetail(api);

    await screen.findByText('ol_order_abc123');
    expect(screen.getByTestId('order-buyer-tax-id-unknown')).toHaveTextContent(
      'Not asserted by the source',
    );
    expect(screen.queryByTestId('order-buyer-tax-id')).not.toBeInTheDocument();
    expect(screen.queryByTestId('order-buyer-tax-id-none')).not.toBeInTheDocument();
  });

  // #3505 — the fulfilment-tasks section is OMS chrome: with routing off an
  // order with no tasks gets no section at all.
  describe('fulfilment tasks section and routing state', () => {
    afterEach(cleanup);

    function authorityStatus(sourcingState: 'default' | 'resolved'): AuthorityStatus {
      return {
        rows: [
          {
            question: 'sourcing',
            state: sourcingState,
            answer: { kind: 'nobody-to-route' } as AuthorityAnswerRow['answer'],
            why: { kind: 'default', code: 'a2-single-origin-nothing-to-choose' },
            source: sourcingState === 'default' ? 'default' : 'operator-config',
            inactiveClaimantConnectionIds: [],
          },
        ],
        attention: { counted: [], routine: [], affectedOrderCount: 0 },
        presets: [],
        applied: null,
      };
    }

    function renderWithRouting(
      sourcingState: 'default' | 'resolved',
      listByOrder: ReturnType<typeof vi.fn>,
    ): void {
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
        fulfillmentAuthority: {
          getStatus: vi.fn().mockResolvedValue(authorityStatus(sourcingState)),
        } as never,
        fulfillment: { listByOrder } as never,
      });
      renderDetail(api);
    }

    it('should render no fulfilment tasks section when routing is off and the order has no tasks', async () => {
      const listByOrder = vi
        .fn()
        .mockResolvedValue({ works: [], total: 0, limit: 50, offset: 0 });
      renderWithRouting('default', listByOrder);

      await screen.findByText('ol_order_abc123');
      await waitFor(() => {
        expect(listByOrder).toHaveBeenCalled();
      });
      expect(screen.queryAllByRole('heading', { name: 'Fulfilment tasks' })).toHaveLength(0);
    });

    it('should render the empty fulfilment tasks section when routing is on and the order has no tasks', async () => {
      const listByOrder = vi
        .fn()
        .mockResolvedValue({ works: [], total: 0, limit: 50, offset: 0 });
      renderWithRouting('resolved', listByOrder);

      // Exactly one: the panel and `OrderReturnsPanel` once shared a React key,
      // which duplicated this section as soon as it could render nothing.
      expect(await screen.findByRole('heading', { name: 'Fulfilment tasks' })).toBeInTheDocument();
      expect(await screen.findByText('This order is not on the pack bench.')).toBeInTheDocument();
    });

    it('should keep packing and hold on Overview and show no Packing tab when routing is on (#4378)', async () => {
      const listByOrder = vi.fn().mockResolvedValue({ works: [], total: 0, limit: 50, offset: 0 });
      renderWithRouting('resolved', listByOrder);
      await screen.findByText('ol_order_abc123');
      expect(screen.queryByRole('tab', { name: /Packing/ })).toBeNull();
      expect(tabPanel('overview')?.querySelector('#packing')).not.toBeNull();
    });

    it('should keep packing and hold on Overview when OpenLinker takes no part in packing (#4378)', async () => {
      const listByOrder = vi.fn().mockResolvedValue({ works: [], total: 0, limit: 50, offset: 0 });
      renderWithRouting('default', listByOrder);
      await screen.findByText('ol_order_abc123');
      await waitFor(() => {
        expect(listByOrder).toHaveBeenCalled();
      });
      expect(screen.queryByRole('tab', { name: /Packing/ })).toBeNull();
      expect(tabPanel('overview')?.querySelector('#packing')).not.toBeNull();
    });
  });
});

/** The tab panel a trigger controls, so a test can say which tab holds an element. */
function tabPanel(tabId: string): HTMLElement | null {
  const controls = document.getElementById(`order-tab-${tabId}`)?.getAttribute('aria-controls');
  return controls ? document.getElementById(controls) : null;
}

describe('OrderDetailPage - tabs (#4286)', () => {
  afterEach(cleanup);

  function renderAt(route: string): void {
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });
    renderWithProviders(
      <Routes>
        <Route path="/orders/:internalOrderId" element={<OrderDetailPage />} />
      </Routes>,
      { apiClient: api, route },
    );
  }

  it('should open Overview by default and list exactly four tabs (#4378)', async () => {
    renderAt('/orders/ol_order_abc123');
    await screen.findByText('ol_order_abc123');
    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Overview',
      'Shipping and documents',
      'Returns',
      'Notes',
      'History',
      'Technical data',
    ]);
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('data-state', 'active');
  });

  it.each([
    ['?tab=history', 'History'],
    ['?tab=notes', 'Notes'],
    ['?tab=technical', 'Technical data'],
    ['?tab=documents', 'Shipping and documents'],
    ['?tab=packing', 'Overview'],
  ])('should open the tab that holds the content of %s', async (query, label) => {
    renderAt(`/orders/ol_order_abc123${query}`);
    await screen.findByText('ol_order_abc123');
    expect(screen.getByRole('tab', { name: new RegExp(`^${label}`) })).toHaveAttribute(
      'data-state',
      'active',
    );
  });

  it('should open Shipping and documents for the #invoicing anchor', async () => {
    renderAt('/orders/ol_order_abc123#invoicing');
    await screen.findByText('ol_order_abc123');
    expect(screen.getByRole('tab', { name: /Shipping and documents/ })).toHaveAttribute(
      'data-state',
      'active',
    );
    expect(
      tabPanel('shipping')?.querySelector('#invoicing'),
    ).not.toBeNull();
  });

  it('should give the notes and the technical data their own tabs (#4526)', async () => {
    renderAt('/orders/ol_order_abc123');
    await screen.findByText('ol_order_abc123');
    expect(tabPanel('notes')?.querySelector('#order-notes')).not.toBeNull();
    expect(tabPanel('history')?.querySelector('#order-notes')).toBeNull();
    expect(tabPanel('technical')?.querySelector('#order-raw-snapshot')).not.toBeNull();
  });

  it('should open Technical data for #order-raw-snapshot (#4526)', async () => {
    renderAt('/orders/ol_order_abc123#order-raw-snapshot');
    await screen.findByText('ol_order_abc123');
    expect(screen.getByRole('tab', { name: /^Technical data/ })).toHaveAttribute('data-state', 'active');
  });

  it('should keep inactive panels mounted so their state survives a tab change', async () => {
    renderAt('/orders/ol_order_abc123');
    await screen.findByText('ol_order_abc123');
    expect(document.getElementById('shipment')).not.toBeNull();
    expect(document.getElementById('invoicing')).not.toBeNull();
    expect(document.getElementById('packing')).not.toBeNull();
  });
});

describe('OrderDetailPage - packing affordance for a destination that packs itself (#2118)', () => {
  afterEach(cleanup);

  it('shows the Mark packed control when no destination declares it packs for itself', async () => {
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
      connections: { list: vi.fn().mockResolvedValue([sampleConnection]) },
    });

    renderDetail(api);

    await screen.findByText('ol_order_abc123');
    // The tab strip also carries a "Packing" label (#4286), so the control is looked up inside its own anchor.
    expect(await within(document.getElementById('packing') as HTMLElement).findByText('Packing')).toBeInTheDocument();
  });

  it('hides the Mark packed control when the order went to a destination that packs itself', async () => {
    const api = createMockApiClient({
      orders: { getById: vi.fn().mockResolvedValue(sampleOrder) },
      connections: {
        list: vi
          .fn()
          .mockResolvedValue([
            { ...sampleConnection, config: { fulfilmentOwnedByDestination: true } },
          ]),
      },
    });

    renderDetail(api);

    await screen.findByText('ol_order_abc123');
    await waitFor(() =>
      expect(
        within(document.getElementById('packing') as HTMLElement).queryByText('Packing'),
      ).not.toBeInTheDocument(),
    );
  });
});

describe('OrderDetailPage — buyer note (#3539)', () => {
  afterEach(cleanup);

  it('should place the buyer note on the page and add the bench reading to the Activity timeline', async () => {
    const getById = vi.fn().mockResolvedValue({
      ...sampleOrder,
      hasBuyerNote: true,
      buyerNote: 'Proszę nie wkładać paragonu do paczki.',
      buyerNoteReadAt: null,
      buyerNoteAcknowledgements: [
        { workId: 'w1', acknowledgedAt: '2026-04-20T12:00:00.000Z', acknowledgedByUserId: 'u7' },
      ],
    });
    renderDetail(createMockApiClient({ orders: { getById } }));

    expect(await screen.findByTestId('order-buyer-note-text')).toHaveTextContent(
      'Proszę nie wkładać paragonu do paczki.',
    );
    expect(await screen.findByText('Buyer note read at the bench')).toBeInTheDocument();
  });

  it('should render no buyer note surface at all when the order has none', async () => {
    const getById = vi.fn().mockResolvedValue({ ...sampleOrder, hasBuyerNote: false, buyerNote: null });
    renderDetail(createMockApiClient({ orders: { getById } }));

    await screen.findByText('Order detail');
    await waitFor(() => {
      expect(getById).toHaveBeenCalled();
    });
    expect(screen.queryByTestId('order-buyer-note')).not.toBeInTheDocument();
    expect(screen.queryByText('Buyer note read at the bench')).not.toBeInTheDocument();
  });
  describe('cancelled in OpenLinker, channel still processing (C-23)', () => {
    function cancelledOrder(channelStatus: string): OrderRecord {
      return {
        ...sampleOrder,
        lifecyclePhase: 'cancelled',
        displayStatus: { kind: 'off', reason: 'cancelled' },
        orderSnapshot: {
          orderNumber: 'A-1024',
          status: channelStatus,
          items: [{ id: 'it1', productId: 'ol_product_1', quantity: 1, price: 10, sku: 'SKU-1', name: 'Camera' }],
          totals: { subtotal: 10, tax: 0, shipping: 0, total: 10, currency: 'PLN' },
        },
      } as OrderRecord;
    }

    it('should not show the channel status as a header badge or as the plain Status row (C-23)', async () => {
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(cancelledOrder('processing')) },
      });
      renderDetail(api);
      const container = document.body;

      // The progress line also ends on a "Cancelled" step, so read the header badge only.
      const statusRow = await waitFor(() => {
        const row = container.querySelector('.order-header__status-row');
        expect(row).not.toBeNull();
        return row as HTMLElement;
      });
      await within(statusRow).findByText('Cancelled');
      expect(container.querySelector('.order-header__top')?.textContent).not.toMatch(/processing/i);
      expect(screen.queryByText('Status')).toBeNull();
      const label = await screen.findByText(`Status at ${sampleConnection.name}`);
      expect(label).toBeInTheDocument();
      expect(screen.getByText('Processing')).toBeInTheDocument();
    });

    it('should keep the plain Status row when the channel also says cancelled (C-23)', async () => {
      const api = createMockApiClient({
        orders: { getById: vi.fn().mockResolvedValue(cancelledOrder('cancelled')) },
      });
      renderDetail(api);

      await screen.findByText('Status');
      expect(screen.queryByText(/^Status at /)).toBeNull();
    });
  });
});
