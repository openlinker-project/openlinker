import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OrderPricingPanel } from './order-pricing-panel';

describe('OrderPricingPanel', () => {
  it('labels tax-exclusive totals as net and explains, behind an infotip, what is sent on', async () => {
    render(
      <OrderPricingPanel
        items={[]}
        totals={{ subtotal: 10, tax: 2, shipping: 0, total: 12, currency: 'PLN', taxTreatment: 'exclusive' }}
      />,
    );
    expect(screen.getByText(/Net prices, as the source reports them/)).toBeInTheDocument();
    // #4526: the explanation is one click away, not a band under the table.
    expect(screen.queryByText(/buyer-paid \(net\) price/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'How OpenLinker uses these prices' }));
    expect(await screen.findByText(/buyer-paid \(net\) price/i)).toBeInTheDocument();
  });

  it('omits the pricing basis when taxTreatment is absent', () => {
    render(
      <OrderPricingPanel
        items={[]}
        totals={{ subtotal: 10, tax: 0, shipping: 0, total: 10, currency: 'PLN' }}
      />,
    );
    expect(screen.queryByText(/as the source reports them/i)).toBeNull();
  });
});
