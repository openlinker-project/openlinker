/**
 * Label card status (#4665)
 *
 * The status word on the label card: the parcel's own, and the order's while the
 * parcel must not leave. Both come from the API; this only says which one speaks.
 *
 * @module apps/web/src/features/shipments/lib
 */
import type { DisplayStatus, DisplayStatusKind } from '../api/display-status.types';
import type { LabelCardStage } from './label-card-state.types';

/** Nothing has left yet, so a stopped order stops the card too. */
const NOT_LEFT: ReadonlySet<LabelCardStage> = new Set(['none', 'pending', 'buying', 'generated']);
/** States of the carrier route, not of a parcel: the card names them itself. */
const ROUTE_ONLY: ReadonlySet<LabelCardStage> = new Set(['doubt', 'shop', 'outside', 'off', 'unmapped', 'unknown']);

export function labelCardKind(
  stage: LabelCardStage,
  order: DisplayStatus | null | undefined,
  parcel: DisplayStatus | null | undefined,
): DisplayStatusKind | null {
  if (ROUTE_ONLY.has(stage)) return null;
  if (order?.kind === 'off') return 'off';
  if (NOT_LEFT.has(stage) && (order?.kind === 'hold' || order?.kind === 'bad')) return order.kind;
  return parcel?.kind ?? 'todo';
}
