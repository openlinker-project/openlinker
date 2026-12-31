import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { EditPriceChangeDialog } from './edit-price-change-dialog';
import type { PriceChangeItem } from '../api/price-changes.types';

const ITEM: PriceChangeItem = {
  id: 'ep-1',
  productVariantId: 'ol_variant_1',
  productName: 'Ergonomic Office Chair',
  variantLabel: null,
  sku: null,
  sourceConnectionId: 'src-1',
  sourceLabel: 'PrestaShop — Main Store',
  sourceOldAmount: 350,
  sourceNewAmount: 327,
  sourceCurrency: 'PLN',
  destinationConnectionId: 'dest-1',
  destinationLabel: 'Allegro — PL',
  destinationCurrency: 'PLN',
  computedOldAmount: 427,
  computedNewAmount: 399,
  deltaPct: -6.5,
  isSteep: false,
  ruleSummary: { type: 'margin', percent: 22, rounding: 'endingIn99' },
  blockReason: null,
  cause: null,
  needsRefresh: false,
  publishing: false,
  version: '2026-09-10T10:00:00.000Z',
  manualPriceOverride: null,
  resolution: null,
  resolvedAt: null,
  resolvedByUserId: null,
  detectedAt: '2026-09-10T10:00:00.000Z',
};

function renderDialog(onConfirm = vi.fn()): { onConfirm: typeof onConfirm } {
  render(
    <MemoryRouter>
      <EditPriceChangeDialog item={ITEM} onClose={vi.fn()} onConfirm={onConfirm} />
    </MemoryRouter>,
  );
  return { onConfirm };
}

describe('EditPriceChangeDialog', () => {
  it('pre-fills the rule-computed price and confirms it', async () => {
    const { onConfirm } = renderDialog();

    const confirmButton = screen.getByRole('button', { name: 'Publish' });
    expect(confirmButton).not.toBeDisabled();

    await userEvent.click(confirmButton);
    expect(onConfirm).toHaveBeenCalledWith(ITEM, 399);
  });

  it('shows a blocking error and disables confirm for a non-positive price', async () => {
    renderDialog();

    const input = screen.getByLabelText('Price including VAT');
    await userEvent.clear(input);
    await userEvent.type(input, '0');

    expect(await screen.findByText('Enter an amount above zero.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
  });

  it('shows a non-blocking warning for a >30% deviation but keeps confirm enabled', async () => {
    renderDialog();

    const input = screen.getByLabelText('Price including VAT');
    await userEvent.clear(input);
    await userEvent.type(input, '600');

    expect(await screen.findByText(/far from the rule's price/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish' })).not.toBeDisabled();
  });

  // #3148 review, finding 7: `Number(raw.replace(',', '.'))` only ever
  // rewrites the FIRST comma, so a thousands-grouped European value parsed
  // to NaN and surfaced the wrong "enter a price greater than 0" error for
  // an otherwise valid number.
  it('accepts a thousands-grouped, comma-decimal price', async () => {
    const { onConfirm } = renderDialog();

    const input = screen.getByLabelText('Price including VAT');
    await userEvent.clear(input);
    await userEvent.type(input, '1 234,56');

    expect(screen.queryByText('Enter an amount above zero.')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(onConfirm).toHaveBeenCalledWith(ITEM, 1234.56);
  });

  // The component clamps to the DESTINATION CURRENCY's own minor-unit
  // exponent (`clampToStorablePrecision`, via `minorUnitExponentFor`), not
  // the raw `numeric(14,4)` storage column — `ITEM.destinationCurrency` is
  // `'PLN'` (2 decimal places), so `399.123456` clamps to `399.12`, the
  // number that will actually publish, per the dialog's own docblock.
  it("clamps a manual price to the destination currency's minor-unit precision", async () => {
    const { onConfirm } = renderDialog();

    const input = screen.getByLabelText('Price including VAT');
    await userEvent.clear(input);
    await userEvent.type(input, '399.123456');
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));

    expect(onConfirm).toHaveBeenCalledWith(ITEM, 399.12);
  });

  it('marks the price input invalid and describes the error for assistive tech', async () => {
    renderDialog();

    const input = screen.getByLabelText('Price including VAT');
    await userEvent.clear(input);
    await userEvent.type(input, '0');

    const error = await screen.findByText('Enter an amount above zero.');
    expect(error).toHaveAttribute('role', 'alert');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.getAttribute('aria-describedby')).toBe(error.id);
  });
});
