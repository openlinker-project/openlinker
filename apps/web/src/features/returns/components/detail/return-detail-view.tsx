/**
 * The return page (#4624, mockup rma-v2 "Zwrot"): one card says what to do
 * now, the aside says how far the return got.
 *
 * The card is chosen by {@link deriveReturnNowCard}; every figure on it comes
 * from the server (prices from the order, delivery from the invoice proposal),
 * never computed from a guess. The older operator panels (line table, manual
 * refund, correction review, history) stay reachable behind "Szczegóły i
 * historia" so nothing the page could do before is lost.
 *
 * @module apps/web/src/features/returns/components/detail
 */
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, ConfirmDialog, Input, SegmentedControl, Switch } from '@openlinker/ui';
import { useToast } from '../../../../shared/ui/toast-provider';
import { formatAmount } from '../../../../shared/format/format-amount';
import { formatDayMonth } from '../../../../shared/format/format-date';
import { useOrderRefundsQuery } from '../../../orders';
import {
  getBcp47Locale,
  interpolate,
  useFormat,
  useLocale,
  useMessages,
  usePlural,
} from '../../../../shared/i18n';
import { describeApiError } from '../../../../shared/api/describe-api-error';
import { ApiError } from '../../../../shared/api/api-error';
import type { ReturnReceiveView } from '../../api/return-receive.api';
import type {
  ReturnCorrectionProposalResult,
  ReturnDetail,
  ReturnLine,
} from '../../api/returns.types';
import { useSettleReturn } from '../../hooks/use-settle-return';
import {
  useCreateExchangeMutation,
  useResolveExchangeMutation,
  type ResolveExchangeInput,
} from '../../hooks/use-exchange-mutations';
import { deriveReturnNowCard } from '../../lib/return-now-card';
import { daysLeft } from '../../lib/return-list-row';
import { Thumb } from '../receive/receive-shared';
import { ReturnRefundPaymentNotice } from '../return-refund-payment-notice';
import { ReturnComplaintCard } from './return-complaint-card';
import { ReturnPhotosCard } from './return-photos-card';
import { ReturnMessagesCard } from './return-messages-card';
import { ReturnLabelBlock } from './return-label-block';
import { ReturnSwapPicker, type SwapItem } from './return-swap-picker';
import { useConnectionsQuery } from '../../../connections';
import { Select } from '@openlinker/ui';
import {
  findSurplus,
  ReturnSurplusCard,
  type ReturnSurplus,
  type SurplusShipTo,
} from './return-surplus-card';

export interface ReturnDetailOrderFacts {
  number: string | null;
  total: number | null;
  /** Refunds already recorded on the order, every return included; null while unknown. */
  refunded: number | null;
  currency: string | null;
  itemCount: number | null;
  /** Shipping the buyer paid, gross. */
  shipping: number | null;
  company: { name: string; taxId: string } | null;
}

export interface ReturnDetailCorrectionFacts {
  /** Document number and date of the correction issued for this order, if any. */
  number: string | null;
  issuedAt: string | null;
  emailedAt: string | null;
}

interface Props {
  detail: ReturnDetail;
  view: ReturnReceiveView | null;
  proposal: ReturnCorrectionProposalResult | null;
  order: ReturnDetailOrderFacts | null;
  correction: ReturnDetailCorrectionFacts | null;
  /** The channel will send the money itself (connection opted in). */
  refundsThroughChannel: boolean;
  /** The channel pays the buyer as soon as it gets a complaint decision with money. */
  decisionPaysBuyer?: boolean;
  canWrite: boolean;
  onOpenDetails: () => void;
  /** Opens the refusal; the argument names the return under the dialog title. */
  onDecline: (summary: string) => void;
  onApprove: () => void;
  onOtherResolution: (summary: string) => void;
  /** Set by the view itself: "{title}, {channel}", the line a dialog opens with. */
  summary?: string;
  /** Set by the view itself: units parked at receiving for a surplus decision. */
  surplus?: ReturnSurplus | null;
  /** Where a surplus goes back to, from the order. */
  shipTo?: SurplusShipTo | null;
}

type Step = { label: string; meta: string; state: 'done' | 'now' | 'next' };

export function ReturnDetailView(props: Props): ReactElement {
  const { detail, view, order } = props;
  const copy = useMessages('returns').page2;
  const complaintCopy = useMessages('returns').complaint;
  const card = deriveReturnNowCard(detail);
  const channel = view?.channelName ?? copy.channelUnknown;
  const number = view?.displayNumber ?? detail.externalReturnId ?? detail.id;
  const isComplaint = detail.kind === 'complaint';
  // The buyer escalated: the channel's own status word says so, the same test
  // the list's "W sporze" tab uses (#4624 E4).
  const inDispute = /DISPUT/i.test(detail.rawStatus ?? '');
  const surplus = isComplaint || inDispute ? null : findSurplus(view, detail);
  const title = interpolate(
    isComplaint ? copy.titleComplaint : card === 'request' ? copy.titleRequest : copy.title,
    { number }
  );

  return (
    <div className="rv">
      <header className="rv-head">
        <div className="rv-head__text">
          <Link className="rv-back" to="/returns">
            {copy.back}
          </Link>
          <h1>{title}</h1>
          <p>
            {view?.buyerName ?? copy.buyerUnknown},{' '}
            {detail.internalOrderId !== null ? (
              <>
                {copy.subOrder}{' '}
                <Link className="rv-link" to={`/orders/${detail.internalOrderId}`}>
                  #{order?.number ?? detail.externalOrderId ?? ''}
                </Link>
              </>
            ) : (
              copy.subNoOrder
            )}{' '}
            {interpolate(copy.subFrom, { channel })}
          </p>
        </div>
      </header>
      <div className="rv-page">
        <div className="rv-page__main">
          {detail.exchange != null && detail.exchange.externalOrderId === null ? (
            <ExchangeDoubtNotice
              returnId={detail.id}
              requestedAt={detail.exchange.requestedAt}
              canWrite={props.canWrite}
            />
          ) : null}
          <ReturnRefundPaymentNotice detail={detail} channel={channel} canWrite={props.canWrite} />
          {inDispute && detail.internalOrderId !== null ? (
            <ReturnMessagesCard
              variant="dispute"
              internalOrderId={detail.internalOrderId}
              externalReturnId={detail.externalReturnId}
              channel={channel}
              canWrite={props.canWrite}
            />
          ) : isComplaint ? (
            <ReturnComplaintCard
              detail={detail}
              view={view}
              channel={channel}
              currency={order?.currency ?? detail.orderCurrency ?? null}
              canWrite={props.canWrite}
              decisionPaysBuyer={props.decisionPaysBuyer}
            />
          ) : (
            <>
              {surplus !== null ? (
                <ReturnSurplusCard
                  detail={detail}
                  surplus={surplus}
                  channel={channel}
                  orderNumber={order?.number ?? null}
                  shipTo={props.shipTo ?? null}
                  currency={order?.currency ?? detail.orderCurrency ?? null}
                  canWrite={props.canWrite}
                />
              ) : null}
              <NowCard
                {...props}
                surplus={surplus}
                summary={`${title}, ${channel}`}
                card={card}
                channel={channel}
              />
            </>
          )}
          {!isComplaint && (view?.reasonLabel || view?.buyerComment) ? (
            <section className="rv-card rv-sec">
              <h2>{copy.reason.title}</h2>
              {view.reasonLabel ? (
                <p className="rv-reason">
                  <span className="rv-kind">{view.reasonLabel}</span>
                  {view.openedAt ? (
                    <span className="rv-muted">{formatDayMonth(view.openedAt)}</span>
                  ) : null}
                </p>
              ) : null}
              {view.buyerComment ? (
                <blockquote className="rv-quote">
                  {interpolate(copy.reason.quote, { text: view.buyerComment })}
                </blockquote>
              ) : null}
            </section>
          ) : null}
          {/* The buyer's messages sit with the return, not in the margin: they are read and answered here. */}
          {detail.internalOrderId !== null && !inDispute ? (
            <ReturnMessagesCard
              internalOrderId={detail.internalOrderId}
              externalReturnId={detail.externalReturnId}
              channel={channel}
              canWrite={props.canWrite}
            />
          ) : null}
          <ReturnPhotosCard returnId={detail.id} />
        </div>
        <aside className="rv-page__aside">
          <section className="rv-card rv-side">
            <h2>{copy.steps.title}</h2>
            <Steps
              items={
                isComplaint
                  ? buildComplaintSteps(props, channel, copy, complaintCopy)
                  : buildSteps({ ...props, surplus }, card, channel, copy, inDispute)
              }
            />
            <button type="button" className="rv-link rv-link--quiet" onClick={props.onOpenDetails}>
              {copy.steps.details}
            </button>
          </section>
          {order !== null && detail.internalOrderId !== null ? (
            <section className="rv-card rv-side">
              <h2>
                {copy.order.title}{' '}
                <Link className="rv-link" to={`/orders/${detail.internalOrderId}`}>
                  #{order.number ?? detail.externalOrderId ?? ''}
                </Link>
              </h2>
              <dl className="rv-facts">
                {order.total !== null && order.currency !== null ? (
                  <div>
                    <dt>{copy.order.value}</dt>
                    <dd>{formatAmount(order.total, order.currency)}</dd>
                  </div>
                ) : null}
                {order.itemCount !== null ? (
                  <div>
                    <dt>{copy.order.items}</dt>
                    <dd>{order.itemCount}</dd>
                  </div>
                ) : null}
                {view?.waybill ? (
                  <div>
                    <dt>{copy.order.waybill}</dt>
                    <dd>
                      <span className="rv-mono">{view.waybill}</span>
                    </dd>
                  </div>
                ) : null}
              </dl>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

/** Mirrors `EXCHANGE_CREATE_SETTLE_MS` in core's ReturnExchangeService: the longest an order create may run. */
const EXCHANGE_CREATE_SETTLE_MS = 10 * 60_000;

/**
 * An exchange whose shop answer was lost (#4624 E5). Refunds and a second
 * exchange stay blocked until the operator says what the shop has: the order
 * it found, or that none was made.
 */
function ExchangeDoubtNotice({
  returnId,
  requestedAt,
  canWrite,
}: {
  returnId: string;
  requestedAt: string;
  canWrite: boolean;
}): ReactElement {
  const copy = useMessages('returns').page2.exchangeDoubt;
  const format = useFormat();
  // While the shop may still be creating the order, "not created" could free a
  // claim under a running create; the server refuses it in the same window.
  const releasableAt = new Date(requestedAt).getTime() + EXCHANGE_CREATE_SETTLE_MS;
  const [settling, setSettling] = useState(() => Date.now() < releasableAt);
  useEffect(() => {
    const wait = releasableAt - Date.now();
    if (wait <= 0) {
      setSettling(false);
      return undefined;
    }
    setSettling(true);
    const timer = window.setTimeout(() => setSettling(false), wait);
    return () => window.clearTimeout(timer);
  }, [releasableAt]);
  const { showToast } = useToast();
  const resolve = useResolveExchangeMutation(returnId);
  const [orderId, setOrderId] = useState('');
  // Releasing lets the next exchange create a new order, so it waits for a confirm.
  const [releaseOpen, setReleaseOpen] = useState(false);
  const send = (input: ResolveExchangeInput): void =>
    resolve.mutate(input, {
      onSettled: () => setReleaseOpen(false),
      onSuccess: (made) =>
        showToast({
          tone: 'success',
          description:
            made.externalOrderId === null
              ? copy.released
              : interpolate(copy.recorded, { number: made.externalOrderId }),
        }),
      onError: (error) =>
        showToast({ tone: 'error', description: describeApiError(error, 'returns') }),
    });
  return (
    <section className="rv-card rv-sec" aria-labelledby="rv-exchange-doubt">
      <h2 id="rv-exchange-doubt">{copy.title}</h2>
      <p className="rv-flag">{copy.body}</p>
      {canWrite ? (
        <div className="rv-actions">
          <label className="rv-field">
            <span>{copy.orderLabel}</span>
            <Input value={orderId} onChange={(e) => setOrderId(e.target.value)} />
          </label>
          <Button
            tone="primary"
            disabled={orderId.trim() === '' || resolve.isPending}
            onClick={() => send({ externalOrderId: orderId.trim() })}
          >
            {copy.record}
          </Button>
          {settling ? null : (
            <Button tone="ghost" disabled={resolve.isPending} onClick={() => setReleaseOpen(true)}>
              {copy.notCreated}
            </Button>
          )}
        </div>
      ) : null}
      {canWrite && settling ? (
        <p className="rv-hint">
          {interpolate(copy.settling, { time: format.time(new Date(releasableAt).toISOString()) })}
        </p>
      ) : null}
      <ConfirmDialog
        open={releaseOpen}
        onOpenChange={setReleaseOpen}
        title={copy.releaseTitle}
        description={copy.releaseBody}
        confirmLabel={copy.releaseConfirm}
        tone="danger"
        initialFocus="cancel"
        isConfirming={resolve.isPending}
        onConfirm={() => send({ notCreated: true })}
      />
    </section>
  );
}

/** What OpenLinker told the channel and the buyer when it refused the return. */
function DeclineNote({ decline }: { decline: NonNullable<ReturnDetail['decline']> }): ReactElement {
  const copy = useMessages('returns').page2.declined;
  const reasons: Readonly<Record<string, string>> = useMessages('returns').detail.decline.reasons;
  const reason = decline.reason !== null ? reasons[decline.reason] ?? decline.reason : null;
  return (
    <div className="rv-decline-note">
      {reason !== null ? <p>{interpolate(copy.reason, { reason })}</p> : null}
      {decline.comment !== null ? (
        <figure className="rv-decline-note__message">
          <figcaption className="rv-muted">{copy.message}</figcaption>
          <blockquote className="rv-quote">{decline.comment}</blockquote>
        </figure>
      ) : null}
    </div>
  );
}

function NowCard(
  props: Props & { card: ReturnType<typeof deriveReturnNowCard>; channel: string }
): ReactElement {
  const { detail, card, channel } = props;
  const copy = useMessages('returns').page2;
  const navigate = useNavigate();
  const opened = detail.openedAt ?? detail.createdAt;

  if (card === 'settle') return <SettleCard {...props} />;
  if (card === 'closed') return <ClosedCard {...props} />;
  if (card === 'cancelled' || card === 'declined') {
    const at = (card === 'cancelled' ? detail.sourceCancelledAt : detail.declinedAt) ?? opened;
    return (
      <section className="rv-card rv-now rv-now--done">
        <h2>
          {card === 'cancelled'
            ? interpolate(copy.cancelled.title, { channel })
            : copy.declined.title}
        </h2>
        <p>
          {interpolate(card === 'cancelled' ? copy.cancelled.body : copy.declined.body, {
            date: formatDayMonth(at),
          })}
        </p>
        {card === 'declined' && detail.decline ? <DeclineNote decline={detail.decline} /> : null}
        <LineList {...props} />
        <div className="rv-actions rv-over-acts">
          <Button tone="secondary" onClick={() => navigate('/returns')}>
            {copy.cancelled.back}
          </Button>
        </div>
      </section>
    );
  }
  const head = (titleText: string, side: ReactNode): ReactElement => (
    <header className="rv-now__head">
      <h2>{titleText}</h2>
      {side}
    </header>
  );
  if (card === 'request') {
    return (
      <section className="rv-card rv-now">
        {head(
          copy.request.title,
          <span className="rv-muted rv-small0">
            {interpolate(copy.request.reported, { date: formatDayMonth(opened) })}
          </span>
        )}
        <p className="rv-after-line rv-after-line--plain">{copy.request.body}</p>
        <LineList {...props} />
        {props.canWrite ? (
          <footer className="rv-now__foot rv-now__foot--end">
            <Button tone="ghost" onClick={() => props.onDecline(props.summary ?? '')}>
              {copy.request.reject}
            </Button>
            <Button tone="primary" onClick={props.onApprove}>
              {copy.request.accept}
            </Button>
          </footer>
        ) : null}
      </section>
    );
  }
  if (card === 'channel-refunded') {
    const refund = detail.refunds[0];
    return (
      <section className="rv-card rv-now">
        {head(
          interpolate(copy.channelRefunded.title, { channel }),
          refund ? (
            <span className="rv-muted rv-small0">{formatDayMonth(refund.recordedAt)}</span>
          ) : null
        )}
        <LineList {...props} />
        <p className="rv-hint">{copy.channelRefunded.left}</p>
        <footer className="rv-now__foot rv-now__foot--end">
          <Button tone="primary" onClick={props.onOpenDetails}>
            {copy.channelRefunded.review}
          </Button>
        </footer>
      </section>
    );
  }
  return (
    <section className="rv-card rv-now">
      {head(copy.awaiting.title, null)}
      <p className="rv-after-line rv-after-line--plain">{copy.awaiting.body}</p>
      <LineList {...props} />
      {detail.internalOrderId !== null ? (
        <ReturnLabelBlock
          returnId={detail.id}
          orderId={detail.internalOrderId}
          canWrite={props.canWrite}
        />
      ) : null}
      {props.canWrite ? (
        <footer className="rv-now__foot rv-now__foot--end">
          <Button
            tone="primary"
            onClick={() => navigate(`/returns/receive?return=${encodeURIComponent(detail.id)}`)}
          >
            {copy.awaiting.receive}
          </Button>
        </footer>
      ) : null}
    </section>
  );
}

/** Days the shop has to refund once the parcel arrived; the list's deadline uses the same. */
const REFUND_DAYS = 14;

/** The unit an amount is typed in, as the active language writes it for this currency. */
const currencySymbol = (tag: string, currency: string): string =>
  new Intl.NumberFormat(tag, { style: 'currency', currency })
    .formatToParts(0)
    .find((p) => p.type === 'currency')?.value ?? currency;

/** The active language's decimal mark, so a typed amount parses the way it was shown. */
const decimalMark = (tag: string): string =>
  new Intl.NumberFormat(tag).formatToParts(1.5).find((p) => p.type === 'decimal')?.value ?? '.';

function SettleCard(props: Props & { channel: string }): ReactElement {
  const { detail, view, order, proposal, channel } = props;
  const quiet = (props.surplus?.reason ?? null) === 'hold';
  const copy = useMessages('returns').page2;
  const listCopy = useMessages('returns').rmaList;
  const moneyCopy = useMessages('returns').money.panel;
  const plural = usePlural();
  const { locale } = useLocale();
  const format = useFormat();
  const tag = getBcp47Locale(locale);
  const { showToast } = useToast();
  const settle = useSettleReturn(detail.id);
  const [shipping, setShipping] = useState(true);
  const [commission, setCommission] = useState(detail.commissionClaimSupported === true);
  const currency = detail.orderCurrency ?? order?.currency ?? null;
  const [mode, setMode] = useState<'money' | 'swap'>('money');
  const [swapItems, setSwapItems] = useState<SwapItem[]>([]);
  const [shop, setShop] = useState('');
  const shops = (useConnectionsQuery(undefined, { enabled: props.canWrite }).data ?? []).filter(
    (c) => c.enabledCapabilities.includes('OrderProcessorManager')
  );
  const chosenShop = shop !== '' ? shop : shops.length === 1 ? shops[0].id : '';
  const exchange = useCreateExchangeMutation(detail.id);
  // A dearer exchange goes through only after the operator confirms the buyer's top-up.
  const [topUpOpen, setTopUpOpen] = useState(false);
  const swap = mode === 'swap';
  const swapValue = swapItems.reduce((n, i) => n + i.price * i.qty, 0);

  const delivery = proposal?.proposal?.delivery;
  const shippingAmount =
    delivery?.status === 'creditable'
      ? delivery.candidates.reduce((n, c) => n + c.quantity * c.unitPriceGross, 0)
      : order?.shipping ?? 0;
  // A bundle that came back in part is priced by the operator: OpenLinker knows
  // the set's price, not what each component of it is worth (#4624 E7).
  const [typed, setTyped] = useState<Record<string, string>>({});
  const priced = detail.lines.map((line) => {
    const viewLine = view?.lines.find((l) => l.id === line.id);
    const unit = viewLine?.unitPriceGross ?? null;
    // Units parked for a surplus decision are not in the refund until counted in.
    const parked = props.surplus?.lineId === line.id ? props.surplus.held : 0;
    const computed = unit === null ? null : unit * (line.quantityReceived - parked);
    const own = typed[line.id];
    const parsed = own === undefined ? null : Number(own.trim().replace(decimalMark(tag), '.'));
    const amount = parsed !== null && Number.isFinite(parsed) && parsed >= 0 ? parsed : computed;
    return { line, amount, bundle: (viewLine?.components.length ?? 0) > 0, computed };
  });
  const goods = priced.every((p) => p.amount !== null)
    ? priced.reduce((n, p) => n + (p.amount ?? 0), 0)
    : null;
  const pricier = swap && goods !== null && swapValue > goods + 0.005;
  const goodsBack = goods === null ? null : swap ? Math.max(0, goods - swapValue) : goods;
  const total = goodsBack === null ? null : goodsBack + (shipping ? shippingAmount : 0);
  // The server refuses a refund past what the order was worth; say so, with the numbers, before the click.
  const overCeiling =
    total !== null &&
    order?.total != null &&
    order.refunded != null &&
    total > order.total - order.refunded + 0.005;
  const correction = proposal?.outcome === 'proposed' ? proposal.proposal : null;
  // A return recorded in OpenLinker opens at the moment of recording, so a
  // refund made in the shop before that never settles its lines on its own.
  // Which products such a refund covered is not stored; the operator checks.
  const recordedHere = detail.origin === 'operator_authored' && detail.internalOrderId !== null;
  const orderRefunds = useOrderRefundsQuery(
    recordedHere && props.canWrite ? detail.internalOrderId ?? '' : ''
  );
  const openedMs = new Date(detail.openedAt ?? detail.createdAt).getTime();
  const refundedBefore = (recordedHere ? orderRefunds.data ?? [] : []).filter(
    (r) => r.currency === currency && new Date(r.recordedAt).getTime() < openedMs
  );
  const refundedBeforeLatest = refundedBefore.map((r) => r.recordedAt).sort().at(-1);
  // The refund is owed within 14 days of the parcel arriving (the list reads the same rule).
  const arrived = detail.lines
    .map((l) => l.receivedAt)
    .filter((at): at is string => at !== null)
    .sort()[0];
  const dueAt = arrived
    ? new Date(new Date(arrived).getTime() + REFUND_DAYS * 86_400_000).toISOString()
    : null;
  const due =
    dueAt === null
      ? null
      : {
          left: daysLeft(dueAt),
          text: interpolate(copy.settle.due, {
            date: formatDayMonth(dueAt),
            left:
              daysLeft(dueAt) === 0
                ? listCopy.due.today
                : plural(daysLeft(dueAt), listCopy.due.inDays, { n: daysLeft(dueAt) }),
          }),
        };

  const refund = (): void => {
    if (total === null || currency === null) return;
    settle.mutate(
      {
        amount: total.toFixed(2),
        currency,
        claimCommission: commission && detail.commissionClaimSupported === true,
        correction,
        creditDelivery: shipping,
        locale: locale === 'en' ? 'en' : 'pl',
      },
      {
        onSuccess: (result) => {
          // The channel's answer comes first: a refused or unconfirmed refund is never reported as saved.
          if (result.refund.moneyState === 'denied') {
            showToast({
              tone: 'error',
              description: interpolate(moneyCopy.refusedByChannel, {
                message: result.refund.providerMessage ?? '',
              }),
            });
            return;
          }
          if (result.refund.moneyState === 'in_doubt') {
            showToast({ tone: 'warning', description: moneyCopy.inDoubt });
            return;
          }
          if (result.commissionError !== null) {
            showToast({
              tone: 'warning',
              description: interpolate(copy.settle.commissionFailed, {
                message: describeApiError(result.commissionError, 'returns'),
              }),
            });
          }
          const c = result.correction;
          showToast(
            c.status === 'failed'
              ? {
                  tone: 'warning',
                  description: interpolate(copy.settle.correctionFailed, {
                    message: describeApiError(c.error, 'returns'),
                  }),
                }
              : c.status === 'issued'
                ? {
                    tone: 'success',
                    description: c.emailed
                      ? copy.settle.correctionSent
                      : copy.settle.correctionIssued,
                  }
                : { tone: 'success', description: copy.settle.done }
          );
        },
        onError: (error) =>
          showToast({ tone: 'error', description: describeApiError(error, 'returns') }),
      }
    );
  };
  const submit = (acknowledgeTopUp = false): void => {
    if (!swap) return refund();
    if (pricier && !acknowledgeTopUp) return setTopUpOpen(true);
    setTopUpOpen(false);
    const input = {
      connectionId: chosenShop,
      items: swapItems.map((i) => ({ variantId: i.variantId, quantity: i.qty })),
      ...(acknowledgeTopUp ? { acknowledgeTopUp: true } : {}),
    };
    exchange.mutate(input, {
      onSuccess: (made) => {
        showToast({
          tone: 'success',
          description:
            made.topUp > 0
              ? interpolate(copy.settle.exchangeTopUpDone, {
                  number: made.externalOrderId,
                  amount: formatAmount(made.topUp, made.currency),
                })
              : interpolate(copy.settle.exchangeDone, { number: made.externalOrderId }),
        });
        if (total !== null && total > 0) refund();
      },
      onError: (error) =>
        showToast({
          tone: 'error',
          description:
            error instanceof ApiError && error.params.reason === 'returned-value-unknown'
              ? copy.settle.exchangeValueUnknown
              : describeApiError(error, 'returns'),
        }),
    });
  };

  return (
    // With a surplus waiting, the refund of what was reported is the quieter, second card.
    <section className={quiet ? 'rv-card rv-sec' : 'rv-card rv-now'} aria-labelledby="rv-now-title">
      <header className="rv-now__head">
        <h2 id="rv-now-title">{copy.settle.title}</h2>
        {due ? (
          <span className={`rv-due rv-due--${due.left <= 2 ? 'urgent' : 'normal'}`}>
            {due.text}
          </span>
        ) : null}
      </header>
      {order?.company ? (
        <p className="rv-flag">
          {interpolate(copy.settle.company, { name: order.company.name, nip: order.company.taxId })}
        </p>
      ) : null}
      <div className="rv-settle">
        <SegmentedControl
          aria-label={copy.settle.modeLabel}
          value={mode}
          onChange={(v) => v !== 'voucher' && setMode(v)}
          options={[
            { value: 'money', label: copy.settle.money },
            { value: 'swap', label: copy.settle.swap, disabled: detail.exchange != null },
            { value: 'voucher', label: copy.settle.voucher, disabled: true },
          ]}
        />
        <span className="rv-muted rv-small0">
          {interpolate(copy.settle.voucherOff, { channel })}
        </span>
      </div>
      <ul className="rv-lines">
        {priced.map(({ line, amount, bundle, computed }) => (
          <li key={line.id}>
            <Thumb src={view?.lines.find((l) => l.id === line.id)?.imageUrl} size={44} />
            <span className="rv-lines__text">
              <b>{line.name ?? line.sku ?? ''}</b>
              <small>{lineState(line, copy, detail.sourceCancelledAt !== null)}</small>
              {swap && currency !== null && line.id === priced[0]?.line.id ? (
                chosenShop !== '' ? (
                  <ReturnSwapPicker
                    items={swapItems}
                    setItems={setSwapItems}
                    currency={currency}
                    shopId={chosenShop}
                  />
                ) : null
              ) : null}
            </span>
            {bundle && computed !== null && currency !== null && !swap ? (
              <label className="rv-money">
                <span className="sr-only">
                  {interpolate(copy.settle.amountFor, { name: line.name ?? line.sku ?? '' })}
                </span>
                <Input
                  value={
                    typed[line.id] ??
                    format.number(computed, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                      useGrouping: false,
                    })
                  }
                  onChange={(e) => setTyped({ ...typed, [line.id]: e.target.value })}
                  inputMode="decimal"
                />
                <span>{currencySymbol(tag, currency)}</span>
              </label>
            ) : (
              <span className="rv-lines__amt">
                {amount === null || currency === null
                  ? copy.settle.noPrice
                  : formatAmount(amount, currency)}
              </span>
            )}
          </li>
        ))}
        {shippingAmount > 0 && currency !== null ? (
          <li className="rv-lines__ship">
            <Switch checked={shipping} onCheckedChange={setShipping} label={copy.settle.shipping} />
            <span className="rv-lines__amt">
              {formatAmount(shipping ? shippingAmount : 0, currency)}
            </span>
          </li>
        ) : null}
        {detail.commissionClaimSupported ? (
          <li className="rv-lines__ship">
            <Switch
              checked={commission}
              onCheckedChange={setCommission}
              label={interpolate(copy.settle.commission, { channel })}
            />
          </li>
        ) : null}
      </ul>
      {swap && shops.length !== 1 ? (
        <label className="rv-field">
          <span>{copy.settle.exchangeShop}</span>
          <Select
            value={shop}
            onChange={(e) => setShop(e.target.value)}
            aria-label={copy.settle.exchangeShop}
          >
            <option value="">
              {shops.length === 0 ? copy.settle.exchangeNoShop : copy.settle.exchangeShopPick}
            </option>
            {shops.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
      ) : null}
      {swap && swapItems.length > 0 && !pricier && currency !== null ? (
        <p className="rv-hint">
          {interpolate(copy.settle.exchangeHint, {
            items: swapItems.map((i) => `${i.name} × ${i.qty}`).join(', '),
            value: formatAmount(swapValue, currency),
          })}
        </p>
      ) : null}
      {pricier && currency !== null && goods !== null ? (
        <p className="rv-flag">
          {interpolate(copy.settle.exchangePricier, {
            amount: formatAmount(swapValue - goods, currency),
          })}
        </p>
      ) : null}
      {quiet && props.surplus?.unitPrice != null && currency !== null ? (
        <p className="rv-hint">
          {interpolate(copy.settle.surplusApart, {
            amount: formatAmount(props.surplus.unitPrice * props.surplus.held, currency),
          })}
        </p>
      ) : null}
      {!swap && refundedBeforeLatest !== undefined && currency !== null ? (
        <p className="rv-flag">
          {interpolate(copy.settle.refundedBeforeRecord, {
            amount: formatAmount(
              refundedBefore.reduce((n, r) => n + Number(r.amount), 0),
              currency
            ),
            date: formatDayMonth(refundedBeforeLatest),
          })}
        </p>
      ) : null}
      {overCeiling &&
      order?.total != null &&
      order.refunded != null &&
      currency !== null &&
      total !== null ? (
        <p className="rv-flag">
          {interpolate(copy.settle.overCeiling, {
            total: formatAmount(order.total, currency),
            refunded: formatAmount(order.refunded, currency),
            left: formatAmount(Math.max(0, order.total - order.refunded), currency),
            amount: formatAmount(total, currency),
          })}
        </p>
      ) : !swap && total !== null && currency !== null ? (
        <p className="rv-hint">
          {interpolate(
            props.refundsThroughChannel
              ? correction !== null
                ? copy.settle.channelHintCorrection
                : copy.settle.channelHint
              : correction !== null
                ? copy.settle.recordHintCorrection
                : copy.settle.recordHint,
            { channel, amount: formatAmount(total, currency) }
          )}
        </p>
      ) : null}
      <footer className="rv-now__foot">
        <span className="rv-total">
          {copy.settle.total}{' '}
          <b>
            {total === null || currency === null
              ? copy.settle.noPrice
              : formatAmount(total, currency)}
          </b>
        </span>
        {props.canWrite ? (
          <div className="rv-actions">
            {/* Both record a decline at the channel, so neither exists without one. */}
            {detail.declineAvailability.supported ? (
              <Button tone="ghost" onClick={() => props.onOtherResolution(props.summary ?? '')}>
                {copy.settle.other}
              </Button>
            ) : null}
            {detail.declineAvailability.supported ? (
              <Button
                tone="ghost"
                onClick={() =>
                  props.onDecline(
                    total === null || currency === null
                      ? props.summary ?? ''
                      : `${props.summary ?? ''}, ${formatAmount(total, currency)}`
                  )
                }
              >
                {copy.settle.refuse}
              </Button>
            ) : null}
            <Button
              tone={quiet ? 'secondary' : 'primary'}
              disabled={
                total === null ||
                currency === null ||
                settle.isPending ||
                exchange.isPending ||
                overCeiling ||
                (swap && (swapItems.length === 0 || chosenShop === ''))
              }
              onClick={() => submit()}
            >
              {settle.isPending || exchange.isPending
                ? copy.settle.sending
                : pricier && currency !== null && goods !== null
                  ? interpolate(copy.settle.exchangeTopUpSubmit, {
                      amount: formatAmount(swapValue - goods, currency),
                    })
                  : swap && total !== null && currency !== null
                    ? interpolate(copy.settle.exchangeSubmit, {
                        amount: formatAmount(total, currency),
                      })
                    : props.refundsThroughChannel
                      ? interpolate(copy.settle.refundChannel, {
                          channel,
                          amount:
                            total === null || currency === null
                              ? ''
                              : formatAmount(total, currency),
                        })
                      : interpolate(copy.settle.refundRecord, {
                          amount:
                            total === null || currency === null
                              ? ''
                              : formatAmount(total, currency),
                        })}
            </Button>
          </div>
        ) : null}
      </footer>
      {pricier && currency !== null && goods !== null ? (
        <ConfirmDialog
          open={topUpOpen}
          onOpenChange={setTopUpOpen}
          title={copy.settle.exchangeTopUpTitle}
          description={interpolate(copy.settle.exchangeTopUpBody, {
            value: formatAmount(swapValue, currency),
            goods: formatAmount(goods, currency),
            shop: shops.find((c) => c.id === chosenShop)?.name ?? '',
            amount: formatAmount(swapValue - goods, currency),
          })}
          confirmLabel={copy.settle.exchangeTopUpConfirm}
          isConfirming={exchange.isPending}
          onConfirm={() => submit(true)}
        />
      ) : null}
    </section>
  );
}

function ClosedCard({ detail, correction }: Props): ReactElement {
  const copy = useMessages('returns').page2;
  const refund = detail.refunds[0];
  const claimedAt = detail.lines.find((l) => l.commissionClaimedAt)?.commissionClaimedAt ?? null;
  const parts = [
    refund
      ? interpolate(copy.done.refunded, {
          amount: formatAmount(Number(refund.amount), refund.currency),
          date: formatDayMonth(refund.recordedAt),
        })
      : null,
    correction?.number && correction.issuedAt
      ? interpolate(correction.emailedAt ? copy.done.correction : copy.done.correctionIssued, {
          number: correction.number,
          date: formatDayMonth(correction.emailedAt ?? correction.issuedAt),
        })
      : null,
    claimedAt ? interpolate(copy.done.commission, { date: formatDayMonth(claimedAt) }) : null,
  ].filter((p): p is string => p !== null);
  return (
    <section className="rv-card rv-now rv-now--done">
      <h2>{copy.done.title}</h2>
      <p>{parts.join(' ')}</p>
    </section>
  );
}

function LineList({ detail, view }: Props): ReactElement {
  const copy = useMessages('returns').page2;
  return (
    <ul className="rv-lines">
      {detail.lines.map((line) => {
        const v = view?.lines.find((l) => l.id === line.id);
        const currency = detail.orderCurrency;
        const unit = v?.unitPriceGross ?? null;
        return (
          <li key={line.id}>
            <Thumb src={v?.imageUrl} size={44} />
            <span className="rv-lines__text">
              <b>
                {line.name ?? line.sku ?? ''} × {line.quantityAdvised}
              </b>
              <small>{lineState(line, copy, detail.sourceCancelledAt !== null)}</small>
            </span>
            <span className="rv-lines__amt">
              {unit === null || currency === null
                ? ''
                : formatAmount(unit * line.quantityAdvised, currency)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function lineState(
  line: ReturnLine,
  copy: ReturnType<typeof useMessages<'returns'>>['page2'],
  cancelled = false
): string {
  if (line.custodyState === 'not_returned') return copy.lineState.notReturned;
  // A cancelled return's parcel is not on its way: nothing came back.
  if (line.quantityReceived === 0)
    return cancelled ? copy.lineState.notReturned : copy.lineState.inTransit;
  if (line.quantityRestocked > 0 && line.quantityScrapped > 0) {
    return interpolate(copy.lineState.mixed, {
      restocked: line.quantityRestocked,
      scrapped: line.quantityScrapped,
    });
  }
  if (line.quantityRestocked > 0) return copy.lineState.restocked;
  if (line.quantityScrapped > 0) return copy.lineState.scrapped;
  return copy.lineState.received;
}

function buildSteps(
  props: Props,
  card: ReturnType<typeof deriveReturnNowCard>,
  channel: string,
  copy: ReturnType<typeof useMessages<'returns'>>['page2'],
  inDispute = false
): Step[] {
  const { detail, correction } = props;
  const s = copy.steps;
  const opened = detail.openedAt ?? detail.createdAt;
  const steps: Step[] = [
    {
      label: s.opened,
      meta: interpolate(
        detail.origin === 'operator_authored' ? s.openedOperator : s.openedChannel,
        {
          date: formatDayMonth(opened),
          channel,
        }
      ),
      state: 'done',
    },
  ];
  if (card === 'cancelled') {
    return [
      ...steps,
      {
        label: interpolate(s.cancelled, { channel }),
        meta: formatDayMonth(detail.sourceCancelledAt ?? opened),
        state: 'done',
      },
    ];
  }
  if (card === 'declined') {
    const declined: Step = {
      label: s.declined,
      meta: formatDayMonth(detail.declinedAt ?? opened),
      state: 'done',
    };
    if (!inDispute) return [...steps, declined];
    const arrived =
      detail.lines.map((l) => l.receivedAt).find((d): d is string => d !== null) ?? null;
    return [
      ...steps,
      ...(arrived !== null
        ? [{ label: s.parcel, meta: formatDayMonth(arrived), state: 'done' } satisfies Step]
        : []),
      declined,
      { label: s.dispute, meta: s.now, state: 'now' },
    ];
  }
  if (card === 'request') {
    return [
      ...steps,
      { label: s.acceptance, meta: s.now, state: 'now' },
      { label: s.parcelWaiting, meta: s.afterAcceptance, state: 'next' },
      { label: s.money, meta: s.afterParcel, state: 'next' },
    ];
  }
  const receivedAt =
    detail.lines.map((l) => l.receivedAt).find((d): d is string => d !== null) ?? null;
  const refund = detail.refunds[0];
  const parcel: Step =
    receivedAt !== null
      ? { label: s.parcel, meta: formatDayMonth(receivedAt), state: 'done' }
      : {
          label: s.parcelWaiting,
          meta: s.parcelPending,
          state: card === 'awaiting-parcel' ? 'now' : 'next',
        };
  const money: Step = refund
    ? {
        label: s.money,
        meta: interpolate(s.moneyDone, {
          date: formatDayMonth(refund.recordedAt),
          amount: formatAmount(Number(refund.amount), refund.currency),
        }),
        state: 'done',
      }
    : {
        label: s.money,
        meta: card === 'settle' ? s.now : s.afterParcel,
        state: card === 'settle' ? 'now' : 'next',
      };
  const surplus = props.surplus ?? null;
  const surplusStep: Step[] =
    surplus === null
      ? []
      : surplus.reason === 'hold'
        ? [
            {
              label: s.surplusDecision,
              meta: interpolate(s.surplusDecisionNow, { count: String(surplus.held) }),
              state: 'now',
            },
          ]
        : [{ label: s.surplusBack, meta: s.surplusBackNow, state: 'now' }];
  const ordered =
    surplus === null
      ? [parcel, money]
      : [parcel, ...surplusStep, { ...money, meta: s.afterSurplus, state: 'next' as const }];
  const claimedAt = detail.lines.find((l) => l.commissionClaimedAt)?.commissionClaimedAt ?? null;
  const commission: Step[] = detail.commissionClaimSupported
    ? [
        {
          label: s.commission,
          meta: claimedAt
            ? interpolate(s.commissionDone, { date: formatDayMonth(claimedAt) })
            : s.commissionNext,
          state: claimedAt ? 'done' : 'next',
        },
      ]
    : [];
  const corrected = correction?.issuedAt ?? null;
  const correctionStep: Step = corrected
    ? {
        label: s.correction,
        meta: interpolate(correction?.emailedAt ? s.correctionSent : s.correctionDone, {
          date: formatDayMonth(correction?.emailedAt ?? corrected),
        }),
        state: 'done',
      }
    : {
        label: s.correction,
        meta: card === 'channel-refunded' ? s.now : s.correctionNext,
        state: card === 'channel-refunded' ? 'now' : 'next',
      };
  // The channel already paid: the correction is the next thing to do, the
  // parcel only closes the case when it arrives.
  if (card === 'channel-refunded') return [...steps, money, ...commission, correctionStep, parcel];
  return [...steps, ...ordered, ...commission, correctionStep];
}

function buildComplaintSteps(
  props: Props,
  channel: string,
  copy: ReturnType<typeof useMessages<'returns'>>['page2'],
  ccopy: ReturnType<typeof useMessages<'returns'>>['complaint']
): Step[] {
  const { detail } = props;
  const c = detail.complaint ?? null;
  const opened = detail.openedAt ?? detail.createdAt;
  const steps: Step[] = [
    {
      label: copy.steps.opened,
      meta: interpolate(
        detail.origin === 'operator_authored'
          ? copy.steps.openedOperator
          : copy.steps.openedChannel,
        { date: formatDayMonth(opened), channel }
      ),
      state: 'done',
    },
  ];
  const decided = !!c?.decision;
  const asksItem = detail.origin === 'source_ingested' && c?.asksItemReturn !== false;
  if (asksItem) {
    steps.push(
      c?.itemReturn
        ? {
            label: ccopy.steps.itemReturn,
            meta: formatDayMonth(c.itemReturnAt ?? opened),
            state: 'done',
          }
        : { label: ccopy.steps.itemReturn, meta: copy.steps.now, state: decided ? 'done' : 'now' }
    );
  }
  if (c?.itemReturn && c.itemReturn !== 'not_required') {
    const receivedAt =
      detail.lines.map((l) => l.receivedAt).find((d): d is string => d !== null) ?? null;
    steps.push(
      receivedAt
        ? { label: copy.steps.parcel, meta: formatDayMonth(receivedAt), state: 'done' }
        : { label: copy.steps.parcelWaiting, meta: copy.steps.parcelPending, state: 'next' }
    );
  }
  const due = c?.deadlineAt
    ? interpolate(ccopy.steps.decisionDue, { date: formatDayMonth(c.deadlineAt) })
    : '';
  steps.push(
    decided
      ? {
          label: ccopy.steps.decision,
          meta: formatDayMonth(c?.decisionAt ?? opened),
          state: 'done',
        }
      : {
          label: ccopy.steps.decision,
          meta: due || copy.steps.now,
          state: asksItem && !c?.itemReturn ? 'next' : 'now',
        }
  );
  return steps;
}

function Steps({ items }: { items: Step[] }): ReactElement {
  const copy = useMessages('returns').page2;
  return (
    <ol className="rv-steps" aria-label={copy.steps.title}>
      {items.map((step) => (
        <li
          key={step.label}
          data-state={step.state}
          aria-current={step.state === 'now' ? 'step' : undefined}
        >
          <span className="rv-steps__mark" aria-hidden="true" />
          <b>{step.label}</b>
          <small>{step.meta}</small>
        </li>
      ))}
    </ol>
  );
}
