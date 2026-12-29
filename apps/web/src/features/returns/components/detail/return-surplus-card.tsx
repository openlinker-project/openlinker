/**
 * The surplus a parcel brought (#4624 E3/E5, mockup rma-v2 "Nadwyżka").
 *
 * At receiving, units above what the buyer reported can be set aside for a
 * decision on the return page. This card makes it: count them into the return
 * (they go on stock and the refund grows) or send them back to the buyer. Once
 * sent back, it shows the label the order page created for them.
 *
 * @module apps/web/src/features/returns/components/detail
 */
import { useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Textarea } from '@openlinker/ui';
import { useApiClient } from '../../../../app/api/api-client-provider';
import { describeApiError } from '../../../../shared/api/describe-api-error';
import { formatAmount } from '../../../../shared/format/format-amount';
import { formatDayMonth } from '../../../../shared/format/format-date';
import { interpolate, useMessages } from '../../../../shared/i18n';
import { useToast } from '../../../../shared/ui/toast-provider';
import { useLabelDownload, useOrderShipmentsQuery } from '../../../shipments';
import { useOrderBuyerContactQuery, useReplyToBuyerMutation } from '../../../buyer-messages';
import type { ReturnReceiveView } from '../../api/return-receive.api';
import type { ReturnDetail } from '../../api/returns.types';
import { returnsQueryKeys } from '../../api/returns.query-keys';
import { Choice, Thumb } from '../receive/receive-shared';

const LIVE = new Set(['generated', 'dispatched', 'in_transit', 'delivered']);

export interface ReturnSurplus {
  lineId: string;
  name: string;
  imageUrl: string | null;
  unitPrice: number | null;
  advised: number;
  received: number;
  /** Units parked for a decision, not on stock, not in the refund. */
  held: number;
  reason: 'hold' | 'send_back';
  since: string | null;
}

/** The first line whose parked units still wait for a surplus decision. */
export function findSurplus(
  view: ReturnReceiveView | null,
  detail: ReturnDetail
): ReturnSurplus | null {
  for (const v of view?.lines ?? []) {
    const reason = v.setAsideReason;
    if (reason !== 'hold' && reason !== 'send_back') continue;
    const undisposed = v.quantityReceived - v.quantityRestocked - v.quantityScrapped;
    const held = Math.min(v.quantitySetAside, undisposed);
    if (held <= 0) continue;
    const line = detail.lines.find((l) => l.id === v.id);
    return {
      lineId: v.id,
      name: v.name ?? v.sku ?? '',
      imageUrl: v.imageUrl,
      unitPrice: v.unitPriceGross,
      advised: v.quantityAdvised - held,
      received: v.quantityReceived,
      held,
      reason,
      since: line?.receivedAt ?? null,
    };
  }
  return null;
}

export interface SurplusShipTo {
  name: string;
  address: string;
  phone: string | null;
}

interface Props {
  detail: ReturnDetail;
  surplus: ReturnSurplus;
  channel: string;
  orderNumber: string | null;
  shipTo: SurplusShipTo | null;
  currency: string | null;
  canWrite: boolean;
}

export function ReturnSurplusCard(props: Props): ReactElement {
  return props.surplus.reason === 'hold' ? <HoldCard {...props} /> : <BackCard {...props} />;
}

function useSurplusWrite(): {
  run: (write: () => Promise<unknown>) => void;
  pending: boolean;
} {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const mutation = useMutation({
    mutationFn: (write: () => Promise<unknown>) => write(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: returnsQueryKeys.all }),
    onError: (error) =>
      showToast({ tone: 'error', description: describeApiError(error, 'returns') }),
  });
  return { run: (write) => mutation.mutate(write), pending: mutation.isPending };
}

function HoldCard({
  detail,
  surplus,
  channel,
  orderNumber,
  currency,
  canWrite,
}: Props): ReactElement {
  const copy = useMessages('returns').surplus;
  const api = useApiClient().returnReceive;
  const { showToast } = useToast();
  const [pick, setPick] = useState<'add' | 'back' | null>(null);
  const write = useSurplusWrite();
  const contact = useOrderBuyerContactQuery(detail.internalOrderId ?? '');
  const thread = contact.data?.threads.find((t) => t.kind === 'conversation') ?? null;
  const reply = useReplyToBuyerMutation(thread?.id ?? '', detail.internalOrderId ?? '');
  const [message, setMessage] = useState(() =>
    interpolate(copy.messageDefault, {
      order: orderNumber ?? detail.externalOrderId ?? '',
      received: String(surplus.received),
      advised: String(surplus.advised),
    })
  );
  const price =
    surplus.unitPrice !== null && currency !== null
      ? formatAmount(surplus.unitPrice, currency)
      : null;
  const options = [
    {
      value: 'add' as const,
      label: copy.add,
      hint: price ? interpolate(copy.addHint, { amount: price }) : copy.addHintNoPrice,
    },
    { value: 'back' as const, label: copy.back, hint: copy.backHint },
  ];
  const decide = (): void => {
    if (pick === 'add') {
      write.run(() =>
        api.dispose(detail.id, surplus.lineId, { quantity: surplus.held, disposition: 'restock' })
      );
    } else if (pick === 'back') {
      write.run(() =>
        api.setAside(detail.id, surplus.lineId, {
          quantity: surplus.held,
          reason: 'send_back',
          relabel: true,
        })
      );
    }
  };

  return (
    <section className="rv-card rv-now" aria-labelledby="rv-over-t">
      <header className="rv-now__head">
        <h2 id="rv-over-t">{interpolate(copy.title, { count: String(surplus.held) })}</h2>
        {surplus.since ? (
          <span className="rv-muted rv-small0">
            {interpolate(copy.since, { date: formatDayMonth(surplus.since) })}
          </span>
        ) : null}
      </header>
      <ul className="rv-lines">
        <li>
          <Thumb src={surplus.imageUrl} size={44} />
          <span className="rv-lines__text">
            <b>{surplus.name}</b>
            <small>
              {interpolate(copy.counts, {
                advised: String(surplus.advised),
                received: String(surplus.received),
              })}
            </small>
          </span>
          <span className="rv-lines__amt">{price}</span>
        </li>
      </ul>
      <Choice
        name="surplus"
        label={copy.question}
        hideLegend
        options={options}
        value={pick}
        onChange={setPick}
        disabled={!canWrite}
      />
      {thread !== null && canWrite ? (
        <label className="rv-field">
          <span>{interpolate(copy.messageLabel, { channel })}</span>
          <Textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
        </label>
      ) : null}
      {canWrite ? (
        <footer className="rv-now__foot">
          {thread !== null ? (
            <Button
              tone="ghost"
              disabled={!message.trim() || reply.isPending}
              onClick={() =>
                reply.mutate(
                  { text: message.trim(), files: [] },
                  {
                    onSuccess: () => showToast({ tone: 'success', description: copy.messageSent }),
                    onError: (error) =>
                      showToast({ tone: 'error', description: describeApiError(error, 'returns') }),
                  }
                )
              }
            >
              {copy.sendMessage}
            </Button>
          ) : (
            <span />
          )}
          <div className="rv-actions">
            <Button tone="primary" disabled={!pick || write.pending} onClick={decide}>
              {pick === 'add' ? copy.addAction : pick === 'back' ? copy.backAction : copy.pick}
            </Button>
          </div>
        </footer>
      ) : null}
    </section>
  );
}

function BackCard({ detail, surplus, shipTo, canWrite }: Props): ReactElement {
  const copy = useMessages('returns').surplus;
  const api = useApiClient().returnReceive;
  const navigate = useNavigate();
  const write = useSurplusWrite();
  const download = useLabelDownload();
  const shipments = useOrderShipmentsQuery(detail.internalOrderId ?? '');
  // The label for the surplus is the order's newest outbound one made after the parcel arrived.
  const label =
    (shipments.data?.items ?? [])
      .filter(
        (s) =>
          s.direction !== 'return' &&
          LIVE.has(s.status) &&
          surplus.since !== null &&
          s.createdAt >= surplus.since
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;

  if (label) {
    return (
      <section className="rv-card rv-now rv-now--done">
        <h2>{copy.sentTitle}</h2>
        <p>
          {interpolate(copy.sent, {
            number: label.trackingNumber ?? label.providerShipmentId ?? '',
            date: formatDayMonth(label.createdAt),
          })}
        </p>
        <div className="rv-actions rv-over-acts">
          <Button
            tone="secondary"
            disabled={download.isDownloading}
            onClick={() => void download.download(label.id)}
          >
            {copy.download}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className="rv-card rv-now" aria-labelledby="rv-back-t">
      <header className="rv-now__head">
        <h2 id="rv-back-t">{copy.backTitle}</h2>
        {surplus.since ? (
          <span className="rv-muted rv-small0">
            {interpolate(copy.backSince, { date: formatDayMonth(surplus.since) })}
          </span>
        ) : null}
      </header>
      <ul className="rv-lines">
        <li>
          <Thumb src={surplus.imageUrl} size={44} />
          <span className="rv-lines__text">
            <b>{surplus.name}</b>
            <small>{interpolate(copy.backLine, { count: String(surplus.held) })}</small>
          </span>
          <span className="rv-lines__amt">
            {interpolate(copy.units, { count: String(surplus.held) })}
          </span>
        </li>
      </ul>
      {shipTo ? (
        <dl className="rv-facts rv-over-facts">
          <div>
            <dt>{copy.address}</dt>
            <dd>
              {shipTo.name}, {shipTo.address}
            </dd>
          </div>
          {shipTo.phone ? (
            <div>
              <dt>{copy.phone}</dt>
              <dd>{shipTo.phone}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {canWrite ? (
        <footer className="rv-now__foot rv-now__foot--end">
          <Button
            tone="ghost"
            disabled={write.pending}
            onClick={() =>
              write.run(() =>
                api.setAside(detail.id, surplus.lineId, {
                  quantity: surplus.held,
                  reason: 'hold',
                  relabel: true,
                })
              )
            }
          >
            {copy.change}
          </Button>
          {detail.internalOrderId !== null ? (
            <Button tone="primary" onClick={() => navigate(`/orders/${detail.internalOrderId}`)}>
              {copy.toLabel}
            </Button>
          ) : null}
        </footer>
      ) : null}
    </section>
  );
}
