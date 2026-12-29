import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { OrderShippingDocumentsTab } from './order-shipping-documents-tab';

describe('OrderShippingDocumentsTab', () => {
  afterEach(cleanup);

  function show(notice: boolean): void {
    renderWithProviders(
      <OrderShippingDocumentsTab
        shipment={<p>label card</p>}
        document={<p>document card</p>}
        notice={notice ? <p>notice section</p> : null}
        buyerEmails={<p>buyer emails</p>}
      />,
    );
  }

  it('should put the shipment and the sales document in their own columns with the deep-link anchors', () => {
    show(true);
    const shipment = document.getElementById('shipment') as HTMLElement;
    const invoicing = document.getElementById('invoicing') as HTMLElement;
    expect(within(shipment).getByRole('heading', { name: 'Shipping' })).toBeInTheDocument();
    expect(within(shipment).getByText('label card')).toBeInTheDocument();
    expect(within(invoicing).getByRole('heading', { name: 'Sales document' })).toBeInTheDocument();
    expect(within(invoicing).getByText('document card')).toBeInTheDocument();
  });

  it('should render the notice and the buyer emails below the columns', () => {
    show(true);
    expect(screen.getByText('notice section')).toBeInTheDocument();
    expect(screen.getByText('buyer emails')).toBeInTheDocument();
  });

  it('should leave the notice out when it is hidden', () => {
    show(false);
    expect(screen.queryByText('notice section')).toBeNull();
    expect(screen.getByText('label card')).toBeInTheDocument();
  });
});
