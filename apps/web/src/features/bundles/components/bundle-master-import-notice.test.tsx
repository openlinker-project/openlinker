import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import type { BundleMasterImportStatus } from '../api/bundles.types';
import { BundleMasterImportNotice } from './bundle-master-import-notice';

function status(overrides: Partial<BundleMasterImportStatus>): BundleMasterImportStatus {
  return {
    connectionId: 'c1',
    externalProductId: '42',
    productId: 'p-set',
    variantId: 'v-set',
    outcome: 'imported',
    reason: null,
    componentIds: [],
    checkedAt: '2026-12-31T10:00:00.000Z',
    ...overrides,
  };
}

describe('BundleMasterImportNotice (#4770)', () => {
  it('should render nothing before any import ran', () => {
    renderWithProviders(<BundleMasterImportNotice status={null} masterName="Base" />);
    expect(screen.queryByTestId('bundle-master-import-follows')).toBeNull();
    expect(screen.queryByTestId('bundle-master-import-refused')).toBeNull();
    expect(screen.queryByTestId('bundle-master-import-kept')).toBeNull();
  });

  it('should say the composition follows the master after an import', () => {
    renderWithProviders(
      <BundleMasterImportNotice status={status({ outcome: 'unchanged' })} masterName="Base" />
    );
    expect(screen.getByTestId('bundle-master-import-follows')).toHaveTextContent(
      /The composition comes from Base and is read after each product sync\. Checked /
    );
  });

  it('should name the components a refusal is about, as a warning', () => {
    renderWithProviders(
      <BundleMasterImportNotice
        status={status({ outcome: 'refused', reason: 'component-unmapped', componentIds: ['11', '12'] })}
        masterName="Base"
      />
    );
    const notice = screen.getByTestId('bundle-master-import-refused');
    expect(notice).toHaveTextContent('The composition from Base was not imported');
    expect(notice).toHaveTextContent('These components are not in OpenLinker yet: 11, 12.');
  });

  it('should explain why a definition changed in OpenLinker is not overwritten', () => {
    renderWithProviders(
      <BundleMasterImportNotice
        status={status({ outcome: 'kept', reason: 'edited-in-openlinker' })}
        masterName="Base"
      />
    );
    const notice = screen.getByTestId('bundle-master-import-kept');
    expect(notice).toHaveTextContent('Not updated from Base');
    expect(notice).toHaveTextContent('use Sync now');
  });

  it('should read a reason this build does not know as unknown', () => {
    renderWithProviders(
      <BundleMasterImportNotice
        status={status({ outcome: 'refused', reason: 'something-new' })}
        masterName="Base"
      />
    );
    expect(screen.getByTestId('bundle-master-import-refused')).toHaveTextContent(
      'The import from Base stopped for a reason this page does not know.'
    );
  });
});
