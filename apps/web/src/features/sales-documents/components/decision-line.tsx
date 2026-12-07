/**
 * DecisionLine
 *
 * A routing decision on one line: the document kind and the issuer, or one of the two held states,
 * named by their fix: the rules overlap, or nothing is set.
 *
 * @module features/sales-documents/components
 */
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import type { SalesDocumentDecision, SalesDocumentIssueMode } from '../api/sales-document-channel.types';
import type { SalesDocumentConnectionRef } from '../lib/connection-mark';
import { ConnectionLogo } from './connection-name';
import { DocumentKindChip } from './document-kind-chip';
import { PauseGlyph } from './sales-document-glyphs';

export interface DecisionLineProps {
  decision: SalesDocumentDecision;
  /** The issuing connection; the caller resolves `decision.connectionId`. */
  connection?: SalesDocumentConnectionRef | null;
  /** When the issuer issues; anything but "po opłaceniu" is part of the answer. */
  mode?: SalesDocumentIssueMode;
}

export function DecisionLine({ decision, connection, mode }: DecisionLineProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel.common;
  if (decision.kind === 'unresolved') {
    return (
      <span className="sd-dec sd-dec--held">
        <PauseGlyph size={15} />
        {decision.reason === 'conflicting-rules-equal-priority' ? copy.heldTwoRules : copy.heldNoSetting}
      </span>
    );
  }
  return (
    <span className="sd-dec">
      <DocumentKindChip kind={decision.documentKind} size="sm" />
      <span className="sd-dec__prov" title={connection?.platformLabel}>
        <ConnectionLogo connection={connection ?? null} size={16} prov />
        {connection?.name ?? decision.connectionId}
        {mode && mode !== 'auto' ? `, ${copy.issueModeShort[mode].toLowerCase()}` : ''}
      </span>
    </span>
  );
}
