/**
 * EmpikBulkConfigSection tests (#4273)
 *
 * @module features/listings/components/empik
 */
import type { ReactElement } from 'react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, describe, expect, it } from 'vitest';
import type { Connection } from '../../../connections';
import type { BulkConfigFormValues } from '../../../../shared/plugins';
import { renderWithProviders, sampleConnection } from '../../../../test/test-utils';
import { EmpikBulkConfigSection } from './empik-bulk-config-section';

let currentPlatformParams: Record<string, unknown> = {};

// A stable reference - a fresh `{}` default re-created on every render of
// `Harness` would make `connection.config` a new object each time, which
// re-triggers the component's own `useMemo`/`useEffect` seeding pass forever.
const EMPTY_CONFIG: Record<string, unknown> = {};

function Harness({ config = EMPTY_CONFIG }: { config?: Record<string, unknown> }): ReactElement {
  const form = useForm<BulkConfigFormValues>({
    defaultValues: {
      pricingMode: 'use-master',
      markupPercent: '',
      flatPriceAmount: '',
      stockMode: 'use-master',
      capValue: '',
      flatStockValue: '',
      publishImmediately: true,
      generateDescription: false,
      currency: 'PLN',
      platformParams: {},
    },
  });
  currentPlatformParams = form.watch('platformParams');
  return (
    <EmpikBulkConfigSection
      connection={{ ...sampleConnection, platformType: 'empik', config } as Connection}
      form={form}
    />
  );
}

afterEach(cleanup);

describe('EmpikBulkConfigSection', () => {
  it('should clear the lead time from platformParams once the field is emptied (#4273)', async () => {
    renderWithProviders(<Harness />);
    const input = await screen.findByLabelText('Lead time (days)');

    fireEvent.change(input, { target: { value: '5' } });
    await waitFor(() => expect(currentPlatformParams.leadTimeToShip).toBe(5));

    fireEvent.change(input, { target: { value: '' } });
    // A cleared field must not leave the stale valid number behind - that is
    // exactly what let `empikBulkConfigIsComplete` read the batch as ready
    // while the visible field was empty.
    await waitFor(() => expect(currentPlatformParams.leadTimeToShip).toBeUndefined());
  });

  it('should clear the lead time from platformParams once an out-of-range value is typed (#4273)', async () => {
    renderWithProviders(<Harness />);
    const input = await screen.findByLabelText('Lead time (days)');

    fireEvent.change(input, { target: { value: '5' } });
    await waitFor(() => expect(currentPlatformParams.leadTimeToShip).toBe(5));

    fireEvent.change(input, { target: { value: '99' } });
    await waitFor(() => expect(currentPlatformParams.leadTimeToShip).toBeUndefined());
  });

  it('should write a valid lead time verbatim', async () => {
    renderWithProviders(<Harness />);
    const input = await screen.findByLabelText('Lead time (days)');

    fireEvent.change(input, { target: { value: '0' } });
    await waitFor(() => expect(currentPlatformParams.leadTimeToShip).toBe(0));
  });
});
