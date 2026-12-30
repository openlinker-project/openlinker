/**
 * wFirma Invoice Correction Flow
 *
 * Issues a correction from the invoice's own lines. Only the shared line grid
 * is offered: every wFirma invoice OpenLinker issues keeps a copy of its
 * lines, and the backend refuses a correction without one.
 *
 * @module plugins/wfirma/components
 */
import { useRef, useState, type ReactElement } from 'react';
import { Alert, Button } from '@openlinker/ui';
import {
  CorrectionLineGrid,
  CorrectionReasonField,
  useCorrectionReason,
  useInvoiceContentQuery,
  useIssueCorrectionMutation,
  useWarningAcknowledgement,
  type CorrectionLineInput,
} from '../../../features/invoicing';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { renderRich, useFormat } from '../../../shared/i18n';
import type { InvoiceCorrectionFlowProps } from '../../../shared/plugins/plugin.types';
import { useToast } from '../../../shared/ui/toast-provider';
import { useWfirmaMessages } from '../messages';

export function WfirmaInvoiceCorrectionFlow({
  invoice,
  onClose,
  onCorrectionIssued,
  suggestedLines,
}: InvoiceCorrectionFlowProps): ReactElement {
  const copy = useWfirmaMessages().correction;
  const format = useFormat();
  const { showToast } = useToast();
  const mutation = useIssueCorrectionMutation();
  const acknowledgement = useWarningAcknowledgement(mutation.isPending);
  const reason = useCorrectionReason();
  const { linesAreAuthoritative, query } = useInvoiceContentQuery(invoice.id);
  const [lines, setLines] = useState<CorrectionLineInput[]>([]);
  const [linesMissing, setLinesMissing] = useState(false);
  // One key per opened form: sending it again after a timeout cannot make a second correction.
  const idempotencyKey = useRef(`wfirma-corr-${crypto.randomUUID()}`);
  const busy = mutation.isPending;

  function send(acknowledgeWarnings: string[]): void {
    mutation.mutate(
      {
        invoiceId: invoice.id,
        input: {
          ...(acknowledgeWarnings.length > 0 ? { acknowledgeWarnings } : {}),
          reason: reason.submittedReason,
          lines,
          idempotencyKey: idempotencyKey.current,
        },
      },
      {
        onSuccess: (correction) => {
          showToast({ tone: 'success', title: copy.issued, description: copy.issuedBody });
          onCorrectionIssued(correction.id);
          onClose();
        },
        onError: (error) => {
          if (acknowledgement.offer(error, send)) return;
          showToast({
            tone: 'error',
            title: copy.failed,
            description: describeApiError(error, 'wfirma'),
          });
        },
      },
    );
  }

  function handleSubmit(): void {
    setLinesMissing(lines.length === 0);
    if (lines.length === 0 || !reason.confirmBeforeSubmit()) return;
    acknowledgement.reset();
    send([]);
  }

  return (
    <div className="wfirma-correction">
      <div className="wfirma-correction__head">
        <h3>{copy.title}</h3>
        <span className="section-card__provider">{copy.providerTag}</span>
      </div>

      <div className="wfirma-correction__orig">
        <span>
          {renderRich(
            copy.correcting,
            { strong: (text: string) => <strong>{text}</strong> },
            { reference: invoice.providerInvoiceNumber ?? invoice.id },
          )}
        </span>
        {invoice.issuedAt ? <span>{format.date(invoice.issuedAt)}</span> : null}
      </div>

      <CorrectionReasonField
        state={reason}
        name="wfirma"
        disabled={busy}
        className="wfirma-correction__reason"
      />

      {linesMissing ? (
        <p className="error-text" role="alert">
          {copy.linesRequired}
        </p>
      ) : null}

      {query.isLoading ? (
        <p className="text-muted">{copy.loadingLines}</p>
      ) : linesAreAuthoritative ? (
        <CorrectionLineGrid
          invoiceId={invoice.id}
          suggestedLines={suggestedLines}
          disabled={busy}
          onChange={setLines}
        />
      ) : (
        <Alert tone="warning">{copy.linesUnavailable}</Alert>
      )}

      <div className="wizard__actions">
        <span className="wizard__spacer" />
        <Button tone="secondary" onClick={onClose} disabled={busy}>
          {copy.cancel}
        </Button>
        <Button tone="primary" onClick={handleSubmit} disabled={busy || !linesAreAuthoritative}>
          {busy ? copy.submitting : copy.submit}
        </Button>
      </div>
      {acknowledgement.dialog}
    </div>
  );
}
