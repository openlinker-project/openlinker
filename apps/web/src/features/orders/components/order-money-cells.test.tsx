import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { OrderAmount, OrderPlacedTime } from './order-money-cells';
import { renderWithProviders } from '../../../test/test-utils';

const totals = { subtotal: 405, tax: 0, shipping: 12.99, total: 417.99, currency: 'PLN' };
const placedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

describe('OrderAmount', () => {
  afterEach(cleanup);

  it('should colour an unpaid total yellow and say why on hover', async () => {
    renderWithProviders(<OrderAmount parsed={{ totals, paymentStatus: 'awaiting', paymentMethod: 'bank_transfer', placedAt }} />);
    const amount = screen.getByRole('button', { name: /Awaiting payment$/ });
    expect(amount).toHaveAttribute('data-tone', 'warning');

    await userEvent.setup().hover(amount);
    expect(await screen.findByText('Shipping waits until the buyer pays.')).toBeInTheDocument();
    expect(screen.getByText('Bank transfer')).toBeInTheDocument();
    expect(screen.getByText('Waiting since')).toBeInTheDocument();
    expect(screen.getByText('Shipping')).toBeInTheDocument();
  });

  it('should colour a cash-on-delivery total violet and name what the courier collects', async () => {
    renderWithProviders(<OrderAmount parsed={{ totals, paymentStatus: 'cod' }} />);
    const amount = screen.getByRole('button', { name: /Cash on delivery$/ });
    expect(amount).toHaveAttribute('data-tone', 'review');

    await userEvent.setup().hover(amount);
    expect(await screen.findByText(/The courier collects .* on delivery\. You can ship it\./)).toBeInTheDocument();
    expect(screen.queryByText('Waiting since')).toBeNull();
  });

  it('should keep a paid total neutral', () => {
    renderWithProviders(<OrderAmount parsed={{ totals, paymentStatus: 'paid' }} />);
    expect(screen.getByRole('button', { name: /Paid$/ })).not.toHaveAttribute('data-tone');
  });

  it('should render a dash without totals', () => {
    renderWithProviders(<OrderAmount parsed={{ paymentStatus: 'paid' }} />);
    expect(screen.getByText('—')).toBeInTheDocument();
  });
});

describe('OrderPlacedTime', () => {
  afterEach(cleanup);

  it('should show relative time and both instants on hover', async () => {
    const createdAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    renderWithProviders(<OrderPlacedTime placedAt={placedAt} createdAt={createdAt} />);
    const trigger = screen.getByRole('button', { name: /^Placed / });
    expect(trigger.querySelector('time')).toHaveAttribute('datetime', placedAt);

    await userEvent.setup().hover(trigger);
    expect(await screen.findByText('Placed in the channel')).toBeInTheDocument();
    expect(screen.getByText('Reached OpenLinker')).toBeInTheDocument();
  });

  it('should render nothing without a placed instant', () => {
    const { container } = renderWithProviders(<OrderPlacedTime placedAt={undefined} createdAt="2026-01-01T00:00:00Z" />);
    expect(container.querySelector('.orders-when')).toBeNull();
  });
});
