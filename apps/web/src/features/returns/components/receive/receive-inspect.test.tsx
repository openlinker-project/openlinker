/**
 * ReceiveInspect (#4624 E3): the per-unit switcher of a line checked one unit at a time.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../../test/test-utils';
import { getMessages, interpolate } from '../../../../shared/i18n';
import type { ReturnReceiveView } from '../../api/return-receive.api';
import { ReceiveInspect } from './receive-inspect';

const copy = getMessages('return-receive').inspect;

afterEach(cleanup);

const view: ReturnReceiveView = {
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
  lines: [
    {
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
      restockTo: null,
      sourceRestocksOnReturn: false,
      components: [],
    },
  ],
};

describe('ReceiveInspect', () => {
  it('should offer the units as pressed buttons rather than tabs when they are checked one by one', async () => {
    renderWithProviders(
      <ReceiveInspect
        view={view}
        photoCounts={{}}
        onFinish={vi.fn()}
        onAddPhoto={vi.fn()}
        onAddLine={vi.fn()}
      />
    );
    await userEvent.click(screen.getByRole('switch', { name: copy.allSame }));

    const group = screen.getByRole('group', { name: copy.pieces });
    expect(group).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    const second = screen.getByRole('button', { name: interpolate(copy.piece, { n: 2 }) });
    expect(screen.getByRole('button', { name: interpolate(copy.piece, { n: 1 }) })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await userEvent.click(second);
    expect(second).toHaveAttribute('aria-pressed', 'true');
  });
});
