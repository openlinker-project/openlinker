import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders, sampleConnection } from '../../../test/test-utils';
import { EparagonyReceiptDetailsSection } from './eparagony-receipt-details-section';

afterEach(cleanup);

const record = (over = {}): Parameters<typeof EparagonyReceiptDetailsSection>[0]['record'] => ({
  documentReference: 'PAR/1',
  signingIdentity: 'ABC 1234567',
  artefacts: [{ medium: 'link', content: 'https://receipt.example/r/1', label: null }],
  ...over,
});

describe('EparagonyReceiptDetailsSection', () => {
  it('should show who registered the receipt and link to the e-receipt', () => {
    renderWithProviders(
      <EparagonyReceiptDetailsSection record={record()} connection={sampleConnection} />,
    );
    expect(screen.getByText('ABC 1234567')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the e-receipt' })).toHaveAttribute(
      'href',
      'https://receipt.example/r/1',
    );
  });

  it('should never render a non-http link as an href', () => {
    renderWithProviders(
      <EparagonyReceiptDetailsSection
        record={record({ artefacts: [{ medium: 'link', content: 'javascript:alert(1)', label: null }] })}
        connection={sampleConnection}
      />,
    );
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('should say a missing identity is not reported', () => {
    renderWithProviders(
      <EparagonyReceiptDetailsSection record={record({ signingIdentity: null, artefacts: null })} connection={sampleConnection} />,
    );
    expect(screen.getAllByText('not reported').length).toBe(2);
  });
});
