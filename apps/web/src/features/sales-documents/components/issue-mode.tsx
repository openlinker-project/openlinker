/**
 * IssueMode
 *
 * When a connection issues: a property of the connection, so it is said where connections are and
 * never on a rule. A manual connection reads in the warning colour, because nothing happens until
 * someone clicks.
 *
 * @module features/sales-documents/components
 */
import type { ReactElement } from 'react';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { SalesDocumentIssueMode } from '../api/sales-document-channel.types';

export interface IssueModeProps {
  mode: SalesDocumentIssueMode;
  /** The batch run time, e.g. "23:00"; read only for `batch`. */
  batchTime?: string;
  /** "Po opłaceniu" is the default and goes unsaid in lists. */
  quietAuto?: boolean;
}

export function IssueMode({ mode, batchTime = '', quietAuto }: IssueModeProps): ReactElement | null {
  const copy = useMessages('sales-documents').perChannel.common.issueMode;
  if (quietAuto && mode === 'auto') return null;
  const text = mode === 'batch' ? interpolate(copy.batch, { time: batchTime }) : copy[mode];
  return <small className={['sd-mode', mode === 'manual' ? 'is-manual' : ''].filter(Boolean).join(' ')}>{text}</small>;
}
