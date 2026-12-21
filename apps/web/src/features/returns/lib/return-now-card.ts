/**
 * Which "now" card the return page leads with (#4624, mockup rma-v2).
 *
 * The page answers one question first: what does this return need from the
 * operator right now. The answer is derived from the record alone, first match
 * wins, so two cards can never claim the same return.
 *
 * - `cancelled` - the channel cancelled it and nothing came back.
 * - `declined` - OpenLinker or the channel refused it.
 * - `closed` - every line is refunded (or settles nothing) and custody is finished.
 * - `request` - the channel asks for an approval and none was given yet.
 * - `channel-refunded` - the money already went back while goods are still due.
 * - `awaiting-parcel` - nothing has arrived yet.
 * - `settle` - goods are in; decide the money.
 *
 * @module apps/web/src/features/returns/lib
 */
import type { ReturnDetail } from '../api/returns.types';

export const ReturnNowCardValues = [
  'cancelled',
  'declined',
  'closed',
  'request',
  'channel-refunded',
  'awaiting-parcel',
  'settle',
] as const;
export type ReturnNowCard = (typeof ReturnNowCardValues)[number];

const CUSTODY_FINISHED = new Set(['disposed', 'not_returned']);
const MONEY_SETTLED = new Set(['refunded', 'not_refundable']);

export function deriveReturnNowCard(detail: ReturnDetail): ReturnNowCard {
  const received = detail.lines.some((line) => line.quantityReceived > 0);
  if (detail.sourceCancelledAt !== null && !received) return 'cancelled';
  if (detail.declinedAt !== null) return 'declined';
  const lines = detail.lines;
  const anyRefunded = lines.some((line) => line.moneyState === 'refunded') || detail.refunds.length > 0;
  if (
    lines.length > 0 &&
    anyRefunded &&
    lines.every((line) => CUSTODY_FINISHED.has(line.custodyState) && MONEY_SETTLED.has(line.moneyState))
  ) {
    return 'closed';
  }
  if (detail.authorizeAvailability.supported && detail.authorizedAt === null && !received) return 'request';
  if (anyRefunded && !received) return 'channel-refunded';
  if (!received) return 'awaiting-parcel';
  return 'settle';
}
