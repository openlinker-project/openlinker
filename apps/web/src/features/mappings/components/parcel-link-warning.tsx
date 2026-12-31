/**
 * ParcelLinkWarning (#4739)
 *
 * Some sales channels (InPost Buy) find an order's parcel by themselves, from
 * the label, and link only the labels of their own carrier. This notice sits
 * next to a chosen carrier, before the operator saves a routing rule or buys a
 * label, and says what happens to the parcel.
 *
 * The backend gives the verdict; the text comes from the source channel's
 * plugin (`parcelLink`), with a generic text when the plugin gives none. The
 * operator can still continue: only a new rule for a method that only the
 * channel's carrier delivers is refused, by the backend.
 *
 * @module apps/web/src/features/mappings/components
 */

import type { ReactElement } from 'react';
import { Alert } from '@openlinker/ui';
import { useMessages } from '../../../shared/i18n';
import { usePlatform } from '../../../shared/plugins';
import type { ParcelLinkVerdict } from '../api/mappings.types';

interface ParcelLinkWarningProps {
  /** The order source's platform, whose plugin words the notice. */
  sourcePlatformType: string | undefined;
  /** `null` (no warning applies) renders nothing, like `links`. */
  verdict: ParcelLinkVerdict | null;
  /** The delivery method is one that only the channel's carrier delivers. */
  carrierOnlyMethod?: boolean;
  className?: string;
}

export function ParcelLinkWarning({
  sourcePlatformType,
  verdict,
  carrierOnlyMethod = false,
  className,
}: ParcelLinkWarningProps): ReactElement | null {
  const copy = useMessages('mappings').parcelLink;
  const words = usePlatform(sourcePlatformType)?.parcelLink;
  if (verdict === null || verdict === 'links') return null;

  if (verdict === 'does-not-link' && carrierOnlyMethod) {
    return (
      <Alert tone="error" density="compact" className={className} data-testid="parcel-link-warning">
        {words?.carrierOnlyMethod ?? copy.carrierOnlyMethod}
      </Alert>
    );
  }
  const text =
    verdict === 'may-not-link'
      ? (words?.brokerCarrier ?? copy.brokerCarrier)
      : (words?.otherCarrier ?? copy.otherCarrier);
  return (
    <Alert tone="warning" density="compact" className={className} data-testid="parcel-link-warning">
      {text}
    </Alert>
  );
}
