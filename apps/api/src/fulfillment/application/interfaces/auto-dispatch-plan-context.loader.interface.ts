/**
 * Auto-Dispatch Plan Context Loader - contract (#2729)
 *
 * Every fact `planAutoDispatch` needs for ONE fulfilment work, already read. The
 * settings preview and the bench label route both take it from here, so neither
 * reads (or decides) anything on its own.
 *
 * @module apps/api/src/fulfillment/application/interfaces
 */
import type { FulfillmentWorkView } from '@openlinker/core/fulfillment';
import type { Order, OrderRecord } from '@openlinker/core/orders';
import type {
  AutoDispatchParcelProfile,
  DeliveryIntent,
  ParcelRequirements,
} from '@openlinker/core/shipping';

export const AUTO_DISPATCH_PLAN_CONTEXT_LOADER_TOKEN = Symbol('IAutoDispatchPlanContextLoader');

export interface AutoDispatchPlanContext {
  readonly record: OrderRecord;
  /** `null` when the order snapshot is not readable (yet). */
  readonly order: Order | null;
  readonly parcelProfile: AutoDispatchParcelProfile | null;
  readonly variantWeightGrams: ReadonlyMap<string, number | null | undefined>;
  /**
   * The carrier's declared requirements for a delivery intent, or `null` when
   * none can be known (an OMP-fulfilled resolution, a carrier that declares
   * none, or one that could not be resolved).
   */
  readonly requirementsFor: (deliveryIntent: DeliveryIntent) => ParcelRequirements | null;
}

export interface IAutoDispatchPlanContextLoader {
  /** `null` when the work's order record does not exist. */
  load(work: FulfillmentWorkView): Promise<AutoDispatchPlanContext | null>;
}
