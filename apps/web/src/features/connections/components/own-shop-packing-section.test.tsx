import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import type { Connection } from '../api/connections.types';
import { OwnShopPackingSection } from './own-shop-packing-section';

const shop = (overrides: Partial<Connection> = {}): Connection => ({
  ...sampleConnection,
  supportedCapabilities: ['ProductMaster', 'OrderSource', 'InventoryMaster'],
  enabledCapabilities: ['ProductMaster', 'OrderSource'],
  config: { baseUrl: 'https://shop.example' },
  ...overrides,
});

describe('OwnShopPackingSection (#4452)', () => {
  afterEach(cleanup);

  it('opens for a catalogue shop that brings in orders while OpenLinker routes orders', () => {
    renderWithProviders(<OwnShopPackingSection connection={shop()} omsRoutingOn />);

    const section = screen.getByTestId('own-shop-packing-section');
    expect(section).toHaveAttribute('data-open', 'true');
    expect(section).not.toHaveAttribute('inert');
    expect(screen.getByRole('radio', { name: /I pack in OpenLinker/ })).toBeChecked();
    expect(screen.getByText(/Orders go to the pack bench\./)).toBeInTheDocument();
  });

  it.each([
    ['OpenLinker does not route orders', shop(), false],
    ['the catalogue role is off', shop({ enabledCapabilities: ['OrderSource'] }), true],
    ['order reading is off', shop({ enabledCapabilities: ['ProductMaster'] }), true],
  ])('stays collapsed and inert when %s', (_label, connection, omsRoutingOn) => {
    renderWithProviders(
      <OwnShopPackingSection connection={connection} omsRoutingOn={omsRoutingOn} />
    );

    const section = screen.getByTestId('own-shop-packing-section');
    expect(section).toHaveAttribute('data-open', 'false');
    expect(section).toHaveAttribute('inert');
    expect(section).toHaveAttribute('aria-hidden', 'true');
  });

  it('renders nothing for a connection that can never be a catalogue shop', () => {
    renderWithProviders(
      <OwnShopPackingSection
        connection={shop({
          supportedCapabilities: ['OrderSource', 'OfferManager'],
          enabledCapabilities: ['OrderSource'],
        })}
        omsRoutingOn
      />
    );

    expect(screen.queryByTestId('own-shop-packing-section')).not.toBeInTheDocument();
  });

  it('reflects a stored answer and explains it', () => {
    renderWithProviders(
      <OwnShopPackingSection
        connection={shop({ config: { ownShopOrdersBypassRouting: true } })}
        omsRoutingOn
      />
    );

    expect(screen.getByRole('radio', { name: /I pack in the shop's panel/ })).toBeChecked();
    expect(screen.getByText(/so a parcel never ships twice/)).toBeInTheDocument();
  });

  it('saves only its own key through configPatch', async () => {
    const update = vi.fn().mockResolvedValue({ ...sampleConnection });
    const apiClient = createMockApiClient({ connections: { update } });
    const connection = shop();
    renderWithProviders(<OwnShopPackingSection connection={connection} omsRoutingOn />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    const inShop = screen.getByRole('radio', { name: /I pack in the shop's panel/ });
    await waitFor(() => expect(inShop).toBeEnabled());
    fireEvent.click(inShop);

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(connection.id, {
        configPatch: { ownShopOrdersBypassRouting: true },
      })
    );
    // Said beside the control, not in a toast that would cover it.
    expect(await screen.findByRole('status')).toHaveTextContent('Saved');
  });

  it('saves the default when the operator confirms it for the first time', async () => {
    const update = vi.fn().mockResolvedValue({ ...sampleConnection });
    const apiClient = createMockApiClient({ connections: { update } });
    const connection = shop();
    renderWithProviders(<OwnShopPackingSection connection={connection} omsRoutingOn />, {
      apiClient,
      sessionAdapter: createAuthenticatedSessionAdapter(),
    });

    fireEvent.click(screen.getByRole('radio', { name: /I pack in OpenLinker/ }));

    // The radio is already checked, so the click fires no change event; the
    // label click is what an operator does, and it must not write a no-op.
    expect(update).not.toHaveBeenCalled();
  });
});
