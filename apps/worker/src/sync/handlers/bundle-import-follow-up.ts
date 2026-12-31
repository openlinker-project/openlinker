/**
 * Follow-up of an automatic bundle import (#4770)
 *
 * A product sync that wrote a bundle definition from the master hands the new
 * versions here: the bundle's stock is republished, because a composition moves
 * the number the bundle may be sold at, and orders held because a multipack had
 * no bundle continue once a definition exists. The same two steps follow an
 * operator's save in the API.
 *
 * Kept in the worker because the products context cannot reach inventory or
 * orders; the import reports what it wrote and the handler acts on it.
 *
 * @module apps/worker/src/sync/handlers
 */

import type { IBundleStockWriteBackService } from '@openlinker/core/inventory';
import type { IOrderProvisioningResumeService } from '@openlinker/core/orders';
import type { ImportedBundleDefinition } from '@openlinker/core/products';
import type { Logger } from '@openlinker/shared/logging';

export interface BundleImportFollowUpDeps {
  bundleStock: IBundleStockWriteBackService;
  provisioningResume: IOrderProvisioningResumeService;
  logger: Logger;
}

/**
 * Republish each imported bundle and, for a new definition, re-drive the orders
 * held for it. Never throws: the definitions are already saved, so a failure
 * here is logged and must not turn a completed product sync into a retried one.
 */
export async function followUpImportedBundles(
  deps: BundleImportFollowUpDeps,
  connectionId: string,
  imported: readonly ImportedBundleDefinition[] | undefined
): Promise<void> {
  for (const bundle of imported ?? []) {
    try {
      await deps.bundleStock.requestRepublish({
        productId: bundle.productId,
        variantId: bundle.variantId,
        changeRef: `v${String(bundle.version)}`,
      });
    } catch (error) {
      deps.logger.warn(
        `bundle_import_republish_failed connectionId=${connectionId} variantId=${bundle.variantId} ` +
          `version=${String(bundle.version)}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    if (!bundle.created) {
      continue;
    }
    try {
      await deps.provisioningResume.resumeMultipackHeldOrders({ variantId: bundle.variantId });
    } catch (error) {
      deps.logger.warn(
        `bundle_import_resume_failed connectionId=${connectionId} variantId=${bundle.variantId}: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  if (imported !== undefined && imported.length > 0) {
    deps.logger.log(
      `Bundle compositions imported from the master: ${String(imported.length)} definition(s) ` +
        `(connection: ${connectionId})`
    );
  }
}
