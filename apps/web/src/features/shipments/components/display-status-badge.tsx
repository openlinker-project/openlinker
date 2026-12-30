/**
 * DisplayStatusBadge (#4661)
 *
 * The status of an order or a parcel, the same on every screen: the word the API
 * decided, and a panel that says what is going on, what to do about it and where.
 * It works nothing out itself.
 *
 * @module apps/web/src/features/shipments/components
 */
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { WordBadge, WordBadgeInfo, type WordBadgeFact } from '@openlinker/ui';

import { usePermission } from '../../../shared/auth/use-permission';
import { formatShortDay } from '../../../shared/format/format-date';
import { useActiveLocale, useMessages } from '../../../shared/i18n';
import type { DisplayParcel, DisplayStatus } from '../api/display-status.types';
import { buildCarrierTrackingUrl } from '../lib/carrier-tracking-url';
import {
  displayStatusGuide,
  displayStatusHref,
  displayStatusQuote,
  showsParcelFacts,
  speaksOnOrderHeader,
} from '../lib/display-status-guide';

export interface DisplayStatusBadgeProps {
  /** Nothing is drawn without one, as after a write that answered no status. */
  status: DisplayStatus | null | undefined;
  parcel?: DisplayParcel | null;
  /** The order the button opens. */
  orderId: string;
  /** Where the order's back link returns to; the orders list by default. */
  from?: 'shipments';
  /** `word`: no panel. `order-header`: a panel only for what the page does not say itself, with no button. */
  variant?: 'full' | 'order-header' | 'word';
  /** Why copying the order to the shop failed. */
  syncError?: string | null;
  /** Badges and actions the panel carries besides the words. */
  extras?: readonly ReactNode[];
  'data-testid'?: string;
}

export function DisplayStatusBadge({
  status,
  parcel,
  orderId,
  from,
  variant = 'full',
  syncError,
  extras = [],
  'data-testid': testId,
}: DisplayStatusBadgeProps): ReactElement | null {
  const copy = useMessages('shipments').displayStatus;
  const canWrite = usePermission('shipments:write');
  const locale = useActiveLocale();
  if (!status) return null;

  const speaks = variant === 'full' || (variant === 'order-header' && speaksOnOrderHeader(status));
  const guide = speaks ? displayStatusGuide(status.reason, copy, canWrite) : null;
  const info =
    guide === null && extras.length === 0 ? undefined : (
      <WordBadgeInfo
        title={guide?.title}
        text={guide?.text}
        quote={
          guide !== null && canWrite
            ? displayStatusQuote(status.reason, copy, parcel?.errorMessage, syncError)
            : null
        }
        facts={guide !== null && parcel && showsParcelFacts(status.reason) ? parcelFacts(parcel) : []}
        extras={extras}
        action={
          guide?.button && variant === 'full' ? (
            <Link className="button button--secondary button--sm" to={displayStatusHref(orderId, guide.tab, from)}>
              {guide.button}
            </Link>
          ) : undefined
        }
      />
    );
  return <WordBadge kind={status.kind} label={copy.kinds[status.kind]} info={info} data-testid={testId} />;

  function parcelFacts(shown: DisplayParcel): WordBadgeFact[] {
    if (!shown.trackingNumber) return [];
    const url = buildCarrierTrackingUrl(shown);
    const facts: WordBadgeFact[] = [];
    if (shown.dispatchedAt) {
      facts.push({ key: 'handed-over', label: copy.facts.handedOver, value: formatShortDay(shown.dispatchedAt, locale) });
    }
    if (shown.deliverBy) {
      facts.push({ key: 'deliver-by', label: copy.facts.deliverBy, value: formatShortDay(shown.deliverBy, locale) });
    }
    facts.push({
      key: 'number',
      label: copy.facts.number,
      value: (
        <>
          <span>{shown.trackingNumber}</span>
          {url ? (
            <a href={url} target="_blank" rel="noreferrer">
              {copy.facts.track}
            </a>
          ) : null}
        </>
      ),
    });
    return facts;
  }
}
