/**
 * Tests that each edit input shows the stored value and syncs its own field.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- test harness wraps RHF with a flexible form type */
import type { ReactElement } from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, sampleConnection } from '../../../test/test-utils';
import { vonHalskyConnectionConfig } from '../vonhalsky-connection-config';
import { VonHalskyStructuredSection } from './inpost-vonhalsky-structured-section';

const STORED = { environment: 'stage', organizationId: '0cd818aa-bd74-4094-bc91-14c520cfed62' };

function Harness({
  sync = vi.fn(),
  configIsParseable = true,
  config = STORED,
}: {
  sync?: (field: string, value: string) => void;
  configIsParseable?: boolean;
  config?: Record<string, unknown>;
}): ReactElement {
  const form = useForm<any>({ defaultValues: vonHalskyConnectionConfig.readConfigToForm(config) });
  return (
    <VonHalskyStructuredSection
      connection={{ ...sampleConnection, platformType: 'inpost-vonhalsky', config }}
      form={form}
      configIsParseable={configIsParseable}
      syncStructuredToJson={sync}
    />
  );
}

afterEach(cleanup);

describe('VonHalskyStructuredSection', () => {
  it('should show the stored settings and sync each to its own field', () => {
    const sync = vi.fn();
    renderWithProviders(<Harness sync={sync} />);

    expect(screen.getByLabelText('Environment')).toHaveValue('stage');
    expect(screen.getByLabelText('Organization ID')).toHaveValue(STORED.organizationId);

    fireEvent.change(screen.getByLabelText('Environment'), { target: { value: 'production' } });
    fireEvent.change(screen.getByLabelText('Organization ID'), { target: { value: 'abc' } });
    expect(sync).toHaveBeenCalledWith('vonHalskyEnvironment', 'production');
    expect(sync).toHaveBeenCalledWith('vonHalskyOrganizationId', 'abc');
  });

  it('should warn about real money while refunds go to InPost, and not before', () => {
    const sync = vi.fn();
    renderWithProviders(<Harness sync={sync} />);
    const refunds = screen.getByRole('checkbox', { name: /Send refunds to InPost/ });
    expect(refunds).not.toBeChecked();
    expect(screen.queryByText(/moves real money/)).not.toBeInTheDocument();
    fireEvent.click(refunds);
    expect(sync).toHaveBeenCalledWith('vonHalskyRefundsThroughInpost', 'true');

    cleanup();
    renderWithProviders(<Harness config={{ ...STORED, refundsThroughInpost: true }} />);
    expect(screen.getByRole('checkbox', { name: /Send refunds to InPost/ })).toBeChecked();
    expect(screen.getByText(/InPost cannot take a refund back/)).toBeInTheDocument();
  });

  it('should offer "Not set" only when the config has no environment', () => {
    renderWithProviders(<Harness config={{}} />);
    expect(screen.getByRole('option', { name: 'Not set' })).toBeInTheDocument();
  });

  it('should disable the inputs while the raw config cannot be read', () => {
    renderWithProviders(<Harness configIsParseable={false} />);
    expect(screen.getByLabelText('Environment')).toBeDisabled();
    expect(screen.getByLabelText('Organization ID')).toBeDisabled();
  });
});
