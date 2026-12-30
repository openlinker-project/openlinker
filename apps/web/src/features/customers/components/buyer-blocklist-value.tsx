/**
 * What a blocklist entry blocks (#3599): the value itself, or its short hash
 * when OpenLinker cannot show it.
 *
 * @module apps/web/src/features/customers/components
 */
import type { ReactElement } from 'react';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { BuyerBlocklistEntry } from '../api/buyer-blocklist.types';

const SHORT_HASH_LENGTH = 12;

type ShownEntry = Pick<BuyerBlocklistEntry, 'value' | 'valueHash'>;

/** The same text for a place that takes only a string, such as an aria-label. */
export function useBlocklistValueText(): (entry: ShownEntry) => string {
  const copy = useMessages('buyer-blocklist');
  return (entry) =>
    entry.value ?? interpolate(copy.hash, { hash: entry.valueHash.slice(0, SHORT_HASH_LENGTH) });
}

export function BuyerBlocklistValue({ entry }: { entry: ShownEntry }): ReactElement {
  const toText = useBlocklistValueText();
  return <span className="mono-text">{toText(entry)}</span>;
}
