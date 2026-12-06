/**
 * DecisionLine
 *
 * A routing decision on one line: the document kind and the connection that issues it, or "Held"
 * when routing could not decide.
 *
 * @module features/sales-documents/components
 */
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import type { SalesDocumentDecision } from '../api/sales-document-channel.types';
import type { SalesDocumentConnectionRef } from '../lib/connection-mark';
import { ConnectionLogo } from './connection-name';
import { DocumentKindChip } from './document-kind-chip';
import { PauseGlyph } from './sales-document-glyphs';

export interface DecisionLineProps {
  decision: SalesDocumentDecision;
  /** The issuing connection; the caller resolves `decision.connectionId`. */
  connection?: SalesDocumentConnectionRef | null;
}

export function DecisionLine({ decision, connection }: DecisionLineProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel.common;
  if (decision.kind === 'unresolved') {
    return (
      <span className="sd-dec sd-dec--held">
        <PauseGlyph size={15} />
        {copy.held}
      </span>
    );
  }
  return (
    <span className="sd-dec">
      <DocumentKindChip kind={decision.documentKind} size="sm" />
      <span className="sd-dec__prov" title={connection?.platformLabel}>
        <ConnectionLogo connection={connection ?? null} size={16} />
        {connection?.name ?? decision.connectionId}
      </span>
    </span>
  );
}
