import { createRef } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { DemoModePill } from './demo-mode-pill';

describe('DemoModePill', () => {
  it('should render a pill button naming the read-only demo mode', () => {
    render(<DemoModePill />);
    const pill = screen.getByRole('button', { name: /demo: view only/i });
    expect(pill).toHaveClass('demo-pill');
    expect(pill).toHaveAttribute('aria-expanded', 'false');
  });

  it('should not show the full notice before the pill is clicked', () => {
    render(<DemoModePill />);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('should open the notice with the full sentence when the pill is clicked', async () => {
    const user = userEvent.setup();
    render(<DemoModePill />);
    await user.click(screen.getByRole('button', { name: /demo: view only/i }));

    const note = await screen.findByRole('note', { name: /demo mode notice/i });
    expect(note).toHaveTextContent(/demo mode - read-only/i);
    expect(note).toHaveTextContent(/write actions are disabled/i);
    expect(screen.getByRole('button', { name: /demo: view only/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('should close the notice on Escape', async () => {
    const user = userEvent.setup();
    render(<DemoModePill />);
    await user.click(screen.getByRole('button', { name: /demo: view only/i }));
    await screen.findByRole('note');

    await user.keyboard('{Escape}');
    const pill = screen.getByRole('button', { name: /demo: view only/i });
    expect(pill).toHaveAttribute('aria-expanded', 'false');
    expect(pill).toHaveFocus();
    // The panel leaves with the shared popover's exit motion, so it goes a beat later.
    await waitFor(() => expect(screen.queryByRole('note')).not.toBeInTheDocument());
  });

  it('should close the notice when the pill is clicked again', async () => {
    const user = userEvent.setup();
    render(<DemoModePill />);
    const pill = screen.getByRole('button', { name: /demo: view only/i });
    await user.click(pill);
    await screen.findByRole('note');

    await user.click(pill);
    expect(pill).toHaveAttribute('aria-expanded', 'false');
  });

  it('should merge a custom className', () => {
    render(<DemoModePill className="custom" />);
    expect(screen.getByRole('button')).toHaveClass('demo-pill', 'custom');
  });

  it('should forward ref to the button', () => {
    const ref = createRef<HTMLButtonElement>();
    render(<DemoModePill ref={ref} />);
    expect(ref.current).toBeInstanceOf(HTMLButtonElement);
  });

  it('should never render a consent prompt or an opt-out affordance (#1743, #1938)', async () => {
    const user = userEvent.setup();
    render(<DemoModePill />);
    await user.click(screen.getByRole('button', { name: /demo: view only/i }));
    await screen.findByRole('note');

    expect(screen.queryByText(/accept analytics/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/analytics on/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /disable/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /decline/i })).not.toBeInTheDocument();
  });
});
