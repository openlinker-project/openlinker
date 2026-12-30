/**
 * Bench queue (#4345; the list of #2416, stories B2–B5, C2, C3)
 *
 * The assertions that matter most here read `textContent`, never a class name:
 * story B4 says state is never carried by colour alone, and a test that looked
 * at a class would pass against a surface that had moved a signal into one.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { BenchWork, BenchWorkList as BenchWorkListData } from '../api/bench-work.types';
import { getMessages } from '../../../shared/i18n';
import { BenchSalesSpaceContext, useBenchSalesSpaceState } from '../hooks/bench-sales-space-context';
import { BenchQueue } from './bench-queue';

const queueFooter = getMessages('bench').queue.footer;

function work(over: Partial<BenchWork> = {}): BenchWork {
  return {
    workId: 'w-1',
    version: 3,
    orderId: 'ol_order_1',
    orderReference: 'OL-4471',
    buyerName: 'Jan Wiśniewski',
    dispatchByAt: '2026-09-04T16:00:00Z',
    parcelIndex: 1,
    parcelTotal: 2,
    lineCount: 4,
    // Two named lines against a lineCount of 4, so the overflow line has
    // something real to say rather than being exercised only at zero.
    items: [
      { name: 'Linen tea towel', quantity: 2, imageUrl: null },
      { name: 'Black Tiger 50ml', quantity: 1, imageUrl: null },
    ],
    unitsToVerify: 6,
    state: 'packable',
    holdReason: null,
    holdPlacedAt: null,
    expeditedAt: null,
    supportedActions: ['expedite'],
    assignmentState: 'unassigned',
    claimable: true,
    completedAt: null,
    hasBuyerNote: false,
    buyerNoteAcknowledgedAt: null,
    ...over,
  };
}

function payload(over: Partial<BenchWorkListData> = {}): BenchWorkListData {
  return {
    works: [work()],
    executorName: 'Warehouse packing',
    routing: { ready: true, reason: null },
    total: 1,
    ...over,
  };
}

/**
 * A packer: a real signed-in user holding NO permissions at all.
 *
 * That is the shipped `ROLE_PERMISSIONS.packer` — deliberately empty — and it is
 * what makes the write-gated control invisible without a second permission
 * being invented for this surface.
 */
const PACKER = {
  id: 'user_packer',
  username: 'Marta Kowalczyk',
  email: null,
  role: 'packer',
  permissions: [],
  analyticsConsent: true,
} as const;

function mount(
  data: BenchWorkListData,
  options: {
    canWrite?: boolean;
    /** A packer-shaped session that DOES hold the bench write permission. */
    packerWithBenchWrite?: boolean;
    onOpenParcel?: (workId: string) => void;
    bench?: Record<string, unknown>;
  } = {}
) {
  const apiClient = createMockApiClient({
    bench: {
      listWork: vi.fn().mockResolvedValue(data),
      setExpedited: vi.fn().mockResolvedValue(undefined),
      ...options.bench,
    },
  });
  return {
    apiClient,
    ...renderWithProviders(
      <BenchQueue now={new Date('2026-09-04T10:00:00Z')} onOpenParcel={options.onOpenParcel} />,
      {
        apiClient,
        // The query is `enabled` on a signed-in session — the idle lock clears it,
        // and polling an anonymous bench would be firing unauthenticated reads at
        // a terminal nobody is standing at. So every case here signs in.
        sessionAdapter:
          options.canWrite === true
            ? createAuthenticatedSessionAdapter()
            : createAuthenticatedSessionAdapter({
                ...PACKER,
                permissions: options.packerWithBenchWrite === true ? ['bench:write'] : [],
              }),
      }
    ),
  };
}

describe('BenchQueue (#4345)', () => {
  it('should render a parcel with its goods, reference and buyer on the Free tab', async () => {
    mount(payload());
    const user = userEvent.setup();

    await user.click(await screen.findByRole('tab', { name: /Unassigned/ }));

    const row = await screen.findByTestId('bench-work-row');
    // Two units of the first product: the quantity is part of the row's goods, as in the mock.
    expect(row.textContent).toContain('Linen tea towel ×2');
    expect(row.textContent).toContain('OL-4471');
    expect(row.textContent).toContain('Jan Wiśniewski');
    expect(row.textContent).toContain('parcel 1 of 2');
    expect(within(row).getByTitle('+3 more')).toHaveTextContent('+3');
  });

  it('should show tab counts for Mine, Free and On hold', async () => {
    mount(
      payload({
        works: [
          work({ workId: 'w-1', assignmentState: 'mine' }),
          work({ workId: 'w-2', assignmentState: 'unassigned' }),
          work({ workId: 'w-3', assignmentState: 'unassigned' }),
          work({ workId: 'w-4', state: 'held', holdReason: 'operator' }),
        ],
        total: 4,
      })
    );

    // The tabs render before the list answers, at zero.
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /Mine/ }).textContent).toContain('1');
    });
    expect(screen.getByRole('tab', { name: /Unassigned/ }).textContent).toContain('2');
    expect(screen.getByRole('tab', { name: /On hold/ }).textContent).toContain('1');
    expect(screen.getByRole('tab', { name: /Mine/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('should order expedited first, then the nearest deadline, and leave no-deadline last', async () => {
    mount(
      payload({
        works: [
          work({ workId: 'w-none', orderReference: 'OL-3', dispatchByAt: null }),
          work({ workId: 'w-late', orderReference: 'OL-2', dispatchByAt: '2026-09-04T11:00:00Z' }),
          work({
            workId: 'w-fast',
            orderReference: 'OL-1',
            dispatchByAt: '2026-09-04T18:00:00Z',
            expeditedAt: '2026-09-04T09:00:00Z',
          }),
        ],
        total: 3,
      })
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: /Unassigned/ }));

    const refs = screen.getAllByTestId('bench-work-row').map((row) => row.getAttribute('data-work-id'));
    expect(refs).toEqual(['w-fast', 'w-late', 'w-none']);
  });

  it('should carry state in text, never colour alone (story B4)', async () => {
    mount(payload({ works: [work({ dispatchByAt: '2026-09-04T09:00:00Z' })] }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: /Unassigned/ }));

    expect((await screen.findByTestId('bench-work-row')).textContent).toMatch(/1 h ago/);
  });

  it('should state a long-overdue parcel in days rather than hundreds of hours', async () => {
    mount(payload({ works: [work({ dispatchByAt: '2020-01-01T09:00:00Z' })] }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: /Unassigned/ }));

    expect((await screen.findByTestId('bench-work-row')).textContent).toMatch(/\d+ days ago/);
  });

  it('should put a held parcel on the On hold tab with its reason, and a cancelled one with the put-back note', async () => {
    mount(
      payload({
        works: [
          work({ workId: 'w-held', state: 'held', holdReason: 'payment-review' }),
          work({ workId: 'w-cancel', state: 'cancelled', orderReference: 'OL-9' }),
        ],
        total: 2,
      })
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: /On hold/ }));

    const rows = await screen.findAllByTestId('bench-work-row');
    expect(rows[0].textContent).toContain('Payment review');
    expect(rows[1].textContent).toContain('Cancelled · put the products back');
  });

  it('should distinguish the two empty states (story B3)', async () => {
    mount(payload({ works: [], total: 0, routing: { ready: false, reason: 'no-router' } }));
    expect(await screen.findByTestId('bench-queue-empty')).toHaveTextContent(
      'Parcels appear here once packing is set up.'
    );
  });

  it('should have no links out of the flow (story C2)', async () => {
    mount(payload());
    const list = await screen.findByTestId('bench-work-list');
    expect(within(list).queryAllByRole('link')).toHaveLength(0);
  });

  it('should filter as the packer types and say when nothing matches', async () => {
    mount(payload());
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: /Unassigned/ }));

    await user.type(screen.getByLabelText(/find a parcel/i), 'zzzz');

    expect(await screen.findByTestId('bench-search-no-matches')).toBeInTheDocument();
    expect(screen.queryByTestId('bench-work-row')).not.toBeInTheDocument();
  });

  describe('the row menu (#4345, #4347)', () => {
    it('should offer a packer only Claim this parcel, never Move to the top', async () => {
      mount(payload(), { packerWithBenchWrite: true });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('tab', { name: /Unassigned/ }));

      await user.click(await screen.findByRole('button', { name: 'More actions' }));

      expect(screen.getByRole('menuitem', { name: 'Claim this parcel' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Move to the top' })).not.toBeInTheDocument();
    });

    it('should let staff move a parcel to the top, sending the row version it rendered', async () => {
      const user = userEvent.setup();
      const { apiClient } = mount(payload(), { canWrite: true });
      await user.click(await screen.findByRole('tab', { name: /Unassigned/ }));

      await user.click(await screen.findByRole('button', { name: 'More actions' }));
      await user.click(screen.getByRole('menuitem', { name: 'Move to the top' }));

      expect(apiClient.bench.setExpedited).toHaveBeenCalledWith('w-1', 'expedite', 3);
    });

    it('should offer the reverse verb on a parcel already at the top', async () => {
      const user = userEvent.setup();
      mount(
        payload({
          works: [
            work({ expeditedAt: '2026-09-04T09:00:00Z', supportedActions: ['release_expedite'] }),
          ],
        }),
        { canWrite: true }
      );
      await user.click(await screen.findByRole('tab', { name: /Unassigned/ }));

      await user.click(await screen.findByRole('button', { name: 'More actions' }));

      expect(screen.getByRole('menuitem', { name: 'Restore deadline order' })).toBeInTheDocument();
    });

    it('should claim the parcel and report a refusal in words', async () => {
      const user = userEvent.setup();
      const claim = vi.fn().mockResolvedValue({ outcome: 'refused', reason: 'claimed-by-someone-else' });
      mount(payload(), { packerWithBenchWrite: true, bench: { claimParcel: claim } });
      await user.click(await screen.findByRole('tab', { name: /Unassigned/ }));

      await user.click(await screen.findByRole('button', { name: 'More actions' }));
      await user.click(screen.getByRole('menuitem', { name: 'Claim this parcel' }));

      expect(await screen.findByText(/Someone got there first/)).toBeInTheDocument();
    });
  });

  describe('assignment (ADR-074)', () => {
    it('should never render a parcel assigned to someone else to a packer', async () => {
      mount(
        payload({
          works: [
            work({ workId: 'w-other', assignmentState: 'assigned-other', claimable: false }),
          ],
        }),
        { packerWithBenchWrite: true }
      );
      await screen.findByTestId('bench-work-list');

      expect(screen.queryByTestId('bench-work-row')).not.toBeInTheDocument();
    });

    it('should show staff a parcel assigned to someone else locked, with its open control disabled', async () => {
      mount(
        payload({
          works: [
            work({ workId: 'w-other', assignmentState: 'assigned-other', claimable: false }),
          ],
        }),
        { canWrite: true, onOpenParcel: vi.fn() }
      );

      const row = await screen.findByTestId('bench-work-row');
      expect(row).toHaveAttribute('data-assignment-state', 'assigned-other');
      expect(within(row).getByRole('button', { name: /Open parcel/ })).toBeDisabled();
    });
  });

  it('should say when it is showing only part of the work', async () => {
    mount(payload({ total: 120 }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('tab', { name: /Unassigned/ }));

    expect(await screen.findByTestId('bench-queue-cap')).toBeInTheDocument();
  });

  it('should toggle the log view of what was packed today', async () => {
    const user = userEvent.setup();
    mount(payload(), {
      bench: {
        listPackedToday: vi.fn().mockResolvedValue({
          works: [
            {
              workId: 'w-3',
              orderReference: 'OL-4467',
              buyerName: 'A. Kowalska',
              parcelIndex: 1,
              parcelTotal: 1,
              closedAt: '2026-09-04T09:00:00Z',
              packedByUserId: null,
              mine: true,
            },
            {
              workId: 'w-4',
              orderReference: 'OL-4468',
              buyerName: 'B. Nowak',
              parcelIndex: 1,
              parcelTotal: 1,
              closedAt: '2026-09-04T09:10:00Z',
              packedByUserId: null,
              mine: false,
            },
          ],
          total: 9,
        }),
      },
    });

    await user.click(
      await screen.findByRole('button', { name: queueFooter.todayPacker.replace('{n}', '1') })
    );

    expect(await screen.findByText('OL-4467')).toBeInTheDocument();
    // A packer's log is their own: another packer's parcel is not listed.
    expect(screen.queryByText('OL-4468')).not.toBeInTheDocument();
    expect(screen.getByText(queueFooter.logNote)).toBeInTheDocument();
  });

  describe('sales spaces (#4667)', () => {
    const channelOf = (id: string, name: string | null, color: string) => ({
      connectionId: `c-${id}`,
      name: `Shop ${id}`,
      platformType: 'allegro',
      salesSpace: { id, name, color },
    });
    const two = payload({
      works: [
        work({ workId: 'w-1', orderReference: 'OL-1', channel: channelOf('s1', null, '#3a6fd0') }),
        work({ workId: 'w-2', orderReference: 'OL-2', channel: channelOf('s2', 'Flowers', '#3f8f5b') }),
      ],
      total: 2,
    });
    const spaces = [
      { id: 's1', name: null, color: '#3a6fd0' },
      { id: 's2', name: 'Flowers', color: '#3f8f5b' },
    ];
    const mountAs = (canWrite: boolean, salesSpaces: unknown[]) => {
      const claimNext = vi.fn().mockResolvedValue({ outcome: 'nothing-to-claim', reason: null, parcel: null });
      // The whole bench is capped: `w-3` of Flowers is past the cap and only the narrowed read has it.
      const narrowed = payload({
        works: [two.works[1], work({ workId: 'w-3', orderReference: 'OL-3', channel: channelOf('s2', 'Flowers', '#3f8f5b') })],
        total: 2,
      });
      const listWork = vi.fn((id?: string | null) => Promise.resolve(id === 's2' ? narrowed : two));
      const getMetrics = vi.fn((id?: string | null) =>
        Promise.resolve({
          packedToday: 0,
          packedYesterday: 0,
          packedTodayByViewer: 0,
          toPackAllBenches: id === 's2' ? 620 : id === 's1' ? 7 : 627,
        })
      );
      const apiClient = createMockApiClient({
        bench: { listWork, getMetrics, claimNext },
        salesSpaces: { list: vi.fn().mockResolvedValue(salesSpaces) },
      });
      const Page = () => (
        <BenchSalesSpaceContext.Provider value={useBenchSalesSpaceState()}>
          <BenchQueue now={new Date('2026-09-04T10:00:00Z')} />
        </BenchSalesSpaceContext.Provider>
      );
      renderWithProviders(<Page />, {
        apiClient,
        sessionAdapter: canWrite
          ? createAuthenticatedSessionAdapter()
          : createAuthenticatedSessionAdapter({ ...PACKER, permissions: ['bench:write'] }),
      });
      return { claimNext, listWork, getMetrics };
    };

    it('should say in words which sales space a parcel is from, also to a packer', async () => {
      mountAs(false, spaces);
      await userEvent.click(await screen.findByRole('tab', { name: /Unassigned/ }));
      const rows = await screen.findAllByTestId('bench-work-row');
      expect(rows.map((row) => row.querySelector('.bench-chan')?.textContent)).toEqual([
        'Shop s1My space',
        'Shop s2Flowers',
      ]);
      expect(screen.queryByTestId('bench-sales-space-filter')).not.toBeInTheDocument();
    });

    it('should narrow the list, its counts and the next parcel, and remember the choice', async () => {
      const { claimNext, listWork, getMetrics } = mountAs(true, spaces);
      const user = userEvent.setup();
      await user.click(
        within(await screen.findByTestId('bench-sales-space-filter')).getByRole('button', { name: 'All spaces' })
      );
      // The server counts each space, past the cap of the list; asked for only once the choices are open.
      expect(await screen.findByRole('option', { name: /Flowers.*620/ })).toBeInTheDocument();
      expect(await screen.findByRole('option', { name: /My space.*7/ })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /All spaces.*627/ })).toBeInTheDocument();
      expect(getMetrics).toHaveBeenCalledWith('s1');
      await user.click(screen.getByRole('option', { name: /Flowers/ }));
      expect(listWork).toHaveBeenLastCalledWith('s2');
      const free = screen.getByRole('tab', { name: /Unassigned/ });
      await waitFor(() => {
        expect(free).toHaveTextContent('2');
      });
      await user.click(free);
      expect((await screen.findAllByTestId('bench-work-row')).map((r) => r.dataset.workId)).toEqual(['w-2', 'w-3']);
      await user.click(screen.getByRole('button', { name: /Take the next parcel/ }));
      expect(claimNext).toHaveBeenCalledWith('s2');
      expect(window.localStorage.getItem('ol.bench.salesSpace')).toBe('s2');
      window.localStorage.clear();
    });

    it('should have no filter with one sales space', async () => {
      mountAs(true, spaces.slice(0, 1));
      await screen.findByTestId('bench-person-filter');
      expect(screen.queryByTestId('bench-sales-space-filter')).not.toBeInTheDocument();
    });
  });
});
