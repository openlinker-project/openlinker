/**
 * Order status word (#4562)
 *
 * The orders list shows ONE word per order in its Status column. A blocking
 * phase (error tone, e.g. blocked / fulfillment failed) speaks first. Next, a
 * problem health (anything but synced / awaiting dispatch) outranks a quiet
 * phase, so a failed sync is never hidden behind "Ready". Otherwise the phase
 * speaks; with no phase, a health that is news (not a successful sync), then
 * "in progress". Every other badge opens in the
 * status popover.
 *
 * `source` records where the word came from, so the popover can leave that
 * badge out: the details never repeat the headline.
 *
 * @module apps/web/src/features/orders/lib
 */
import type { StatusBadgeTone } from '@openlinker/ui';
import type { OrderLifecyclePhaseValue } from './order-lifecycle-phase.types';
import { ORDER_LIFECYCLE_PHASE_TONE } from './order-lifecycle-phase';
import type { OrderHealthView } from './order-health';

export type OrderStatusWordSource = 'phase' | 'health' | 'fallback';

export interface OrderStatusWord {
  label: string;
  tone: StatusBadgeTone;
  source: OrderStatusWordSource;
}

export interface OrderStatusWordCopy {
  phases: Record<OrderLifecyclePhaseValue, string>;
  inProgress: string;
}

export function deriveOrderStatusWord(
  phase: OrderLifecyclePhaseValue | undefined,
  health: Pick<OrderHealthView, 'key' | 'label' | 'tone'>,
  copy: OrderStatusWordCopy,
): OrderStatusWord {
  const phaseTone = phase ? ORDER_LIFECYCLE_PHASE_TONE[phase] : undefined;
  if (phase && phaseTone === 'error') return { label: copy.phases[phase], tone: 'error', source: 'phase' };
  if (isProblemHealth(health)) return { label: health.label, tone: health.tone, source: 'health' };
  if (phase && phaseTone) return { label: copy.phases[phase], tone: phaseTone, source: 'phase' };
  // No phase: any health that is news speaks (a successful sync is not news).
  if (health.key !== 'synced') return { label: health.label, tone: health.tone, source: 'health' };
  return { label: copy.inProgress, tone: 'neutral', source: 'fallback' };
}

function isProblemHealth(health: Pick<OrderHealthView, 'key' | 'tone'>): boolean {
  return health.key !== 'synced' && health.key !== 'awaiting_dispatch' && (health.tone === 'error' || health.tone === 'warning');
}

/** Which badges the popover hides so it never says the headline word twice. */
export function statusDetailHides(source: OrderStatusWordSource): { phase?: false; health?: false } {
  if (source === 'phase') return { phase: false };
  if (source === 'health') return { health: false };
  return {};
}
