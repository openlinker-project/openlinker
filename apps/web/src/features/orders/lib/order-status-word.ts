/**
 * Order status word (#4562)
 *
 * The orders list shows ONE word per order in its Status column, taken from the
 * lifecycle phase. Only when the order carries no phase does health speak (and
 * only a health that is news - a successful sync is not), otherwise the row
 * reads "in progress". Every other badge opens in the status popover.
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
  if (phase) return { label: copy.phases[phase], tone: ORDER_LIFECYCLE_PHASE_TONE[phase], source: 'phase' };
  if (health.key !== 'synced') return { label: health.label, tone: health.tone, source: 'health' };
  return { label: copy.inProgress, tone: 'neutral', source: 'fallback' };
}

/** Which badges the popover hides so it never says the headline word twice. */
export function statusDetailHides(source: OrderStatusWordSource): { phase?: false; health?: false } {
  if (source === 'phase') return { phase: false };
  if (source === 'health') return { health: false };
  return {};
}
