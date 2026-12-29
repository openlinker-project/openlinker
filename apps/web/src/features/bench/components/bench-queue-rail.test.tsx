/**
 * Collapsed queue rail (#4346)
 *
 * @module apps/web/src/features/bench/components
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { BenchWork } from '../api/bench-work.types';
import { BenchQueueRail } from './bench-queue-rail';

const NOW = new Date('2026-09-04T10:00:00Z');

function work(over: Partial<BenchWork>): BenchWork {
  return {
    workId: 'w',
    version: 1,
    orderId: 'o',
    orderReference: 'OL-1',
    buyerName: 'Jan',
    dispatchByAt: '2026-09-04T16:00:00Z',
    parcelIndex: 1,
    parcelTotal: 1,
    lineCount: 1,
    items: [{ name: 'Thing', quantity: 1, imageUrl: null }],
    unitsToVerify: 1,
    state: 'packable',
    holdReason: null,
    holdPlacedAt: null,
    expeditedAt: null,
    supportedActions: [],
    assignmentState: 'unassigned',
    claimable: true,
    completedAt: null,
    hasBuyerNote: false,
    buyerNoteAcknowledgedAt: null,
    ...over,
  };
}

function mount(works: BenchWork[], props: Partial<Parameters<typeof BenchQueueRail>[0]> = {}) {
  const apiClient = createMockApiClient({
    bench: {
      listWork: vi.fn().mockResolvedValue({
        works,
        executorName: null,
        routing: { ready: true, reason: null },
        total: works.length,
      }),
    },
  });
  return renderWithProviders(<BenchQueueRail onExpand={vi.fn()} now={NOW} {...props} />, {
    apiClient,
    sessionAdapter: createAuthenticatedSessionAdapter(),
  });
}

describe('BenchQueueRail (#4346)', () => {
  it('should count the parcels to pack and flag the overdue ones', async () => {
    mount([
      work({ workId: 'a', dispatchByAt: '2026-09-04T08:00:00Z' }),
      work({ workId: 'b' }),
    ]);

    expect(await screen.findByTestId('bench-rail-late')).toHaveTextContent('1');
    expect(screen.getAllByRole('button', { name: /^Open OL-1/ })).toHaveLength(2);
  });

  it('should list mine before free ones, independent of the open parcel', async () => {
    mount(
      [
        work({ workId: 'free', orderReference: 'OL-F', dispatchByAt: '2026-09-04T09:00:00Z' }),
        work({ workId: 'mine', orderReference: 'OL-M', assignmentState: 'mine' }),
      ],
      { activeWorkId: 'free' }
    );

    const buttons = await screen.findAllByRole('button', { name: /^Open OL-/ });
    expect(buttons[0]).toHaveAccessibleName(/OL-M/);
  });

  it('should show only six parcels and a +N button that expands', async () => {
    const onExpand = vi.fn();
    const many = Array.from({ length: 9 }, (_, i) =>
      work({ workId: `w${String(i)}`, orderReference: `OL-${String(i)}` })
    );
    mount(many, { onExpand });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: '+3' }));

    expect(onExpand).toHaveBeenCalled();
    expect(screen.getAllByRole('button', { name: /^Open OL-/ })).toHaveLength(6);
  });

  it('should pin the open parcel when it is outside the six', async () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      work({
        workId: `w${String(i)}`,
        orderReference: `OL-${String(i)}`,
        dispatchByAt: `2026-09-04T1${String(i % 10)}:00:00Z`,
      })
    );
    mount(many, { activeWorkId: 'w8' });

    const buttons = await screen.findAllByRole('button', { name: /^Open OL-/ });
    expect(buttons).toHaveLength(7);
    expect(buttons[0]).toHaveAccessibleName(/OL-8/);
  });
});
