import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OrderTechnicalSection } from './order-technical-section';

describe('OrderTechnicalSection', () => {
  afterEach(cleanup);

  it('should be closed by default', () => {
    render(
      <OrderTechnicalSection title="Technical data" forceOpen={false}>
        <p>raw</p>
      </OrderTechnicalSection>,
    );
    expect(screen.getByText('Technical data').closest('details')).not.toHaveAttribute('open');
  });

  it('should be open when the page targets something inside it', () => {
    render(
      <OrderTechnicalSection title="Technical data" forceOpen>
        <p>raw</p>
      </OrderTechnicalSection>,
    );
    expect(screen.getByText('Technical data').closest('details')).toHaveAttribute('open');
  });

  it('should open when the target arrives after the first render', () => {
    const { rerender } = render(
      <OrderTechnicalSection title="Technical data" forceOpen={false}>
        <p>raw</p>
      </OrderTechnicalSection>,
    );
    rerender(
      <OrderTechnicalSection title="Technical data" forceOpen>
        <p>raw</p>
      </OrderTechnicalSection>,
    );
    expect(screen.getByText('Technical data').closest('details')).toHaveAttribute('open');
  });

  it('should open when the operator clicks the summary', () => {
    render(
      <OrderTechnicalSection title="Technical data" forceOpen={false}>
        <p>raw</p>
      </OrderTechnicalSection>,
    );
    const details = screen.getByText('Technical data').closest('details') as HTMLDetailsElement;
    details.open = true;
    fireEvent(details, new Event('toggle'));
    expect(details).toHaveAttribute('open');
  });
});
