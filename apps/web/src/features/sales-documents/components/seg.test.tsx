/**
 * Seg tests (#4437)
 */
import { useState, type ReactElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Seg } from './seg';

afterEach(cleanup);

const OPTIONS = [
  ['yes', 'Yes'],
  ['no', 'No'],
  ['unknown', 'Unknown'],
] as const;

function Controlled(): ReactElement {
  const [value, setValue] = useState<'yes' | 'no' | 'unknown'>('yes');
  return <Seg label="Tax number" value={value} onChange={setValue} options={OPTIONS} />;
}

describe('Seg', () => {
  it('should render a named radio group with the chosen option checked', () => {
    render(<Seg label="Tax number" value="no" onChange={vi.fn()} options={OPTIONS} />);
    expect(screen.getByRole('radiogroup', { name: 'Tax number' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'No' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Yes' })).toHaveAttribute('aria-checked', 'false');
  });

  it('should call onChange with the clicked option', () => {
    const onChange = vi.fn();
    render(<Seg label="Tax number" value="yes" onChange={onChange} options={OPTIONS} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Unknown' }));
    expect(onChange).toHaveBeenCalledWith('unknown');
  });

  it('should make only the chosen option a tab stop', () => {
    render(<Seg label="Tax number" value="no" onChange={vi.fn()} options={OPTIONS} />);
    expect(screen.getByRole('radio', { name: 'No' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: 'Yes' })).toHaveAttribute('tabindex', '-1');
  });

  it('should move the choice and focus with arrow keys, wrapping at the ends', () => {
    render(<Controlled />);
    const yes = screen.getByRole('radio', { name: 'Yes' });
    yes.focus();
    fireEvent.keyDown(yes, { key: 'ArrowRight' });
    expect(screen.getByRole('radio', { name: 'No' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'No' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('radio', { name: 'No' }), { key: 'End' });
    expect(screen.getByRole('radio', { name: 'Unknown' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Unknown' }), { key: 'ArrowRight' });
    expect(screen.getByRole('radio', { name: 'Yes' })).toHaveAttribute('aria-checked', 'true');
  });

  it('should move focus only, never the choice, on arrows when selectOnArrow is off', () => {
    const onChange = vi.fn();
    render(<Seg label="Mode" value="yes" onChange={onChange} options={OPTIONS} selectOnArrow={false} />);
    const yes = screen.getByRole('radio', { name: 'Yes' });
    yes.focus();
    fireEvent.keyDown(yes, { key: 'ArrowRight' });
    const no = screen.getByRole('radio', { name: 'No' });
    expect(onChange).not.toHaveBeenCalled();
    expect(no).toHaveFocus();
    expect(no).toHaveAttribute('tabindex', '0');
    expect(yes).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(no);
    expect(onChange).toHaveBeenCalledWith('no');
  });

  it('should skip a disabled option with the arrows and never make it a tab stop', () => {
    const onChange = vi.fn();
    render(
      <Seg label="Mode" value="yes" onChange={onChange} options={OPTIONS} disabled={(v) => v === 'no'} describedBy="why" />
    );
    expect(screen.getByRole('radiogroup', { name: 'Mode' })).toHaveAttribute('aria-describedby', 'why');
    const no = screen.getByRole('radio', { name: 'No' });
    expect(no).toBeDisabled();
    const yes = screen.getByRole('radio', { name: 'Yes' });
    yes.focus();
    fireEvent.keyDown(yes, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('unknown');
    expect(no).toHaveAttribute('tabindex', '-1');
  });
});
