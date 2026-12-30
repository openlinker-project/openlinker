/**
 * Order and shipment status seed (#4668)
 *
 * The nineteen orders and seventeen parcels of the mockup in
 * `docs/plans/mockups/order-shipment-status/`, one per state of the status
 * badge. Most of them cannot be made on demand: no sandbox sends a parcel back,
 * reports a delivery problem or lets a delivery date pass. So the rows are
 * written straight into the Postgres of the stack under test
 * (`E2E_DATABASE_URL`), the way `catalog-cleanup-seed.ts` does it.
 *
 * Re-running first removes its own rows, all of which have fixed ids.
 *
 * @module support
 */
import pg, { type Client } from 'pg';
import { resolveEnv } from '../config/env';
import { assertSeedableDatabase } from './assert-seedable-database';

const HOUR = 3_600_000;

export const OSS_CONNECTIONS = {
  inpost: '46610000-0000-4000-a000-000000000001',
  dpd: '46610000-0000-4000-a000-000000000002',
  allegro: '46610000-0000-4000-a000-000000000003',
  presta: '46610000-0000-4000-a000-000000000004',
} as const;
const PACKER_ID = '46610000-0000-4000-a000-000000000009';
const READER_ID = '46610000-0000-4000-a000-000000000008';
/** A read-only account with the password of the stack's admin. */
export const OSS_READER = 'oss-reader';

type ParcelStatus = 'draft' | 'generated' | 'dispatched' | 'in-transit' | 'delivered' | 'failed' | 'cancelled';
export type StatusKind = 'todo' | 'hold' | 'bad' | 'sent' | 'done' | 'off';

export interface StatusScenario {
  readonly n: number;
  /** What the badge says for the order, and for its parcel. */
  readonly order: StatusKind;
  readonly shipment?: StatusKind;
  readonly item: string;
  readonly count: number;
  readonly buyer: string;
  readonly address: readonly [street: string, city: string, postcode: string];
  readonly carrier: 'inpost' | 'dpd';
  readonly price: number;
  /** Hours since the label was made. */
  readonly age: number;
  readonly parcel?: ParcelStatus;
  readonly tracking?: string;
  readonly providerCode?: string;
  readonly error?: string;
  /** Hours until the promised delivery; negative when it has passed. */
  readonly due?: number;
  readonly payment?: 'awaiting' | 'refunded';
  readonly stage?: 'open' | 'in_progress' | 'packed';
  readonly packer?: true;
  readonly unmatched?: true;
  readonly held?: true;
  readonly cancelled?: true;
}

export const SCENARIOS: readonly StatusScenario[] = [
  { n: 1061, order: 'todo', shipment: 'todo', parcel: 'generated', item: 'Zegar ścienny', count: 1, buyer: 'Kamil Zięba', address: ['Dekabrystów 21', 'Częstochowa', '42-200'], carrier: 'dpd', tracking: '13159400012399', age: 0.3, price: 135, stage: 'in_progress', packer: true },
  { n: 1060, order: 'hold', item: 'Świeca sojowa', count: 1, buyer: 'Lena Wójcik', address: ['Krakowska 3', 'Opole', '45-015'], carrier: 'inpost', age: 0.1, price: 39, payment: 'awaiting' },
  { n: 1059, order: 'bad', item: 'Miska drewniana', count: 1, buyer: 'Hubert Król', address: ['Szeroka 14', 'Toruń', '87-100'], carrier: 'dpd', age: 0.4, price: 72, unmatched: true },
  { n: 1058, order: 'todo', shipment: 'todo', parcel: 'generated', item: 'Kubek ceramiczny 350 ml', count: 2, buyer: 'Marta Wrona', address: ['Kapelanka 12', 'Kraków', '30-318'], carrier: 'inpost', tracking: '620999680123456789012345', age: 0.6, price: 78, stage: 'packed' },
  { n: 1057, order: 'sent', shipment: 'sent', parcel: 'dispatched', item: 'Lampka biurkowa LED', count: 1, buyer: 'Tomasz Bielak', address: ['Grunwaldzka 103', 'Gdańsk', '80-244'], carrier: 'dpd', tracking: '13159400012345', age: 3, due: 48, price: 149 },
  { n: 1056, order: 'sent', shipment: 'sent', parcel: 'in-transit', item: 'Plecak miejski 20 l', count: 1, buyer: 'Jan Kowal', address: ['Abpa Baraniaka 8', 'Poznań', '61-131'], carrier: 'inpost', tracking: '620999680123456789012312', age: 21, due: 30, price: 219 },
  { n: 1055, order: 'todo', shipment: 'todo', parcel: 'generated', item: 'Notes A5 w kropki', count: 4, buyer: 'Ewa Sikora', address: ['Piotrkowska 171', 'Łódź', '90-368'], carrier: 'dpd', tracking: '13159400012311', age: 1.5, price: 96, stage: 'open' },
  { n: 1054, order: 'done', shipment: 'done', parcel: 'delivered', item: 'Termos stalowy 500 ml', count: 1, buyer: 'Ola Kamińska', address: ['Świdnicka 40', 'Wrocław', '50-086'], carrier: 'inpost', tracking: '620999680123456789012299', age: 50, price: 89 },
  { n: 1053, order: 'bad', shipment: 'bad', parcel: 'failed', item: 'Ramka na zdjęcie 30x40', count: 2, buyer: 'Piotr Lis', address: ['Krakowskie Przedmieście 5', 'Lublin', '20-002'], carrier: 'inpost', age: 2.2, error: 'receiver.phone: nieprawidłowy numer telefonu', providerCode: 'validation_failed', price: 64 },
  { n: 1052, order: 'bad', shipment: 'bad', parcel: 'dispatched', item: 'Podkładka korkowa, 4 szt.', count: 1, buyer: 'Kasia Lech', address: ['Al. Jana Pawła II 15', 'Szczecin', '70-453'], carrier: 'inpost', tracking: '620999680123456789012201', age: 194, due: -120, price: 24.9 },
  { n: 1051, order: 'off', shipment: 'off', parcel: 'cancelled', item: 'Koc wełniany', count: 1, buyer: 'Adam Nowicki', address: ['Mickiewicza 22', 'Katowice', '40-092'], carrier: 'dpd', tracking: '13159400012107', age: 26, price: 189, cancelled: true },
  { n: 1050, order: 'bad', shipment: 'bad', parcel: 'in-transit', item: 'Zestaw kubków, 6 szt.', count: 1, buyer: 'Iga Zając', address: ['Żelazna 51', 'Warszawa', '00-841'], carrier: 'dpd', tracking: '13159400012099', age: 76, providerCode: 'tracking.delivery-problem', price: 159 },
  { n: 1049, order: 'todo', shipment: 'todo', parcel: 'draft', item: 'Doniczka 18 cm', count: 3, buyer: 'Rafał Mazur', address: ['Rynek 7', 'Rzeszów', '35-064'], carrier: 'inpost', age: 0.2, price: 87 },
  { n: 1048, order: 'bad', shipment: 'bad', parcel: 'failed', item: 'Obrus lniany', count: 1, buyer: 'Beata Zych', address: ['Świętojańska 9', 'Gdynia', '81-366'], carrier: 'inpost', tracking: '620999680123456789011988', age: 290, providerCode: 'tracking.returned', price: 129 },
  { n: 1047, order: 'todo', shipment: 'off', parcel: 'cancelled', item: 'Wieszak dębowy', count: 1, buyer: 'Igor Maj', address: ['Gdańska 27', 'Bydgoszcz', '85-005'], carrier: 'dpd', tracking: '13159400011873', age: 30, price: 58 },
  { n: 1046, order: 'hold', item: 'Poszewka 40x40', count: 2, buyer: 'Nina Dudek', address: ['Sienkiewicza 14', 'Kielce', '25-303'], carrier: 'inpost', age: 31, price: 66, payment: 'refunded' },
  { n: 1045, order: 'hold', shipment: 'hold', parcel: 'generated', item: 'Krzesło dębowe', count: 1, buyer: 'Olga Rak', address: ['Haffnera 6', 'Sopot', '81-703'], carrier: 'dpd', tracking: '13159400011802', age: 7, price: 459, held: true },
  { n: 1044, order: 'off', shipment: 'off', parcel: 'generated', item: 'Lustro 60 cm', count: 1, buyer: 'Paweł Gil', address: ['Żeromskiego 31', 'Radom', '26-600'], carrier: 'inpost', tracking: '620999680123456789011744', age: 9, price: 210, cancelled: true, stage: 'packed' },
  { n: 1043, order: 'bad', shipment: 'bad', parcel: 'failed', item: 'Kosz wiklinowy', count: 1, buyer: 'Alicja Pawlak', address: ['Kościuszki 40', 'Olsztyn', '10-117'], carrier: 'dpd', age: 10, error: 'Brak odpowiedzi serwera przewoźnika', providerCode: 'api.http-503', price: 119 },
];

export const orderIdOf = (n: number): string => `ol_order_oss${n}`;
export const shipmentIdOf = (n: number | 'r1054'): string => `ol_shipment_oss${n}`;
const customerIdOf = (n: number): string => `ol_customer_oss${n}`;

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

/** One row from plain values; objects go in as jsonb. */
async function insert(client: Client, table: string, row: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(row);
  await client.query(
    `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
    Object.values(row).map((v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)),
  );
}

async function deleteRows(client: Client): Promise<void> {
  const orders = SCENARIOS.map((s) => orderIdOf(s.n));
  for (const [table, column] of [
    ['shipments', 'orderId'],
    ['fulfillment_works', 'orderId'],
    ['order_holds', 'internalOrderId'],
    ['order_records', 'internalOrderId'],
    ['identifier_mappings', 'internalId'],
  ]) {
    await client.query(`DELETE FROM ${table} WHERE "${column}" = ANY($1::text[])`, [orders]);
  }
  await client.query(`DELETE FROM customer_projections WHERE "internalCustomerId" = ANY($1::text[])`, [
    SCENARIOS.map((s) => customerIdOf(s.n)),
  ]);
  await client.query(`DELETE FROM connections WHERE id = ANY($1::uuid[])`, [Object.values(OSS_CONNECTIONS)]);
  await client.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[PACKER_ID, READER_ID]]);
}

async function insertScenario(client: Client, s: StatusScenario, at: (hoursAgo: number) => string, placedAt: string): Promise<void> {
  const orderId = orderIdOf(s.n);
  const [address1, city, postalCode] = s.address;
  const [firstName, lastName] = s.buyer.split(' ');
  const address = { firstName, lastName, address1, city, postalCode, country: 'PL' };
  const total = Math.round((s.price + 14.99) * 100) / 100;
  await insert(client, 'customer_projections', {
    internalCustomerId: customerIdOf(s.n),
    emailHash: `oss${s.n}`,
    firstName,
    lastName,
    lastSeenAt: at(s.age),
  });
  await insert(client, 'order_records', {
    internalOrderId: orderId,
    customerId: customerIdOf(s.n),
    sourceConnectionId: s.due === undefined ? OSS_CONNECTIONS.presta : OSS_CONNECTIONS.allegro,
    orderSnapshot: {
      id: orderId,
      orderNumber: `#${s.n}`,
      status: s.cancelled ? 'cancelled' : 'processing',
      paymentStatus: s.payment ?? 'paid',
      shippingAddress: address,
      billingAddress: address,
      items: [{ id: `l-${s.n}`, productId: `ol_product_oss${s.n}`, quantity: s.count, price: s.price / s.count, name: s.item, sku: `SKU-${s.n}` }],
      totals: { subtotal: s.price, tax: 0, shipping: 14.99, total, currency: 'PLN', taxTreatment: 'inclusive' },
      shipping: { methodId: `courier-${s.carrier}`, methodName: 'Kurier' },
      placedAt,
      createdAt: placedAt,
      ...(s.due === undefined ? {} : { deliveryTime: { to: at(-s.due) } }),
    },
    recordStatus: s.unmatched ? 'awaiting_mapping' : 'ready',
    mappingFailureReason: s.unmatched ? `Nie znaleziono produktu SKU-${s.n} w katalogu.` : null,
    fulfillmentState:
      s.parcel === 'delivered' ? 'delivered'
      : s.parcel === 'failed' || s.parcel === 'cancelled' ? 'failed'
      : s.parcel === undefined || s.parcel === 'draft' ? 'not-shipped'
      : 'dispatched',
    fulfillmentBlockReason: s.payment === 'awaiting' ? 'routing-awaiting-payment' : null,
    activeHoldReason: s.held ? 'fraud-review' : null,
    cancelledAt: s.cancelled ? at(s.age - 1) : null,
    packedAt: s.stage === 'packed' ? at(s.age) : null,
    placedAt,
    currency: 'PLN',
    totalAmount: total,
    taxTreatment: 'inclusive',
    searchText: `${s.n} ${s.buyer}`.toLowerCase(),
    createdAt: placedAt,
    updatedAt: at(s.age),
  });
  if (s.held) {
    await insert(client, 'order_holds', {
      internalOrderId: orderId,
      reason: 'fraud-review',
      note: 'Sprawdzamy, czy adres należy do kupującego.',
      placedByService: 'e2e',
      placedAt: at(s.age - 1),
    });
  }
  if (s.stage) {
    await insert(client, 'fulfillment_works', {
      id: `ol_fulfillmentwork_oss${s.n}`,
      orderId,
      status: s.stage === 'packed' ? 'in_progress' : s.stage,
      requestStatus: 'accepted',
      parcelClosedAt: s.stage === 'packed' ? at(s.age) : null,
      packedByService: s.stage === 'packed' ? 'e2e' : null,
      assignedToUserId: s.packer ? PACKER_ID : null,
    });
  }
  if (s.parcel) await insertParcel(client, s, at, s.parcel);
}

async function insertParcel(
  client: Client,
  s: StatusScenario,
  at: (hoursAgo: number) => string,
  status: ParcelStatus,
  asReturn = false,
): Promise<void> {
  const id = asReturn ? ('r1054' as const) : s.n;
  const hasLeft = ['dispatched', 'in-transit', 'delivered'].includes(status) || Boolean(s.providerCode?.startsWith('tracking.'));
  await insert(client, 'shipments', {
    id: shipmentIdOf(id),
    orderId: orderIdOf(s.n),
    connectionId: OSS_CONNECTIONS[s.carrier],
    shippingMethod: 'kurier',
    status,
    direction: asReturn ? 'return' : 'outbound',
    providerShipmentId: s.tracking ? `oss-${id}` : null,
    trackingNumber: s.tracking ?? null,
    providerCode: s.providerCode ?? null,
    carrier: s.carrier,
    labelPdfRef: s.tracking ? `oss-label-${id}` : null,
    sourceDeliveryMethodId: `courier-${s.carrier}`,
    deliveryIntent: 'address',
    dispatchedAt: hasLeft ? at(s.age - 0.1) : null,
    deliveredAt: status === 'delivered' ? at(s.age - 30) : null,
    cancelledAt: status === 'cancelled' ? at(s.age - 1) : null,
    failedAt: status === 'failed' ? at(s.age) : null,
    errorMessage: s.error ?? null,
    parcelLengthMm: 300,
    parcelWidthMm: 200,
    parcelHeightMm: 150,
    parcelWeightGrams: 1200,
    createdAt: at(s.age),
    updatedAt: at(s.age - 0.1),
  });
}

/** Writes every scenario as if it were `now`. */
export async function seedOrderShipmentStatus(now = new Date()): Promise<void> {
  const at = (hoursAgo: number): string => new Date(now.getTime() - hoursAgo * HOUR).toISOString();
  await withClient('seedOrderShipmentStatus', async (client) => {
    await deleteRows(client);
    for (const [key, name, platformType, capabilities] of [
      ['inpost', 'InPost', 'inpost', ['ShippingProviderManager']],
      ['dpd', 'DPD', 'dpd', ['ShippingProviderManager']],
      ['allegro', 'Allegro', 'allegro', ['OrderSource']],
      ['presta', 'PrestaShop', 'prestashop', ['OrderSource']],
    ] as const) {
      await insert(client, 'connections', {
        id: OSS_CONNECTIONS[key],
        platformType,
        name,
        status: 'active',
        config: '{}',
        credentialsRef: '',
        enabledCapabilities: capabilities,
      });
    }
    for (const source of ['allegro', 'presta'] as const) {
      for (const carrier of ['inpost', 'dpd'] as const) {
        await insert(client, 'fulfillment_routing_rules', {
          source_connection_id: OSS_CONNECTIONS[source],
          source_delivery_method_id: `courier-${carrier}`,
          processor_kind: 'ol_managed_carrier',
          processor_connection_id: OSS_CONNECTIONS[carrier],
        });
      }
    }
    await insert(client, 'users', {
      id: PACKER_ID,
      username: 'Marek',
      email: 'marek.oss@example.com',
      password_hash: 'x',
      role: 'packer',
      status: 'active',
    });
    await client.query(
      `INSERT INTO users (id, username, email, password_hash, role, status)
       SELECT $1, $2, 'reader.oss@example.com', password_hash, 'viewer', 'active' FROM users WHERE username = $3`,
      [READER_ID, OSS_READER, resolveEnv().adminUser],
    );
    // Newest first, like the mockup: an order is placed 3 h before its label, and after the next number.
    let placed = 0;
    for (const scenario of SCENARIOS) {
      placed = Math.max(placed + 0.1, scenario.age + 3);
      await insertScenario(client, scenario, at, at(placed));
    }
    // A return label is a parcel of its own on the shipments list.
    const delivered = SCENARIOS.find((s) => s.n === 1054)!;
    await insertParcel(client, { ...delivered, tracking: '620999680123456789012410', age: 4 }, at, 'generated', true);
  });
}

/** What no operator action on a sandbox can do: the buyer cancels, a refund arrives, a promised date moves. */
export async function changeOrder(
  orderId: string,
  change: { cancelled: boolean } | { paymentStatus: 'paid' | 'refunded' } | { deliverBy: Date | null },
): Promise<void> {
  const [set, value] =
    'cancelled' in change ? ['"cancelledAt" = $2::timestamptz', change.cancelled ? new Date().toISOString() : null]
    : 'paymentStatus' in change ? [`"orderSnapshot" = jsonb_set("orderSnapshot", '{paymentStatus}', to_jsonb($2::text))`, change.paymentStatus]
    : change.deliverBy === null ? [`"orderSnapshot" = "orderSnapshot" - $2::text`, 'deliveryTime']
    : [`"orderSnapshot" = jsonb_set("orderSnapshot", '{deliveryTime}', jsonb_build_object('to', $2::text))`, change.deliverBy.toISOString()];
  await withClient('changeOrder', async (client) => {
    const { rowCount } = await client.query(`UPDATE order_records SET ${set} WHERE "internalOrderId" = $1`, [orderId, value]);
    if (rowCount !== 1) throw new Error(`changeOrder: no order ${orderId}`);
  });
}

/** Lists the order in its sales channel, which no request reaches: the seeded connections have no credentials. */
export async function listInUnreachableChannel(n: number): Promise<void> {
  await withClient('listInUnreachableChannel', (client) =>
    insert(client, 'identifier_mappings', {
      entityType: 'Order',
      internalId: orderIdOf(n),
      externalId: `oss-${n}`,
      platformType: 'prestashop',
      connectionId: OSS_CONNECTIONS.presta,
    }),
  );
}

/** Puts a bought label back on the desk, so one sandbox label serves both ways of handing it over. */
export async function putBackOnDesk(shipmentId: string): Promise<void> {
  await withClient('putBackOnDesk', async (client) => {
    await client.query(`UPDATE shipments SET status = 'generated', "dispatchedAt" = NULL WHERE id = $1`, [shipmentId]);
  });
}

/** Forgets the labels of one order, so a live run starts from "Nie ma jeszcze etykiety". */
export async function forgetLabels(orderId: string): Promise<void> {
  await withClient('forgetLabels', async (client) => {
    await client.query(`DELETE FROM shipments WHERE "orderId" = $1`, [orderId]);
    await client.query(`UPDATE order_records SET "fulfillmentState" = 'not-shipped' WHERE "internalOrderId" = $1`, [orderId]);
  });
}

/** Removes every row the seed wrote. Safe to call when nothing was seeded. */
export async function clearOrderShipmentStatus(): Promise<void> {
  await withClient('clearOrderShipmentStatus', deleteRows);
}
