/**
 * Return Money Panel (#2382, returns spec § 5.7)
 *
 * Hosts the refund confirmation and lists what has been recorded.
 *
 * **The form is imported from `orders`, not reimplemented.** `refund_records`
 * and `IOrderRefundService` live there, so orders owns the concept and this is
 * its first consumer — `from '../../orders'`, the #2100 cross-feature barrel
 * shape.
 *
 * Three rules the panel must not soften.
 *
 * **`refunded` is unreachable from every control here.** `Confirm refund` writes
 * `triggered`; only an OBSERVATION from the source writes `refunded` (#2378's
 * pinned rule). A button that set it would be OpenLinker asserting a money
 * movement it did not witness.
 *
 * **A 2xx with `refundRecordWritten: false` is NOT a plain success.** The money
 * state settled durably while the linked order record did not write (#2376), and
 * the two are different facts. Rendering only "recorded" would invite a second
 * confirm that answers 409.
 *
 * **`executedBy` is rendered, not dropped.** `operator_out_of_band` is the
 * honesty device: the panel says the operator moved the money and OpenLinker did
 * not.
 *
 * @module apps/web/src/features/returns/components
 */
import { formatAmount } from '../../../shared/format/format-amount';
import { useState, type ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import { Alert, Button, KeyValueList } from '@openlinker/ui';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { useToast } from '../../../shared/ui/toast-provider';
import { RefundConfirmationForm, describeRefundReason, useRefundSendTarget } from '../../orders';
import { describeRefundError, readRefundCeilingExceeded } from '../lib/refund-error';
import type { RefundCeilingExceededDetails } from '../lib/refund-error';
import { BundleRefundHint } from './bundle-refund-hint';
import { ReturnCommissionClaim } from './return-commission-claim';
import { useConfirmReturnRefundMutation } from '../hooks/use-return-custody-mutations';
import type { ReturnDetail } from '../api/returns.types';

interface ReturnMoneyPanelProps {
  detail: ReturnDetail;
  writeAccess: { canWrite: boolean; demoReadOnly: boolean; visible: boolean };
}

export function ReturnMoneyPanel({ detail, writeAccess }: ReturnMoneyPanelProps): ReactElement {
  const returnsCopy = useMessages('returns');
  const moneyCopy = returnsCopy.money.panel;
  const ceilingCopy = returnsCopy.money.refundCeiling;
  const { showToast } = useToast();
  const confirmRefund = useConfirmReturnRefundMutation(detail.id);
  const sendTarget = useRefundSendTarget(detail.sourceConnectionId);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ceiling, setCeiling] = useState<RefundCeilingExceededDetails | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);

  const isOrphan = detail.bucket === 'orphan';
  // The server refunds only a line in one of these states (REFUND_ATTEMPTABLE_MONEY_STATES);
  // once every line is past them there is nothing left to offer, only a 409 to earn.
  const anythingOwed = detail.lines.some((line) => ['pending', 'not_refundable', 'denied'].includes(line.moneyState));

  return (
    <section className="returns-money-panel" id="money">
      <h2 className="section-title">{moneyCopy.sectionTitle}</h2>

      {detail.refunds.length === 0 ? (
        <p className="text-muted">{moneyCopy.none}</p>
      ) : (
        <KeyValueList
          items={detail.refunds.map((refund) => ({
            id: refund.id,
            label: Number.isFinite(Number(refund.amount))
              ? formatAmount(Number(refund.amount), refund.currency)
              : interpolate(returnsCopy.timeline.refundAmount, { amount: refund.amount, currency: refund.currency }),
            value: (
              <span>
                {/* The honesty device, rendered. */}
                {interpolate(moneyCopy.refundLine, {
                  reason: describeRefundReason(refund.reason),
                  executedBy:
                    refund.executedBy === 'operator_out_of_band'
                      ? moneyCopy.executedOutOfBand
                      : refund.executedBy === 'refund_executor'
                        ? moneyCopy.executedByChannel
                        : moneyCopy.executedOther,
                })}
              </span>
            ),
          }))}
        />
      )}

      <ReturnCommissionClaim
        detail={detail}
        canWrite={writeAccess.visible && !writeAccess.demoReadOnly}
      />

      {/* Stated up front rather than discovered by submitting into a 409. */}
      {isOrphan ? <Alert tone="warning">{moneyCopy.orphanBlocked}</Alert> : null}

      {writeAccess.visible && !isOrphan && anythingOwed ? (
        <ReadOnlyLock
          active={writeAccess.demoReadOnly}
          message={returnsCopy.custody.receive.readOnly}
        >
          {open ? (
            <RefundConfirmationForm
              currency={detail.orderCurrency}
              sendTarget={sendTarget}
              renderAmountSuggestion={(apply) => (
                <BundleRefundHint
                  currency={detail.orderCurrency}
                  onUse={apply}
                  returnId={detail.id}
                />
              )}
              error={error}
              onCancel={() => {
                setOpen(false);
                setError(null);
                setCeiling(null);
                setAcknowledged(false);
              }}
              onSubmit={(input) => {
                setError(null);
                confirmRefund.mutate(
                  {
                    ...input,
                    currency: detail.orderCurrency ?? '',
                    ...(acknowledged ? { acknowledgeAboveCeiling: true } : {}),
                  },
                  {
                    onSuccess: (result) => {
                      setOpen(false);
                      setCeiling(null);
                      setAcknowledged(false);
                      // Two different facts, reported as two.
                      showToast(
                        // A refusal and an unknown outcome write no record by design;
                        // they are not the "record failed" case below (#4624 E2).
                        result.moneyState === 'denied'
                          ? {
                              tone: 'error',
                              description: interpolate(moneyCopy.refusedByChannel, {
                                message: result.providerMessage ?? moneyCopy.noReason,
                              }),
                            }
                          : result.moneyState === 'in_doubt'
                            ? { tone: 'warning', description: moneyCopy.inDoubt }
                            : !result.refundRecordWritten
                              ? { tone: 'warning', description: moneyCopy.recordNotWritten }
                              : result.providerMessage
                                ? {
                                    tone: 'warning',
                                    description: interpolate(moneyCopy.successWithMessage, {
                                      message: result.providerMessage,
                                    }),
                                  }
                                : {
                                    tone: 'success',
                                    description: result.moneyMoved
                                      ? moneyCopy.successSent
                                      : moneyCopy.success,
                                  }
                      );
                    },
                    onError: (mutationError) => {
                      const exceeded = readRefundCeilingExceeded(mutationError);
                      setCeiling(exceeded);
                      // The callout replaces the generic line; it names the figures.
                      setError(exceeded === null ? describeRefundError(mutationError) : null);
                    },
                  }
                );
              }}
              pending={confirmRefund.isPending}
            />
          ) : (
            <Button onClick={() => setOpen(true)} type="button">
              {moneyCopy.action}
            </Button>
          )}
          {open && ceiling !== null ? (
            <Alert tone="warning" title={ceilingCopy.title}>
              <p>{interpolate(ceilingCopy.figures, { ...ceiling })}</p>
              <label>
                <input
                  checked={acknowledged}
                  onChange={(event) => setAcknowledged(event.target.checked)}
                  type="checkbox"
                />{' '}
                {ceilingCopy.acknowledge}
              </label>
              <p className="text-muted">{ceilingCopy.acknowledgeHint}</p>
            </Alert>
          ) : null}
        </ReadOnlyLock>
      ) : null}
    </section>
  );
}
