import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { FieldLayout } from '../lib/field-layout';
import { testRegistry } from '../lib/saved-views.fixtures';
import { renderWithProviders } from '../../../test/test-utils';
import { ColumnsPanel, type ColumnsPanelProps } from './columns-panel';

const fields = [
  { id: 'customer', label: 'Customer', sortable: false },
  { id: 'total.amount', label: 'Total', sortable: true },
  { id: 'total.payment', label: 'Payment', sortable: true },
  { id: 'total.created', label: 'Created', sortable: false },
  { id: 'stock', label: 'Stock', sortable: false },
];

function props(overrides: Partial<ColumnsPanelProps> = {}): ColumnsPanelProps {
  return {
    locked: testRegistry.locked,
    fields,
    layout: [['customer'], ['total.amount', 'total.payment']],
    isSuggested: true,
    sort: { key: 'created', dir: 'desc' },
    sortOptions: testRegistry.sorts,
    sortFallbackLabel: 'created, descending',
    showSavedForYouHint: false,
    onSortChange: vi.fn(),
    onLayoutChange: vi.fn(),
    onRestore: vi.fn(),
    ...overrides,
  };
}

async function open(overrides: Partial<ColumnsPanelProps> = {}): Promise<ColumnsPanelProps> {
  const p = props(overrides);
  renderWithProviders(<ColumnsPanel {...p} />);
  await userEvent.click(screen.getByRole('button', { name: /Columns & sort/ }));
  await screen.findByRole('dialog');
  return p;
}

function Stateful(): React.ReactElement {
  const [layout, setLayout] = useState<FieldLayout>([['customer'], ['total.amount', 'total.payment']]);
  return <ColumnsPanel {...props({ layout, onLayoutChange: setLayout })} />;
}

describe('ColumnsPanel', () => {
  it('should keep focus on the moved field and announce where it went', async () => {
    renderWithProviders(<Stateful />);
    await userEvent.click(screen.getByRole('button', { name: /Columns & sort/ }));
    await screen.findByRole('dialog');

    await userEvent.click(screen.getByRole('button', { name: 'Put Payment beside, in its own column' }));
    expect(screen.getByRole('button', { name: 'Put Payment under Total' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Field Payment moved to column 4');

    await userEvent.click(screen.getByRole('button', { name: 'Put Payment under Total' }));
    expect(screen.getByRole('button', { name: 'Put Payment beside, in its own column' })).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Hide field Payment' }));
    expect(screen.getByRole('button', { name: 'Show field Payment' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Field Payment hidden');

    await userEvent.click(screen.getByRole('button', { name: 'Show field Payment' }));
    expect(screen.getByRole('button', { name: 'Put Payment under Total' })).toHaveFocus();
  });

  it('should keep focus on a moved column, on the arrow still usable at the edge', async () => {
    renderWithProviders(<Stateful />);
    await userEvent.click(screen.getByRole('button', { name: /Columns & sort/ }));
    await screen.findByRole('dialog');
    await userEvent.click(screen.getByRole('button', { name: 'Move column 2 right' }));
    expect(screen.getByRole('button', { name: 'Move column 3 left' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Column moved to position 3');
  });

  it('should keep the sort select on top and change the sort', async () => {
    const p = await open();
    await userEvent.selectOptions(screen.getByLabelText('Sort'), 'total:desc');
    expect(p.onSortChange).toHaveBeenCalledWith({ key: 'total', dir: 'desc' });
  });

  it('should show the locked column, each layout column and the hidden fields', async () => {
    await open();
    expect(screen.getByText('always first')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Column 2' })).toHaveTextContent('Customer');
    expect(screen.getByRole('group', { name: 'Column 3' })).toHaveTextContent('2 fields stacked');
    expect(screen.getByText('Hidden fields')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show field Stock' })).toBeInTheDocument();
  });

  it('should tag a suggested layout and disable restore', async () => {
    await open();
    expect(screen.getByText('Suggested')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore suggested layout' })).toBeDisabled();
  });

  it('should tag an own layout, mark the trigger and restore on request', async () => {
    const p = props({ isSuggested: false });
    renderWithProviders(<ColumnsPanel {...p} />);
    expect(screen.getByRole('img', { name: 'Your layout' })).toHaveClass('sv-fl-dot');
    await userEvent.click(screen.getByRole('button', { name: /Columns & sort/ }));
    expect(within(await screen.findByRole('dialog')).getByText('Your layout')).toHaveClass('sv-fl-tag--own');
    await userEvent.click(screen.getByRole('button', { name: 'Restore suggested layout' }));
    expect(p.onRestore).toHaveBeenCalled();
  });

  it('should split a stacked field into its own column with "Beside"', async () => {
    const p = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Put Payment beside, in its own column' }));
    expect(p.onLayoutChange).toHaveBeenCalledWith([['customer'], ['total.amount'], ['total.payment']]);
  });

  it('should stack a single field under the previous column with "Under"', async () => {
    const p = await open({ layout: [['customer'], ['total.amount']] });
    await userEvent.click(screen.getByRole('button', { name: 'Put Total under Customer' }));
    expect(p.onLayoutChange).toHaveBeenCalledWith([['customer', 'total.amount']]);
  });

  it('should hide a field, hide a column and show a hidden field', async () => {
    const p = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Hide field Payment' }));
    expect(p.onLayoutChange).toHaveBeenLastCalledWith([['customer'], ['total.amount']]);
    await userEvent.click(screen.getByRole('button', { name: 'Hide column 2' }));
    expect(p.onLayoutChange).toHaveBeenLastCalledWith([['total.amount', 'total.payment']]);
    await userEvent.click(screen.getByRole('button', { name: 'Show field Stock' }));
    expect(p.onLayoutChange).toHaveBeenLastCalledWith([['customer'], ['total.amount', 'total.payment'], ['stock']]);
  });

  it('should move a column right and keep the edge buttons disabled', async () => {
    const p = await open();
    expect(screen.getByRole('button', { name: 'Move column 2 left' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move column 3 right' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Move column 2 right' }));
    expect(p.onLayoutChange).toHaveBeenCalledWith([['total.amount', 'total.payment'], ['customer']]);
  });

  it('should stack a dragged field onto a column and give it a column of its own between columns', async () => {
    const p = await open();
    const stock = screen.getByText('Stock').closest('.sv-fl-field')!;
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(stock, { dataTransfer });
    fireEvent.dragOver(screen.getByRole('group', { name: 'Column 2' }));
    fireEvent.drop(screen.getByRole('group', { name: 'Column 2' }));
    expect(p.onLayoutChange).toHaveBeenLastCalledWith([['customer', 'stock'], ['total.amount', 'total.payment']]);

    fireEvent.dragStart(stock, { dataTransfer });
    const gaps = document.querySelectorAll('.sv-fl-gap');
    fireEvent.dragOver(gaps[0]);
    fireEvent.drop(gaps[0]);
    expect(p.onLayoutChange).toHaveBeenLastCalledWith([['stock'], ['customer'], ['total.amount', 'total.payment']]);
  });

  it('should keep every drop gap in the layout while dragging, so nothing jumps', async () => {
    await open();
    const before = document.querySelectorAll('.sv-fl-gap').length;
    fireEvent.dragStart(screen.getByText('Stock').closest('.sv-fl-field')!, { dataTransfer: { setData: vi.fn() } });
    const gaps = document.querySelectorAll('.sv-fl-gap');
    expect(gaps).toHaveLength(before);
    expect(gaps[0]).toHaveClass('sv-fl-gap--armed');
  });
});
