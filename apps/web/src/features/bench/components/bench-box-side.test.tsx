import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { BenchParcelLine } from '../api/bench-parcel.types';
import { BenchBoxSide } from './bench-box-side';

function line(over: Partial<BenchParcelLine> = {}): BenchParcelLine {
  return {
    workLineId: 'wl-1',
    productVariantId: 'v-1',
    name: 'Ceramic mug',
    sku: 'MUG-1',
    ean: null,
    gtin: null,
    requiredQuantity: 2,
    verifiedQuantity: 1,
    imageUrl: null,
    attributes: null,
    binCode: null,
    weightGrams: null,
    lengthMm: null,
    widthMm: null,
    heightMm: null,
    ...over,
  };
}

function mount(lines: BenchParcelLine[], canConfirm = true) {
  const onConfirmLine = vi.fn();
  renderWithProviders(
    <BenchBoxSide
      workId="w-1"
      lines={lines}
      activeId={lines[0]?.workLineId ?? null}
      distinguishingAttributes={new Set()}
      canConfirm={canConfirm}
      onConfirmLine={onConfirmLine}
    />,
    { apiClient: createMockApiClient(), sessionAdapter: createAuthenticatedSessionAdapter() }
  );
  return { onConfirmLine };
}

describe('BenchBoxSide (#4349)', () => {
  it('should show the packed total over the required total', () => {
    mount([line(), line({ workLineId: 'wl-2', name: 'Plate', requiredQuantity: 4, verifiedQuantity: 0 })]);

    expect(screen.getByTestId('bench-box-count').textContent).toMatch(/1\s*\/\s*6/);
  });

  it('should confirm a line by hand while the box can take units', async () => {
    const { onConfirmLine } = mount([line()]);

    await userEvent.click(screen.getByRole('button', { name: /Ceramic mug/i }));

    expect(onConfirmLine).toHaveBeenCalledWith(expect.objectContaining({ workLineId: 'wl-1' }));
  });

  it('should offer no hand confirm once the box cannot take units', () => {
    mount([line()], false);

    expect(screen.queryByRole('button', { name: /Ceramic mug/i })).toBeNull();
  });

  it('should show the step state beside a line that has packing steps', () => {
    mount([
      line({
        packingSteps: [
          { index: 0, text: 'Wrap it', tickedAt: '2026-11-30T10:00:00Z' },
          { index: 1, text: 'Tape it', tickedAt: null },
        ],
      }),
    ]);

    expect(screen.getByText('2 steps')).toBeInTheDocument();
  });
});
