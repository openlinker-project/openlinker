/**
 * Sales documents per channel - round 11 seed (#4437 / #4492)
 *
 * Fixture for the per-channel screens' specs (`tests/sales-documents/per-channel-*.spec.ts`):
 * the rules page with its explicit last row, Kraje, Połączenia with the mode-change dialog,
 * Sprawdź zamówienia and the order page's routing trace. It writes one world in which every
 * round-11 state the mockup's MockPanel switches is reachable on a real stack.
 *
 * WHY SQL. The same reason as the other `sales-document-*-seed.ts` modules: orders arrive from
 * real ingestion, and no endpoint fabricates one. Rules are written here too, because the
 * "Reguły się pokrywają" held state needs TWO ENABLED rules that overlap, which the API refuses to
 * create on purpose (the overlap gate answers 409). `conditions_hash` therefore carries a fixed
 * per-rule marker: the engine never recomputes it, and it only has to be unique among the enabled
 * rules of a country.
 *
 * Countries this seed owns, chosen apart from the other seeds (PL/DE/CZ, SE/FI/NO, PT):
 *
 *   - SK: two enabled rules that overlap for an Allegro order with a tax number (held, "Reguły się
 *     pokrywają"), an Erli rule that never reaches an Allegro order (one line in the trace), a
 *     draft, and a last row set to a receipt from the eParagony connection. Its orders are waiting
 *     (held, by hand, on their own once paid, no channel) and one is issued.
 *   - LT: one Erli rule and a last row set to "wstrzymaj", so an Allegro order is held, "Brak
 *     ustawienia", and LT is the country on hold in Kraje.
 *   - HU: one Erli rule and no last row ("jak pozostałe kraje", #4507). Nothing is set for the rest
 *     of the world here, so an Allegro order falls through and is held there: the trace shows the
 *     rest-of-the-world step.
 *
 * Poland is cleared of rules and of its last row so the template wizard opens on an empty country,
 * and gets two waiting orders so its preview has something to count. The specs that need Poland
 * configured (`orders-list-cell`, `order-detail-panel`) re-seed it in their own `beforeAll`, and the
 * project runs one worker, so the two never interleave.
 *
 * The rest of the world (`*`) is cleared, never set: setting it would move the FI/SE/NO markets
 * the market seed asserts as unconfigured, and HU's order must be held there. Since #4488 a
 * migration writes the old primary connection into it, so an install carried over has one.
 *
 * Idempotent: fixed ids, every row deleted before it is written.
 *
 * @module support
 */
import pg from 'pg';
import { resolveEnv } from '../config/env';
import { assertSeedableDatabase } from './assert-seedable-database';

const { Client } = pg;

// Version(4)/variant(a) nibbles kept valid: the rule and country-default DTOs validate
// connection ids with `@IsUUID()`, which checks the variant bits (see the market seed).
export const CHANNEL_SEED_CONNECTIONS = {
  shop: {
    id: '44920000-0000-4000-a000-000000000001',
    name: 'Sklep główny 4492',
    platformType: 'prestashop',
  },
  allegro: {
    id: '44920000-0000-4000-a000-000000000002',
    name: 'Allegro 4492',
    platformType: 'allegro',
  },
  erli: { id: '44920000-0000-4000-a000-000000000003', name: 'Erli 4492', platformType: 'erli' },
  /** Receipts, on their own once paid. Batches are refused: it also gives receipts. */
  receipts: {
    id: '44920000-0000-4000-a000-000000000011',
    name: 'eParagony sklep 4492',
    platformType: 'eparagony',
  },
  /** Invoices, by hand: the order page offers "Wystaw fakturę". */
  invoices: {
    id: '44920000-0000-4000-a000-000000000012',
    name: 'Biuro faktur 4492',
    platformType: 'infakt',
  },
} as const;

/** An order with no channel: the system connection, which routing reads as "bez kanału". */
const NO_CHANNEL = '00000000-0000-0000-0000-000000000000';

export const CHANNEL_SEED_COUNTRIES = {
  overlap: 'SK',
  hold: 'LT',
  inherit: 'HU',
  template: 'PL',
} as const;

export const CHANNEL_SEED_RULE_IDS = {
  /** SK, enabled: Allegro gets an invoice. */
  allegroInvoice: '44920000-0000-4000-a000-0000000000a1',
  /** SK, enabled: a given tax number gets an invoice; overlaps the Allegro rule. */
  taxInvoice: '44920000-0000-4000-a000-0000000000a2',
  /** SK, enabled: Erli gets a receipt; never reaches an Allegro order. */
  erliReceipt: '44920000-0000-4000-a000-0000000000a3',
  /** SK, draft: cash on delivery gets an invoice. */
  codDraft: '44920000-0000-4000-a000-0000000000a4',
  /** LT, enabled: Erli gets a receipt. */
  ltErli: '44920000-0000-4000-a000-0000000000b1',
  /** HU, enabled: Erli gets a receipt. */
  huErli: '44920000-0000-4000-a000-0000000000c1',
} as const;

export const CHANNEL_SEED_ORDERS = {
  /** SK, Allegro, tax number given: both enabled SK rules match - held, "Reguły się pokrywają". */
  skHeldTwo: {
    id: 'ol_order_e2e4492skheldtwo000000000',
    number: 'E2E-4492-SK-1',
    buyer: 'Ján Novák',
  },
  /** SK, Allegro, no tax number: the Allegro rule - an invoice, by hand. */
  skManual: {
    id: 'ol_order_e2e4492skmanual0000000000',
    number: 'E2E-4492-SK-2',
    buyer: 'Eva Kováčová',
  },
  /** SK, the shop, no tax number: no rule - the last row, a receipt on its own once paid. */
  skLastRow: {
    id: 'ol_order_e2e4492sklastrow000000000',
    number: 'E2E-4492-SK-3',
    buyer: 'Peter Horváth',
  },
  /** SK, no channel: only rules with no channel condition reach it - the last row. */
  skNoChannel: {
    id: 'ol_order_e2e4492sknochannel0000000',
    number: 'E2E-4492-SK-4',
    buyer: 'Mária Varga',
  },
  /** SK, issued: the invoice FV 4492/12/2026 already exists. */
  skIssued: {
    id: 'ol_order_e2e4492skissued0000000000',
    number: 'E2E-4492-SK-5',
    buyer: 'Lucia Tóthová',
  },
  /** LT, Allegro: no rule, the last row holds - "Brak ustawienia". */
  ltHeld: {
    id: 'ol_order_e2e4492ltheld00000000000',
    number: 'E2E-4492-LT-1',
    buyer: 'Jonas Kazlauskas',
  },
  /** HU, Allegro: no rule, the last row inherits, nothing set for the rest of the world - held there. */
  huWorld: {
    id: 'ol_order_e2e4492huworld0000000000',
    number: 'E2E-4492-HU-1',
    buyer: 'Bence Nagy',
  },
  /** PL, Allegro: waits for the template wizard's preview. */
  plOne: { id: 'ol_order_e2e4492plone000000000000', number: 'E2E-4492-PL-1', buyer: 'Anna Nowak' },
  plTwo: {
    id: 'ol_order_e2e4492pltwo000000000000',
    number: 'E2E-4492-PL-2',
    buyer: 'Firma Kowalski',
  },
} as const;

export type ChannelSeedOrderKey = keyof typeof CHANNEL_SEED_ORDERS;

/** The number the issued SK invoice carries. */
export const CHANNEL_SEED_ISSUED_NUMBER = 'FV 4492/12/2026';

interface SeedOrder {
  key: ChannelSeedOrderKey;
  country: string;
  source: string;
  /** `null` = the source asserted nothing, `''` = asserted none, else the id. */
  taxId: string | null;
  total: number;
  payment: string | null;
}

const ORDERS: SeedOrder[] = [
  {
    key: 'skHeldTwo',
    country: 'SK',
    source: CHANNEL_SEED_CONNECTIONS.allegro.id,
    taxId: 'SK2020202020',
    total: 412,
    payment: 'online',
  },
  {
    key: 'skManual',
    country: 'SK',
    source: CHANNEL_SEED_CONNECTIONS.allegro.id,
    taxId: '',
    total: 129.9,
    payment: 'online',
  },
  {
    key: 'skLastRow',
    country: 'SK',
    source: CHANNEL_SEED_CONNECTIONS.shop.id,
    taxId: '',
    total: 59,
    payment: 'online',
  },
  { key: 'skNoChannel', country: 'SK', source: NO_CHANNEL, taxId: null, total: 88, payment: null },
  {
    key: 'skIssued',
    country: 'SK',
    source: CHANNEL_SEED_CONNECTIONS.allegro.id,
    taxId: '',
    total: 240,
    payment: 'online',
  },
  {
    key: 'ltHeld',
    country: 'LT',
    source: CHANNEL_SEED_CONNECTIONS.allegro.id,
    taxId: '',
    total: 75,
    payment: 'online',
  },
  {
    key: 'huWorld',
    country: 'HU',
    source: CHANNEL_SEED_CONNECTIONS.allegro.id,
    taxId: '',
    total: 64,
    payment: 'online',
  },
  {
    key: 'plOne',
    country: 'PL',
    source: CHANNEL_SEED_CONNECTIONS.allegro.id,
    taxId: '',
    total: 99,
    payment: 'online',
  },
  {
    key: 'plTwo',
    country: 'PL',
    source: CHANNEL_SEED_CONNECTIONS.allegro.id,
    taxId: '5250001009',
    total: 310,
    payment: 'online',
  },
];

interface SeedRule {
  id: string;
  country: string;
  status: 'active' | 'draft';
  conditions: unknown[];
  documentKind: 'invoice' | 'fiscal-receipt';
  connectionId: string;
}

const channel = (id: string): unknown => ({ field: 'sourceConnection', op: 'in', values: [id] });
const C = CHANNEL_SEED_CONNECTIONS;
const R = CHANNEL_SEED_RULE_IDS;

const RULES: SeedRule[] = [
  {
    id: R.allegroInvoice,
    country: 'SK',
    status: 'active',
    conditions: [channel(C.allegro.id)],
    documentKind: 'invoice',
    connectionId: C.invoices.id,
  },
  {
    id: R.taxInvoice,
    country: 'SK',
    status: 'active',
    conditions: [{ field: 'buyerHasTaxId', op: 'eq', value: true }],
    documentKind: 'invoice',
    connectionId: C.invoices.id,
  },
  {
    id: R.erliReceipt,
    country: 'SK',
    status: 'active',
    conditions: [channel(C.erli.id)],
    documentKind: 'fiscal-receipt',
    connectionId: C.receipts.id,
  },
  {
    id: R.codDraft,
    country: 'SK',
    status: 'draft',
    conditions: [{ field: 'paymentMethod', op: 'in', values: ['cash_on_delivery'] }],
    documentKind: 'invoice',
    connectionId: C.invoices.id,
  },
  {
    id: R.ltErli,
    country: 'LT',
    status: 'active',
    conditions: [channel(C.erli.id)],
    documentKind: 'fiscal-receipt',
    connectionId: C.receipts.id,
  },
  {
    id: R.huErli,
    country: 'HU',
    status: 'active',
    conditions: [channel(C.erli.id)],
    documentKind: 'fiscal-receipt',
    connectionId: C.receipts.id,
  },
];

function orderSnapshot(order: SeedOrder): string {
  const { id, number, buyer } = CHANNEL_SEED_ORDERS[order.key];
  const [firstName, ...rest] = buyer.split(' ');
  const address = {
    firstName,
    lastName: rest.join(' ') || 'Buyer',
    address1: 'Hlavná 1',
    city: 'Bratislava',
    postalCode: '81101',
    countryIso2: order.country,
    country: order.country,
  };
  const now = new Date().toISOString();
  return JSON.stringify({
    id,
    status: 'processing',
    orderNumber: number,
    customer: { name: buyer },
    billingAddress: address,
    shippingAddress: address,
    items: [
      {
        id: `${id}-1`,
        sku: 'SKU-4492',
        name: 'Słuchawki bezprzewodowe XYZ',
        quantity: 1,
        price: order.total,
      },
    ],
    // The whole totals section (tax included, gross) and the payment method, as an ingested order
    // carries them: the order page parses the snapshot strictly, and a partial one reads as 0 zł /
    // unknown; an amount rule cannot compare a total whose tax treatment is not asserted.
    totals: { subtotal: order.total, tax: 0, shipping: 0, total: order.total, currency: 'PLN', taxTreatment: 'inclusive' },
    ...(order.payment ? { paymentMethod: order.payment } : {}),
    ...(order.source !== NO_CHANNEL ? { buyerWantsInvoice: false } : {}),
    createdAt: now,
    updatedAt: now,
    placedAt: now,
  });
}

/**
 * Seed the round-11 world: five connections, SK/LT/HU rules and last rows, nine orders and one
 * issued invoice; Poland emptied of rules and of its last row.
 */
export async function seedSalesDocumentChannelFixture(): Promise<void> {
  assertSeedableDatabase('seedSalesDocumentChannelFixture');
  const client = new Client({ connectionString: resolveEnv().databaseUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    const orderIds = Object.values(CHANNEL_SEED_ORDERS).map((o) => o.id);
    const countries = Object.values(CHANNEL_SEED_COUNTRIES);

    await client.query(`DELETE FROM invoice_records WHERE "orderId" = ANY($1::text[])`, [orderIds]);
    await client.query(
      `DELETE FROM fiscal_registration_records WHERE "orderId" = ANY($1::text[])`,
      [orderIds]
    );
    await client.query(`DELETE FROM order_records WHERE "internalOrderId" = ANY($1::text[])`, [
      orderIds,
    ]);
    await client.query(`DELETE FROM sales_document_rules WHERE country = ANY($1::text[])`, [
      [...countries, '*'],
    ]);
    await client.query(
      `DELETE FROM sales_document_country_defaults WHERE country = ANY($1::text[])`,
      [[...countries, '*']]
    );
    await client.query(
      `DELETE FROM sales_document_country_acknowledgments WHERE country = ANY($1::text[])`,
      [countries]
    );

    const connections = [
      [C.shop, {}, ['OrderSource']],
      [C.allegro, {}, ['OrderSource']],
      [C.erli, {}, ['OrderSource']],
      [
        C.receipts,
        { salesDocument: { triggerModels: { 'fiscal-receipt': 'auto-on-paid' } } },
        ['Fiscalization'],
      ],
      [
        C.invoices,
        {
          salesDocument: {
            triggerModels: { invoice: 'manual' },
            // A daily slot, so switching it to batches can say when the next batch runs.
            batchSchedules: { invoice: { frequency: 'daily', time: '23:00', timeZone: 'Europe/Warsaw' } },
          },
        },
        ['Invoicing'],
      ],
    ] as const;
    for (const [c, config, capabilities] of connections) {
      await client.query(
        `INSERT INTO connections (id, "platformType", name, status, config, "credentialsRef", "enabledCapabilities")
         VALUES ($1, $2, $3, 'active', $4::jsonb, $5, $6::jsonb)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = 'active', config = EXCLUDED.config,
           "enabledCapabilities" = EXCLUDED."enabledCapabilities"`,
        [
          c.id,
          c.platformType,
          c.name,
          JSON.stringify(config),
          `seed-4492-${c.platformType}`,
          JSON.stringify(capabilities),
        ]
      );
    }

    for (const r of RULES) {
      await client.query(
        `INSERT INTO sales_document_rules
           (id, country, conditions, conditions_hash, document_kind, connection_id, effective_from, status)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6, (now() - interval '60 days')::date, $7)`,
        [
          r.id,
          r.country,
          JSON.stringify(r.conditions),
          `e2e-4492-${r.id}`,
          r.documentKind,
          r.connectionId,
          r.status,
        ]
      );
    }

    // The last rows: SK a receipt from the eParagony connection, LT "wstrzymaj". HU and PL keep
    // none, which reads "jak pozostałe kraje".
    await client.query(
      `INSERT INTO sales_document_country_defaults (country, mode, document_kind, connection_id)
       VALUES ('SK', 'document', 'fiscal-receipt', $1), ('LT', 'hold', NULL, NULL)`,
      [C.receipts.id]
    );

    for (const order of ORDERS) {
      await client.query(
        `INSERT INTO order_records
           ("internalOrderId", "sourceConnectionId", "orderSnapshot", "recordStatus", "placedAt",
            "currency", "totalAmount", "taxTreatment", "buyerTaxId", "paymentMethod", "buyerWantsInvoice",
            "salesDocumentMatchedRuleId", "createdAt", "updatedAt")
         VALUES ($1, $2, $3::jsonb, 'ready', now(), 'PLN', $4, 'inclusive', $5, $6, $7, $8, now(), now())`,
        [
          CHANNEL_SEED_ORDERS[order.key].id,
          order.source,
          orderSnapshot(order),
          order.total,
          order.taxId,
          order.payment,
          order.source !== NO_CHANNEL ? false : null,
          // The issued invoice came from the Allegro rule, as the auto-issue gate records it.
          order.key === 'skIssued' ? R.allegroInvoice : null,
        ]
      );
    }

    await client.query(
      `INSERT INTO invoice_records
         (id, "connectionId", "orderId", "providerType", "documentType", status,
          "regulatoryStatus", "providerInvoiceNumber", "hasBuyerTaxId", "issuedAt", "createdAt", "updatedAt")
       VALUES (uuid_generate_v4(), $1, $2, 'infakt', 'invoice', 'issued', 'not-applicable', $3, false,
               now(), now(), now())`,
      [C.invoices.id, CHANNEL_SEED_ORDERS.skIssued.id, CHANNEL_SEED_ISSUED_NUMBER]
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}

/** Ids of the extra channels `seedManyChannels` writes, so the spec can remove them again. */
const MANY_CHANNEL_PREFIX = '44921111-0000-4000-a000-';

/**
 * Add `count` more sales channels (the mockup's "18" and "120" scenarios). They carry no orders and
 * no rules; they only widen the channel switch and the per-channel view, which gain a search past
 * eight channels and page through the rest.
 */
export async function seedManyChannels(count: number): Promise<void> {
  assertSeedableDatabase('seedManyChannels');
  const client = new Client({ connectionString: resolveEnv().databaseUrl });
  await client.connect();
  try {
    await removeManyChannelsWith(client);
    for (let i = 1; i <= count; i += 1) {
      const id = `${MANY_CHANNEL_PREFIX}${String(i).padStart(12, '0')}`;
      await client.query(
        `INSERT INTO connections (id, "platformType", name, status, config, "credentialsRef", "enabledCapabilities")
         VALUES ($1, 'woocommerce', $2, 'active', '{}'::jsonb, 'seed-4492-many', '["OrderSource"]'::jsonb)`,
        [id, `Sklep partnerski ${String(i).padStart(3, '0')}`]
      );
    }
  } finally {
    await client.end();
  }
}

export async function removeManyChannels(): Promise<void> {
  assertSeedableDatabase('removeManyChannels');
  const client = new Client({ connectionString: resolveEnv().databaseUrl });
  await client.connect();
  try {
    await removeManyChannelsWith(client);
  } finally {
    await client.end();
  }
}

async function removeManyChannelsWith(client: pg.Client): Promise<void> {
  await client.query(`DELETE FROM connections WHERE id::text LIKE $1`, [`${MANY_CHANNEL_PREFIX}%`]);
}

/** The enabled Polish rule the template wizard's overlap state collides with. */
export const CHANNEL_SEED_PL_OVERLAP_RULE_ID = '44920000-0000-4000-a000-0000000000d1';

/**
 * Give Poland one enabled rule, "numer podatkowy podany: faktura", which every rule of the Poland
 * template overlaps (each requires a tax number). The wizard then says the colliding rules will be
 * saved as drafts. Removed again by the next `seedSalesDocumentChannelFixture`.
 */
export async function seedPolandOverlapRule(): Promise<void> {
  assertSeedableDatabase('seedPolandOverlapRule');
  const client = new Client({ connectionString: resolveEnv().databaseUrl });
  await client.connect();
  try {
    await client.query(
      `INSERT INTO sales_document_rules
         (id, country, conditions, conditions_hash, document_kind, connection_id, effective_from, status)
       VALUES ($1, 'PL', $2::jsonb, $3, 'invoice', $4, (now() - interval '60 days')::date, 'active')
       ON CONFLICT (id) DO NOTHING`,
      [
        CHANNEL_SEED_PL_OVERLAP_RULE_ID,
        JSON.stringify([{ field: 'buyerHasTaxId', op: 'eq', value: true }]),
        `e2e-4492-${CHANNEL_SEED_PL_OVERLAP_RULE_ID}`,
        C.invoices.id,
      ]
    );
  } finally {
    await client.end();
  }
}
