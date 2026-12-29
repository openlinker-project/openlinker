/**
 * PrestaShop order slip mapper (#4624 E7)
 *
 * A credit slip (`order_slip`) is how a PrestaShop admin records a refund: a
 * standard or partial refund on the order page writes one, naming the order
 * details it covers. Mapped to the neutral refund observation so a return is
 * settled by order line, never by amount.
 *
 * @module libs/integrations/prestashop/src/infrastructure/mappers
 */
import type { SourceRefundObservation } from '@openlinker/core/orders';

export interface PrestashopOrderSlip {
  id?: number | string;
  amount?: string;
  shipping_cost_amount?: string;
  date_add?: string;
  associations?: {
    order_slip_details?: Array<{
      id_order_detail?: number | string;
      product_quantity?: number | string;
    }>;
  };
}

export function toPrestashopRefundObservations(
  slips: readonly PrestashopOrderSlip[],
  currency: string
): SourceRefundObservation[] {
  return slips
    .filter((s) => s.id !== undefined && s.amount !== undefined)
    .map((s) => {
      // `amount` is the products refunded; a refunded delivery is booked beside it.
      const total = Number(s.amount) + Number(s.shipping_cost_amount ?? 0);
      const at = s.date_add ? new Date(s.date_add) : null;
      const lines = (s.associations?.order_slip_details ?? [])
        .filter((d) => d.id_order_detail !== undefined && Number(d.product_quantity ?? 0) > 0)
        .map((d) => {
          const units = Number(d.product_quantity);
          return {
            sourceOrderLineId: String(d.id_order_detail),
            ...(Number.isInteger(units) ? { quantity: units } : {}),
          };
        });
      return {
        externalRefundId: `slip:${String(s.id)}`,
        amount: total.toFixed(2),
        currency,
        occurredAt: at === null || isNaN(at.getTime()) ? null : at,
        ...(lines.length > 0 ? { lines } : {}),
      };
    });
}
