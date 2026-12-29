/**
 * ProviderDetails
 *
 * A closed-by-default disclosure: a summary line, a small tag on the right, and
 * the body revealed on open. The tag is caller-worded and carries no fixed
 * meaning. When the facts inside come from a plugin slot ("Details from InPost"),
 * use it to say so ("from the plugin"), so a person reading a carrier-specific
 * number knows it did not come from OpenLinker itself; for OpenLinker's own data
 * it is just a short hint (the label dialog's recipient and insurance rows).
 *
 * @module shared/ui
 */
import type { ReactElement, ReactNode } from 'react';
import { ChevronRightIcon } from '../icons/icons';

export interface ProviderDetailsProps {
  /** The summary line, already worded ("Details from InPost"). */
  summary: string;
  /** The small tag on the right, e.g. "from the plugin" or "optional". */
  sourceTag: string;
  open?: boolean;
  children: ReactNode;
}

export function ProviderDetails({
  summary,
  sourceTag,
  open,
  children,
}: ProviderDetailsProps): ReactElement {
  return (
    <details className="provider-details" open={open}>
      <summary>
        <ChevronRightIcon size={14} />
        {summary}
        <span className="provider-details__from">{sourceTag}</span>
      </summary>
      <div className="provider-details__body">{children}</div>
    </details>
  );
}
