/**
 * Shipping-notice read mapping (#4385)
 *
 * Turns the stored per-connection record into the response entries: the
 * source channel first, then shop copies, and the platform error text only for
 * an admin (it can carry a platform message an operator or viewer has no use
 * for). Pure, so the role rule is testable without a controller.
 *
 * @module apps/api/src/orders/http
 */
import type { ShippingNotice } from '@openlinker/core/orders';

import type { OrderShippingNoticeEntryDto } from './dto/order-shipping-notice-entry.dto';

/**
 * An access refusal in the stored answer ("... returned HTTP 403 ..."). Only
 * the status leaves the server, so a non-admin learns THAT the channel refused
 * access without the platform text (#4464).
 */
const ACCESS_DENIED = /\bHTTP\s+(401|403)\b/;

export function accessDeniedStatusOf(detail: string | undefined): number | undefined {
  const match = detail === undefined ? null : ACCESS_DENIED.exec(detail);
  return match ? Number(match[1]) : undefined;
}

export function toShippingNoticeDtos(
  notice: ShippingNotice,
  sourceConnectionId: string,
  isAdmin: boolean
): OrderShippingNoticeEntryDto[] {
  const entries = Object.entries(notice).map(
    ([connectionId, entry]): OrderShippingNoticeEntryDto => {
      const accessDeniedStatus =
        entry.state === 'rejected' ? accessDeniedStatusOf(entry.detail) : undefined;
      return {
        connectionId,
        role: connectionId === sourceConnectionId ? 'source' : 'mirror',
        state: entry.state,
        at: entry.at,
        ...(isAdmin && entry.detail ? { errorDetail: entry.detail } : {}),
        ...(accessDeniedStatus !== undefined ? { accessDeniedStatus } : {}),
        ...(entry.warning ? { warning: entry.warning } : {}),
      };
    }
  );
  // Source first; the rest keep their stored order, which is stable per record.
  return [
    ...entries.filter((entry) => entry.role === 'source'),
    ...entries.filter((entry) => entry.role === 'mirror'),
  ];
}
