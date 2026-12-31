import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { BundleMasterImportProblems } from './bundle-master-import-problems';

const summary = { price: null, currency: null, imageUrl: null };

describe('BundleMasterImportProblems (#4770)', () => {
  it('should render nothing when every master bundle was imported', async () => {
    const apiClient = createMockApiClient();
    renderWithProviders(<BundleMasterImportProblems />, { apiClient });
    await vi.waitFor(() => expect(apiClient.bundles.masterImports).toHaveBeenCalled());
    expect(screen.queryByTestId('bundle-master-imports')).toBeNull();
    expect(screen.queryByTestId('bundle-master-imports-failed')).toBeNull();
  });

  it('should list each bundle that was not imported, with its reason and a link', async () => {
    const apiClient = createMockApiClient({
      bundles: {
        masterImports: vi.fn().mockResolvedValue({
          total: 3,
          items: [
            {
              connectionId: 'c1',
              externalProductId: '42',
              productId: 'p-set',
              variantId: 'v-set',
              outcome: 'refused',
              reason: 'component-unmapped',
              componentIds: ['11'],
              checkedAt: '2026-12-31T10:00:00.000Z',
              product: { ...summary, name: 'Gift set', sku: 'SET-1' },
            },
            {
              connectionId: 'c1',
              externalProductId: '43',
              productId: 'p-edited',
              variantId: 'v-edited',
              outcome: 'kept',
              reason: 'edited-in-openlinker',
              componentIds: [],
              checkedAt: '2026-12-31T09:00:00.000Z',
              product: { ...summary, name: 'Coffee set', sku: null },
            },
          ],
        }),
      },
      connections: {
        list: vi.fn().mockResolvedValue([{ id: 'c1', name: 'Base' }]),
      },
    });

    renderWithProviders(<BundleMasterImportProblems />, { apiClient });

    const notice = await screen.findByTestId('bundle-master-imports');
    expect(notice).toHaveTextContent('3 bundles from your product master were not imported');
    expect(notice).toHaveTextContent('Showing 2 of 3.');
    const rows = screen.getAllByTestId('bundle-master-import-row');
    expect(rows[0]).toHaveTextContent('Gift set (SET-1)');
    expect(rows[0]).toHaveTextContent('These components are not in OpenLinker yet: 11.');
    expect(rows[0].querySelector('a')).toHaveAttribute('href', '/products/p-set');
    expect(await screen.findByText(/To take the composition from Base, use Sync now\./)).toBeInTheDocument();
    expect(rows[1].querySelector('a')).toHaveAttribute('href', '/products/bundles/v-edited');
  });

  it('should say when the list cannot be loaded', async () => {
    const apiClient = createMockApiClient({
      bundles: { masterImports: vi.fn().mockRejectedValue(new Error('boom')) },
    });

    renderWithProviders(<BundleMasterImportProblems />, { apiClient });

    expect(await screen.findByTestId('bundle-master-imports-failed')).toHaveTextContent(
      'The bundles that were not imported could not be loaded.'
    );
  });
});
