/**
 * wFirma Invoice Detail Section
 *
 * Where a document stands with KSeF, as wFirma reports it: the KSeF number and
 * the PDF. wFirma's API gives no UPO, so none is offered.
 *
 * @module plugins/wfirma/components
 */
import type { ReactElement } from 'react';
import { Button, CopyableId } from '@openlinker/ui';
import {
  RegulatoryStatusBadge,
  regCardToneFor,
  useInvoiceRenderedDocumentDownload,
} from '../../../features/invoicing';
import type { InvoiceDetailSectionProps } from '../../../shared/plugins/plugin.types';
import { useToast } from '../../../shared/ui/toast-provider';
import { useWfirmaMessages } from '../messages';

export function WfirmaInvoiceDetailSection({
  invoice,
}: InvoiceDetailSectionProps): ReactElement | null {
  const copy = useWfirmaMessages().invoiceDetail;
  const pdf = useInvoiceRenderedDocumentDownload();
  const { showToast } = useToast();
  const { regulatoryStatus: status } = invoice;

  if (invoice.status !== 'issued') return null;

  async function downloadPdf(): Promise<void> {
    if (await pdf.download(invoice.id)) return;
    showToast({ tone: 'error', title: copy.pdfFailed, description: copy.pdfFailedBody });
  }

  const note =
    status === 'not-applicable'
      ? copy.notSent
      : status === 'rejected'
        ? (invoice.clearanceDetail ?? copy.rejected)
        : status === 'accepted'
          ? null
          : (invoice.clearanceDetail ?? copy.waiting);

  return (
    <section
      className={`invoice-detail-section reg-card ${regCardToneFor(status)}`.trim()}
      data-testid="wfirma-ksef"
    >
      <div className="reg-card__header">
        <h4 className="invoice-detail-section__title">{copy.title}</h4>
        <RegulatoryStatusBadge
          status={status}
          labelOverrides={{ 'not-applicable': copy.notSentBadge, submitted: copy.waitingBadge }}
        />
      </div>

      {note ? <p className="text-muted reg-card__note">{note}</p> : null}
      {status === 'rejected' ? <p className="text-muted reg-card__note">{copy.fixInApp}</p> : null}

      {status === 'accepted' ? (
        <div className="reg-card__summary">
          {invoice.clearanceReference ? (
            <CopyableId id={invoice.clearanceReference} label={invoice.clearanceReference} />
          ) : (
            <span className="text-muted">{copy.numberPending}</span>
          )}
          <Button
            tone="ghost"
            className="button--sm"
            onClick={() => void downloadPdf()}
            disabled={pdf.isDownloading}
          >
            {copy.pdf}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
