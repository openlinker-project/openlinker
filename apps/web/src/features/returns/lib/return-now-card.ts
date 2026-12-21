/**
 * Which "now" card the return page leads with (#4624, mockup rma-v2).
 *
 * The page answers one question first: what does this return need from the
 * operator right now. The answer is derived from the record alone, first match
 * wins, so two cards can never claim the same return.
 *
 * - `cancelled` - the channel cancelled it and nothing came back.
 * - `declined` - OpenLinker or the channel refused it.
 * - `closed` - money moved and the goods are decided (or nothing is left to settle).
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

export function deriveReturnNowCard(detail: ReturnDetail): ReturnNowCard {
  const lines = detail.lines;
  const received = lines.some((line) => line.quantityReceived > 0);
  if (detail.sourceCancelledAt !== null && !received) return 'cancelled';
  if (detail.declinedAt !== null) return 'declined';
  // Any recorded refund means money already moved: the page never offers a
  // second full refund on top of it (a partial top-up lives in the details).
  const moneyMoved = detail.refunds.length > 0 || lines.some((line) => line.moneyState === 'refunded');
  if (moneyMoved && lines.length > 0 && lines.every((line) => CUSTODY_FINISHED.has(line.custodyState))) {
    return 'closed';
  }
  if (detail.authorizeAvailability.supported && detail.authorizedAt === null && !received) return 'request';
  if (moneyMoved && !received) return 'channel-refunded';
  if (!received) return 'awaiting-parcel';
  return moneyMoved ? 'closed' : 'settle';
}
