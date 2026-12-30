/**
 * Return List Row (#4624 E7)
 *
 * What a returns list row asks of the operator and by when. Read from the list
 * projection alone (counters, complaint, summary), so the list issues no
 * per-row request. The return page derives the same question from the full
 * detail; the two agree because both read the same facts in the same order.
 *
 * @module apps/web/src/features/returns/lib
 */
import type { ReturnListItem } from '../api/returns.types';
import { undisposedQuantity } from './return-row';

export type ListNextTone = 'normal' | 'problem' | 'muted';
export type ListNextKind =
  | 'match-order'
  | 'restock-blocked'
  | 'accept-request'
  | 'item-return'
  | 'decide'
  | 'finish-receiving'
  | 'refund'
  | 'await-parcel'
  | 'cancelled'
  | 'declined'
  | 'done';

export interface ListNext {
  kind: ListNextKind;
  tone: ListNextTone;
  /** Units concerned, where the step names a count. */
  count?: number;
}

export function deriveListNext(item: ReturnListItem): ListNext {
  const received = item.counters.quantityReceived;
  if (item.internalOrderId === null) return { kind: 'match-order', tone: 'problem' };
  if (item.restockBlocked === true) return { kind: 'restock-blocked', tone: 'problem' };
  if (item.sourceCancelledAt !== null && received === 0) return { kind: 'cancelled', tone: 'muted' };
  if (item.declinedAt !== null) return { kind: 'declined', tone: 'muted' };
  if (item.authorizedAt === null && item.rawStatus === 'REQUESTED') return { kind: 'accept-request', tone: 'normal' };
  if (item.kind === 'complaint' && item.complaint && item.complaint.decision === null) {
    return item.complaint.asksItemReturn !== false &&
      item.complaint.itemReturn === null &&
      received === 0
      ? { kind: 'item-return', tone: 'normal' }
      : { kind: 'decide', tone: 'normal' };
  }
  const undisposed = undisposedQuantity(item.counters);
  if (undisposed > 0) return { kind: 'finish-receiving', tone: 'normal', count: undisposed };
  if (item.summary?.refundDueAt) return { kind: 'refund', tone: 'normal' };
  if (received === 0) return { kind: 'await-parcel', tone: 'muted' };
  return { kind: 'done', tone: 'muted' };
}

export type ListDueTone = 'normal' | 'urgent';

export interface ListDue {
  /** ISO instant the step is due. */
  at: string;
  tone: ListDueTone;
  /** What happens when nobody acts in time; null when nothing does. */
  after: 'deemed-accepted' | null;
}

/** Two days or less left is urgent. */
const URGENT_MS = 2 * 86_400_000;

export function deriveListDue(item: ReturnListItem, now: Date = new Date()): ListDue | null {
  const complaint = item.kind === 'complaint' && !!item.complaint && item.complaint.decision === null;
  const at = complaint ? item.complaint?.deadlineAt ?? null : item.summary?.refundDueAt ?? null;
  if (at === null) return null;
  const left = new Date(at).getTime() - now.getTime();
  return {
    at,
    tone: left <= URGENT_MS ? 'urgent' : 'normal',
    after: complaint && item.complaint?.deadlineEffect === 'deemed-accepted' ? 'deemed-accepted' : null,
  };
}

/** Whole days from `now` to `at`, rounded up; 0 when it is due today or overdue. */
export function daysLeft(at: string, now: Date = new Date()): number {
  return Math.max(0, Math.ceil((new Date(at).getTime() - now.getTime()) / 86_400_000));
}
