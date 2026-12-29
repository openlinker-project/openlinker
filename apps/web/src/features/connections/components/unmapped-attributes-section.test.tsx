/**
 * UnmappedAttributesSection tests (#4711)
 *
 * @module features/connections/components
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- test harness wraps RHF with a flexible form type */
import type { ReactElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSendUnmappedAttributes } from '../lib/unmapped-attributes';
import { mergeStructuredIntoConfig } from './edit-connection.schema';
import { UnmappedAttributesSection } from './unmapped-attributes-section';

function Harness({
  configIsParseable = true,
  sync,
}: {
  configIsParseable?: boolean;
  sync: (value: unknown) => void;
}): ReactElement {
  const form = useForm<any>({ defaultValues: { sendUnmappedAttributes: false } });
  return (
    <UnmappedAttributesSection
      form={form}
      configIsParseable={configIsParseable}
      syncUnmappedAttributesToJson={() => sync(form.getValues('sendUnmappedAttributes'))}
    />
  );
}

const checkbox = (): HTMLElement =>
  screen.getByRole('checkbox', { name: 'Send attributes without a mapping too' });

describe('UnmappedAttributesSection', () => {
  afterEach(cleanup);

  it('should be off by default and set the form value before it serializes', () => {
    const sync = vi.fn();
    render(<Harness sync={sync} />);
    expect(checkbox()).not.toBeChecked();

    fireEvent.click(checkbox());

    expect(checkbox()).toBeChecked();
    expect(sync).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('should be disabled while the raw JSON does not parse', () => {
    render(<Harness configIsParseable={false} sync={vi.fn()} />);

    expect(checkbox()).toBeDisabled();
  });
});

describe('sendUnmappedAttributes in the config', () => {
  it('should read only a literal true as on', () => {
    expect(readSendUnmappedAttributes({ sendUnmappedAttributes: true })).toBe(true);
    expect(readSendUnmappedAttributes({ sendUnmappedAttributes: 'true' })).toBe(false);
    expect(readSendUnmappedAttributes(null)).toBe(false);
  });

  it('should be written as a boolean, and left alone when the form does not hold it', () => {
    const stored = { sendUnmappedAttributes: true, other: 1 };

    expect(mergeStructuredIntoConfig(stored, { sendUnmappedAttributes: false })).toEqual({
      sendUnmappedAttributes: false,
      other: 1,
    });
    expect(mergeStructuredIntoConfig(stored, {})).toEqual(stored);
  });
});
