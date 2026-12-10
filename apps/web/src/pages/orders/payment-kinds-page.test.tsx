/**
 * PaymentKindsPage tests (#3775)
 *
 * @module pages/orders
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../test/test-utils';
import type {
  AllObservedPaymentMethods,
  ConnectionObservedPaymentMethods,
  ObservedPaymentMethod,
} from '../../features/connections';
import { PaymentKindsPage } from './payment-kinds-page';

function item(overrides: Partial<ObservedPaymentMethod> = {}): ObservedPaymentMethod {
  return {
    sourcePaymentMethod: '7',
    orderCount: 11,
    lastSeenAt: '2026-12-03T10:00:00.000Z',
    label: 'Przelew na konto',
    waitingCount: 4,
    platformMethod: 'unknown',
    operatorMethod: null,
    resolvedMethod: 'unknown',
    resolvedBy: 'none',
    ...overrides,
  };
}

function group(overrides: Partial<ConnectionObservedPaymentMethods> = {}): ConnectionObservedPaymentMethods {
  return {
    connectionId: 'conn-shop',
    connectionName: 'Shop one',
    platformType: 'shoper',
    mapSupport: 'supported',
    windowDays: 90,
    items: [item()],
    ...overrides,
  };
}

function renderPage(read: () => Promise<AllObservedPaymentMethods>): {
  setPaymentMethodMapEntry: ReturnType<typeof vi.fn>;
} {
  const getAllObservedPaymentMethods = vi.fn(read);
  const setPaymentMethodMapEntry = vi
    .fn()
    .mockResolvedValue({ sourcePaymentMethod: '7', method: 'online', filledOrders: 4 });
  const apiClient = createMockApiClient({
    connections: { getAllObservedPaymentMethods, setPaymentMethodMapEntry },
  });
  renderWithProviders(<PaymentKindsPage />, {
    apiClient,
    route: '/orders/payments',
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
  return { setPaymentMethodMapEntry };
}

describe('PaymentKindsPage', () => {
  afterEach(cleanup);

  it('should report a failed read as a failure, never as nothing to do', async () => {
    renderPage(() => Promise.reject(new Error('boom')));

    expect(await screen.findByText('Payments could not be read')).toBeInTheDocument();
    expect(screen.queryByText('Everything is recognised')).not.toBeInTheDocument();
  });

  it('should list an unrecognised payment by its name and save the picked kind', async () => {
    const { setPaymentMethodMapEntry } = renderPage(() =>
      Promise.resolve({ windowDays: 90, connections: [group()] }),
    );

    expect(await screen.findByText('Przelew na konto')).toBeInTheDocument();
    expect(screen.getByText('4 orders waiting')).toBeInTheDocument();
    expect(screen.getByText('Code in Shop one: 7')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^Online/ }));

    await waitFor(() => {
      expect(setPaymentMethodMapEntry).toHaveBeenCalledWith('conn-shop', {
        sourcePaymentMethod: '7',
        method: 'online',
      });
    });
  });

  it('should show a payment the channel classifies itself as set by the channel', async () => {
    renderPage(() =>
      Promise.resolve({
        windowDays: 90,
        connections: [
          group({
            items: [
              item({
                sourcePaymentMethod: 'cod',
                label: 'Cash on delivery',
                platformMethod: 'cash_on_delivery',
                resolvedMethod: 'cash_on_delivery',
                resolvedBy: 'platform',
              }),
            ],
          }),
        ],
      }),
    );

    expect(await screen.findByText('Set by Shop one')).toBeInTheDocument();
    expect(screen.getByText('Everything is recognised')).toBeInTheDocument();
  });

  it('should leave out a connection whose integration reports every payment kind itself', async () => {
    renderPage(() =>
      Promise.resolve({
        windowDays: 90,
        connections: [group({ connectionName: 'Marketplace', mapSupport: 'unsupported' })],
      }),
    );

    expect(await screen.findByText('No orders with a payment yet')).toBeInTheDocument();
    expect(screen.queryByText('Przelew na konto')).not.toBeInTheDocument();
  });

  it('should say a connection could not be asked instead of hiding it', async () => {
    renderPage(() =>
      Promise.resolve({
        windowDays: 90,
        connections: [group({ mapSupport: 'unknown', items: [] })],
      }),
    );

    expect(
      await screen.findByText('We could not ask Shop one just now. Its payments show up once the connection answers.'),
    ).toBeInTheDocument();
  });
});
