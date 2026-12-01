import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BenchTiles } from './bench-tiles';

describe('BenchTiles (#4348)', () => {
  it('should draw one tile per unit up to eight, marking done and in-flight ones', () => {
    const { container } = render(<BenchTiles verified={2} required={5} pending={1} />);

    const tiles = container.querySelectorAll('.bench-tiles__row i');
    expect(tiles).toHaveLength(5);
    expect(container.querySelectorAll('i.on')).toHaveLength(2);
    expect(container.querySelectorAll('i.wait')).toHaveLength(1);
    expect(screen.getByLabelText('2 of 5 units')).toBeInTheDocument();
  });

  it('should mark the next tile and name every tile for what it means', () => {
    const { container } = render(<BenchTiles verified={1} required={3} pending={0} />);

    expect(container.querySelectorAll('i.next')).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'Unit 1 of 3: scanned' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Unit 2 of 3: next to scan' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Unit 3 of 3: still to scan' })).toBeInTheDocument();
  });

  it('should show what a tile is in a tooltip when the pointer rests on it', async () => {
    const user = userEvent.setup();
    render(<BenchTiles verified={1} required={2} pending={0} />);

    await user.hover(screen.getByRole('img', { name: 'Unit 2 of 2: next to scan' }));

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Unit 2 of 2: next to scan');
  });

  it('should switch to a count bar above eight units, saying how many are left', () => {
    render(<BenchTiles verified={3} required={12} pending={2} />);

    expect(screen.getByTestId('bench-count')).toHaveTextContent('3 of 12');
    expect(screen.getByTestId('bench-count')).toHaveTextContent('in flight 2');
    expect(screen.getByText('9 more of the same product, scan each one')).toBeInTheDocument();
  });
});
