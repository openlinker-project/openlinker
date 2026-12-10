/**
 * Send-to-packing application service (#4463)
 *
 * One seam for the single-order and the bulk HTTP action: runs the core
 * routing path and names, for a routed order, the warehouses its work went to.
 *
 * @module apps/api/src/orders/application/interfaces
 */
import type { SendOrderToPackingOptions, SendOrderToPackingResult } from '@openlinker/core/orders';

export const SEND_ORDER_TO_PACKING_SERVICE_TOKEN = Symbol('ISendOrderToPackingService');

/** The core result, with the location names of a routed order's work. */
export type SendOrderToPackingOutcome =
  | (Extract<SendOrderToPackingResult, { status: 'routed' }> & {
      /** Distinct, in work order; empty when no location could be read. */
      readonly locationNames: readonly string[];
    })
  | Exclude<SendOrderToPackingResult, { status: 'routed' }>;

export interface ISendOrderToPackingService {
  send(
    internalOrderId: string,
    options?: SendOrderToPackingOptions
  ): Promise<SendOrderToPackingOutcome>;
}
