/**
 * The complaint card (#4624 E4, mockup rma-v2 "Reklamacja" and "Reklamacja
 * Allegro"): a channel complaint first asks whether the item must come back,
 * then the decision; an operator complaint goes straight to the decision, and
 * so does one from a channel without that question (#4695).
 *
 * The deadline, what the buyer asks for and the buyer's words come from the
 * record. The answer goes to the channel first; when the channel refuses, its
 * own words are shown.
 *
 * @module apps/web/src/features/returns/components/detail
 */
import { useState, type ReactElement } from 'react';
import { Alert, Button, Input, Select, Textarea } from '@openlinker/ui';
import { useToast } from '../../../../shared/ui/toast-provider';
import { formatAmount } from '../../../../shared/format/format-amount';
import { formatDayMonth } from '../../../../shared/format/format-date';
import { interpolate, useMessages, usePlural } from '../../../../shared/i18n';
import { ApiError } from '../../../../shared/api/api-error';
import { describeApiError } from '../../../../shared/api/describe-api-error';
import type { ReturnReceiveView } from '../../api/return-receive.api';
import type { ComplaintDecision, ComplaintItemReturn, ReturnDetail } from '../../api/returns.types';
import {
  useAnswerComplaintItemReturnMutation,
  useComplaintRejectChoicesQuery,
  useDecideComplaintMutation,
} from '../../hooks/use-complaint-mutations';
import { Choice } from '../receive/receive-shared';

const ITEM_RETURN_VALUES = [
  'free_label',
  'seller_label',
  'custom',
  'not_required',
] as const satisfies readonly ComplaintItemReturn[];
const DECISION_VALUES = [
  'exchange',
  'repair',
  'partial_refund',
  'refund',
  'reject',
] as const satisfies readonly ComplaintDecision[];
const DAY_MS = 86_400_000;

interface Props {
  detail: ReturnDetail;
  view: ReturnReceiveView | null;
  channel: string;
  currency: string | null;
  canWrite: boolean;
  /** The channel pays the buyer as soon as it gets a decision with money. */
  decisionPaysBuyer?: boolean;
  now?: Date;
}

export function ReturnComplaintCard({
  detail,
  view,
  channel,
  currency,
  canWrite,
  decisionPaysBuyer = false,
  now = new Date(),
}: Props): ReactElement {
  const copy = useMessages('returns').complaint;
  const plural = usePlural();
  const { showToast } = useToast();
  const complaint = detail.complaint ?? null;
  const fromChannel = detail.origin === 'source_ingested';
  const askItemReturn =
    fromChannel &&
    complaint?.asksItemReturn !== false &&
    complaint?.itemReturn == null &&
    complaint?.decision == null;
  const answer = useAnswerComplaintItemReturnMutation(detail.id);
  const decide = useDecideComplaintMutation(detail.id);
  const [itemReturn, setItemReturn] = useState<ComplaintItemReturn | null>(null);
  const [decision, setDecision] = useState<ComplaintDecision | null>(null);
  const [message, setMessage] = useState('');
  const [amount, setAmount] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const choices = useComplaintRejectChoicesQuery(detail.id, fromChannel && decision === 'reject');

  const line = view?.lines[0] ?? null;
  const fail = (error: Error): void => {
    const own =
      error instanceof ApiError && error.providerMessage !== undefined
        ? error.providerMessage
        : null;
    showToast({ tone: 'error', description: own ?? describeApiError(error, 'returns') });
  };

  if (complaint?.decision) {
    return (
      <section className="rv-card rv-now rv-now--done">
        <h2>
          {interpolate(copy.decided.title, {
            decision:
              copy.decisions[complaint.decision as ComplaintDecision]?.label ?? complaint.decision,
          })}
        </h2>
        <p>
          {interpolate(copy.decided.body, {
            date: complaint.decisionAt ? formatDayMonth(complaint.decisionAt) : '',
          })}
        </p>
        {complaint.decisionMessage ? (
          <blockquote className="rv-quote">
            {interpolate(copy.quote, { text: complaint.decisionMessage })}
          </blockquote>
        ) : null}
      </section>
    );
  }

  const deadline = complaint?.deadlineAt ? new Date(complaint.deadlineAt) : null;
  const daysLeft = deadline ? Math.ceil((deadline.getTime() - now.getTime()) / DAY_MS) : null;
  const wants = complaint?.customerWants
    ? copy.wants[complaint.customerWants as keyof typeof copy.wants]
    : undefined;
  const sendDecision = (): void => {
    if (!decision) return;
    decide.mutate(
      {
        decision,
        message: message.trim(),
        ...(decision === 'partial_refund'
          ? {
              partialRefundAmount: amount.replace(',', '.'),
              partialRefundCurrency: currency ?? 'PLN',
            }
          : {}),
        ...(decision === 'reject' && rejectReason !== '' ? { rejectReason } : {}),
      },
      {
        onSuccess: () => showToast({ tone: 'success', description: copy.decisionSent }),
        onError: fail,
      }
    );
  };
  const partialReady = decision !== 'partial_refund' || /^\d+([.,]\d{1,2})?$/.test(amount.trim());

  const reasons = decision === 'reject' ? (choices.data ?? []) : [];
  const reasonReady =
    decision !== 'reject' || !fromChannel || (!choices.isLoading && (reasons.length === 0 || rejectReason !== ''));
  const paysNow = decisionPaysBuyer && (decision === 'refund' || decision === 'partial_refund');

  return (
    <section className="rv-card rv-now" aria-labelledby="rv-cmp-t">
      <header className="rv-now__head">
        <h2 id="rv-cmp-t">{askItemReturn ? copy.itemReturnTitle : copy.decisionTitle}</h2>
        {deadline && daysLeft !== null ? (
          <span className={daysLeft <= 3 ? 'rv-due rv-due--urgent' : 'rv-due'}>
            {daysLeft > 0
              ? plural(daysLeft, copy.due, {
                  date: formatDayMonth(deadline.toISOString()),
                  days: daysLeft,
                })
              : interpolate(copy.dueToday, { date: formatDayMonth(deadline.toISOString()) })}
          </span>
        ) : null}
      </header>
      {deadline ? (
        <p className="rv-after-line">
          {fromChannel
            ? interpolate(copy.deadlineFromChannel, { channel })
            : interpolate(copy.deadlineDeemed, { date: formatDayMonth(deadline.toISOString()) })}
        </p>
      ) : null}
      {line?.name ? (
        <p className="rv-claim">
          <b>{line.name}</b>
          {line.unitPriceGross !== null && currency !== null ? (
            <span>{formatAmount(line.unitPriceGross, currency)}</span>
          ) : null}
        </p>
      ) : null}
      {view?.buyerComment ? (
        <blockquote className="rv-quote">
          {interpolate(copy.quote, { text: view.buyerComment })}
          {wants ? (
            <cite>
              {interpolate(copy.wantsCite, {
                wants,
                date: view.openedAt ? formatDayMonth(view.openedAt) : '',
              })}
            </cite>
          ) : null}
        </blockquote>
      ) : wants ? (
        <p className="rv-hint">
          {interpolate(copy.wantsCite, {
            wants,
            date: view?.openedAt ? formatDayMonth(view.openedAt) : '',
          })}
        </p>
      ) : null}

      {askItemReturn ? (
        <>
          <Choice
            name="item-return"
            label={copy.itemReturnTitle}
            hideLegend
            disabled={!canWrite}
            options={ITEM_RETURN_VALUES.map((v) => ({
              value: v,
              label: interpolate(copy.itemReturn[v].label, { channel }),
              hint: copy.itemReturn[v].hint,
            }))}
            value={itemReturn}
            onChange={setItemReturn}
          />
          <footer className="rv-now__foot rv-now__foot--end">
            <Button
              tone="primary"
              disabled={!canWrite || !itemReturn || answer.isPending}
              onClick={() =>
                itemReturn &&
                answer.mutate(
                  { itemReturn, message: copy.itemReturn[itemReturn].message },
                  {
                    onSuccess: () =>
                      showToast({ tone: 'success', description: copy.itemReturnSent }),
                    onError: fail,
                  }
                )
              }
            >
              {copy.sendToBuyer}
            </Button>
          </footer>
        </>
      ) : (
        <>
          {complaint?.itemReturn ? (
            <p className="rv-hint">
              {interpolate(copy.itemReturnAnswered, {
                answer: interpolate(
                  copy.itemReturn[complaint.itemReturn as ComplaintItemReturn]?.label ??
                    complaint.itemReturn,
                  { channel }
                ),
                date: complaint.itemReturnAt ? formatDayMonth(complaint.itemReturnAt) : '',
              })}
            </p>
          ) : null}
          <Choice
            name="decision"
            label={copy.decisionLabel}
            disabled={!canWrite}
            options={DECISION_VALUES.map((v) => ({ value: v, label: copy.decisions[v].label }))}
            value={decision}
            onChange={setDecision}
          />
          {decision ? <p className="rv-hint">{copy.decisions[decision].hint}</p> : null}
          {paysNow ? (
            <Alert tone="warning">{interpolate(copy.paysNow, { channel })}</Alert>
          ) : null}
          {reasons.length > 0 ? (
            <label className="rv-field">
              <span>{interpolate(copy.rejectReason, { channel })}</span>
              <Select
                value={rejectReason}
                disabled={!canWrite}
                onChange={(e) => setRejectReason(e.target.value)}
              >
                <option value="">{copy.rejectReasonEmpty}</option>
                {reasons.map(({ code, label }) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
          {decision === 'partial_refund' ? (
            <label className="rv-field">
              <span>{interpolate(copy.partialAmount, { currency: currency ?? 'PLN' })}</span>
              <Input
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
          ) : null}
          <label className="rv-field">
            <span>{copy.messageLabel}</span>
            <Textarea
              rows={3}
              value={message}
              disabled={!canWrite}
              placeholder={
                decision === 'reject' ? copy.messageRejectPlaceholder : copy.messagePlaceholder
              }
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          <footer className="rv-now__foot rv-now__foot--end">
            <Button
              tone="primary"
              disabled={
                !canWrite ||
                !decision ||
                !message.trim() ||
                !partialReady ||
                !reasonReady ||
                decide.isPending
              }
              onClick={sendDecision}
            >
              {copy.sendDecision}
            </Button>
          </footer>
        </>
      )}
    </section>
  );
}
