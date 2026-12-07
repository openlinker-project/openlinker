import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { OrderNumber, formatOrderNumber } from './order-number';

describe('formatOrderNumber (#4340)', () => {
  it('should keep both ends of a UUID source number', () => {
    expect(formatOrderNumber('b5acb490-eda4-11f1-9034-e125ebe17712')).toBe('b5acb490…e17712');
  });

  it('should pass a short source number through untouched', () => {
    expect(formatOrderNumber('OL-4471')).toBe('OL-4471');
  });

  it('should shorten an internal id by the shared id rule, keeping its prefix', () => {
    expect(formatOrderNumber('ol_order_fce2df4d853f4499b955a6bb1a212bd1')).toBe('ol_order_fce2…d1');
  });
});

describe('OrderNumber (#4340)', () => {
  it('should show the shortened number with the full one on hover', () => {
    renderWithProviders(<OrderNumber value="b5acb490-eda4-11f1-9034-e125ebe17712" />, {
      apiClient: createMockApiClient(),
    });

    expect(screen.getByText('b5acb490…e17712')).toHaveAttribute(
      'title',
      'b5acb490-eda4-11f1-9034-e125ebe17712'
    );
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('should render a link when given a target', () => {
    renderWithProviders(<OrderNumber value="OL-4471" to="/orders/ol_order_1" />, {
      apiClient: createMockApiClient(),
    });

    expect(screen.getByRole('link', { name: 'OL-4471' })).toHaveAttribute('href', '/orders/ol_order_1');
  });
});
