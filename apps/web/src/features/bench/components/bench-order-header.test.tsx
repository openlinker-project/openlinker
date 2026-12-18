import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { PermissionValues } from '../../../shared/auth/session.types';
import { BenchOrderHeader, type BenchOrderHeaderParcel } from './bench-order-header';

const parcel: BenchOrderHeaderParcel = {
  orderId: 'ol_order_1',
  orderReference: 'b5acb490-eda4-11f1-9034-e125ebe17712',
  channel: null,
  buyerName: 'Test Test',
  isGiftOrder: false,
  totalAmount: null,
  currency: null,
  dispatchByAt: null,
};

function renderAs(role: 'operator' | 'packer'): void {
  renderWithProviders(
    <BenchOrderHeader parcel={parcel} state="open" phone={false} onBack={() => undefined} />,
    {
      apiClient: createMockApiClient(),
      sessionAdapter: createAuthenticatedSessionAdapter({
        id: 'user_1',
        username: role,
        email: `${role}@example.com`,
        role,
        permissions: [...PermissionValues],
        analyticsConsent: true,
      }),
    }
  );
}

describe('BenchOrderHeader order number (#4340)', () => {
  it('should link staff to the order, showing the middle-shortened source number', async () => {
    renderAs('operator');

    expect(await screen.findByRole('link', { name: 'b5acb490…e17712' })).toHaveAttribute(
      'href',
      '/orders/ol_order_1'
    );
  });

  it('should give a packer the number to copy, never a link to /orders', async () => {
    renderAs('packer');

    expect(
      await screen.findByRole('button', { name: 'Copy b5acb490-eda4-11f1-9034-e125ebe17712' })
    ).toHaveTextContent('b5acb490…e17712');
    expect(screen.queryByRole('link')).toBeNull();
  });
});
