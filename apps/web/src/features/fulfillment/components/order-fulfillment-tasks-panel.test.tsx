/**
 * `OrderFulfillmentTasksPanel` tests (#2411).
 *
 * The properties pinned here are the ones the design and the #2406 contract
 * make load-bearing, and each is written so that it goes RED when the property
 * is removed:
 *
 *   1. heldness reads `activeHolds`, not `status` — POSITIVE assertion, because
 *      "does not say Open" also passes when the component renders nothing.
 *   2. controls come only from `supportedActions` — including an empty array
 *      against a NON-terminal status, which is the fixture a smuggled
 *      `if (status === 'open')` would light up.
 *   3. counters gate nothing — asserted by comparing the enabled control set
 *      across two renders that differ ONLY in the counters.
 *   4. the version that was RENDERED is the version sent.
 *   5. loading / error / empty are three different answers, never one.
 *   6. acceptance is shown only when it is news (#3763) - an accepted task
 *      says nothing about it, an unaccepted one says it is not on the pack
 *      bench, and a stuck or refused one warns that packers cannot see it.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  OrderFulfillmentTasksPanel,
  type OrderRoutingFacts,
  type OwnShopSkipNotice,
} from './order-fulfillment-tasks-panel';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  findToastDescription,
  renderWithProviders,
} from '../../../test/test-utils';
import type { SessionUser } from '../../../shared/auth/session.types';
import type { FulfillmentTask } from '../api/fulfillment.types';
import { ApiError } from '../../../shared/api/api-error';

const ORDER_ID = 'ol_order_1';

const OPERATOR: SessionUser = {
  id: 'user_2',
  username: 'operator',
  email: 'operator@example.com',
  role: 'operator',
  permissions: ['orders:read', 'orders:write', 'fulfillment:read'],
};

const VIEWER: SessionUser = {
  id: 'user_3',
  username: 'viewer',
  email: 'viewer@example.com',
  role: 'viewer',
  permissions: ['orders:read'],
};

function task(overrides: Partial<FulfillmentTask> = {}): FulfillmentTask {
  return {
    id: 'ol_work_1',
    orderId: ORDER_ID,
    locationId: 'loc_warsaw',
    deliveryMethod: null,
    assignedConnectionId: null,
    assignedToUserId: null,
    selfServeEligible: true,
    status: 'open',
    // Accepted is the state almost every live task sits in (OpenLinker's own
    // OMS auto-accepts). The acceptance tests below override it explicitly.
    requestStatus: 'accepted',
    assignmentAttempt: 0,
    cancellationReason: null,
    externalWorkId: null,
    acceptedAt: null,
    cancelledAt: null,
    createdAt: '2026-08-20T10:00:00.000Z',
    updatedAt: '2026-08-20T10:00:00.000Z',
    lines: [
      {
        id: 'line_1',
        orderLineId: 'ol_orderline_1',
        productVariantId: 'ol_variant_1',
        totalQuantity: 3,
        fulfilledQuantity: 0,
        cancelledQuantity: 0,
      },
    ],
    activeHolds: [],
    supportedActions: [],
    version: 7,
    ...overrides,
  };
}

function renderPanel(
  tasks: FulfillmentTask[],
  opts: {
    user?: SessionUser;
    applyAction?: ReturnType<typeof vi.fn>;
    listByOrder?: ReturnType<typeof vi.fn>;
    hideWhenEmpty?: boolean;
    ownShopSkip?: OwnShopSkipNotice | null;
    routing?: OrderRoutingFacts;
    sendToPacking?: ReturnType<typeof vi.fn>;
  } = {}
): ReturnType<typeof renderWithProviders> & {
  applyAction: ReturnType<typeof vi.fn>;
  listByOrder: ReturnType<typeof vi.fn>;
  sendToPacking: ReturnType<typeof vi.fn>;
} {
  const applyAction = opts.applyAction ?? vi.fn().mockResolvedValue(tasks[0] ?? task());
  const listByOrder =
    opts.listByOrder ??
    vi.fn().mockResolvedValue({ works: tasks, total: tasks.length, limit: 50, offset: 0 });

  const sendToPacking = opts.sendToPacking ?? vi.fn();
  const api = createMockApiClient({
    system: { getConfig: vi.fn().mockResolvedValue({ demoMode: false }) },
    fulfillment: { listByOrder, applyAction } as never,
    orders: { sendToPacking } as never,
  });

  const utils = renderWithProviders(
    <OrderFulfillmentTasksPanel
      internalOrderId={ORDER_ID}
      hideWhenEmpty={opts.hideWhenEmpty}
      ownShopSkip={opts.ownShopSkip}
      routing={opts.routing}
    />,
    {
      apiClient: api,
      sessionAdapter: createAuthenticatedSessionAdapter(opts.user ?? OPERATOR),
    }
  );

  return { ...utils, applyAction, listByOrder, sendToPacking };
}

/** Every enabled button currently rendered, by label. */
function enabledControlNames(): string[] {
  return screen
    .queryAllByRole('button')
    .filter((button) => !(button as HTMLButtonElement).disabled)
    .map((button) => button.textContent ?? '');
}

afterEach(cleanup);

describe('OrderFulfillmentTasksPanel - an order from the operator\'s own shop (#4452)', () => {
  const skip: OwnShopSkipNotice = { connectionName: 'My Shoper', stillMarked: true };

  it('should say where the order is packed instead of pointing at the address and the location rules', async () => {
    renderPanel([], { ownShopSkip: skip });

    const notice = await screen.findByTestId('own-shop-skip-notice');
    expect(notice).toHaveTextContent(
      'No fulfilment tasks: you pack this order in the My Shoper panel.'
    );
    expect(screen.queryByText(/check the order's shipping address/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send to packing' })).not.toBeInTheDocument();
  });

  // #4463 - the setting changed, so the order can be sent to packing from here.
  it('should say why the order is not on the bench and offer to send it once the shop is no longer marked', async () => {
    renderPanel([], { ownShopSkip: { ...skip, stillMarked: false } });

    expect(
      await screen.findByText("It arrived while you packed My Shoper orders in the shop's own panel.")
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send to packing' })).toBeEnabled();
  });

  it('should link to the setting while the shop is still marked', async () => {
    renderPanel([], { ownShopSkip: { ...skip, changeHref: '/connections/c1#packing' } });

    expect(
      await screen.findByRole('link', { name: 'Change it in the connection settings' })
    ).toHaveAttribute('href', '/connections/c1#packing');
  });

  it('should name no shop while connections are unknown', async () => {
    renderPanel([], { ownShopSkip: { ...skip, connectionName: null } });

    expect(await screen.findByTestId('own-shop-skip-notice')).toHaveTextContent(
      "you pack this order in the shop's panel"
    );
  });

  it('should list the tasks, not the notice, when the order has tasks after all', async () => {
    renderPanel([task()], { ownShopSkip: skip });

    await waitFor(() => expect(screen.queryByText(/Loading/)).not.toBeInTheDocument());
    expect(screen.queryByTestId('own-shop-skip-notice')).not.toBeInTheDocument();
  });
});

describe('OrderFulfillmentTasksPanel (#2411)', () => {
  describe('heldness comes from activeHolds, not status', () => {
    it('should say the task is on hold even though its status reads open', async () => {
      renderPanel([
        task({
          status: 'open',
          activeHolds: [
            {
              id: 'hold_1',
              reason: 'stock-shortfall',
              note: 'Waiting on the supplier',
              placedAt: '2026-08-20T10:00:00.000Z',
            },
          ],
        }),
      ]);

      // POSITIVE: the held badge is present and names the reason through the
      // shared display label, never the raw `stock-shortfall`.
      expect(await screen.findByText('On hold - Stock shortfall')).toBeInTheDocument();
      expect(screen.getByText(/Waiting on the supplier/)).toBeInTheDocument();
      expect(screen.queryByText('stock-shortfall')).not.toBeInTheDocument();
    });

    it('should still report the underlying state, so the hold badge hides nothing', async () => {
      renderPanel([
        task({
          status: 'scheduled',
          activeHolds: [
            { id: 'hold_1', reason: 'operator', note: null, placedAt: '2026-08-20T10:00:00.000Z' },
          ],
        }),
      ]);

      expect(await screen.findByText('On hold - Held by operator')).toBeInTheDocument();
      // The status badge still says Scheduled — "held" and "scheduled" are both true.
      expect(screen.getByText('Scheduled')).toBeInTheDocument();
    });

    it('should lead with the hold badge, then the status badge', async () => {
      renderPanel([
        task({
          status: 'scheduled',
          activeHolds: [
            { id: 'hold_1', reason: 'operator', note: null, placedAt: '2026-08-20T10:00:00.000Z' },
          ],
        }),
      ]);

      const held = await screen.findByText('On hold - Held by operator');
      const status = screen.getByText('Scheduled');
      expect(held.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('should show the status once, in the badge, with no State row (#3763)', async () => {
      renderPanel([task({ status: 'in_progress' })]);

      expect(await screen.findAllByText('In progress')).toHaveLength(1);
      expect(screen.queryByText('State')).not.toBeInTheDocument();
      expect(screen.queryByText(/On hold/)).not.toBeInTheDocument();
    });
  });

  describe('acceptance is shown only when it is news (#3763)', () => {
    const minutesAgo = (minutes: number): string =>
      new Date(Date.now() - minutes * 60_000).toISOString();
    const routed = (overrides: Partial<FulfillmentTask>): FulfillmentTask =>
      task({ assignedConnectionId: 'conn_oms', ...overrides });

    it('should say nothing about acceptance when the task is accepted', async () => {
      const { container } = renderPanel([routed({ requestStatus: 'accepted' })]);

      expect(await screen.findByText('Open')).toBeInTheDocument();
      expect(screen.queryByText(/Handshake/)).not.toBeInTheDocument();
      expect(screen.queryByText(/pack bench/)).not.toBeInTheDocument();
      expect(container.querySelector('.fulfilment-task')).toHaveAttribute('data-attention', 'false');
    });

    it('should add a quiet note, not a warning, while the task is on its way', async () => {
      const { container } = renderPanel([
        routed({ requestStatus: 'submitted', createdAt: minutesAgo(2) }),
      ]);

      expect(await screen.findByText('Open')).toBeInTheDocument();
      expect(screen.getByText('On its way to the pack bench')).toBeInTheDocument();
      expect(container.querySelector('.fulfilment-task')).toHaveAttribute('data-attention', 'false');
    });

    it('should name the problem in the status badge when the task is stuck before acceptance', async () => {
      const { container } = renderPanel([
        routed({ requestStatus: 'unsubmitted', createdAt: minutesAgo(120) }),
      ]);

      expect(await screen.findByText('Open · Not on the pack bench')).toBeInTheDocument();
      expect(screen.getByText(/Not accepted yet · sent/)).toBeInTheDocument();
      expect(container.querySelector('.fulfilment-task')).toHaveAttribute('data-attention', 'true');
    });

    it('should name the problem in the status badge when the task was not accepted', async () => {
      renderPanel([routed({ requestStatus: 'rejected' })]);

      expect(await screen.findByText('Open · Not on the pack bench')).toBeInTheDocument();
      expect(screen.getByText(/Turned down or not answered in time · sent/)).toBeInTheDocument();
    });

    it('should say nothing about acceptance for a task routed to no executor', async () => {
      renderPanel([task({ assignedConnectionId: null, requestStatus: 'unsubmitted', createdAt: minutesAgo(120) })]);

      expect(await screen.findByText('Open')).toBeInTheDocument();
      expect(screen.queryByText(/pack bench/)).not.toBeInTheDocument();
    });
  });

  describe('controls come only from supportedActions', () => {
    it('should render no controls for an OPEN task whose supportedActions is empty', async () => {
      // `open` is deliberate: it is the non-terminal status a smuggled
      // `if (status === "open") showSchedule` would key on, so this fixture is
      // what makes the assertion able to fail.
      renderPanel([task({ status: 'open', supportedActions: [] })]);

      // Exactly one by design — the status badge; there is no State row since
      // #3763 (see the card's docblock). A count, not a `not.toHaveLength(0)`:
      // `findAllByText` already throws on zero, so that matcher could never
      // fail and would be decoration.
      expect(await screen.findAllByText('Open')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Schedule' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Put on hold' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    });

    it('should render exactly the actions the server declared', async () => {
      renderPanel([task({ supportedActions: ['schedule', 'close'] })]);

      expect(await screen.findByRole('button', { name: 'Schedule' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Put on hold' })).not.toBeInTheDocument();
    });

    it('should still offer an action this build has no copy for', async () => {
      renderPanel([task({ supportedActions: ['split_across_locations'] })]);

      expect(
        await screen.findByRole('button', { name: 'Split across locations' })
      ).toBeInTheDocument();
    });

    it('should offer one Release hold per active hold, since each needs its own id', async () => {
      renderPanel([
        task({
          supportedActions: ['release_hold'],
          activeHolds: [
            { id: 'h1', reason: 'operator', note: null, placedAt: '2026-08-20T10:00:00.000Z' },
            {
              id: 'h2',
              reason: 'stock-shortfall',
              note: null,
              placedAt: '2026-08-20T11:00:00.000Z',
            },
          ],
        }),
      ]);

      expect(
        await screen.findByRole('button', { name: 'Release hold (Held by operator)' })
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Release hold (Stock shortfall)' })
      ).toBeInTheDocument();
      // The label is also the control's ACCESSIBLE NAME, and the card renders
      // the same vocabulary as "Stock shortfall" one line above — one union,
      // one spelling.
      expect(
        screen.queryByRole('button', { name: 'Release hold (stock-shortfall)' })
      ).not.toBeInTheDocument();
    });
  });

  describe('counters are display-only and gate nothing', () => {
    it('should offer an identical control set whatever the counters read', async () => {
      const actions = ['schedule', 'close'];
      const { unmount } = renderPanel([
        task({
          supportedActions: actions,
          lines: [
            {
              id: 'line_1',
              orderLineId: 'ol_orderline_1',
              productVariantId: 'ol_variant_1',
              totalQuantity: 3,
              fulfilledQuantity: 0,
              cancelledQuantity: 0,
            },
          ],
        }),
      ]);
      await screen.findByRole('button', { name: 'Schedule' });
      const atZero = enabledControlNames();
      unmount();
      cleanup();

      renderPanel([
        task({
          supportedActions: actions,
          lines: [
            {
              id: 'line_1',
              orderLineId: 'ol_orderline_1',
              productVariantId: 'ol_variant_1',
              totalQuantity: 3,
              fulfilledQuantity: 3,
              cancelledQuantity: 0,
            },
          ],
        }),
      ]);
      await screen.findByRole('button', { name: 'Schedule' });
      const atFull = enabledControlNames();

      expect(atFull).toEqual(atZero);
    });

    it('should state that the counters may be behind', async () => {
      renderPanel([task({ supportedActions: [] })]);

      expect(await screen.findByText(/can be a little behind/)).toBeInTheDocument();
    });
  });

  describe('the optimistic token', () => {
    it('should send the version it RENDERED with the action', async () => {
      const applyAction = vi.fn().mockResolvedValue(task({ version: 8 }));
      renderPanel([task({ supportedActions: ['schedule'], version: 7 })], { applyAction });

      await userEvent.click(await screen.findByRole('button', { name: 'Schedule' }));

      await waitFor(() => {
        expect(applyAction).toHaveBeenCalledWith(
          'ol_work_1',
          'schedule',
          expect.objectContaining({ expectedVersion: 7 })
        );
      });
    });

    it('should refresh itself after a stale-token 409 rather than asking for a reload', async () => {
      const applyAction = vi.fn().mockRejectedValue(
        new ApiError('stale', 409, {
          code: 'version_conflict',
          expectedVersion: 7,
          currentVersion: 9,
          supportedActions: ['close'],
        })
      );
      const listByOrder = vi.fn().mockResolvedValue({
        works: [task({ supportedActions: ['schedule'], version: 7 })],
        total: 1,
        limit: 50,
        offset: 0,
      });
      renderPanel([], { applyAction, listByOrder });

      await userEvent.click(await screen.findByRole('button', { name: 'Schedule' }));

      // The refetch IS the re-render — one initial read plus one after the 409.
      await waitFor(() => {
        expect(listByOrder).toHaveBeenCalledTimes(2);
      });

      // …and the resulting surface is REFRESHED, not destroyed. A refetch count
      // alone would still pass if the 409 blanked the panel or replaced it with
      // an error state, which is the whole failure this handler exists to
      // avoid: the operator is told to look again, at something still on
      // screen. So assert what the operator ends up with.
      expect(
        await findToastDescription(/Somebody moved this fulfilment task while you were looking at it/)
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Schedule' })).toBeInTheDocument();
      expect(screen.queryByText(/Could not load/)).not.toBeInTheDocument();
      expect(screen.queryByText(/No fulfilment tasks/)).not.toBeInTheDocument();
    });

    it('should also refresh after an action-not-legal 409, which is NOT retried', async () => {
      const applyAction = vi.fn().mockRejectedValue(
        new ApiError('not legal', 409, {
          code: 'action_not_legal',
          action: 'schedule',
          supportedActions: ['close'],
        })
      );
      const listByOrder = vi.fn().mockResolvedValue({
        works: [task({ supportedActions: ['schedule'], version: 7 })],
        total: 1,
        limit: 50,
        offset: 0,
      });
      renderPanel([], { applyAction, listByOrder });

      await userEvent.click(await screen.findByRole('button', { name: 'Schedule' }));

      await waitFor(() => {
        expect(listByOrder).toHaveBeenCalledTimes(2);
      });
      // Never retried: exactly one attempt was made.
      expect(applyAction).toHaveBeenCalledTimes(1);
    });

    it('should NOT refresh after a failure that says nothing about staleness', async () => {
      const applyAction = vi.fn().mockRejectedValue(new ApiError('boom', 500, {}));
      const listByOrder = vi.fn().mockResolvedValue({
        works: [task({ supportedActions: ['schedule'], version: 7 })],
        total: 1,
        limit: 50,
        offset: 0,
      });
      renderPanel([], { applyAction, listByOrder });

      await userEvent.click(await screen.findByRole('button', { name: 'Schedule' }));

      await waitFor(() => {
        expect(applyAction).toHaveBeenCalledTimes(1);
      });
      expect(listByOrder).toHaveBeenCalledTimes(1);
    });
  });

  describe('unknown is never reported as none', () => {
    it('should say the order is not on the bench only on a SETTLED, successful read', async () => {
      renderPanel([]);

      expect(await screen.findByText('This order is not on the pack bench.')).toBeInTheDocument();
    });

    it('should report a failed read as an error with a Retry, never as "no tasks"', async () => {
      const listByOrder = vi.fn().mockRejectedValue(new ApiError('boom', 500, {}));
      renderPanel([], { listByOrder });

      expect(await screen.findByText(/Could not load/)).toBeInTheDocument();
      expect(screen.queryByText(/not on the pack bench/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    });

    it('should say it is loading rather than claiming there are no tasks', () => {
      const listByOrder = vi.fn().mockReturnValue(new Promise(() => {}));
      renderPanel([], { listByOrder });

      expect(screen.getByText(/Loading fulfilment tasks/)).toBeInTheDocument();
      expect(screen.queryByText(/not on the pack bench/)).not.toBeInTheDocument();
    });

    it('should say the order arrived before packing was on when nothing was routed', async () => {
      renderPanel([]);

      expect(await screen.findByText('It arrived before you turned packing on.')).toBeInTheDocument();
      expect(screen.queryByText(/check the order.s shipping address/)).not.toBeInTheDocument();
    });
  });

  // #3505 — with routing switched off the section is noise for an order with no
  // tasks, but an order routed while it WAS on keeps its tasks and actions.
  describe('hideWhenEmpty', () => {
    it('should render no section when the order has no tasks', async () => {
      const { listByOrder } = renderPanel([], { hideWhenEmpty: true });

      await waitFor(() => {
        expect(listByOrder).toHaveBeenCalled();
      });
      await waitFor(() => {
        expect(screen.queryByRole('heading', { name: 'Fulfilment tasks' })).not.toBeInTheDocument();
      });
      expect(screen.queryByText(/No fulfilment tasks/)).not.toBeInTheDocument();
    });

    it('should still render the tasks when the order has historical ones', async () => {
      renderPanel([task()], { hideWhenEmpty: true });

      expect(await screen.findByRole('heading', { name: 'Fulfilment tasks' })).toBeInTheDocument();
    });

    it('should render nothing rather than an error when the read failed', async () => {
      const listByOrder = vi.fn().mockRejectedValue(new ApiError('boom', 500, {}));
      renderPanel([], { listByOrder, hideWhenEmpty: true });

      await waitFor(() => {
        expect(listByOrder).toHaveBeenCalled();
      });
      expect(screen.queryByText(/Could not load/)).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Fulfilment tasks' })).not.toBeInTheDocument();
    });

    it('should render nothing while the read is pending', () => {
      const listByOrder = vi.fn().mockReturnValue(new Promise(() => {}));
      renderPanel([], { listByOrder, hideWhenEmpty: true });

      expect(screen.queryByText(/Loading fulfilment tasks/)).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Fulfilment tasks' })).not.toBeInTheDocument();
    });
  });

  describe('write gating', () => {
    it('should show a viewer the tasks and their holds with NO write control', async () => {
      renderPanel(
        [
          task({
            supportedActions: ['schedule', 'hold'],
            activeHolds: [
              { id: 'h1', reason: 'operator', note: null, placedAt: '2026-08-20T10:00:00.000Z' },
            ],
          }),
        ],
        { user: VIEWER }
      );

      expect(await screen.findByText('On hold - Held by operator')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Schedule' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Put on hold' })).not.toBeInTheDocument();
    });

    it('should show an OPERATOR the write controls — the action route allows them', async () => {
      // Deliberately distinct from `OrderHoldPanel`, whose routes are admin-only.
      // Copying its `useIsAdmin()` conjunction here would hide every fulfilment
      // action from exactly the role the route exists to serve.
      renderPanel([task({ supportedActions: ['schedule'] })], { user: OPERATOR });

      expect(await screen.findByRole('button', { name: 'Schedule' })).toBeInTheDocument();
    });
  });

  describe('a dialog never shows a failure it did not earn', () => {
    it('should not carry a previous action\u2019s failure into a freshly opened form', async () => {
      const applyAction = vi.fn().mockRejectedValue(new ApiError('boom', 500, {}));
      renderPanel(
        [
          task({
            supportedActions: ['hold', 'force_cancel'],
          }),
        ],
        { applyAction }
      );

      // Fail a force-cancel, then dismiss it.
      await userEvent.click(await screen.findByRole('button', { name: 'Force cancel' }));
      const first = await screen.findByRole('dialog');
      await userEvent.click(within(first).getByRole('button', { name: 'Force cancel' }));
      expect(await within(first).findByText(/Could not cancel/)).toBeInTheDocument();
      await userEvent.click(within(first).getByRole('button', { name: 'Cancel' }));

      // Open a DIFFERENT form. It has submitted nothing, so it must claim
      // nothing — one shared mutation object used to leak the failure above.
      await userEvent.click(await screen.findByRole('button', { name: 'Put on hold' }));
      const second = await screen.findByRole('dialog');
      expect(within(second).queryByText(/Could not/)).not.toBeInTheDocument();
    });

    it('should report a form failure in the form, not also as a toast', async () => {
      const applyAction = vi.fn().mockRejectedValue(new ApiError('boom', 500, {}));
      renderPanel([task({ supportedActions: ['hold'] })], { applyAction });

      await userEvent.click(await screen.findByRole('button', { name: 'Put on hold' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Put on hold' }));

      expect(
        await within(dialog).findByText(/Could not put this fulfilment task on hold/)
      ).toBeInTheDocument();
      // The operator is still in the form and the remedy is usually in it, so a
      // toast would be the same news twice (the PlaceOrderHoldDialog rule).
      // Exactly one report of the failure, in the dialog. A toast would be the
      // same news twice while the operator is still in the form and the remedy
      // is usually in it (the `PlaceOrderHoldDialog` rule). Queried against the
      // DOM rather than the a11y tree, since an open modal hides the toast
      // region from the latter and the assertion would pass vacuously.
      expect(screen.getAllByText(/Could not put this fulfilment task on hold/)).toHaveLength(1);
    });
  });

  describe('the hold form', () => {
    it('should send holdReason for hold, and releaseNote (not note) for release_hold', async () => {
      const applyAction = vi.fn().mockResolvedValue(task());
      renderPanel(
        [
          task({
            supportedActions: ['release_hold'],
            activeHolds: [
              { id: 'h1', reason: 'operator', note: null, placedAt: '2026-08-20T10:00:00.000Z' },
            ],
          }),
        ],
        { applyAction }
      );

      await userEvent.click(await screen.findByRole('button', { name: 'Release hold' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.type(within(dialog).getByLabelText(/Note/), 'supplier delivered');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Release hold' }));

      await waitFor(() => {
        expect(applyAction).toHaveBeenCalledWith(
          'ol_work_1',
          'release_hold',
          expect.objectContaining({ holdId: 'h1', releaseNote: 'supplier delivered' })
        );
      });
      // `note` is the field a PLACE records; sending it here would be accepted
      // with a 2xx and silently lose what the operator typed.
      expect(applyAction.mock.calls[0]?.[2]).not.toHaveProperty('note');
    });
  });
});

describe('OrderFulfillmentTasksPanel - send to packing (#4463)', () => {
  it('should route the order and show where it went', async () => {
    const listByOrder = vi
      .fn()
      .mockResolvedValueOnce({ works: [], total: 0, limit: 50, offset: 0 })
      .mockResolvedValue({
        works: [task({ locationName: 'Main warehouse' } as Partial<FulfillmentTask>)],
        total: 1,
        limit: 50,
        offset: 0,
      });
    const sendToPacking = vi
      .fn()
      .mockResolvedValue({ orderId: ORDER_ID, outcome: 'routed', workIds: ['ol_work_1'] });
    renderPanel([], { listByOrder, sendToPacking });

    await userEvent.click(await screen.findByRole('button', { name: 'Send to packing' }));

    expect(sendToPacking).toHaveBeenCalledWith(ORDER_ID, {});
    expect(await screen.findByText(/Sent to packing at Main warehouse\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the pack bench' })).toHaveAttribute('href', '/bench');
  });

  it('should keep the button and say so when the request fails', async () => {
    const sendToPacking = vi.fn().mockRejectedValue(new ApiError('boom', 500, {}));
    renderPanel([], { sendToPacking });

    await userEvent.click(await screen.findByRole('button', { name: 'Send to packing' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not send it. Try again.');
    expect(screen.getByRole('button', { name: 'Send to packing' })).toBeEnabled();
  });

  it('should say the order waits for stock when the plan carries an unfulfillable line', async () => {
    const sendToPacking = vi.fn().mockResolvedValue({
      orderId: ORDER_ID,
      outcome: 'held',
      reason: 'routing-refused',
      detail: 'plan-carries-unfulfillable: no stock',
    });
    renderPanel([], { sendToPacking });

    await userEvent.click(await screen.findByRole('button', { name: 'Send to packing' }));

    expect(await screen.findByText('Waiting for stock')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send to packing' })).not.toBeInTheDocument();
  });

  it('should name why a skipped order was not sent', async () => {
    const sendToPacking = vi.fn().mockResolvedValue({
      orderId: ORDER_ID,
      outcome: 'skipped',
      reason: 'shipped-by-other-system',
    });
    renderPanel([], { sendToPacking });

    await userEvent.click(await screen.findByRole('button', { name: 'Send to packing' }));

    expect(
      await screen.findByText('You do not pack this order here: another system ships it.')
    ).toBeInTheDocument();
  });

  it('should let the operator take over an order the shop already has, after a confirm', async () => {
    const sendToPacking = vi
      .fn()
      .mockResolvedValueOnce({
        orderId: ORDER_ID,
        outcome: 'skipped',
        reason: 'mirrored-before-routing',
      })
      .mockResolvedValueOnce({ orderId: ORDER_ID, outcome: 'routed', workIds: ['w1'] });
    renderPanel([], { sendToPacking });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Send to packing' }));
    expect(
      await screen.findByText('Not sent: this order is already in your shop, so it is packed there.')
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send it anyway' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('do not pack it in the shop');
    await user.click(within(dialog).getByRole('button', { name: 'Send to packing' }));

    await waitFor(() => {
      expect(sendToPacking).toHaveBeenLastCalledWith(ORDER_ID, { takeOverFromShop: true });
    });
    expect(await screen.findByText(/Sent to packing/)).toBeInTheDocument();
  });

  it('should offer the take-over for a skip recorded at ingestion', async () => {
    renderPanel([], {
      routing: { shipped: false, blockReason: null, skipReason: 'mirrored-before-routing' },
    });

    expect(await screen.findByRole('button', { name: 'Send it anyway' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Send to packing' })).not.toBeInTheDocument();
  });

  it('should offer no button for an order that already shipped', async () => {
    renderPanel([], { routing: { shipped: true, blockReason: null, skipReason: null } });

    expect(
      await screen.findByText('This order has already shipped. There is nothing to pack.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send to packing' })).not.toBeInTheDocument();
  });

  it('should offer no button while routing holds the order', async () => {
    renderPanel([], {
      routing: { shipped: false, blockReason: 'routing-no-shipping-address', skipReason: null },
    });

    expect(await screen.findByText(/waiting in OpenLinker for a warehouse/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send to packing' })).not.toBeInTheDocument();
  });

  it('should tell a read-only user who can send it instead of showing the button', async () => {
    renderPanel([], { user: VIEWER });

    expect(
      await screen.findByText('Someone who can edit orders can send it to packing.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send to packing' })).not.toBeInTheDocument();
  });
});
