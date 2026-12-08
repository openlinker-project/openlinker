/**
 * Packing rules tile (#4387)
 *
 * The tile is how the page is reached from Settings, so the one thing worth
 * asserting is that its link is the route that exists.
 */
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { PackingRulesTile } from './packing-rules-tile';

describe('PackingRulesTile', () => {
  it('links to the route the page is registered at', () => {
    renderWithProviders(<PackingRulesTile />, { apiClient: createMockApiClient() });

    expect(screen.getByRole('link', { name: 'Open the packing rules' })).toHaveAttribute(
      'href',
      '/settings/packing/rules'
    );
  });
});
