/**
 * The job of a shop product check (#4729)
 *
 * Both the operator's click and a job that ran out of time queue the next one, so the
 * type, the lane key and the payload are written down once. The step is part of the key:
 * a key is kept for good, and the same check needs a new one for every job.
 *
 * @module libs/core/src/listings/application/services
 */
import type { JobEnqueuePort, ShopProductLinkPayloadV1 } from '@openlinker/core/sync';

import type { ShopProductLinkCheck } from '../../domain/types/shop-product-link.types';

export async function enqueueShopProductLinkJob(
  jobs: JobEnqueuePort,
  { connectionId, checkId, step }: ShopProductLinkCheck
): Promise<void> {
  const payload: ShopProductLinkPayloadV1 = { schemaVersion: 1, checkId };
  await jobs.enqueueJob({
    jobType: 'shop.product.link',
    connectionId,
    payload: { ...payload },
    idempotencyKey: `shop:${connectionId}:product:link:${checkId}:${step}`,
  });
}
