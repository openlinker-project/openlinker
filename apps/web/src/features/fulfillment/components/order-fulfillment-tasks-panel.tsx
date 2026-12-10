/**
 * Order fulfilment-tasks panel (#2411, `W3a-21`, DESIGN §5.2)
 *
 * The order-detail surface for work-grain holds: the fulfilment tasks covering
 * this order, their counters, their holds, and the actions the SERVER says are
 * legal on each right now.
 *
 * The orders LIST is untouched by design — it renders only the order-grain
 * `activeHoldReason`. Promoting a work-hold rollup to a list signal is open
 * question §12.10 and deliberately not a column: one projection, one derivation
 * input, no second contradictory surface.
 *
 * ## Four states, and "unknown" is never reported as "none"
 *
 * A loading read renders a skeleton line; a FAILED read renders an error with a
 * Retry; a settled, successful read with no tasks says so in a sentence; only
 * then does the list render. Collapsing the first two into the empty state
 * would have this panel telling an operator their order was never routed
 * because a request timed out — a false claim, on the surface whose whole job is
 * explaining why work is stopped.
 *
 * With `hideWhenEmpty` (#3505 — routing is not switched on) the first three
 * states render no section at all; only an order that actually has tasks shows
 * them. The "unknown is never none" rule still holds: nothing is CLAIMED, the
 * section is simply absent.
 *
 * ## The version sent is the version RENDERED
 *
 * `expectedVersion` is read off the task object the button was rendered from,
 * never re-read from the cache at click time. Substituting a fresher value would
 * make `version_conflict` unreachable and hand the last writer the win.
 *
 * @module apps/web/src/features/fulfillment/components
 */
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';

import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@openlinker/ui';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { interpolate, useMessages } from '../../../shared/i18n';
import { useDemoMode } from '../../system';
import { useFulfillmentTaskActionRunner } from '../hooks/use-fulfillment-task-action-runner';
import { useOrderFulfillmentTasksQuery } from '../hooks/use-order-fulfillment-tasks-query';
import { useSendToPackingMutation } from '../hooks/use-send-to-packing-mutation';
import type { SendOrderToPackingResult } from '../../orders';
import { FulfillmentTaskActions } from './fulfillment-task-actions';
import { FulfillmentTaskActionDialog } from './fulfillment-task-action-dialog';
import { FulfillmentTaskCard } from './fulfillment-task-card';

export interface OrderFulfillmentTasksPanelProps {
  internalOrderId: string;
  /**
   * Render nothing unless the order HAS fulfilment tasks (#3505) — for a
   * caller that knows routing is not switched on. Then a loading, failed or
   * empty read is not worth a section: the panel would be explaining a feature
   * the install does not use. An order routed while routing WAS on still shows
   * its tasks (and their actions), because hiding those would be a false
   * "there are none".
   */
  hideWhenEmpty?: boolean;
  /**
   * Set when the order was deliberately not routed because it came from the
   * operator's own shop (`own-shop-order`, #4452). The empty state then says
   * where the order is packed instead of pointing at the shipping address and
   * the location rules, which would send the operator after the wrong cause.
   * One quiet line: the Packing panel above carries the answer and its link.
   */
  ownShopSkip?: OwnShopSkipNotice | null;
  /**
   * What the order record says about its routing (#4463). Decides whether an
   * order with no tasks may be sent to packing from here, and why not.
   */
  routing?: OrderRoutingFacts;
}

/** What the own-shop notice names (#4452). */
export interface OwnShopSkipNotice {
  /** Its name, or `null` while connections are unknown. */
  connectionName: string | null;
  /** Whether that connection is still marked as packed in the shop. */
  stillMarked: boolean;
  /** Where the "packed in the shop" setting is changed. */
  changeHref?: string;
}

/** The order-record facts the send-to-packing action reads (#4463). */
export interface OrderRoutingFacts {
  /** The order already left the warehouse: there is nothing to pack. */
  shipped: boolean;
  /** A persisted fulfilment block: routing holds the order and explains it elsewhere. */
  blockReason: string | null;
  /** A persisted skip reason other than `own-shop-order` (that one has `ownShopSkip`). */
  skipReason: string | null;
}

const NO_ROUTING_FACTS: OrderRoutingFacts = { shipped: false, blockReason: null, skipReason: null };

/** The shop already has the order: sending it needs the operator's explicit take-over. */
const MIRRORED_SKIP = 'mirrored-before-routing';

/** `routing-refused` carrying unfulfillable lines: the order waits for stock. */
function isWaitingForStock(result: SendOrderToPackingResult): boolean {
  return (
    result.outcome === 'held' &&
    result.reason === 'routing-refused' &&
    (result.detail ?? '').startsWith('plan-carries-unfulfillable')
  );
}

export function OrderFulfillmentTasksPanel({
  internalOrderId,
  hideWhenEmpty = false,
  ownShopSkip = null,
  routing = NO_ROUTING_FACTS,
}: OrderFulfillmentTasksPanelProps): ReactElement | null {
  const copy = useMessages('fulfillment').orderFulfillmentTasksPanel;
  const send = copy.sendToPacking;
  const sendToPacking = useSendToPackingMutation();
  // The last answer for THIS order; the panel is keyed per order by its caller.
  const [sent, setSent] = useState<SendOrderToPackingResult | null>(null);
  const [takeOverOpen, setTakeOverOpen] = useState(false);
  const query = useOrderFulfillmentTasksQuery(internalOrderId);
  // The 409 contract, the busy/pending state and the dialog submit all live in
  // the runner (#3257) — this panel was one of the two copies it replaced.
  // `resolveOrderId` keeps the panel's own id as the context field rather than
  // the task's; the two disagreed before the extraction and the field is inert
  // either way (the mutation strips it), so the difference is preserved rather
  // than quietly resolved.
  const actions = useFulfillmentTaskActionRunner({ resolveOrderId: () => internalOrderId });
  const demoMode = useDemoMode();
  // `orders:write` is held by exactly `admin` + `operator`, which is precisely
  // the action route's `@Roles('admin', 'operator')`. Deliberately WITHOUT the
  // `useIsAdmin()` conjunction `OrderHoldPanel` needs — its routes are
  // admin-only and these are not, so ANDing it in would silently hide every
  // fulfilment action from the operators the route exists to serve.
  const write = useWriteAccess('orders:write', demoMode);

  /** No tasks: say why, and offer the action when routing could take the order now. */
  function renderNotOnBench(): ReactElement {
    if (routing.shipped) return <p className="text-muted">{send.shipped}</p>;

    // Routed, and the task read has not caught up yet: say so rather than
    // offering the button again for an order that is already on its way.
    if (sent?.outcome === 'routed' || sent?.outcome === 'already-routed') {
      return (
        <p className="send-to-packing__done" role="status">
          {sent.outcome === 'routed' ? send.routedUnnamed : send.alreadyRouted}{' '}
          <Link className="link" to="/bench">
            {send.openBench}
          </Link>
        </p>
      );
    }

    if (ownShopSkip?.stillMarked) {
      const own = copy.ownShop;
      return (
        <div className="own-shop-skip" data-testid="own-shop-skip-notice">
          <p className="text-muted">
            {ownShopSkip.connectionName
              ? interpolate(own.empty, { connection: ownShopSkip.connectionName })
              : own.emptyUnnamed}
          </p>
          {ownShopSkip.changeHref ? (
            <Link className="link" to={ownShopSkip.changeHref}>
              {send.changeSetting}
            </Link>
          ) : null}
        </div>
      );
    }

    if (routing.blockReason !== null && sent === null) {
      return <p className="text-muted">{send.waitingForRouting}</p>;
    }
    if (routing.skipReason !== null && sent === null) {
      const skipCopy = send.skip as Record<string, string | undefined>;
      const text = <p className="text-muted">{skipCopy[routing.skipReason] ?? copy.empty}</p>;
      return routing.skipReason === MIRRORED_SKIP ? (
        <div className="send-to-packing">
          {text}
          {renderTakeOver()}
        </div>
      ) : (
        text
      );
    }

    const reason = ownShopSkip
      ? ownShopSkip.connectionName
        ? interpolate(send.arrivedWhileShopPacked, { connection: ownShopSkip.connectionName })
        : send.arrivedWhileShopPackedUnnamed
      : send.arrivedBeforePacking;

    return (
      <div className="send-to-packing">
        <p>{send.notOnBench}</p>
        <p className="text-muted">{reason}</p>
        {sent !== null ? (
          renderSentOutcome(sent)
        ) : write.visible ? (
          <div className="send-to-packing__action">
            <Button
              tone="secondary"
              disabled={write.demoReadOnly || sendToPacking.isPending}
              aria-busy={sendToPacking.isPending || undefined}
              onClick={() => {
                sendToPacking.mutate({ internalOrderId }, { onSuccess: setSent });
              }}
            >
              {sendToPacking.isPending ? send.pending : send.action}
            </Button>
            {/* One line for the hint, the wait and the error, so the card never jumps. */}
            <p
              className={
                sendToPacking.isError
                  ? 'send-to-packing__msg send-to-packing__msg--error'
                  : 'send-to-packing__msg text-muted'
              }
              role={sendToPacking.isError ? 'alert' : 'status'}
            >
              {sendToPacking.isPending
                ? send.choosing
                : sendToPacking.isError
                  ? send.failed
                  : send.hint}
            </p>
          </div>
        ) : (
          <p className="text-muted">{send.readOnly}</p>
        )}
      </div>
    );
  }

  /** An answer that created no task: held, skipped or refused, said in place. */
  function renderSentOutcome(result: SendOrderToPackingResult): ReactElement {
    if (isWaitingForStock(result)) {
      return (
        <Alert tone="warning" title={send.waitingForStockTitle}>
          {send.waitingForStock}
        </Alert>
      );
    }
    const byReason = (table: Record<string, string | undefined>): string =>
      (result.reason ? table[result.reason] : undefined) ?? send.failed;
    const text =
      result.outcome === 'held'
        ? send.held
        : result.outcome === 'skipped'
          ? byReason(send.skip as Record<string, string | undefined>)
          : result.outcome === 'refused'
            ? byReason(send.refused as Record<string, string | undefined>)
            : send.failed;
    return (
      <>
        <p className="text-muted" role="status">
          {text}
        </p>
        {result.outcome === 'skipped' && result.reason === MIRRORED_SKIP ? renderTakeOver() : null}
      </>
    );
  }

  /**
   * The shop already has this order. Sending it anyway is the operator's call,
   * made in a confirm that says what they take on: not packing it in the shop.
   */
  function renderTakeOver(): ReactElement | null {
    if (!write.visible) return null;
    return (
      <>
        <div className="send-to-packing__action">
          <Button
            tone="secondary"
            disabled={write.demoReadOnly || sendToPacking.isPending}
            onClick={() => {
              setTakeOverOpen(true);
            }}
          >
            {send.takeOver}
          </Button>
        </div>
        <Dialog open={takeOverOpen} onOpenChange={setTakeOverOpen}>
          <DialogContent className="order-hold-dialog">
            <DialogTitle>{send.takeOverTitle}</DialogTitle>
            <DialogDescription>{send.takeOverBody}</DialogDescription>
            {sendToPacking.isError ? (
              <p className="send-to-packing__msg send-to-packing__msg--error" role="alert">
                {send.failed}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                tone="secondary"
                onClick={() => {
                  setTakeOverOpen(false);
                }}
              >
                {send.takeOverCancel}
              </Button>
              <Button
                tone="primary"
                disabled={sendToPacking.isPending}
                aria-busy={sendToPacking.isPending || undefined}
                onClick={() => {
                  sendToPacking.mutate(
                    { internalOrderId, takeOverFromShop: true },
                    {
                      onSuccess: (result) => {
                        setSent(result);
                        setTakeOverOpen(false);
                      },
                    }
                  );
                }}
              >
                {sendToPacking.isPending ? send.pending : send.takeOverConfirm}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  const body = ((): ReactElement => {
    if (!internalOrderId) {
      // The query is `enabled: Boolean(orderId)`, so with no id it never
      // leaves `isPending` and would report "Loading…" for ever — a fourth
      // state ("never asked") wearing the first one's clothes. Unreachable
      // from the order-detail page, and stated rather than left as a trap.
      return <p className="text-muted">{copy.noOrder}</p>;
    }
    if (query.isPending) {
      return <p className="text-muted">{copy.loading}</p>;
    }
    if (query.isError) {
      // NEVER the empty state: a read that failed says nothing about whether
      // this order has fulfilment tasks.
      return (
        <Alert
          tone="error"
          action={
            <Button
              tone="secondary"
              className="button--sm"
              onClick={() => {
                void query.refetch();
              }}
            >
              {copy.retry}
            </Button>
          }
        >
          {copy.loadFailed}
        </Alert>
      );
    }

    const tasks = query.data?.works ?? [];
    if (tasks.length === 0) {
      return renderNotOnBench();
    }

    const location =
      (sent?.outcome === 'routed' ? sent.locationNames?.join(', ') : undefined) ||
      (tasks[0]?.locationName ?? null);
    return (
      <>
        {sent?.outcome === 'routed' || sent?.outcome === 'already-routed' ? (
          <p className="send-to-packing__done" role="status">
            {sent.outcome === 'already-routed'
              ? send.alreadyRouted
              : location
                ? interpolate(send.routed, { location })
                : send.routedUnnamed}{' '}
            <Link className="link" to="/bench">
              {send.openBench}
            </Link>
          </p>
        ) : null}
        <ul className="fulfilment-task-list">
          {tasks.map((task) => (
            <FulfillmentTaskCard
              key={task.id}
              task={task}
              actions={
                <FulfillmentTaskActions
                  task={task}
                  visible={write.visible}
                  readOnly={write.demoReadOnly}
                  busy={actions.busyTaskId === task.id}
                  onInvoke={(action) => {
                    actions.run(task, action, {});
                  }}
                  onHold={() => {
                    actions.openForm({ mode: 'hold', task });
                  }}
                  onReleaseHold={(hold) => {
                    actions.openForm({ mode: 'release_hold', task, hold });
                  }}
                  onForceCancel={() => {
                    actions.openForm({ mode: 'force_cancel', task });
                  }}
                />
              }
            />
          ))}
        </ul>
        {query.data && query.data.total > tasks.length ? (
          <p className="text-muted">
            {interpolate(copy.showing, { shown: tasks.length, total: query.data.total })}
          </p>
        ) : null}
      </>
    );
  })();

  // Decided after every hook above has run, so toggling the prop never changes
  // the hook order.
  const hasTasks = (query.data?.works.length ?? 0) > 0;
  if (hideWhenEmpty && (query.isPending || query.isError || !hasTasks)) {
    return null;
  }

  return (
    <section className="detail-section" id="fulfilment-tasks" tabIndex={-1}>
      <h3 className="detail-section__title">{copy.title}</h3>
      {body}

      {actions.pendingForm ? (
        <FulfillmentTaskActionDialog
          // Remount per (task, mode, hold) so a draft never carries across.
          key={`${actions.pendingForm.task.id}:${actions.pendingForm.mode}:${actions.pendingForm.hold?.id ?? ''}`}
          open
          mode={actions.pendingForm.mode}
          holdId={actions.pendingForm.hold?.id}
          submitting={actions.busyTaskId === actions.pendingForm.task.id}
          error={actions.pendingForm.error ?? null}
          onOpenChange={(open) => {
            if (!open) actions.closeForm();
          }}
          onSubmit={actions.submitForm}
        />
      ) : null}
    </section>
  );
}
