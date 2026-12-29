/**
 * Recent refusals (#2729)
 *
 * The orders where an automatic label was NOT bought, split the way the backend
 * splits them: "needs your input" (nothing changes until someone acts) and
 * "retrying automatically" (still on the retry ladder, may clear on its own).
 *
 * States: loading, a failed read, an unreadable response, empty (both buckets
 * empty), and data. An unreadable response is reported as such - never rendered
 * as "no refusals", which would tell the operator their labels are fine.
 *
 * @module apps/web/src/features/auto-dispatch/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';

import { Alert, Button, StatusBadge } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import type { AutoDispatchRefusal } from '../api/auto-dispatch.types';
import { useAutoDispatchRefusalsQuery } from '../hooks/use-auto-dispatch-refusals-query';
import { orderReference } from '../lib/order-reference';

function RefusalRow({ refusal }: { readonly refusal: AutoDispatchRefusal }): ReactElement {
  const copy = useMessages('auto-dispatch').refusals;
  const format = useFormat();
  return (
    <li className="auto-dispatch__row" data-testid="auto-dispatch-refusal">
      <div className="auto-dispatch__row-main">
        <p className="auto-dispatch__row-reason">{copy.codes[refusal.code]}</p>
        <p className="auto-dispatch__row-meta">
          {refusal.orderId !== null
            ? `${interpolate(copy.order, { order: orderReference(refusal.orderNumber, refusal.orderId) })} · `
            : ''}
          {refusal.bucket === 'retrying'
            ? `${interpolate(copy.attempts, { attempt: refusal.attempts, max: refusal.maxAttempts })} · `
            : ''}
          {format.relativeTime(refusal.since)}
        </p>
      </div>
      {refusal.orderId !== null ? (
        <Link
          className="button button--ghost button--sm"
          to={`/orders/${encodeURIComponent(refusal.orderId)}`}
        >
          {copy.openOrder}
        </Link>
      ) : null}
    </li>
  );
}

function Bucket(props: {
  readonly title: string;
  readonly help: string;
  readonly tone: 'warning' | 'info';
  readonly items: readonly AutoDispatchRefusal[];
  readonly testId: string;
}): ReactElement {
  const copy = useMessages('auto-dispatch').refusals;
  const format = useFormat();
  return (
    <div className="auto-dispatch__bucket" data-testid={props.testId}>
      <p className="auto-dispatch__bucket-title">
        <StatusBadge tone={props.tone} compact>
          {format.number(props.items.length)}
        </StatusBadge>{' '}
        {props.title}
      </p>
      <p className="auto-dispatch__help">{props.help}</p>
      {props.items.length === 0 ? (
        <p className="auto-dispatch__help">{copy.emptyBucket}</p>
      ) : (
        <ul className="auto-dispatch__list">
          {props.items.map((refusal) => (
            <RefusalRow key={refusal.jobId} refusal={refusal} />
          ))}
        </ul>
      )}
    </div>
  );
}

export interface AutoDispatchRefusalsProps {
  readonly connectionId: string;
}

export function AutoDispatchRefusals({ connectionId }: AutoDispatchRefusalsProps): ReactElement {
  const messages = useMessages('auto-dispatch');
  const copy = messages.refusals;
  const query = useAutoDispatchRefusalsQuery(connectionId);

  let body: ReactElement;
  if (query.isLoading) {
    body = (
      <p className="auto-dispatch__help" aria-live="polite">
        {messages.section.loading}
      </p>
    );
  } else if (query.error) {
    body = (
      <Alert
        tone="error"
        title={copy.loadFailedTitle}
        action={
          <Button tone="secondary" onClick={() => void query.refetch()}>
            {messages.section.retry}
          </Button>
        }
      >
        {describeApiError(query.error, 'auto-dispatch')}
      </Alert>
    );
  } else if (query.data === null || query.data === undefined) {
    body = (
      <Alert tone="warning" title={copy.loadFailedTitle}>
        {copy.unreadable}
      </Alert>
    );
  } else if (query.data.needsInput.length === 0 && query.data.retrying.length === 0) {
    body = (
      <div data-testid="auto-dispatch-refusals-empty">
        <p className="auto-dispatch__bucket-title">{copy.emptyTitle}</p>
        <p className="auto-dispatch__help">
          {query.data.holder.autoDispatchEnabled ? copy.emptyBody : copy.emptyBodyOff}
        </p>
      </div>
    );
  } else {
    body = (
      <div className="auto-dispatch__buckets">
        <Bucket
          title={copy.needsInput}
          help={copy.needsInputHelp}
          tone="warning"
          items={query.data.needsInput}
          testId="auto-dispatch-needs-input"
        />
        <Bucket
          title={copy.retrying}
          help={copy.retryingHelp}
          tone="info"
          items={query.data.retrying}
          testId="auto-dispatch-retrying"
        />
      </div>
    );
  }

  return (
    <section className="auto-dispatch__block" data-testid="auto-dispatch-refusals">
      <h3 className="auto-dispatch__block-title">{copy.title}</h3>
      <p className="auto-dispatch__help">{copy.help}</p>
      {body}
    </section>
  );
}
