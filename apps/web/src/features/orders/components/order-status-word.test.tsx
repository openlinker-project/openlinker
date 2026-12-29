/**
 * `OrderStatusWord` tests (#4562): the popover renders in a portal, but a click
 * or key press inside it must not reach the row that opens the order peek.
 */
import { cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderStatusWord } from './order-status-word';
import { renderWithProviders } from '../../../test/test-utils';

afterEach(cleanup);

describe('OrderStatusWord', () => {
  it('should keep clicks and keys inside the popover away from the row', async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    const onRowKeyDown = vi.fn();
    renderWithProviders(
      <div onClick={onRowClick} onKeyDown={onRowKeyDown} role="presentation">
        <OrderStatusWord
          word={{ label: 'Ready', tone: 'neutral', source: 'phase' }}
          details={<span>Reason text</span>}
        />
      </div>,
    );

    await user.click(screen.getByRole('button', { name: /Ready/ }));
    onRowClick.mockClear();
    onRowKeyDown.mockClear();

    const reason = await screen.findByText('Reason text');
    await user.click(reason);
    fireEvent.keyDown(reason, { key: 'Enter' });

    expect(onRowClick).not.toHaveBeenCalled();
    expect(onRowKeyDown).not.toHaveBeenCalled();
  });
});
