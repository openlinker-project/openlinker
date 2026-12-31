/**
 * RefundObservationSection tests (#4767)
 *
 * @module features/connections/components
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- test harness wraps RHF with a flexible form type */
import type { ReactElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RefundObservationSection } from './refund-observation-section';

function Harness({
  initial,
  defaultOn,
  configIsParseable = true,
  sync,
}: {
  initial: boolean | null;
  defaultOn: boolean;
  configIsParseable?: boolean;
  sync: () => void;
}): ReactElement {
  const form = useForm<any>({ defaultValues: { refundObservation: initial } });
  return (
    <>
      <RefundObservationSection
        form={form}
        defaultOn={defaultOn}
        configIsParseable={configIsParseable}
        syncRefundObservationToJson={sync}
      />
      <output data-testid="value">{String(form.watch('refundObservation'))}</output>
    </>
  );
}

describe('RefundObservationSection', () => {
  afterEach(cleanup);

  it('should start checked from an on default when the connection made no choice', () => {
    render(<Harness initial={null} defaultOn sync={vi.fn()} />);

    expect(screen.getByTestId('refund-observation-checkbox')).toBeChecked();
    expect(screen.getByTestId('refund-observation-default')).toHaveTextContent(
      'When you change nothing, this is on.'
    );
  });

  it('should start unchecked from an off default and say the read costs a request', () => {
    render(<Harness initial={null} defaultOn={false} sync={vi.fn()} />);

    expect(screen.getByTestId('refund-observation-checkbox')).not.toBeChecked();
    expect(
      screen.getByText('This adds one request to the channel each time a paid order syncs.')
    ).toBeInTheDocument();
  });

  it('should show the connection choice over the default', () => {
    render(<Harness initial={false} defaultOn sync={vi.fn()} />);

    expect(screen.getByTestId('refund-observation-checkbox')).not.toBeChecked();
  });

  it('should write an explicit choice, then serialize to the raw JSON, when toggled', () => {
    const sync = vi.fn();
    render(<Harness initial={null} defaultOn sync={sync} />);

    fireEvent.click(screen.getByTestId('refund-observation-checkbox'));

    expect(screen.getByTestId('value')).toHaveTextContent('false');
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('should be disabled while the raw JSON does not parse', () => {
    render(<Harness initial={null} defaultOn configIsParseable={false} sync={vi.fn()} />);

    expect(screen.getByTestId('refund-observation-checkbox')).toBeDisabled();
  });
});
