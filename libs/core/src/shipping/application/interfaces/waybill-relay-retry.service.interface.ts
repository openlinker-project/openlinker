/**
 * Waybill Relay Retry Service Interface (#4464)
 *
 * The operator's "send the tracking number again" for one order.
 *
 * @module libs/core/src/shipping/application/interfaces
 */
import type { WaybillRelayRetryResult } from '../types/waybill-relay-retry.types';

export interface IWaybillRelayRetryService {
  /**
   * Re-send the dispatch notice and tracking number for every outbound
   * shipment of the order whose relay did not land. Each path runs through
   * the same claim or status gate as the automatic one, so a retry racing a
   * poll tick cannot send twice.
   */
  retryForOrder(orderId: string): Promise<WaybillRelayRetryResult>;
}
