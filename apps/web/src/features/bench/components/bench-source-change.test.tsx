import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { getMessages } from '../../../shared/i18n';
import { renderWithProviders } from '../../../test/test-utils';
import type { BenchParcelLine } from '../api/bench-parcel.types';
import { BenchSourceChange } from './bench-source-change';

const line = (overrides: Partial<BenchParcelLine> = {}): BenchParcelLine => ({
  workLineId: 'wl-1',
  productVariantId: 'v-1',
  name: 'Ceramic mug 350 ml',
  sku: 'MUG-350',
  ean: null,
  gtin: null,
  requiredQuantity: 2,
  verifiedQuantity: 2,
  imageUrl: null,
  attributes: null,
  binCode: 'A-03-2',
  weightGrams: null,
  lengthMm: null,
  widthMm: null,
  heightMm: null,
  ...overrides,
});

describe('BenchSourceChange (#3961)', () => {
  it('should name how many units to take out, of what, and from which shelf', () => {
    renderWithProviders(<BenchSourceChange sourceChange={{ takeOut: [{ workLineId: 'wl-1', units: 1 }] }} lines={[line()]} />);

    const card = screen.getByTestId('bench-source-change');
    expect(card).toHaveTextContent('Take out of the box: Ceramic mug 350 ml');
    expect(card).toHaveTextContent('\u22121');
    expect(card).toHaveTextContent('Ceramic mug 350 ml');
    expect(card).toHaveTextContent('shelf A-03-2');
  });

  it('should say "the shelf" when no bin code was recorded', () => {
    renderWithProviders(
      <BenchSourceChange
        sourceChange={{ takeOut: [{ workLineId: 'wl-1', units: 2 }] }}
        lines={[line({ binCode: null })]}
      />,
    );

    // The no-shelf sentence, and never a shelf code.
    expect(screen.getByTestId('bench-source-change')).toHaveTextContent(
      getMessages('bench').sourceChange.takeOutShelf.other.replace('{n}', '2')
    );
    expect(screen.getByTestId('bench-source-change')).not.toHaveTextContent('A-03-2');
  });

  it('should render nothing when nothing has to come out', () => {
    renderWithProviders(<BenchSourceChange sourceChange={{ takeOut: [] }} lines={[line()]} />);

    expect(screen.queryByTestId('bench-source-change')).toBeNull();
  });

  it('should confirm the line the packer took the units out of', async () => {
    const onTakenOut = vi.fn();
    renderWithProviders(
      <BenchSourceChange
        sourceChange={{ takeOut: [{ workLineId: 'wl-1', units: 1 }] }}
        lines={[line()]}
        onTakenOut={onTakenOut}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Confirm taken out' }));

    expect(onTakenOut).toHaveBeenCalledWith('wl-1');
  });

  it('should show no button to a session that may not confirm', () => {
    renderWithProviders(<BenchSourceChange sourceChange={{ takeOut: [{ workLineId: 'wl-1', units: 1 }] }} lines={[line()]} />);

    expect(screen.queryByRole('button')).toBeNull();
  });
});
