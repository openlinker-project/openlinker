/**
 * Order Parcel Context Service Interface (#4662)
 *
 * What an order tells about its parcel: whether it must not leave, and until
 * when the channel promised it. The one read behind the shipment status and
 * both hand-over refusals, so a screen and a refusal cannot disagree.
 *
 * @module libs/core/src/orders/application/interfaces
 */
import type { OrderParcelContext } from '../../domain/types/display-status.types';

export interface IOrderParcelContextService {
  /** Two queries whatever the number of ids. An order OpenLinker never recorded is absent. */
  getForOrders(internalOrderIds: readonly string[]): Promise<Map<string, OrderParcelContext>>;
}
