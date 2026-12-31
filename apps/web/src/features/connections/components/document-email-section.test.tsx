/**
 * DocumentEmailSection tests (#4768)
 *
 * @module features/connections/components
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- test harness wraps RHF with a flexible form type */
import type { ReactElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentEmailSection } from './document-email-section';

function Harness({
  initial,
  configIsParseable = true,
  sync,
}: {
  initial: boolean | null;
  configIsParseable?: boolean;
  sync: () => void;
}): ReactElement {
  const form = useForm<any>({ defaultValues: { documentEmailToBuyer: initial } });
  return (
    <>
      <DocumentEmailSection
        connectionId="conn-1"
        form={form}
        configIsParseable={configIsParseable}
        syncDocumentEmailToJson={sync}
      />
      <output data-testid="value">{String(form.watch('documentEmailToBuyer'))}</output>
    </>
  );
}

describe('DocumentEmailSection', () => {
  afterEach(cleanup);

  it('should start on Automatic when the connection made no choice', () => {
    render(<Harness initial={null} sync={vi.fn()} />);

    expect(screen.getByTestId('document-email-select')).toHaveValue('auto');
    expect(
      screen.getByText('A channel that takes documents on its orders keeps getting them there. This setting does not change that.')
    ).toBeInTheDocument();
  });

  it('should show the connection choice', () => {
    render(<Harness initial={false} sync={vi.fn()} />);

    expect(screen.getByTestId('document-email-select')).toHaveValue('off');
  });

  it('should write the choice first, then serialize it', () => {
    const sync = vi.fn();
    render(<Harness initial={null} sync={sync} />);

    fireEvent.change(screen.getByTestId('document-email-select'), { target: { value: 'on' } });

    expect(screen.getByTestId('value')).toHaveTextContent('true');
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('should hand the choice back to the channel with Automatic', () => {
    render(<Harness initial={true} sync={vi.fn()} />);

    fireEvent.change(screen.getByTestId('document-email-select'), { target: { value: 'auto' } });

    expect(screen.getByTestId('value')).toHaveTextContent('null');
  });

  it('should disable the choice while the raw config cannot be parsed', () => {
    render(<Harness initial={null} configIsParseable={false} sync={vi.fn()} />);

    expect(screen.getByTestId('document-email-select')).toBeDisabled();
  });
});
