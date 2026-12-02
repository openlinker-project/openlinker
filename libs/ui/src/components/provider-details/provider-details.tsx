/**
 * ProviderDetails
 *
 * A closed-by-default disclosure for what only the provider knows ("Details from
 * InPost"). The facts inside come from a plugin slot, so the tag on the right
 * says so: a person reading a carrier-specific number should know it did not come
 * from OpenLinker itself.
 *
 * @module shared/ui
 */
import type { ReactElement, ReactNode } from 'react';
import { ChevronRightIcon } from '../icons/icons';

export interface ProviderDetailsProps {
  /** The summary line, already worded ("Details from InPost"). */
  summary: string;
  /** The small tag on the right ("from the plugin"). */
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
