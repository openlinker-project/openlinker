/**
 * Fakturownia Invoice Detail Section
 *
 * Where a document stands with KSeF, as Fakturownia reports it: the KSeF
 * number, the UPO and the PDF. A document Fakturownia never sent says so in
 * words, because an empty section would read as "nothing to worry about".
 *
 * @module plugins/fakturownia/components
 */
import type { ReactElement } from 'react';
import { Button, CopyableId } from '@openlinker/ui';
import {
  RegulatoryStatusBadge,
  regCardToneFor,
  useInvoiceRenderedDocumentDownload,
  useRegulatoryConfirmationDownload,
} from '../../../features/invoicing';
import type { InvoiceDetailSectionProps } from '../../../shared/plugins/plugin.types';
import { useToast } from '../../../shared/ui/toast-provider';
import { useFakturowniaMessages } from '../messages';

export function FakturowniaInvoiceDetailSection({
  invoice,
}: InvoiceDetailSectionProps): ReactElement | null {
  const copy = useFakturowniaMessages().invoiceDetail;
  const upo = useRegulatoryConfirmationDownload();
  const pdf = useInvoiceRenderedDocumentDownload();
  const { showToast } = useToast();
  const { regulatoryStatus: status } = invoice;

  if (invoice.status !== 'issued') return null;

  async function download(file: typeof upo, title: string, description: string): Promise<void> {
    if (!(await file.download(invoice.id))) showToast({ tone: 'error', title, description });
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
      data-testid="fakturownia-ksef"
    >
      <div className="reg-card__header">
        <h4 className="invoice-detail-section__title">{copy.title}</h4>
        <RegulatoryStatusBadge
          status={status}
          labelOverrides={{ 'not-applicable': copy.notSentBadge }}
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
            onClick={() => void download(upo, copy.upoNotReady, copy.upoNotReadyBody)}
            disabled={upo.isDownloading}
          >
            {copy.upo}
          </Button>
          <Button
            tone="ghost"
            className="button--sm"
            onClick={() => void download(pdf, copy.pdfFailed, copy.pdfFailedBody)}
            disabled={pdf.isDownloading}
          >
            {copy.pdf}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
