/**
 * Shipment action helpers (#769, #4380)
 *
 * The status-gated action row of the old Shipment panel was replaced by the
 * label card (`LabelCardActions`); what stays here is the shared gating
 * vocabulary both the card and `OrderShipmentPanel` read: which payment
 * statuses block dispatch, and the operator-facing *reason* Generate label is
 * unavailable. Eligibility itself comes from the shared `canRegenerateLabel`
 * (`features/shipments/lib`), so this file cannot disagree with `/shipments`.
 *
 * @module apps/web/src/features/orders/components
 */
import { canRegenerateLabel, CAN_GENERATE } from '../../shipments';
import type { PaymentStatus } from '../api/order-snapshot.schema';
import type {
  GenerateLabelBlock,
  GenerateLabelBlockInput,
  ShipmentActionButtonsCopy,
} from './shipment-action-buttons.types';

/**
 * Payment statuses that BLOCK dispatch (#928). Block-list polarity, not
 * allow-list: only these explicitly block. `paid`, `cod`, `undefined` (payment
 * unknown — PrestaShop / legacy orders), and any future union member the FE
 * doesn't yet handle all permit dispatch, so a new backend value never silently
 * blocks shipping until the FE consciously adds it here.
 *
 * Exported (#1826) — also consumed by `OrderShipmentPanel`'s deep-link
 * auto-open guard, which must apply the same payment gate this button does
 * rather than opening the form unconditionally.
 */
export const PAYMENT_BLOCKS_DISPATCH: ReadonlySet<PaymentStatus> = new Set([
  'awaiting',
  'refunded',
]);

const BLOCK_REASON_KEY = {
  permission: 'permission',
  state: 'state',
  'post-waybill': 'postWaybill',
  route: 'route',
  payment: 'payment',
} as const satisfies Record<GenerateLabelBlock, keyof ShipmentActionButtonsCopy['blockReason']>;

/**
 * Operator-facing sentence per block reason (#1905).
 *
 * Doubles as the disabled button's `aria-label` + `title` AND as the text of
 * the order-detail panel's deep-link explanation Alert, so an ineligible
 * `?retryShipmentId=` landing tells the operator the same thing the greyed
 * button does instead of silently doing nothing.
 */
export function generateLabelBlockReason(
  block: GenerateLabelBlock,
  copy: ShipmentActionButtonsCopy
): string {
  return copy.blockReason[BLOCK_REASON_KEY[block]];
}

/**
 * Single decision point for the Generate-label gate: `null` ⇒ allowed.
 *
 * Shared with `OrderShipmentPanel`'s deep-link auto-open so the form can never
 * open behind a button that refuses the same action (#1826/#1905).
 */
export function resolveGenerateLabelBlock({
  shipment,
  canWrite,
  paymentBlocksDispatch,
  routeUnavailable,
}: GenerateLabelBlockInput): GenerateLabelBlock | null {
  if (!canWrite) return 'permission';
  if (shipment !== null && !canRegenerateLabel(shipment, canWrite)) {
    // The shared predicate returns one boolean for two distinct situations.
    // Split them apart for the message: a generate-able status that was still
    // refused can only have been refused for holding a live waybill, and that
    // one IS recoverable (cancel, then regenerate) — worth saying out loud.
    return CAN_GENERATE.has(shipment.status) ? 'post-waybill' : 'state';
  }
  // A shipment already past the regenerate-able states reports its state
  // first; the route / payment reason is irrelevant once a label exists.
  if (routeUnavailable) return 'route';
  if (paymentBlocksDispatch) return 'payment';
  return null;
}
