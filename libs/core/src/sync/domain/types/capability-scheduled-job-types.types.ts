/**
 * Capability -> scheduled job types (#4460)
 *
 * Which recurring job types the scheduler plans for a connection because it
 * has a capability enabled. When an operator switches a capability off, the
 * queued jobs of these types can never succeed (every one resolves the
 * capability through `getCapabilityAdapter`, which refuses a disabled one), so
 * they are discarded instead of being left to retry into `dead` rows.
 *
 * Pure rule beside its data (engineering-standards § the pure-rule exception).
 *
 * @module domain/types
 */
import type { JobType } from './sync-job.types';

/**
 * shortcut: hand-kept list of the scheduler's own tasks (core descriptors in
 * apps/worker/src/scheduler/scheduler.service.ts plus each plugin's
 * `*-scheduler-tasks.ts`). The worker scheduler spec pins the core half; a new
 * plugin task missing here only means its queued jobs go `dead` as before.
 */
export const SCHEDULED_JOB_TYPES_BY_CAPABILITY: Readonly<Record<string, readonly JobType[]>> = {
  OrderSource: [
    'marketplace.orders.poll',
    'marketplace.returns.poll',
    'marketplace.returns.statusSync',
    'marketplace.buyerMessages.poll',
    'marketplace.sourceFulfillment.statusSync',
    'marketplace.notifications.drain',
    'automation.trigger.deadlineSweep',
    'returns.orphan.reconcile',
    'marketplace.order.fxStampSweep',
    'orders.taxRate.backfill',
  ],
  OfferManager: [
    'marketplace.offers.sync',
    'marketplace.offers.relink',
    'marketplace.offer.statusSync',
    'marketplace.offerQuantity.reconcile',
    'marketplace.offer.pauseStaleSweep',
    'destination.taxonomy.sync',
  ],
  ProductPublisher: [
    'shop.product.statusSync',
    'marketplace.offer.pauseStaleSweep',
    'destination.taxonomy.sync',
  ],
  InventoryMaster: ['master.inventory.syncAll'],
  ProductMaster: ['master.product.syncAll', 'master.product.syncDelta', 'master.product.reconcile'],
  ShippingProviderManager: [
    'marketplace.shipment.statusSync',
    'shipping.pickupPoint.refreshFrequent',
  ],
  OrderProcessorManager: ['marketplace.fulfillment.statusSync'],
  Invoicing: [
    'invoicing.regulatoryStatus.reconcile',
    'invoicing.offlineSubmission.resubmit',
    'invoicing.pendingRecovery.sweep',
  ],
  FulfillmentExecutor: ['fulfillment.work.statusPoll'],
  Fiscalization: ['fiscalization.registration.reconcile'],
};

/**
 * The job types to discard when `disabled` capabilities are switched off and
 * `stillEnabled` remain. A job type another still-enabled capability also
 * schedules is kept (e.g. the stale-pause sweep runs for offers AND shop
 * products), so switching one role off never drops the other's work.
 */
export function jobTypesToDiscardOnCapabilityOff(
  disabled: readonly string[],
  stillEnabled: readonly string[]
): JobType[] {
  const kept = new Set(stillEnabled.flatMap((c) => SCHEDULED_JOB_TYPES_BY_CAPABILITY[c] ?? []));
  const discard = new Set(
    disabled.flatMap((c) => SCHEDULED_JOB_TYPES_BY_CAPABILITY[c] ?? []).filter((t) => !kept.has(t))
  );
  return [...discard];
}
