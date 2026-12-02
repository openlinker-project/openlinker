/**
 * eparagony receipt details (#4330)
 *
 * The eparagony-specific facts on a registered receipt on the order page: who
 * registered it and the link to the e-receipt. Content only; the host owns the
 * "Details from eparagony.pl" disclosure. A link that is not http(s) is never an
 * href.
 *
 * @module plugins/eparagony/components
 */
import type { ReactElement } from 'react';
import type { ReceiptDetailsSectionProps } from '../../../shared/plugins';
import { isSafeHttpUrl } from '../../../shared/lib/is-safe-http-url';
import { FactList, type FactRow } from '../../../shared/ui';
import { useEparagonyMessages } from '../messages';

export function EparagonyReceiptDetailsSection({
  record,
}: ReceiptDetailsSectionProps): ReactElement {
  const copy = useEparagonyMessages().eparagonyReceiptDetails;
  const link = record.artefacts?.find(
    (artefact) => artefact.medium === 'link' && isSafeHttpUrl(artefact.content),
  );
  const rows: FactRow[] = [
    {
      key: 'registeredBy',
      label: copy.registeredBy,
      value: record.signingIdentity ? <code>{record.signingIdentity}</code> : copy.none,
      muted: !record.signingIdentity,
    },
    {
      key: 'eReceipt',
      label: copy.eReceipt,
      value: link ? (
        <a className="status-card__link" href={link.content} target="_blank" rel="noopener noreferrer">
          {copy.openEReceipt}
        </a>
      ) : (
        copy.none
      ),
      muted: !link,
    },
  ];
  return <FactList rows={rows} bare />;
}
