/**
 * Order Sync Panel
 *
 * Orders-tab panel for the order import (#4228): where it started, when the
 * shop was last checked and how the import is doing, and the floor "orders
 * placed from" (#4776). "Check for new orders" runs
 * the check from here; "Get orders from a period…" is a one-off sync, so it takes the operator
 * to Actions -> Trigger sync with the period option chosen, and "Change where syncing starts…"
 * opens the start setting. Presentation only - the read is the existing
 * `use-connection-sync-status-query` (same query key as the queue panel, so no
 * extra request).
 *
 * A missing start date is rendered as an absence, never as a date: a
 * connection that predates start dates, or an adapter with no order feed, has
 * nothing to show. The panel never claims history was imported: it says only
 * where reading started and when the shop was last checked.
 *
 * @module features/connections/components
 */
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactElement,
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { usePlatform } from '../../../shared/plugins';
import { OAuthReauthLink } from './oauth-reauth-banner';
import { useToast } from '../../../shared/ui/toast-provider';
import { useEnqueueSyncJobMutation, useRetryGroupedSyncJobsMutation } from '../../sync-jobs';
import { interpolate, renderRich, useFormat, useMessages } from '../../../shared/i18n';
import { useConnectionSyncStatusQuery } from '../hooks/use-connection-sync-status-query';
import { ErrorState, LoadingState } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useDemoMode } from '../../system';
import { useAdaptersQuery } from '../../adapters';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { Button, CheckIcon, SyncIcon, WarningIcon } from '@openlinker/ui';
import type { Connection, ConnectionStatus, OrderStartStatus } from '../api/connections.types';
import { ORDER_SYNC_START_DEFAULT_MODES } from '../lib/order-sync-start';
import { computeRipple, GUIDED_PRESS_MS, type RippleGeometry } from '../lib/guided-jump';
import { prefersMotion } from '../../../shared/ui/prefers-motion';
import { deriveOrderImportVerdict } from '../lib/order-import-verdict';
import { CREDENTIALS_FOCUS_STATE } from '../lib/credentials-focus';
import { OrderImportHealth } from './order-import-health';
import { OrderSyncRestartDialog } from './order-sync-restart-dialog';
import { OrdersPlacedFromRow } from './orders-placed-from-row';

/** How long the press plays before the operator is taken to the Actions tab. */

/** Statuses in which no import job runs, so no action here could succeed. */
type PausedStatus = Exclude<ConnectionStatus, 'active'>;

interface OrderSyncPanelProps {
  /** `status` defaults to active, so a caller with no status keeps every action available. */
  connection: Pick<Connection, 'id' | 'platformType' | 'adapterKey'> & {
    status?: ConnectionStatus;
  };
}

export function OrderSyncPanel({ connection }: OrderSyncPanelProps): ReactElement {
  const connectionId = connection.id;
  const pausedStatus: PausedStatus | null =
    connection.status === undefined || connection.status === 'active' ? null : connection.status;
  const platform = usePlatform(connection.platformType);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [ripple, setRipple] = useState<RippleGeometry | null>(null);
  const pressTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(pressTimer.current), []);
  const demoMode = useDemoMode();
  const write = useWriteAccess('connections:write', demoMode);
  const sync = useWriteAccess('sync:write', demoMode);
  const navigate = useNavigate();
  const copy = useMessages('connections').orderSyncPanel;
  const format = useFormat();
  const adapters = useAdaptersQuery();
  const adapter =
    adapters.data?.find((a) => a.adapterKey === connection.adapterKey) ??
    adapters.data?.find((a) => a.platformType === connection.platformType && a.isDefault);
  // An adapter that declares no start modes cannot start from a chosen point (it reads
  // its whole history), so a start row and "Get past orders" would promise nothing.
  const hasStartChoice =
    (adapter?.orderSyncStartModes ?? ORDER_SYNC_START_DEFAULT_MODES).length > 0;
  // A period read needs a window read on the adapter: without it only the start can move.
  const canGetPeriod = adapter?.orderWindowImport === true;
  const statusQuery = useConnectionSyncStatusQuery(connectionId);
  const retryJobs = useRetryGroupedSyncJobsMutation();
  const { showToast } = useToast();

  const enqueueCheck = useEnqueueSyncJobMutation();

  // The button compresses and ripples from the pointer first, so the jump to another tab reads
  // as something the click did; the tab underline then travels from this tab to Actions.
  // A second click during the press is ignored. Reduced motion jumps at once.
  function goToPeriodSync(event: MouseEvent<HTMLButtonElement>): void {
    if (pressed || pausedStatus !== null) return;
    const go = (): void => {
      setPressed(false);
      void navigate(`/connections/${connectionId}?tab=actions&sync=orders&scope=range`, {
        state: { guided: true, fromTab: 'orders' },
      });
    };
    if (!prefersMotion()) {
      go();
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    // `detail` is 0 for a keyboard activation, which has no pointer position.
    const point =
      event.detail === 0 ? null : { x: event.clientX - box.left, y: event.clientY - box.top };
    setRipple(computeRipple(box, point));
    setPressed(true);
    pressTimer.current = window.setTimeout(go, GUIDED_PRESS_MS);
  }

  async function checkNow(): Promise<void> {
    try {
      await enqueueCheck.mutateAsync({
        connectionId,
        jobType: 'marketplace.orders.poll',
        payload: { schemaVersion: 1 },
        idempotencyKey: `manual:${connectionId}:marketplace.orders.poll:${crypto.randomUUID()}`,
      });
      showToast({
        tone: 'success',
        title: copy.checkNowStartedTitle,
        description: copy.checkNowStartedMessage,
      });
      void statusQuery.refetch();
    } catch (error) {
      showToast({ tone: 'error', description: describeApiError(error, 'connections') });
    }
  }

  async function retryFailed(): Promise<void> {
    try {
      await retryJobs.mutateAsync({ connectionId, jobType: 'marketplace.order.sync' });
      showToast({ tone: 'success', title: copy.health.failures.retryDone, description: '' });
      await statusQuery.refetch();
    } catch (error) {
      showToast({ tone: 'error', description: describeApiError(error, 'connections') });
    }
  }
  const data = statusQuery.data;
  const startedAt = data?.orderSyncStartedAt ?? null;
  const verdict = deriveOrderImportVerdict(data?.orderImport ?? null, new Date(), data?.status);
  // What to do about the verdict. Failures carry their own fix inside each cause's card.
  const nextStep =
    pausedStatus !== null
      ? copy.paused[pausedStatus].next
      : verdict === 'ok' || verdict === 'failing'
        ? null
        : copy.verdictNext[verdict];
  // A failing import says nothing here: the failures row below carries the count and the way in,
  // so a second, vaguer sentence would only repeat it.
  const verdictText: string | null =
    data === undefined
      ? null
      : pausedStatus !== null
        ? copy.paused[pausedStatus].text
        : verdict === 'failing'
          ? null
          : verdict === 'behind' && !data.orderImport?.lastPolledAt
            ? copy.verdictText.behindQueued
            : interpolate(copy.verdictText[verdict], {
                when: data.orderImport?.lastPolledAt
                  ? format.relativeTime(data.orderImport.lastPolledAt)
                  : '',
              });
  const pausedReason = pausedStatus !== null ? copy.paused[pausedStatus].reason : undefined;
  // One bar says how the import is doing: green only when it is, amber for everything to look at.
  const verdictLabel =
    pausedStatus !== null ? copy.paused[pausedStatus].verdict : copy.verdict[verdict];
  const verdictTone: 'ok' | 'warn' = pausedStatus === null && verdict === 'ok' ? 'ok' : 'warn';
  // The same recovery targets the connection page's re-authentication banner offers.
  const reauthTo =
    platform?.requiresExternalAuthRedirect && platform.setupCard?.to
      ? `${platform.setupCard.to}?reauth=${connectionId}`
      : `/connections/${connectionId}/edit`;

  // The start is stated as the SETTING it is (what was chosen and what that means for
  // older orders), never as activity, and never with a date that is only the time a
  // marker was written.
  function describeStart(start: OrderStartStatus | null, fallbackAt: string | null): string {
    if (start === null) {
      return fallbackAt === null
        ? copy.startText.unknown
        : interpolate(copy.startText.started, { date: format.date(fallbackAt) });
    }
    const order =
      start.order === 'newest-first' ? copy.orderPhrase.newest : copy.orderPhrase.oldest;
    const date = start.from !== null ? format.date(`${start.from}T12:00:00`) : '';
    if (start.pending) {
      const what =
        start.mode === 'now'
          ? copy.startText.whatNow
          : start.mode === 'from'
            ? interpolate(copy.startText.whatFrom, { date, order })
            : interpolate(copy.startText.whatAll, { order });
      return interpolate(copy.startText.pending, { what });
    }
    const when = start.appliedAt === null ? '' : format.date(start.appliedAt);
    if (start.mode === 'now') return interpolate(copy.startText.now, { date: when });
    if (start.mode === 'from') return interpolate(copy.startText.from, { date, order });
    return interpolate(copy.startText.all, { order });
  }

  return (
    <section className="connection-card order-sync-panel">
      <header className="connection-card__head">
        <h3>{copy.title}</h3>
        <div className="order-sync-panel__actions">
          {sync.visible ? (
            <Button
              tone="primary"
              onClick={() => void checkNow()}
              disabled={enqueueCheck.isPending || sync.demoReadOnly || pausedStatus !== null}
              title={pausedReason}
            >
              <SyncIcon size={15} />
              {copy.syncNow}
            </Button>
          ) : null}
          {canGetPeriod && sync.visible ? (
            <Button
              tone="secondary"
              className={pressed ? 'guided-press' : undefined}
              onClick={goToPeriodSync}
              disabled={sync.demoReadOnly || pausedStatus !== null}
              title={pausedReason ?? copy.getPeriodHint}
            >
              {copy.getPeriod}
              {ripple ? (
                <span
                  className="guided-ripple"
                  aria-hidden="true"
                  style={
                    {
                      '--ripple-x': `${ripple.x}px`,
                      '--ripple-y': `${ripple.y}px`,
                      '--ripple-size': `${ripple.diameter}px`,
                    } as CSSProperties
                  }
                  onAnimationEnd={() => setRipple(null)}
                />
              ) : null}
            </Button>
          ) : null}
        </div>
      </header>

      {statusQuery.isLoading ? (
        <LoadingState title={copy.loadingTitle} message={copy.loadingMessage} />
      ) : null}

      {statusQuery.error ? (
        <ErrorState
          title={copy.errorTitle}
          message={describeApiError(statusQuery.error, 'connections')}
          action={
            <button
              type="button"
              className="button button--secondary"
              onClick={() => void statusQuery.refetch()}
            >
              {copy.retry}
            </button>
          }
        />
      ) : null}

      {data ? (
        <p className={`order-verdict order-verdict--${verdictTone}`} role="status">
          {verdictTone === 'ok' ? <CheckIcon size={16} /> : <WarningIcon size={16} />}
          {verdictTone === 'ok' && verdictText !== null ? (
            <span>{verdictText}</span>
          ) : (
            <span>
              {verdictText !== null ? (
                renderRich(
                  copy.verdictLine,
                  { b: (label) => <strong>{label}</strong> },
                  { label: verdictLabel, text: verdictText }
                )
              ) : (
                <strong>{verdictLabel}</strong>
              )}
            </span>
          )}
        </p>
      ) : null}

      {data ? (
        <>
          {nextStep !== null ? (
            <p className="connection-card__hint order-sync-panel__next">
              <strong>{copy.nextLabel}</strong> {nextStep}
              {pausedStatus === 'needs_reauth' ? (
                <>
                  {' '}
                  {platform?.oauthReauth ? (
                    // The same one-click login the connection banner starts (#4569).
                    write.canWrite ? (
                      <OAuthReauthLink connection={connection} label={copy.paused.needs_reauth.link} />
                    ) : null
                  ) : (
                    <Link to={reauthTo} state={CREDENTIALS_FOCUS_STATE}>
                      {copy.paused.needs_reauth.link}
                    </Link>
                  )}
                </>
              ) : null}
            </p>
          ) : null}
          <OrderImportHealth
            orderImport={data.orderImport}
            onRetry={sync.visible && !sync.demoReadOnly ? () => void retryFailed() : undefined}
            retrying={retryJobs.isPending}
            onSyncProducts={
              sync.visible
                ? () => void navigate(`/connections/${connectionId}?tab=actions&sync=products`)
                : undefined
            }
          />
          {hasStartChoice ? (
            <div className="order-sync-panel__start-row">
              <div className="order-sync-panel__start-main">
                <span className="order-sync-panel__start-label">{copy.startLabel}</span>
                <p className="order-sync-panel__start">
                  {describeStart(data.orderStart, startedAt)}
                </p>
              </div>
              {write.visible ? (
                <Button
                  tone="ghost"
                  onClick={() => setDialogOpen(true)}
                  disabled={write.demoReadOnly || pausedStatus !== null}
                  title={pausedReason}
                >
                  {copy.change}
                </Button>
              ) : null}
            </div>
          ) : null}
          <OrdersPlacedFromRow
            connectionId={connectionId}
            placedFrom={data.ordersPlacedFrom ?? null}
            skippedLast7d={data.orderImport?.skippedBeforeStartLast7d ?? null}
            canSeeChange={write.visible}
            changeDisabled={write.demoReadOnly}
          />
        </>
      ) : null}
      <OrderSyncRestartDialog
        connection={connection}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        hasFeedPosition={data?.orderStart != null && !data.orderStart.pending}
      />
    </section>
  );
}
