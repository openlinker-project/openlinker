/**
 * Source Order Preview
 *
 * The order as its source reports it, shown before an operator fetches it
 * (#4458): source status, date, buyer, delivery, the first lines, the total,
 * and one sentence saying what the button will do. Nothing here is stored.
 *
 * @module apps/web/src/features/sync-jobs/components
 */
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ProductThumbnail, StatusBadge, type StatusBadgeTone } from '@openlinker/ui';
import { interpolate, useFormat, usePlural, type Messages } from '../../../shared/i18n';
import type { SourceOrderPreview as SourceOrderPreviewData } from '../api/sync.api';
import {
  singleOrderOutcome,
  sourceOrderStatusKind,
  type SourceOrderStatusKind,
} from '../lib/single-order-fetch';

type SingleOrderCopy = Messages['sync-jobs']['triggerSyncDialog']['singleOrder'];

/** Two lines are enough to recognise an order; the rest is a count. */
const SHOWN_LINES = 2;

const STATUS_TONE: Record<SourceOrderStatusKind, StatusBadgeTone> = {
  paid: 'success',
  awaitingPayment: 'warning',
  cancelled: 'neutral',
};

interface SourceOrderPreviewProps {
  preview: SourceOrderPreviewData;
  platformName: string;
  copy: SingleOrderCopy;
  /** In progress: lines and the outcome sentence are left out, the alert above says it. */
  compact?: boolean;
  onOpenOrder?: () => void;
}

export function SourceOrderPreview({
  preview,
  platformName,
  copy,
  compact = false,
  onOpenOrder,
}: SourceOrderPreviewProps): ReactElement {
  const format = useFormat();
  const plural = usePlural();
  const status = sourceOrderStatusKind(preview);
  const shown = compact ? [] : preview.lines.slice(0, SHOWN_LINES);
  const rest = compact ? 0 : preview.lines.length - shown.length;
  const units = preview.lines.reduce((sum, line) => sum + line.quantity, 0);
  const meta = [
    preview.placedAt ? format.dateTime(preview.placedAt) : null,
    preview.buyerName,
    preview.deliveryMethod,
  ].filter((part): part is string => Boolean(part));

  let paymentNote: ReactNode = null;
  if (preview.resolvedFrom === 'payment-reference') {
    paymentNote = (
      <>{interpolate(copy.paymentReference, { order: `${preview.externalOrderId.slice(0, 8)}…` })} </>
    );
  }

  return (
    <div className="source-order-preview" data-testid="source-order-preview">
      <div className="source-order-preview__head">
        <strong>{interpolate(copy.previewTitle, { platform: platformName })}</strong>
        {status ? (
          <StatusBadge tone={STATUS_TONE[status]} withDot compact>
            {copy.status[status]}
          </StatusBadge>
        ) : null}
      </div>
      {meta.length > 0 ? <p className="source-order-preview__meta">{meta.join(' · ')}</p> : null}
      {shown.length > 0 ? (
        <ul className="source-order-preview__lines">
          {shown.map((line, index) => (
            <li key={`${index}-${line.name}`}>
              <ProductThumbnail src={line.imageUrl} name={line.name} size="sm" />
              <span className="source-order-preview__qty">{line.quantity} ×</span>
              <span className="source-order-preview__name" title={line.name}>
                {line.name}
              </span>
              <span className="source-order-preview__num">
                {format.money(line.unitPrice, preview.currency)}
              </span>
            </li>
          ))}
          {rest > 0 ? (
            <li className="source-order-preview__more">{plural(rest, copy.moreLines, { n: rest })}</li>
          ) : null}
        </ul>
      ) : null}
      <p className="source-order-preview__total">
        <span>{plural(units, copy.totalLabel, { n: units })}</span>
        <span className="source-order-preview__num">{format.money(preview.total, preview.currency)}</span>
      </p>
      {compact ? null : (
        <p className="source-order-preview__outcome">
          {paymentNote}
          {copy.outcome[singleOrderOutcome(preview)]}
          {preview.internalOrderId ? (
            <>
              {' '}
              <Link
                className="link"
                to={`/orders/${encodeURIComponent(preview.internalOrderId)}`}
                onClick={onOpenOrder}
              >
                {copy.openOrder}
              </Link>
            </>
          ) : null}
        </p>
      )}
    </div>
  );
}
