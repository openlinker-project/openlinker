/**
 * Price screens seed (#3152)
 *
 * The price queue, a channel's price rules and the bell need price changes in
 * every state. A change is detected by a master sync against a real shop, so no
 * HTTP API makes one; these rows go straight into Postgres, the exception
 * `catalog-cleanup-seed.ts` already makes. Everything the tests DO goes through
 * the real API.
 *
 * Every row has a fixed id owned by this module. `seedPriceScreens` deletes them
 * first, so each test starts from the same state, and `clearPriceScreens`
 * removes them again.
 *
 * @module support
 */
import pg from 'pg';
import { resolveEnv } from '../config/env';
import { assertSeedableDatabase } from './assert-seedable-database';

type Client = InstanceType<typeof pg.Client>;

const connectionId = (n: number): string => `31520000-0000-4000-a000-00000000000${n}`;
const episodeId = (n: number): string => `31521000-0000-4000-a000-00000000000${n}`;

/** No credentials: nothing here can reach a real shop or marketplace. */
export const PRICE_CHANNELS = {
  shop: { id: connectionId(1), name: 'E2E prices shop' },
  allegro: { id: connectionId(2), name: 'E2E prices Allegro' },
  erli: { id: connectionId(3), name: 'E2E prices Erli' },
  euro: { id: connectionId(4), name: 'E2E prices euro shop' },
  unknown: { id: connectionId(5), name: 'E2E prices wholesale' },
} as const;

/** One row per state of the queue. */
export const PRICE_EPISODES = {
  jacketAllegro: episodeId(1),
  jacketErli: episodeId(2),
  jacketEuro: episodeId(3),
  mugPublishing: episodeId(4),
  backpackUnknown: episodeId(5),
  lampErli: episodeId(6),
} as const;

/** The jacket on Allegro: 389.00 in the shop, 15% markup ending in .99. */
export const JACKET_ALLEGRO_PRICE = 447.99;

const PRODUCTS = [
  { key: 'jacket', name: 'E2E rain jacket', sku: 'E2E-PRICE-JACKET', price: 389 },
  { key: 'mug', name: 'E2E travel mug', sku: 'E2E-PRICE-MUG', price: 69 },
  { key: 'backpack', name: 'E2E city backpack', sku: 'E2E-PRICE-BACKPACK', price: 219 },
  { key: 'lamp', name: 'E2E desk lamp', sku: 'E2E-PRICE-LAMP', price: 119 },
] as const;

async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
  assertSeedableDatabase('price-screens');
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
  const connections = Object.values(PRICE_CHANNELS).map((c) => c.id);
  await client.query(
    `DELETE FROM price_change_auto_applied_log WHERE "destinationConnectionId" = ANY($1::uuid[])`,
    [connections]
  );
  await client.query(
    `DELETE FROM price_change_episodes WHERE "destinationConnectionId" = ANY($1::uuid[])`,
    [connections]
  );
  // Publishing leaves a job behind; without credentials it could only fail.
  await client.query(`DELETE FROM sync_jobs WHERE "connectionId" = ANY($1::uuid[])`, [connections]);
  await client.query(`DELETE FROM product_variants WHERE sku LIKE 'E2E-PRICE-%'`);
  await client.query(`DELETE FROM products WHERE sku LIKE 'E2E-PRICE-%'`);
  await client.query(`DELETE FROM connections WHERE id = ANY($1::uuid[])`, [connections]);
}

interface EpisodeSeed {
  id: string;
  product: (typeof PRODUCTS)[number]['key'];
  channel: string;
  shop: readonly [number, number];
  channelPrice: readonly [number, number];
  minutesAgo: number;
  publishing?: boolean;
  block?: 'currency-mismatch' | 'destination-currency-unknown';
}

const EPISODES: readonly EpisodeSeed[] = [
  { id: PRICE_EPISODES.jacketAllegro, product: 'jacket', channel: PRICE_CHANNELS.allegro.id, shop: [349, 389], channelPrice: [401.99, JACKET_ALLEGRO_PRICE], minutesAgo: 12 },
  { id: PRICE_EPISODES.jacketErli, product: 'jacket', channel: PRICE_CHANNELS.erli.id, shop: [349, 389], channelPrice: [349, 389], minutesAgo: 13 },
  { id: PRICE_EPISODES.jacketEuro, product: 'jacket', channel: PRICE_CHANNELS.euro.id, shop: [349, 389], channelPrice: [349, 389], minutesAgo: 14, block: 'currency-mismatch' },
  { id: PRICE_EPISODES.mugPublishing, product: 'mug', channel: PRICE_CHANNELS.allegro.id, shop: [59, 69], channelPrice: [64.99, 75.99], minutesAgo: 20, publishing: true },
  { id: PRICE_EPISODES.backpackUnknown, product: 'backpack', channel: PRICE_CHANNELS.unknown.id, shop: [199, 219], channelPrice: [199, 219], minutesAgo: 31, block: 'destination-currency-unknown' },
  { id: PRICE_EPISODES.lampErli, product: 'lamp', channel: PRICE_CHANNELS.erli.id, shop: [129, 119], channelPrice: [129, 119], minutesAgo: 44 },
];

const markup = { type: 'markup', percent: 15, rounding: 'endingIn99' };

/** `empty` seeds the channels without a single price change. */
export async function seedPriceScreens(options: { empty?: boolean } = {}): Promise<void> {
  await withClient(async (client) => {
    await deleteRows(client);
    const { shop, allegro, erli, euro, unknown } = PRICE_CHANNELS;
    const connections = [
      [shop, 'prestashop', { currency: 'PLN', baseUrl: 'http://shop.invalid' }, ['ProductMaster']],
      [allegro, 'allegro', { environment: 'sandbox', pricingRule: { default: markup, sourceOverrides: {} } }, ['OfferManager']],
      [erli, 'erli', { environment: 'sandbox' }, ['OfferManager']],
      [euro, 'woocommerce', { siteUrl: 'https://euro.invalid', currency: 'EUR' }, ['ProductPublisher']],
      [unknown, 'woocommerce', { siteUrl: 'https://wholesale.invalid' }, ['ProductPublisher']],
    ] as const;
    for (const [connection, platformType, config, capabilities] of connections) {
      await client.query(
        `INSERT INTO connections (id, "platformType", name, status, config, "credentialsRef", "enabledCapabilities")
         VALUES ($1, $2, $3, 'active', $4, '', $5)`,
        [connection.id, platformType, connection.name, JSON.stringify(config), JSON.stringify(capabilities)]
      );
    }
    for (const product of PRODUCTS) {
      const id = `ol_product_e2eprice${product.key}`;
      await client.query(
        `INSERT INTO products (id, name, sku, price, currency) VALUES ($1, $2, $3, $4, 'PLN')`,
        [id, product.name, product.sku, product.price]
      );
      await client.query(
        `INSERT INTO product_variants (id, "productId", sku, price) VALUES ($1, $2, $3, $4)`,
        [`ol_variant_e2eprice${product.key}`, id, product.sku, product.price]
      );
    }
    if (options.empty) return;
    for (const episode of EPISODES) {
      await client.query(
        `INSERT INTO price_change_episodes
           (id, "productVariantId", "destinationConnectionId", "sourceConnectionId", "sourceCurrency",
            "sourceOldAmount", "sourceNewAmount", "computedOldAmount", "computedNewAmount",
            "detectedAt", "claimedAt", "blockReason")
         VALUES ($1, $2, $3, $4, 'PLN', $5, $6, $7, $8,
                 now() - make_interval(mins => $9), CASE WHEN $10 THEN now() END, $11)`,
        [
          episode.id,
          `ol_variant_e2eprice${episode.product}`,
          episode.channel,
          shop.id,
          ...episode.shop,
          ...episode.channelPrice,
          episode.minutesAgo,
          episode.publishing ?? false,
          episode.block ?? null,
        ]
      );
    }
  });
}

export async function clearPriceScreens(): Promise<void> {
  await withClient(deleteRows);
}

/**
 * What the worker writes when it is done with a price. Publishing needs a real
 * marketplace account, so the outcome is written here and the screen's reaction
 * to it is what the test checks.
 */
export async function finishPublishing(id: string, outcome: 'published' | 'refused'): Promise<void> {
  await withClient(async (client) => {
    await client.query(
      outcome === 'published'
        ? `UPDATE price_change_episodes SET "resolvedAt" = now(), resolution = 'accepted' WHERE id = $1`
        : `UPDATE price_change_episodes SET "claimedAt" = NULL WHERE id = $1`,
      [id]
    );
  });
}

/** One price the Allegro channel published on its own. */
export async function seedAutoAppliedPrice(): Promise<void> {
  await withClient(async (client) => {
    await client.query(
      `INSERT INTO price_change_auto_applied_log
         ("productVariantId", "destinationConnectionId", "sourceConnectionId", "oldAmount", "newAmount", currency, "appliedAt")
       VALUES ('ol_variant_e2epricelamp', $1, $2, 141.99, 130.99, 'PLN', now() - interval '5 min')`,
      [PRICE_CHANNELS.allegro.id, PRICE_CHANNELS.shop.id]
    );
  });
}
