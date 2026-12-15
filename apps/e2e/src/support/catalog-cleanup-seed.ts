/**
 * Catalog cleanup seed (#4566)
 *
 * The catalog and orders cleanup (#4556) changed what the products and orders
 * lists show for states a fresh stack does not hold on its own: a product with
 * an offer on a marketplace, a sandbox channel, an order whose destination sync
 * failed and is late to ship, an order that synced. No HTTP API manufactures an
 * offer mapping or a failed destination sync, so these rows go straight into
 * Postgres - the documented exception `oms-mvp-g05-seed.ts` and `bench-seed.ts`
 * already make.
 *
 * Every row carries a fixed id owned by this module; `seedCatalogCleanup`
 * deletes them first and `clearCatalogCleanup` deletes them again, so a retry
 * or a crashed run leaves no residue the next run trips over.
 *
 * @module support
 */
import pg from 'pg';
import type { ApiClient } from '../api/api-client';
import type { Product } from '../api/api.types';
import { resolveEnv } from '../config/env';
import { assertSeedableDatabase } from './assert-seedable-database';

type Client = InstanceType<typeof pg.Client>;

/** A sandbox Erli connection: it can create offers, so the products list offers "+ Publish". */
export const CC_MARKETPLACE_CONNECTION_ID = 'cc456600-0000-4000-a000-000000000001';
export const CC_MARKETPLACE_NAME = 'E2E catalog cleanup Erli';
/** A disabled destination shop the failed order could not be written to. */
const CC_DESTINATION_CONNECTION_ID = 'cc456600-0000-4000-a000-000000000002';
const CC_OFFER_EXTERNAL_ID = 'e2e-cc4566-offer-0001';

export const CC_ORDERS = {
  failed: { id: 'ol_order_e2ecc4566failed00001', number: 'E2E-CC-FAILED-001' },
  synced: { id: 'ol_order_e2ecc4566synced00001', number: 'E2E-CC-SYNCED-001' },
} as const;

export const CC_FAILED_REASON = 'E2E catalog cleanup: the shop refused the order';

export interface CatalogCleanupSeed {
  /** The variant that now has an offer on the seeded marketplace, if the stack had one to pick. */
  readonly listedVariantId: string | null;
}

async function withClient<T>(label: string, run: (client: Client) => Promise<T>): Promise<T> {
  assertSeedableDatabase(label);
  const client = new pg.Client({ connectionString: resolveEnv().databaseUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

async function deleteRows(client: Client): Promise<void> {
  await client.query(`DELETE FROM order_records WHERE "internalOrderId" = ANY($1::text[])`, [
    Object.values(CC_ORDERS).map((o) => o.id),
  ]);
  await client.query(`DELETE FROM identifier_mappings WHERE "connectionId" = $1`, [
    CC_MARKETPLACE_CONNECTION_ID,
  ]);
  await client.query(`DELETE FROM connections WHERE id = ANY($1::uuid[])`, [
    [CC_MARKETPLACE_CONNECTION_ID, CC_DESTINATION_CONNECTION_ID],
  ]);
}

function snapshot(orderNumber: string): string {
  return JSON.stringify({
    orderNumber,
    shippingAddress: { firstName: 'Anna', lastName: 'Kowalska', country: 'PL', city: 'Kraków' },
    items: [],
  });
}

/**
 * Writes the connections, one offer mapping (on `listVariantId`, when given)
 * and the two orders. Returns what it could seed.
 */
export async function seedCatalogCleanup(listVariantId: string | null): Promise<CatalogCleanupSeed> {
  return withClient('seedCatalogCleanup', async (client) => {
    await deleteRows(client);
    // No enabled capabilities: no scheduler task ever runs against these rows.
    await client.query(
      `INSERT INTO connections (id, "platformType", name, status, config, "credentialsRef", "adapterKey", "enabledCapabilities")
       VALUES ($1, 'erli', $2, 'active', '{"environment":"sandbox"}'::jsonb, 'db:e2e-cc4566-erli', 'erli.shopapi.v1', '[]'::jsonb),
              ($3, 'prestashop', 'E2E catalog cleanup shop', 'disabled', '{}'::jsonb, 'db:e2e-cc4566-shop', NULL, '[]'::jsonb)`,
      [CC_MARKETPLACE_CONNECTION_ID, CC_MARKETPLACE_NAME, CC_DESTINATION_CONNECTION_ID],
    );
    if (listVariantId !== null) {
      await client.query(
        `INSERT INTO identifier_mappings ("entityType", "internalId", "externalId", "platformType", "connectionId")
         VALUES ('Offer', $1, $2, 'erli', $3)`,
        [listVariantId, CC_OFFER_EXTERNAL_ID, CC_MARKETPLACE_CONNECTION_ID],
      );
    }
    const failedStatus = JSON.stringify([
      { destinationConnectionId: CC_DESTINATION_CONNECTION_ID, status: 'failed', error: CC_FAILED_REASON },
    ]);
    const syncedStatus = JSON.stringify([
      {
        destinationConnectionId: CC_DESTINATION_CONNECTION_ID,
        status: 'synced',
        syncedAt: new Date().toISOString(),
        externalOrderId: '9001',
      },
    ]);
    await client.query(
      `INSERT INTO order_records
         ("internalOrderId", "sourceConnectionId", "orderSnapshot", "syncStatus", "recordStatus", "placedAt",
          "dispatchByAt", "currency", "totalAmount", "buyerNote", "hasBuyerNote", "searchText", "createdAt", "updatedAt")
       VALUES ($1, $2, $3::jsonb, $4::jsonb, 'ready', now() - interval '2 days',
               now() - interval '30 hours', 'PLN', 120.00, 'E2E: please call before delivery', true, $5, now(), now()),
              ($6, $2, $7::jsonb, $8::jsonb, 'ready', now() - interval '1 day',
               NULL, 'PLN', 80.00, NULL, false, $9, now(), now())`,
      [
        CC_ORDERS.failed.id,
        CC_MARKETPLACE_CONNECTION_ID,
        snapshot(CC_ORDERS.failed.number),
        failedStatus,
        CC_ORDERS.failed.number.toLowerCase(),
        CC_ORDERS.synced.id,
        snapshot(CC_ORDERS.synced.number),
        syncedStatus,
        CC_ORDERS.synced.number.toLowerCase(),
      ],
    );
    return { listedVariantId: listVariantId };
  });
}

/** Removes every row `seedCatalogCleanup` wrote. Safe to call when nothing was seeded. */
export async function clearCatalogCleanup(): Promise<void> {
  await withClient('clearCatalogCleanup', deleteRows);
}

export interface CatalogCleanupProducts {
  /** Gets the seeded offer. */
  readonly listed: Product;
  readonly listedVariantId: string;
  /** Stays without any offer, so its row offers "+ Publish". */
  readonly unlisted: Product;
}

/**
 * Two plain (non-bundle) products with a SKU and at least one variant, picked
 * through the API, the ones with the most variants first. `null` when the stack holds fewer than two.
 */
export async function pickCatalogProducts(api: ApiClient): Promise<CatalogCleanupProducts | null> {
  const page = await api.products.list({ limit: 50 });
  const plain = page.items.filter(
    (p) => p.sku !== null && (p.variantCount ?? 0) > 0 && !p.bundle && (p.listingsCoverage ?? []).every((c) => c.listedVariants === 0),
  );
  // Most variants first: single-variant products stay free for the bundle case.
  const [listed, unlisted] = [...plain].sort((a, b) => (b.variantCount ?? 0) - (a.variantCount ?? 0));
  if (!listed || !unlisted) return null;
  const variants = await api.products.listVariants(listed.id);
  const variant = variants.items[0];
  if (!variant) return null;
  return { listed, listedVariantId: variant.id, unlisted };
}
