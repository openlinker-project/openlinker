/**
 * Reveal tests (#4437)
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Reveal } from './reveal';

afterEach(cleanup);

describe('Reveal', () => {
  it('should keep closed content mounted but inert so it cannot take focus', () => {
    render(
      <Reveal open={false}>
        <button type="button">Hidden action</button>
      </Reveal>
    );
    const button = screen.getByText('Hidden action');
    expect(button.closest('.sd-reveal')).not.toHaveClass('is-open');
    expect(button.parentElement).toHaveAttribute('inert');
  });

  it('should mark itself open and drop inert when open', () => {
    render(
      <Reveal open>
        <button type="button">Shown action</button>
      </Reveal>
    );
    const button = screen.getByRole('button', { name: 'Shown action' });
    expect(button.closest('.sd-reveal')).toHaveClass('is-open');
    expect(button.parentElement).not.toHaveAttribute('inert');
  });
});
