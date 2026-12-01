import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { BenchScanLine } from './bench-scan-line';

function mount(props: Partial<Parameters<typeof BenchScanLine>[0]> = {}) {
  const onSubmit = vi.fn();
  render(
    <BenchScanLine
      inputRef={createRef<HTMLInputElement>()}
      onSubmit={onSubmit}
      offline={false}
      scannerSeen={null}
      tape={[]}
      {...props}
    />
  );
  return onSubmit;
}

describe('BenchScanLine (#4349)', () => {
  it('should say it is waiting for the first scan, then when the scanner last read', () => {
    mount();
    expect(screen.getByText('Waiting for the first scan')).toBeInTheDocument();
  });

  it('should show the scanner clock once it has read something', () => {
    mount({ scannerSeen: '14:02' });
    expect(screen.getByText('Scanner works · 14:02')).toBeInTheDocument();
  });

  it('should submit a typed code as typed', async () => {
    const onSubmit = mount();
    // Human speed: keys under 40 ms apart read as a scanner burst, which is not "typed".
    const user = userEvent.setup({ delay: 60 });

    await user.type(screen.getByRole('textbox'), '5901234123457{Enter}');

    expect(onSubmit).toHaveBeenCalledWith('5901234123457', true);
  });

  it('should clear on Esc, then leave the field on a second Esc', async () => {
    mount();
    const user = userEvent.setup();
    const field = screen.getByRole('textbox');

    await user.type(field, 'abc');
    await user.keyboard('{Escape}');
    expect(field).toHaveValue('');
    expect(field).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(field).not.toHaveFocus();
  });

  it('should be disabled, with the reason, while the bench is offline', () => {
    mount({ offline: true });

    const field = screen.getByRole('textbox');
    expect(field).toBeDisabled();
    expect(field).toHaveAttribute('placeholder', 'Typing comes back when the bench reconnects');
    expect(screen.getByText('Waiting for the connection')).toBeInTheDocument();
  });

  it('should show the last three codes on the tape', () => {
    mount({ tape: ['111', '222', '333'] });
    expect(screen.getByText('111')).toBeInTheDocument();
    expect(screen.getByText('333')).toBeInTheDocument();
  });
});
