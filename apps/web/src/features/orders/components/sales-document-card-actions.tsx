/**
 * Sales document card actions, order-detail variant (#4329)
 *
 * The action row of the shared sales document card. WHICH actions exist is the
 * resolver's decision (the same one the bench reads); this component runs the
 * ones whose flow lives in a hook or a host handler and offers nothing it cannot
 * run. Email is drawn only when the host passes a handler; the panel's moves focus
 * to the existing `SendDocumentEmail` control (it owns its own recipient,
 * history and permission).
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement } from 'react';
import { useApiClient } from '../../../app/api/api-client-provider';
import {
  useInvoiceRenderedDocumentDownload,
  useInvoiceSourceDocument,
  useRegulatoryConfirmationDownload,
} from '../../invoicing';
import {
  CardActions,
  NoteIcon,
  PrinterIcon,
  type CardAction,
  type CardOverflowAction,
} from '../../../shared/ui';
import { printBlob } from '../../../shared/lib/print-blob';
import { useToast } from '../../../shared/ui/toast-provider';
import {
  useDocumentCardCopy,
  type SalesDocumentCardActionId,
  type SalesDocumentCardState,
} from '../../sales-documents';

export interface SalesDocumentCardActionsProps {
  state: SalesDocumentCardState;
  /** The invoice the card is about; `null` for a receipt. */
  invoiceId: string | null;
  /** Provider platform, to pick the preview and the XML wording. */
  platformType: string | null;
  /** Host handlers for flows that live in the panel. An absent one hides its action. */
  handlers: Partial<Record<SalesDocumentCardActionId, () => void>>;
}

export function SalesDocumentCardActions(props: SalesDocumentCardActionsProps): ReactElement | null {
  const { state, invoiceId } = props;
  const copy = useDocumentCardCopy().actions;
  const apiClient = useApiClient();
  const { showToast } = useToast();
  const rendered = useInvoiceRenderedDocumentDownload();
  const source = useInvoiceSourceDocument();
  const upo = useRegulatoryConfirmationDownload();

  const fail = (): void => {
    showToast({ tone: 'warning', description: copy.failed });
  };

  const run: Partial<Record<SalesDocumentCardActionId, () => void>> = { ...props.handlers };
  if (invoiceId !== null) {
    run.print = (): void => {
      void apiClient.invoicing
        .downloadDocument(invoiceId, 'rendered')
        .then((blob) => {
          if (!printBlob(blob)) fail();
        })
        .catch(fail);
    };
    run.view = (): void => {
      void rendered.download(invoiceId).then((ok) => {
        if (!ok) fail();
      });
    };
    run.downloadXml = (): void => {
      void source.downloadXml(invoiceId).then((error) => {
        if (error !== null) fail();
      });
    };
    run.downloadUpo = (): void => {
      void upo.download(invoiceId).then((ok) => {
        if (!ok) fail();
      });
    };
  }

  const actions: CardAction[] = [];
  const overflow: CardOverflowAction[] = [];
  for (const action of state.actions) {
    const handler = run[action.id];
    // An action with no flow behind it is never drawn, so nothing here can
    // promise what it cannot do. Email has none of its own: the host's handler
    // moves focus to the existing `SendDocumentEmail` control, which owns the
    // recipient, the history and the permission.
    if (handler === undefined) continue;
    // The KSeF FA(3) preview is the plugin's own section, not a download.
    if (action.id === 'view' && props.platformType === 'ksef') continue;
    const label =
      action.id === 'view' && state.noun === 'receipt'
        ? copy.viewReceipt
        : action.id === 'issueNow' && state.noun === 'invoice'
          ? copy.issueNowInvoice
          : copy[action.id];
    if (action.overflow) {
      overflow.push({ key: action.id, label, onClick: handler });
    } else {
      actions.push({
        key: action.id,
        label,
        icon:
          action.id === 'print' ? (
            <PrinterIcon size={14} />
          ) : action.id === 'view' ? (
            <NoteIcon size={14} />
          ) : undefined,
        tone: action.emphasis === 'primary' ? 'primary' : 'quiet',
        onClick: handler,
      });
    }
  }
  if (actions.length === 0 && overflow.length === 0) return null;
  return <CardActions actions={actions} overflow={overflow} moreLabel={copy.more} />;
}
