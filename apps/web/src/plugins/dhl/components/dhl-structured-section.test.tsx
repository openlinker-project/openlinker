/**
 * DhlStructuredSection tests
 *
 * Renders the section the way EditConnectionForm does and pins that each
 * input syncs its own plugin field, which `dhlConnectionConfig` maps onto
 * the stored config.
 *
 * @module plugins/dhl/components
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- test harness wraps RHF with a flexible form type */
import type { ReactElement } from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, sampleConnection } from '../../../test/test-utils';
import type { Connection } from '../../../features/connections';
import { dhlConnectionConfig } from '../dhl-connection-config';
import { DhlStructuredSection } from './dhl-structured-section';

const STORED = {
  environment: 'sandbox',
  accountNumber: '1234567',
  senderAddress: { street: 'Magazynowa', houseNumber: '1', city: 'Warszawa', postalCode: '00-001', phone: '+48111222333' },
};

const dhlConnection: Connection = {
  ...sampleConnection,
  id: 'conn-dhl',
  platformType: 'dhl',
  adapterKey: 'dhl.parcel.webapi2.v1',
  config: STORED,
};

function Harness({
  configIsParseable = true,
  syncStructuredToJson,
  config = STORED,
}: {
  configIsParseable?: boolean;
  syncStructuredToJson: (field: string, value: string) => void;
  config?: Record<string, unknown>;
}): ReactElement {
  const form = useForm<any>({ defaultValues: dhlConnectionConfig.readConfigToForm(config) });
  return (
    <DhlStructuredSection
      connection={dhlConnection}
      form={form}
      configIsParseable={configIsParseable}
      syncStructuredToJson={syncStructuredToJson}
    />
  );
}

afterEach(cleanup);

describe('DhlStructuredSection', () => {
  it('should show the stored environment, customer number and sender', () => {
    renderWithProviders(<Harness syncStructuredToJson={vi.fn()} />);

    expect(screen.getByLabelText('Environment')).toHaveValue('sandbox');
    expect(screen.getByLabelText('Customer number')).toHaveValue('1234567');
    expect(screen.getByLabelText('Label format')).toHaveValue('BLP');
    expect(screen.getByLabelText('City')).toHaveValue('Warszawa');
  });

  it('should sync an environment switch to the dhlEnvironment field', () => {
    const sync = vi.fn();
    renderWithProviders(<Harness syncStructuredToJson={sync} />);

    fireEvent.change(screen.getByLabelText('Environment'), { target: { value: 'production' } });

    expect(sync).toHaveBeenCalledWith('dhlEnvironment', 'production');
  });

  it('should sync the label format and a sender leaf to their own fields', () => {
    const sync = vi.fn();
    renderWithProviders(<Harness syncStructuredToJson={sync} />);

    fireEvent.change(screen.getByLabelText('Label format'), { target: { value: 'ZBLP' } });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '+48500600700' } });

    expect(sync).toHaveBeenCalledWith('dhlLabelType', 'ZBLP');
    expect(sync).toHaveBeenCalledWith('dhlSenderPhone', '+48500600700');
  });

  it('should offer "Not set" only when the stored config has no environment', () => {
    renderWithProviders(<Harness syncStructuredToJson={vi.fn()} config={{}} />);

    expect(screen.getByRole('option', { name: 'Not set' })).toBeInTheDocument();
  });

  it('should disable the inputs while the raw config JSON is unparseable', () => {
    renderWithProviders(<Harness syncStructuredToJson={vi.fn()} configIsParseable={false} />);

    expect(screen.getByLabelText('Environment')).toBeDisabled();
    expect(screen.getByLabelText('City')).toBeDisabled();
  });
});
