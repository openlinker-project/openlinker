/**
 * `OrderShipmentPopover` unit tests (#4526): the trigger's accessible name, the
 * facts, and its one action (Generate label when a label can be bought, else
 * Show shipment on the order page).
 */
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { OrderShipmentPopover } from './order-shipment-popover';
import { renderWithProviders } from '../../../test/test-utils';

const FACTS = [{ key: 'state', label: 'State', value: 'Not shipped' }];

afterEach(cleanup);

describe('OrderShipmentPopover', () => {
  it('should name the trigger after the carrier and show the facts when opened', async () => {
    const user = userEvent.setup();
    renderWithProviders(<OrderShipmentPopover internalOrderId="ol_order_1" carrier="InPost" facts={FACTS} />);

    await user.click(screen.getByRole('button', { name: 'Shipment: InPost' }));
    expect(await screen.findByText('Not shipped')).toBeInTheDocument();
    expect(screen.getByText('State')).toBeInTheDocument();
  });

  it('should offer Generate label when a label can be bought', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <OrderShipmentPopover
        internalOrderId="ol_order_1"
        carrier="InPost"
        facts={FACTS}
        generateLabelHref="/orders/ol_order_1#shipment"
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Shipment: InPost' }));
    const link = await screen.findByRole('link', { name: 'Generate label' });
    expect(link).toHaveAttribute('href', '/orders/ol_order_1#shipment');
    expect(link).toHaveClass('button--primary');
    expect(screen.queryByRole('link', { name: 'Show shipment' })).toBeNull();
  });

  it('should link to the shipment section when no label can be bought', async () => {
    const user = userEvent.setup();
    renderWithProviders(<OrderShipmentPopover internalOrderId="ol_order_1" carrier="InPost" facts={FACTS} />);

    await user.click(screen.getByRole('button', { name: 'Shipment: InPost' }));
    const link = await screen.findByRole('link', { name: 'Show shipment' });
    expect(link).toHaveAttribute('href', '/orders/ol_order_1#shipment');
    expect(screen.queryByRole('link', { name: 'Generate label' })).toBeNull();
  });
});
