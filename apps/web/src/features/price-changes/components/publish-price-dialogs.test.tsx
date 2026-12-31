import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { SessionUser } from '../../../shared/auth/session.types';
import type { PriceChangeItem } from '../api/price-changes.types';
import { AcceptPriceChangeDialog } from './accept-price-change-dialog';
import { BulkAcceptPriceChangesDialog } from './bulk-accept-price-changes-dialog';

afterEach(cleanup);

const OPERATOR: SessionUser = {
  id: 'operator',
  username: 'operator',
  email: null,
  role: 'operator',
  permissions: ['listings:read', 'listings:write'],
};

const CHAIR = {
  id: 'ep-1',
  productName: 'Office chair',
  destinationLabel: 'Allegro',
  destinationCurrency: 'PLN',
  computedOldAmount: 427,
  computedNewAmount: 399,
} as PriceChangeItem;
const DESK = {
  ...CHAIR,
  id: 'ep-2',
  productName: 'Desk',
  destinationLabel: 'Erli',
  computedOldAmount: null,
  computedNewAmount: 900,
} as PriceChangeItem;

function open(kind: 'one' | 'many', session?: SessionUser): ReturnType<typeof vi.fn> {
  const onConfirm = vi.fn();
  renderWithProviders(
    kind === 'one' ? (
      <AcceptPriceChangeDialog item={CHAIR} onClose={vi.fn()} onConfirm={onConfirm} />
    ) : (
      <BulkAcceptPriceChangesDialog items={ITEMS} onClose={vi.fn()} onConfirm={onConfirm} />
    ),
    { sessionAdapter: createAuthenticatedSessionAdapter(session), apiClient: createMockApiClient({}) }
  );
  return onConfirm;
}
const ITEMS = [CHAIR, DESK];

describe('BulkAcceptPriceChangesDialog', () => {
  it('should list every price that goes out, with the current one where it is known', async () => {
    open('many');
    const dialog = await screen.findByRole('dialog', { name: 'Publish 2 prices?' });
    const [chair, desk] = within(dialog).getAllByRole('listitem');
    expect(chair).toHaveTextContent(/Office chair\s*Allegro\s*PLN\s427\.00\s*PLN\s399\.00/);
    expect(desk).toHaveTextContent(/Desk\s*Erli\s*PLN\s900\.00/);
  });
});

describe.each(['one', 'many'] as const)('consent to publish without asking (%s)', (kind) => {
  const target = kind === 'one' ? CHAIR : ITEMS;

  it('should be sent only when an admin ticks it', async () => {
    const onConfirm = open(kind);
    const publish = await screen.findByRole('button', { name: 'Publish' });
    await userEvent.click(publish);
    expect(onConfirm).toHaveBeenLastCalledWith(target, false);
    await userEvent.click(await screen.findByRole('checkbox'));
    await userEvent.click(publish);
    expect(onConfirm).toHaveBeenLastCalledWith(target, true);
  });

  it('should not be offered to an operator', async () => {
    const onConfirm = open(kind, OPERATOR);
    await userEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(onConfirm).toHaveBeenCalledWith(target, false);
  });
});
