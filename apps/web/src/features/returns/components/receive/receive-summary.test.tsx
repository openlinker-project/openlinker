/**
 * ReceiveSummary (#4624 E3): where each unit of the checked parcel goes and what
 * closing it does, before the operator closes it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../../test/test-utils';
import { getMessages, interpolate } from '../../../../shared/i18n';
import type { ReturnReceiveLine, ReturnReceiveView } from '../../api/return-receive.api';
import type { ReceiveUnitDecision } from '../../lib/receive-plan';
import { ReceiveSummary, stockedUnits } from './receive-summary';

const copy = getMessages('return-receive');
const s = copy.summary;
const dispose = getMessages('returns').custody.dispose;

afterEach(cleanup);

function line(overrides: Partial<ReturnReceiveLine> = {}): ReturnReceiveLine {
  return {
    id: 'line_1',
    name: 'Kubek',
    sku: null,
    ean: null,
    imageUrl: null,
    quantityOrdered: 2,
    unitPriceGross: 20,
    quantityAdvised: 2,
    quantityReceived: 0,
    quantityRestocked: 0,
    quantityScrapped: 0,
    quantitySetAside: 0,
    condition: null,
    setAsideReason: null,
    custodyState: 'awaiting',
    serialNumbers: [],
    restockTo: 'Sklep A',
    sourceRestocksOnReturn: false,
    components: [],
    ...overrides,
  };
}

function view(lines: ReturnReceiveLine[]): ReturnReceiveView {
  return {
    returnId: 'ol_return_1',
    displayNumber: 'R-1',
    channelName: null,
    platformType: null,
    buyerName: null,
    buyerComment: null,
    reasonLabel: null,
    kind: 'return',
    openedAt: null,
    waybill: null,
    lines,
  };
}

const twoLines = view([
  line(),
  line({ id: 'line_2', name: 'Talerz', quantityOrdered: 1, quantityAdvised: 1, restockTo: null }),
]);

const stockAndMissing: ReceiveUnitDecision[] = [
  { lineId: 'line_1', expected: 2, count: 2, verdict: { condition: 'new', fate: 'stock' } },
  { lineId: 'line_2', expected: 1, count: 0, verdict: { missing: true } },
];

function renderSummary(
  props: Partial<{
    view: ReturnReceiveView;
    decisions: ReceiveUnitDecision[];
    pending: boolean;
  }> = {}
): { onBack: () => void; onClose: () => void } {
  const onBack = vi.fn();
  const onClose = vi.fn();
  renderWithProviders(
    <ReceiveSummary
      view={props.view ?? twoLines}
      decisions={props.decisions ?? stockAndMissing}
      pending={props.pending ?? false}
      onBack={onBack}
      onClose={onClose}
    />
  );
  return { onBack, onClose };
}

function effectTexts(): string[] {
  const list = screen.getByRole('heading', { name: s.effects }).nextElementSibling as HTMLElement;
  return within(list)
    .getAllByRole('listitem')
    .map((li) => li.textContent ?? '');
}

describe('ReceiveSummary', () => {
  it('should group units by shelf and list the missing ones when the parcel is short', () => {
    renderSummary();

    expect(
      screen.getByRole('heading', { name: interpolate(s.title, { id: 'R-1' }) })
    ).toBeInTheDocument();
    expect(screen.getByText(s.shelfStock)).toBeInTheDocument();
    expect(
      screen.getByText(interpolate(s.nameCount, { name: 'Kubek', count: 2 }))
    ).toBeInTheDocument();
    expect(screen.getByText(copy.conditions.new)).toBeInTheDocument();
    expect(screen.getByText(s.shelfMissing)).toBeInTheDocument();
    expect(screen.getByText('Talerz')).toBeInTheDocument();
    expect(screen.queryByText(s.shelfRepair)).not.toBeInTheDocument();
  });

  it('should state the stock change, its target and the settlement wait when units go back to stock', () => {
    renderSummary();

    const effects = effectTexts();
    expect(effects).toHaveLength(2);
    expect(effects[0]).toContain('+2');
    expect(effects[0]).toContain(interpolate(s.effectStockTarget, { connection: 'Sklep A' }));
    expect(effects[0]).toContain('Kubek');
    expect(effects[1]).toBe(interpolate(s.effectWaits, { id: 'R-1' }));
  });

  it('should count set-aside units and mark the surplus when units beyond the announcement are held', () => {
    renderSummary({
      view: view([line({ quantityAdvised: 1 })]),
      decisions: [
        {
          lineId: 'line_1',
          expected: 1,
          count: 2,
          verdict: { condition: 'used', fate: 'repair' },
          surplus: 'hold',
        },
      ],
    });

    expect(screen.getByText(s.shelfRepair)).toBeInTheDocument();
    expect(screen.getByText(s.shelfHold)).toBeInTheDocument();
    expect(
      screen.getByText(`${copy.conditions.used}, ${interpolate(s.surplus, { count: 1 })}`)
    ).toBeInTheDocument();
    const effects = effectTexts();
    expect(effects).toHaveLength(2);
    expect(effects[0]).toContain('2');
    expect(effects[1]).toBe(interpolate(s.effectWaits, { id: 'R-1' }));
  });

  it('should fire back and close when the operator presses them', async () => {
    const { onBack, onClose } = renderSummary();

    await userEvent.click(screen.getByRole('button', { name: s.back }));
    await userEvent.click(screen.getByRole('button', { name: s.close }));

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('should disable both actions when the close is pending', () => {
    renderSummary({ pending: true });

    expect(screen.getByRole('button', { name: s.back })).toBeDisabled();
    expect(screen.getByRole('button', { name: s.close })).toBeDisabled();
  });

  it('should hold the close until the operator confirms stock when the source shop restocks on return', async () => {
    const { onClose } = renderSummary({
      view: view([line({ sourceRestocksOnReturn: true })]),
      decisions: [
        { lineId: 'line_1', expected: 2, count: 2, verdict: { condition: 'new', fate: 'stock' } },
      ],
    });

    expect(screen.getByText(dispose.doubleStockTitle)).toBeInTheDocument();
    expect(
      screen.getByText(interpolate(dispose.doubleStockBody, { connection: 'Sklep A' }))
    ).toBeInTheDocument();
    const close = screen.getByRole('button', { name: s.close });
    expect(close).toBeDisabled();

    await userEvent.click(screen.getByRole('checkbox', { name: dispose.doubleStockConfirm }));
    await userEvent.click(close);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('should not warn about double stock when the restocking line goes off stock instead', () => {
    renderSummary({
      view: view([line({ sourceRestocksOnReturn: true })]),
      decisions: [
        {
          lineId: 'line_1',
          expected: 2,
          count: 2,
          verdict: { condition: 'damaged', fate: 'dispose' },
        },
      ],
    });

    expect(screen.queryByText(dispose.doubleStockTitle)).not.toBeInTheDocument();
    expect(screen.getByText(s.shelfDispose)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: s.close })).toBeEnabled();
  });

  it('should show only the settlement wait when every unit is missing', () => {
    renderSummary({
      decisions: [{ lineId: 'line_1', expected: 2, count: 0, verdict: { missing: true } }],
    });

    expect(
      screen.getByText(interpolate(s.nameCount, { name: 'Kubek', count: 2 }))
    ).toBeInTheDocument();
    expect(effectTexts()).toEqual([interpolate(s.effectWaits, { id: 'R-1' })]);
  });
});

describe('stockedUnits', () => {
  it('should count only the units going back to stock when decisions mix shelves', () => {
    expect(
      stockedUnits([
        { lineId: 'a', expected: 2, count: 2, verdict: { condition: 'new', fate: 'stock' } },
        { lineId: 'b', expected: 1, count: 1, verdict: { condition: 'used', fate: 'hold' } },
        { lineId: 'c', expected: 1, count: 0, verdict: { missing: true } },
      ])
    ).toBe(2);
  });
});
