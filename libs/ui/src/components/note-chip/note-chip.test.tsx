import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { NoteChip } from './note-chip';

describe('NoteChip', () => {
  it('should render a quiet pill with its label', () => {
    render(<NoteChip label="1 shop skipped">Not copied there.</NoteChip>);
    expect(screen.getByRole('button', { name: '1 shop skipped' })).toHaveClass('note-chip');
  });

  it('should open its explanation when focused', async () => {
    render(<NoteChip label="1 shop skipped">Not copied there.</NoteChip>);
    await userEvent.tab();
    expect(await screen.findByText('Not copied there.')).toBeInTheDocument();
  });

  it('should merge a custom className', () => {
    render(<NoteChip label="Note" className="extra">x</NoteChip>);
    expect(screen.getByRole('button', { name: 'Note' })).toHaveClass('note-chip', 'extra');
  });
});
