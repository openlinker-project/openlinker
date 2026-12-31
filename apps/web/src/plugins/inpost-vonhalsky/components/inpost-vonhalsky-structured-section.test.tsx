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
  it('should show a saved store read-only and say that another store is a new connection', () => {
    const sync = vi.fn();
    renderWithProviders(<Harness sync={sync} />);

    expect(screen.getByLabelText('Environment')).toHaveValue('Test environment (Stage)');
    expect(screen.getByLabelText('Environment')).toBeDisabled();
    expect(screen.getByLabelText('Organization ID')).toHaveValue(STORED.organizationId);
    expect(screen.getByLabelText('Organization ID')).toBeDisabled();
    expect(screen.getByText(/Another environment needs a new connection/)).toBeInTheDocument();
    expect(screen.getByText(/To use another store, add a new connection/)).toBeInTheDocument();
    expect(sync).not.toHaveBeenCalled();
  });

  it('should let the operator fill in a store that was never saved and sync each field', () => {
    const sync = vi.fn();
    renderWithProviders(<Harness sync={sync} config={{}} />);

    expect(screen.getByRole('option', { name: 'Not set' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Environment'), { target: { value: 'production' } });
    fireEvent.change(screen.getByLabelText('Organization ID'), { target: { value: 'abc' } });
    expect(sync).toHaveBeenCalledWith('vonHalskyEnvironment', 'production');
    expect(sync).toHaveBeenCalledWith('vonHalskyOrganizationId', 'abc');
  });

  it('should keep an unreadable organization ID editable while the environment stays fixed', () => {
    renderWithProviders(<Harness config={{ environment: 'production', organizationId: '12345' }} />);
    expect(screen.getByLabelText('Environment')).toBeDisabled();
    expect(screen.getByLabelText('Organization ID')).toBeEnabled();
    expect(screen.getByLabelText('Organization ID')).toHaveValue('12345');
  });

  it('should disable the editable inputs while the raw config cannot be read', () => {
    renderWithProviders(<Harness configIsParseable={false} config={{}} />);
    expect(screen.getByLabelText('Environment')).toBeDisabled();
    expect(screen.getByLabelText('Organization ID')).toBeDisabled();
  });
});
