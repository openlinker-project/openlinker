/**
 * DocumentKindChip
 *
 * The kind of document a decision gives: an invoice or a receipt, with its glyph.
 *
 * @module features/sales-documents/components
 */
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import { InvoiceGlyph, ReceiptGlyph } from './sales-document-glyphs';

export type DocumentKindChipSize = 'sm' | 'md' | 'lg';

export interface DocumentKindChipProps {
  kind: ConcreteDocumentKind;
  size?: DocumentKindChipSize;
}

export function DocumentKindChip({ kind, size = 'md' }: DocumentKindChipProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel.common.kind;
  const glyphSize = size === 'lg' ? 20 : 15;
  const isInvoice = kind === 'invoice';
  return (
    <span className={`sd-doc sd-doc--${isInvoice ? 'invoice' : 'receipt'} sd-doc--${size}`}>
      {isInvoice ? <InvoiceGlyph size={glyphSize} /> : <ReceiptGlyph size={glyphSize} />}
      {isInvoice ? copy.invoice : copy.receipt}
    </span>
  );
}
