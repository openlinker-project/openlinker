/**
 * OrderPeek (#4026, reworked #4526)
 *
 * The order summary that replaced the orders list's inline expanded row. It is
 * a `SidePanel`: a side sheet over the dimmed, blurred list on a desktop, a
 * bottom sheet on a phone.
 *
 * #4526 read it with three reviewers and a competitor comparison, and the
 * panel now answers one question first: what happens to this order next.
 * - The title is the recipient, the human handle; the order number, channel and
 *   date are the line under it.
 * - One bench-style card says the next step in a sentence, with the time left
 *   as its badge, and carries the one action that moves the order on. It
 *   replaces the old payment pill, status pill and shipment pill, which each
 *   answered a different question in a different colour.
 * - Plain fact rows follow (recipient, delivery, ship-by, payment, packing,
 *   document), then the items with shipping and the total, then quiet links to
 *   the order page for everything else.
 *
 * ↑ ↓ and J K walk the visible rows without closing; Previous / Next do the
 * same in the footer. The panel stays mounted while the order changes, and the
 * body is keyed on the order so its content swap is visible.
 *
 * @module apps/web/src/features/orders/components
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { FactList, StatusCard, type FactRow } from '@openlinker/ui';
import { PeekPanel } from '../../../shared/ui/peek-panel';
import { formatOrderRef } from './order-identity-cell';
import { interpolate, useMessages } from '../../../shared/i18n';

/** The one next step the card states. */
export interface OrderPeekNextStep {
  icon: ReactNode;
  title: string;
  text?: ReactNode;
  /** The card's single toned badge, e.g. the time left to ship. */
  badge?: ReactNode;
  /** Exceptions that sit beside the step (a hold, a return, an edit). */
  extras?: ReactNode;
}

export interface OrderPeekView {
  internalOrderId: string;
  /** The channel's order number; falls back to the internal id. */
  reference: string;
  /** The recipient's name: the panel's title when known. */
  buyer?: string | null;
  source: ReactNode;
  placed?: ReactNode;
  next: OrderPeekNextStep;
  facts: readonly FactRow[];
  /** The order on its channel, when the source supplied a safe link. */
  channelUrl?: string;
  channelName?: string;
  /** Present only when OpenLinker can generate a label for this order. */
  generateLabelHref?: string;
  /** Shows the Returns link only when the order has one open. */
  hasOpenReturn?: boolean;
  detail: ReactNode;
}

export interface OrderPeekProps {
  view: OrderPeekView | null;
  /** 1-based position among the visible rows. */
  position: number;
  count: number;
  onNavigate: (step: -1 | 1) => void;
  onOpenChange: (open: boolean) => void;
}

/** The quiet "Copy" beside the order number. */
function CopyReference({ value }: { value: string }): ReactElement {
  const COPY = useMessages('orders').peek;
  const common = useMessages('ui').common;
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="peek-panel__copy"
      title={COPY.copyReference}
      onClick={(event) => {
        event.stopPropagation();
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => {
            setCopied(false);
          }, 1500);
        });
      }}
    >
      {copied ? common.copied : common.copy}
    </button>
  );
}

/** Everything the peek leaves out, one click away on the order page. */
function OrderPeekLinks({
  internalOrderId,
  hasOpenReturn,
}: {
  internalOrderId: string;
  hasOpenReturn: boolean;
}): ReactElement {
  const COPY = useMessages('orders').peek;
  const base = `/orders/${internalOrderId}`;
  const links: Array<{ key: string; label: string; to: string }> = [
    { key: 'overview', label: COPY.links.overview, to: base },
    { key: 'shipping', label: COPY.links.shipping, to: `${base}#shipment` },
    { key: 'document', label: COPY.links.document, to: `${base}#invoicing` },
    ...(hasOpenReturn ? [{ key: 'returns', label: COPY.links.returns, to: `${base}?tab=returns` }] : []),
    { key: 'notes', label: COPY.links.notes, to: `${base}?tab=notes` },
    { key: 'history', label: COPY.links.history, to: `${base}?tab=history` },
    { key: 'technical', label: COPY.links.technical, to: `${base}?tab=technical` },
  ];
  return (
    <nav className="peek-more" aria-label={COPY.more}>
      <span className="peek-more__label">{COPY.more}</span>
      <ul className="peek-more__list">
        {links.map((link) => (
          <li key={link.key}>
            <Link className="peek-more__link" to={link.to}>
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function OrderPeek({
  view,
  position,
  count,
  onNavigate,
  onOpenChange,
}: OrderPeekProps): ReactElement {
  const COPY = useMessages('orders').peek;
  const ref = view ? formatOrderRef(view.reference) : '';
  return (
    <PeekPanel
      open={view !== null}
      onOpenChange={onOpenChange}
      position={position}
      count={count}
      onNavigate={onNavigate}
      bodyKey={view?.internalOrderId}
      description={COPY.description}
      title={
        view ? (
          <span className="peek-panel__ref">
            <Link className="peek-panel__title-link" to={`/orders/${view.internalOrderId}`}>
              {view.buyer ?? ref}
              <span className="peek-panel__title-arrow" aria-hidden="true">
                ↗
              </span>
            </Link>
            {view.buyer ? null : <CopyReference value={view.reference} />}
          </span>
        ) : (
          COPY.kicker
        )
      }
      meta={
        view ? (
          <span className="peek-panel__meta">
            {view.buyer ? (
              <span className="order-peek__number">
                <span className="mono-text">{ref}</span>
                <CopyReference value={view.reference} />
              </span>
            ) : null}
            {view.source}
            {view.placed ? <span>{view.placed}</span> : null}
          </span>
        ) : null
      }
    >
      {view ? (
        <>
          <StatusCard
            className="order-peek__next"
            icon={view.next.icon}
            title={view.next.title}
            aside={view.next.badge}
            data-testid="order-peek-next"
          >
            {view.next.text ? <p className="order-peek__next-text">{view.next.text}</p> : null}
            {view.next.extras ? <div className="order-peek__next-extras">{view.next.extras}</div> : null}
            <div className="order-peek__actions">
              {view.generateLabelHref ? (
                <Link className="button button--primary button--sm" to={view.generateLabelHref}>
                  {COPY.generateLabel}
                </Link>
              ) : null}
              <Link className="button button--secondary button--sm" to={`/orders/${view.internalOrderId}`}>
                {COPY.openOrder}
              </Link>
              {view.channelUrl && view.channelName ? (
                <a
                  className="button button--ghost button--sm"
                  href={view.channelUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {interpolate(COPY.viewOn, { channel: view.channelName })} <span aria-hidden="true">↗</span>
                </a>
              ) : null}
            </div>
          </StatusCard>
          <FactList rows={view.facts} />
          {view.detail}
          <OrderPeekLinks internalOrderId={view.internalOrderId} hasOpenReturn={view.hasOpenReturn === true} />
        </>
      ) : null}
    </PeekPanel>
  );
}
