import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Accordion } from './accordion';

describe('Accordion', () => {
  it('should show the title and count in the summary', () => {
    render(<Accordion title="Job history" count={46}><p>rows</p></Accordion>);
    expect(screen.getByRole('button', { name: /Job history/ })).toHaveTextContent('46');
  });

  it('should start closed unless asked to start open', () => {
    render(<Accordion title="A"><p>closed rows</p></Accordion>);
    render(<Accordion title="B" defaultOpen><p>open rows</p></Accordion>);
    expect(screen.getByRole('button', { name: 'A' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('closed rows').closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'B' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('open rows').closest('[inert]')).toBeNull();
  });

  it('should open and close on summary click and report each change', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(<Accordion title="History" onOpenChange={onOpenChange}><p>rows</p></Accordion>);
    const button = screen.getByRole('button', { name: 'History' });

    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');

    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(onOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  it('should leave out the count pill when no count is given', () => {
    const { container } = render(<Accordion title="Details"><p>rows</p></Accordion>);
    expect(container.querySelector('.overflow-accordion__count')).toBeNull();
  });
});
