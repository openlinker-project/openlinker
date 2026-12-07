/**
 * ShopPublishTracker
 *
 * Polls a shop-publish record (single) or batch (bulk) until terminal status
 * and renders progress (#1044). Rendered inside the launcher Dialog after
 * the wizard submits.
 *
 *   - **single** (`recordId` + `connectionId`) → `useShopPublishStatusQuery`,
 *     a small stepper (pending → publishing → published/draft). Failed shows
 *     the error code + message; success shows the external product id.
 *   - **bulk** (`batchId`) → `useBulkShopPublishBatchQuery`, batch progress
 *     (succeeded+failed/total, ok/fail progress bar, per-record rows).
 *
 * @module apps/web/src/features/listings/components
 */
import { useClientList } from '../../../shared/hooks/use-client-list';
import { ClientListSearch, ClientListShowMore } from '../../../shared/ui/client-list-controls';
import type { ReactElement } from 'react';
import {
  interpolate,
  useFormat,
  useMessages,
  usePlural,
  type Messages,
  type ResolvedCopy,
} from '../../../shared/i18n';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { Alert } from '../../../shared/ui/alert';
import { Button } from '../../../shared/ui/button';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { useToast } from '../../../shared/ui/toast-provider';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { useDemoMode } from '../../system';
import { StatusBadge, type StatusBadgeTone } from '../../../shared/ui/status-badge';
import { useShopPublishStatusQuery } from '../hooks/use-shop-publish-status-query';
import { useBulkShopPublishBatchQuery } from '../hooks/use-bulk-shop-publish-batch-query';
import { useBulkShopPublishRetryFailedMutation } from '../hooks/use-bulk-shop-publish-retry-failed-mutation';
import type {
  BulkShopPublishBatchStatus,
  ShopPublishStatus,
  ShopPublishStatusResponse,
} from '../api/listings.types';
import { describeApiError } from '../../../shared/api/describe-api-error';

type TrackerCopy = ResolvedCopy<Messages['listings']>['shopPublishTracker'];

interface ShopPublishTrackerProps {
  connectionId: string;
  recordId?: string;
  batchId?: string;
}

function statusTone(status: ShopPublishStatus): StatusBadgeTone {
  switch (status) {
    case 'published':
      return 'success';
    case 'draft':
      return 'neutral';
    case 'failed':
      return 'error';
    default:
      return 'info';
  }
}

function statusLabel(status: ShopPublishStatus, copy: TrackerCopy): string {
  switch (status) {
    case 'published':
      return copy.status.published;
    case 'draft':
      return copy.status.draft;
    case 'failed':
      return copy.status.failed;
    default:
      return copy.status.publishing;
  }
}

/** Batch status label; a value this build does not know is shown as it is. */
function batchStatusLabel(status: string, copy: TrackerCopy): string {
  return Object.prototype.hasOwnProperty.call(copy.batchStatus, status)
    ? copy.batchStatus[status as BulkShopPublishBatchStatus]
    : status;
}

function SingleTracker({
  connectionId,
  recordId,
}: {
  connectionId: string;
  recordId: string;
}): ReactElement {
  const copy = useMessages('listings').shopPublishTracker;
  const query = useShopPublishStatusQuery(connectionId, recordId);

  if (query.isLoading) {
    return (
      <section className="shop-publish-tracker" aria-live="polite">
        <p className="muted-text">{copy.single.loading}</p>
      </section>
    );
  }

  if (query.error || !query.data) {
    return (
      <section className="shop-publish-tracker" aria-live="polite">
        <p className="muted-text">
          {query.error
            ? `${copy.single.loadError} ${describeApiError(query.error, 'listings')}`
            : copy.single.none}
        </p>
      </section>
    );
  }

  const record = query.data;
  const isTerminal = record.status === 'published' || record.status === 'draft';
  const queued = true;
  const publishing = record.status !== 'pending';
  const live = isTerminal;

  return (
    <section
      className={`shop-publish-tracker shop-publish-tracker--${record.status}`}
      aria-live="polite"
    >
      <div className="shop-publish-tracker__header">
        <span className="shop-publish-tracker__title">
          {record.status === 'failed'
            ? copy.single.failedTitle
            : isTerminal
              ? copy.single.publishedTitle
              : copy.single.publishingTitle}
        </span>
        <StatusBadge tone={statusTone(record.status)} withDot pulse={record.status === 'pending'}>
          {statusLabel(record.status, copy)}
        </StatusBadge>
      </div>

      {record.status === 'failed' ? (
        <Alert
          tone="error"
          title={copy.single.failedTitle}
        >
          {record.errors && record.errors.length > 0 ? (
            <>
              {readableError(record.errors[0])}{' '}
              <span className="mono-text muted-text">({record.errors[0].code})</span>
            </>
          ) : (
            copy.single.failedBody
          )}
        </Alert>
      ) : (
        <ol className="shop-publish-stepper">
          <li
            className={`shop-publish-stepper__step${queued ? ' shop-publish-stepper__step--done' : ''}`}
          >
            <span className="shop-publish-stepper__dot" aria-hidden="true" />
            <span className="shop-publish-stepper__label">{copy.steps.queued}</span>
          </li>
          <li
            className={`shop-publish-stepper__step${
              live
                ? ' shop-publish-stepper__step--done'
                : publishing
                  ? ' shop-publish-stepper__step--current'
                  : ''
            }`}
          >
            <span className="shop-publish-stepper__dot" aria-hidden="true" />
            <span className="shop-publish-stepper__label">{copy.steps.publishing}</span>
          </li>
          <li
            className={`shop-publish-stepper__step${live ? ' shop-publish-stepper__step--done' : ''}`}
          >
            <span className="shop-publish-stepper__dot" aria-hidden="true" />
            <span className="shop-publish-stepper__label">
              {record.status === 'draft' ? copy.steps.draft : copy.steps.live}
            </span>
          </li>
        </ol>
      )}

      {isTerminal && record.externalProductId ? (
        <dl className="shop-publish-kv">
          <div className="shop-publish-kv__row">
            <dt>{copy.single.product}</dt>
            <dd className="mono-text">{record.externalProductId}</dd>
          </div>
        </dl>
      ) : null}
    </section>
  );
}

/** The platform's own sentence when it sent one; the bare code is a last resort. */
function readableError(entry: { code: string; message: string }): string {
  return entry.message.trim().length > 0 ? entry.message : entry.code;
}

function recordTone(status: ShopPublishStatusResponse['status']): StatusBadgeTone {
  return statusTone(status);
}

function BulkTracker({ batchId }: { batchId: string }): ReactElement {
  const copy = useMessages('listings').shopPublishTracker;
  const plural = usePlural();
  const format = useFormat();
  const query = useBulkShopPublishBatchQuery(batchId);
  const retryMutation = useBulkShopPublishRetryFailedMutation();
  const { showToast } = useToast();
  const demoMode = useDemoMode();
  const write = useWriteAccess('listings:write', demoMode);
  const recordList = useClientList(query.data?.records ?? [], (r) => `${r.internalVariantId} ${r.externalProductId ?? ''} ${r.status}`, 50);

  if (query.isLoading) {
    return (
      <section className="shop-publish-tracker" aria-live="polite">
        <p className="muted-text">{copy.bulk.loading}</p>
      </section>
    );
  }

  if (query.error || !query.data) {
    return (
      <section className="shop-publish-tracker" aria-live="polite">
        <p className="muted-text">
          {query.error
            ? `${copy.bulk.loadError} ${describeApiError(query.error, 'listings')}`
            : copy.bulk.none}
        </p>
      </section>
    );
  }

  const batch = query.data;
  const done = batch.succeededCount + batch.failedCount;
  const total = batch.totalCount || 1;
  const okPct = (batch.succeededCount / total) * 100;
  const failPct = (batch.failedCount / total) * 100;
  const running = Math.max(0, batch.totalCount - done);

  const batchTone: StatusBadgeTone =
    batch.status === 'completed'
      ? 'success'
      : batch.status === 'failed'
        ? 'error'
        : batch.status === 'partially-failed'
          ? 'warning'
          : 'info';
  const batchLabel = batchStatusLabel(batch.status, copy);

  async function handleRetryFailed(): Promise<void> {
    try {
      const result = await retryMutation.mutateAsync(batchId);
      showToast({
        tone: 'success',
        title: copy.bulk.retryDispatchedTitle,
        description: plural(result.retriedCount, copy.bulk.retryDispatchedDescription),
      });
    } catch (error) {
      showToast({
        tone: 'error',
        title: copy.bulk.retryFailedTitle,
        description: describeApiError(error, 'listings'),
      });
    }
  }

  return (
    <section className="shop-publish-tracker" aria-live="polite">
      <div className="shop-publish-tracker__header">
        <span className="shop-publish-tracker__title">{copy.bulk.title}</span>
        <StatusBadge tone={batchTone} withDot pulse={batch.status === 'running'}>
          {batchLabel}
        </StatusBadge>
      </div>

      <div className="shop-publish-batch">
        <div className="shop-publish-batch__top">
          <div className="shop-publish-batch__count tabular">
            {interpolate(copy.bulk.progress, {
              done: format.number(done),
              total: format.number(batch.totalCount),
            })}
          </div>
          <div className="shop-publish-batch__legend">
            <span>
              <span className="shop-publish-dot shop-publish-dot--ok" aria-hidden="true" />
              {plural(batch.succeededCount, copy.bulk.published)}
            </span>
            <span>
              <span className="shop-publish-dot shop-publish-dot--fail" aria-hidden="true" />
              {plural(batch.failedCount, copy.bulk.failed)}
            </span>
            {running > 0 ? (
              <span>
                <span className="shop-publish-dot shop-publish-dot--run" aria-hidden="true" />
                {plural(running, copy.bulk.running)}
              </span>
            ) : null}
          </div>
        </div>
        <div
          className="shop-publish-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={batch.totalCount}
          aria-valuenow={done}
        >
          <div className="shop-publish-progress__ok" style={{ width: `${okPct}%` }} />
          <div className="shop-publish-progress__fail" style={{ width: `${failPct}%` }} />
        </div>
        {batch.failedCount > 0 && batch.status !== 'running' && write.visible ? (
          <ReadOnlyLock active={write.demoReadOnly} message={demoReadOnlyActionMessage()}>
            <Button
              tone="secondary"
              disabled={retryMutation.isPending || write.demoReadOnly}
              onClick={() => void handleRetryFailed()}
            >
              {retryMutation.isPending ? copy.bulk.retrying : copy.bulk.retryFailed}
            </Button>
          </ReadOnlyLock>
        ) : null}
        <div className="shop-publish-batch__rows">
          <ClientListSearch list={recordList} total={batch.records.length} />
          {recordList.visibleItems.map((record) => (
            <div key={record.id} className="shop-publish-batch__row">
              <span className="mono-text" title={record.internalVariantId}>
                {record.internalVariantId}
                {record.externalProductId ? (
                  <span className="muted-text"> → {record.externalProductId}</span>
                ) : record.status === 'failed' && record.errors && record.errors.length > 0 ? (
                  <span className="muted-text"> {readableError(record.errors[0])}</span>
                ) : null}
                {record.status === 'failed' && record.errors && record.errors.length > 0 ? (
                  <span className="muted-text shop-publish-batch__error-code">
                    {' '}
                    ({record.errors[0].code})
                  </span>
                ) : null}
              </span>
              <StatusBadge
                tone={recordTone(record.status)}
                compact
                withDot
                pulse={record.status === 'pending'}
              >
                {statusLabel(record.status, copy)}
              </StatusBadge>
            </div>
          ))}
          <ClientListShowMore list={recordList} label={interpolate(copy.bulk.showMore, { count: recordList.filtered.length - recordList.visibleCount })} />
        </div>
      </div>
    </section>
  );
}

export function ShopPublishTracker({
  connectionId,
  recordId,
  batchId,
}: ShopPublishTrackerProps): ReactElement {
  if (batchId) {
    return <BulkTracker batchId={batchId} />;
  }
  if (recordId) {
    return <SingleTracker connectionId={connectionId} recordId={recordId} />;
  }
  return <></>;
}
