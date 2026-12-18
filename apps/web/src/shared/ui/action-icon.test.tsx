/**
 * ActionIcon tests
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionIcon } from './action-icon';
import { TrashIcon } from '@openlinker/ui';

afterEach(cleanup);

describe('ActionIcon', () => {
  it('should run the action on click and name the button by its label when rendered as an icon', () => {
    const onClick = vi.fn();
    render(<ActionIcon icon={<TrashIcon />} label="Delete rule" summary="Removes it for good." onClick={onClick} />);
    const button = screen.getByRole('button', { name: 'Delete rule' });
    expect(button).toHaveClass('action-icon', 'action-icon--neutral');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('should describe the action in a panel when the pointer rests on it', async () => {
    render(<ActionIcon icon={<TrashIcon />} label="Delete rule" summary="Removes it for good." onClick={vi.fn()} />);
    expect(screen.queryByText('Removes it for good.')).not.toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Delete rule' });
    fireEvent.pointerEnter(button);
    expect(await screen.findByText('Removes it for good.')).toBeInTheDocument();
    fireEvent.pointerLeave(button);
    await waitFor(() => expect(screen.queryByText('Removes it for good.')).not.toBeInTheDocument());
  });

  it('should open the panel on keyboard focus and close it on Escape', async () => {
    render(<ActionIcon icon={<TrashIcon />} label="Delete rule" summary="Removes it for good." onClick={vi.fn()} />);
    fireEvent.focus(screen.getByRole('button', { name: 'Delete rule' }));
    expect(await screen.findByText('Removes it for good.')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Delete rule' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText('Removes it for good.')).not.toBeInTheDocument());
  });

  it('should stay focusable but do nothing on click when blocked, and say why in a warning panel', async () => {
    const onClick = vi.fn();
    render(
      <ActionIcon icon={<TrashIcon />} label="Delete rule" summary="Only an admin can delete." blocked onClick={onClick} />
    );
    const button = screen.getByRole('button', { name: 'Delete rule' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.focus(button);
    await screen.findByText('Only an admin can delete.');
    expect(document.querySelector('.popover-card--warning')).not.toBeNull();
  });

  it('should use the danger tone on the button and an error panel', async () => {
    render(
      <ActionIcon icon={<TrashIcon />} label="Delete rule" summary="Removes it." tone="danger" onClick={vi.fn()} />
    );
    const button = screen.getByRole('button', { name: 'Delete rule' });
    expect(button).toHaveClass('action-icon--danger');
    fireEvent.focus(button);
    await screen.findByText('Removes it.');
    expect(document.querySelector('.popover-card--error')).not.toBeNull();
  });

  it('should render a text button, named by its text, when text is given', () => {
    render(<ActionIcon icon={<TrashIcon />} label="Enable rule" summary="Turns it on." text="Enable" onClick={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Enable' })).toHaveClass('button', 'action-icon--text');
  });
});
