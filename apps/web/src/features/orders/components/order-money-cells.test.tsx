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

  it('should render the shared empty value without totals', () => {
    renderWithProviders(<OrderAmount parsed={{ paymentStatus: 'paid' }} />);
    expect(screen.getByLabelText('No value')).toBeInTheDocument();
  });

  it('should list net products, net shipping and the tax when the total is tax-exclusive', async () => {
    const exclusive = { subtotal: 30, tax: 6.9, shipping: 0, shippingGross: 0, total: 36.9, currency: 'PLN', taxTreatment: 'exclusive' as const };
    renderWithProviders(<OrderAmount parsed={{ totals: exclusive, paymentStatus: 'paid' }} />);

    await userEvent.setup().hover(screen.getByRole('button', { name: /Paid$/ }));
    expect(await screen.findByText('Tax')).toBeInTheDocument();
    expect(screen.getByText(/6[.,]90/)).toBeInTheDocument();
  });

  it('should list the channel discount as a deduction and no tax row on a gross total', async () => {
    const discounted = { subtotal: 100, tax: 18.7, shipping: 10, total: 90, currency: 'PLN', discountTotal: 20 };
    renderWithProviders(<OrderAmount parsed={{ totals: discounted, paymentStatus: 'paid' }} />);

    await userEvent.setup().hover(screen.getByRole('button', { name: /Paid$/ }));
    expect(await screen.findByText('Discount')).toBeInTheDocument();
    expect(screen.getByText(/^−.*20[.,]00/)).toBeInTheDocument();
    expect(screen.queryByText('Tax')).toBeNull();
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
