/**
 * WooCommerce helpers for the RMA e2e specs (#4624).
 *
 * The local WooCommerce of the olrma stack is driven with `wp eval` in its
 * container, and its orders reach OpenLinker through the order poll.
 *
 * @module apps/e2e/src/support
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import type { RmaOl } from './rma-ol';
import { findOrderByNumber } from './rma-shopify-flow';

const run = promisify(execFile);
const WC_CONTAINER = process.env.E2E_WC_CONTAINER ?? 'olrma-woocommerce';

/** Runs PHP inside the WordPress container and returns what it echoed. */
export async function wp(php: string): Promise<string> {
  const { stdout } = await run('docker', ['exec', WC_CONTAINER, 'wp', '--allow-root', 'eval', php]);
  return stdout;
}

/** The OpenLinker order id once the WooCommerce order poll picked it up. */
export async function wooOrderInOl(
  ol: RmaOl,
  jobs: { trigger(input: { connectionId: string; jobType: string }): Promise<string> },
  connectionId: string,
  wooOrderId: string,
): Promise<string> {
  const found = await ol.waitFor(`WooCommerce order ${wooOrderId} in OpenLinker`, async () => {
    await jobs.trigger({ connectionId, jobType: 'marketplace.orders.poll' });
    return findOrderByNumber(ol, connectionId, wooOrderId);
  });
  return found.internalOrderId;
}
