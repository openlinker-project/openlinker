import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { AutomationStepChain } from './automation-step-chain';
import { testVocabulary } from './automation-test-fixtures';

const STEP = { carrierId: null, recipient: null, address: null, buyerEmailTemplate: false };

describe('AutomationStepChain', () => {
  it('should strike a step that cannot run and dim every step after it', () => {
    renderWithProviders(
      <AutomationStepChain
        vocabulary={testVocabulary()}
        steps={[
          { ...STEP, action: 'dispatch-shipment' },
          { ...STEP, action: 'relay-status-to-source' },
        ]}
      />,
    );

    const [first, second] = screen.getAllByRole('listitem');
    expect(first).toHaveClass('is-off');
    expect(second).toHaveClass('is-never');
    expect(second).not.toHaveClass('is-off');
  });

  it('should leave a working chain unmarked', () => {
    renderWithProviders(
      <AutomationStepChain vocabulary={testVocabulary()} steps={[{ ...STEP, action: 'send-email' }]} />,
    );

    const [only] = screen.getAllByRole('listitem');
    expect(only).not.toHaveClass('is-off');
    expect(only).not.toHaveClass('is-never');
  });

  it('should show the carrier name and the email recipient', () => {
    renderWithProviders(
      <AutomationStepChain
        vocabulary={testVocabulary()}
        connectionName={(id) => (id === 'c1' ? 'InPost ShipX' : null)}
        steps={[
          { ...STEP, action: 'dispatch-shipment', carrierId: 'c1' },
          { ...STEP, action: 'send-email', recipient: 'address', address: 'office@shop.pl' },
        ]}
      />,
    );

    expect(screen.getByText('InPost ShipX')).toBeInTheDocument();
    expect(screen.getByText('office@shop.pl')).toBeInTheDocument();
  });
});
